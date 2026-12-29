import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Gateway } from '../src/gateway.js'
import { PairingService } from '../src/pairing.js'
import { previewWorkerScript } from '../src/preview-worker.js'
import { unifiedWorkerScript } from '../src/pwa-paths.js'
import { loopbackOrigin } from '../src/upstream-http.js'

const ORIGIN = 'https://dsh.example'
const ASSET_CACHE = 'dsh-rc-assets-v1'
const SHELL_CACHE = 'dsh-rc-assets-shell-v1'

class MemoryCache {
  private readonly entries = new Map<string, { request: Request; response: Response }>()

  async match(request: Request | string): Promise<Response | undefined> {
    const url = typeof request === 'string' ? request : request.url
    return this.entries.get(url)?.response.clone()
  }

  async put(request: Request | string, response: Response): Promise<void> {
    const url = typeof request === 'string' ? request : request.url
    const stored = request instanceof Request ? request : new Request(url)
    this.entries.set(url, { request: stored, response })
  }

  async keys(): Promise<Request[]> {
    return [...this.entries.values()].map((entry) => entry.request)
  }

  async delete(request: Request | string): Promise<boolean> {
    const url = typeof request === 'string' ? request : request.url
    return this.entries.delete(url)
  }

  get size(): number {
    return this.entries.size
  }

  urls(): string[] {
    return [...this.entries.keys()]
  }
}

class MemoryCacheStorage {
  readonly buckets = new Map<string, MemoryCache>()

  async open(name: string): Promise<MemoryCache> {
    let bucket = this.buckets.get(name)
    if (!bucket) {
      bucket = new MemoryCache()
      this.buckets.set(name, bucket)
    }
    return bucket
  }

  async keys(): Promise<string[]> {
    return [...this.buckets.keys()]
  }

  async delete(name: string): Promise<boolean> {
    return this.buckets.delete(name)
  }

  async has(name: string): Promise<boolean> {
    return this.buckets.has(name)
  }
}

function createWorker(
  options: {
    storage?: MemoryCacheStorage
    fetchImpl?: (request: Request, init?: RequestInit) => Promise<Response>
    navigationPreload?: { enable: () => Promise<void> }
    clients?: Array<{ id?: string; postMessage?: (data: any, transfer?: any[]) => void }>
    directAsset?: (url: string) => unknown
  } = {},
) {
  const listeners = new Map<string, (event: any) => void>()
  const storage = options.storage ?? new MemoryCacheStorage()
  const calls: string[] = []
  const fetchImpl = vi.fn(async (input: Request, init?: RequestInit) => {
    calls.push(input.url)
    if (options.fetchImpl) return options.fetchImpl(input, init)
    return new Response(`network:${input.url}`, {
      status: 200,
      headers: { 'content-type': 'text/javascript; charset=utf-8' },
    })
  })
  let claimed = 0
  const posted: unknown[] = []
  const pages = (options.clients ?? []).map((client) => ({
    ...client,
    postMessage: (data: any, transfer?: any[]) => {
      if (['dsh-shell-revoked', 'dsh-shell-updated', 'dsh-check-access', 'dsh-shell-cached'].includes(data?.type))
        posted.push(data)
      if (data?.type === 'dsh-direct-asset') {
        Promise.resolve(options.directAsset?.(data.url))
          .then((result) => transfer?.[0]?.postMessage(result ?? null))
          .catch(() => transfer?.[0]?.postMessage(null))
      } else {
        client.postMessage?.(data, transfer)
      }
    },
  }))
  class FakeMessageChannel {
    port1: any = { onmessage: null as any, close() {} }
    port2: any
    constructor() {
      this.port2 = { postMessage: (data: any) => this.port1.onmessage?.({ data }) }
    }
  }
  const mockSelf = {
    location: { origin: ORIGIN },
    caches: storage,
    registration: options.navigationPreload ? { navigationPreload: options.navigationPreload } : {},
    skipWaiting: async () => undefined,
    addEventListener: (name: string, fn: (event: any) => void) => {
      listeners.set(name, fn)
    },
    clients: {
      claim: async () => {
        claimed++
      },
      get: async (id: string) => pages.find((page) => page.id === id) ?? null,
      matchAll: async () => pages,
    },
  }
  new Function('self', 'fetch', 'MessageChannel', unifiedWorkerScript())(mockSelf, fetchImpl, FakeMessageChannel)
  const dispatchFetch = async (
    request: Request | { url: string; method: string; mode?: string },
    extra: { preloadResponse?: Promise<Response | undefined>; awaitPending?: boolean } = {},
  ) => {
    let responded: Promise<Response> | undefined
    const pending: Promise<unknown>[] = []
    listeners.get('fetch')!({
      request,
      clientId: '',
      ...(extra.preloadResponse ? { preloadResponse: extra.preloadResponse } : {}),
      respondWith: (value: Promise<Response>) => {
        responded = value
      },
      waitUntil: (value: Promise<unknown>) => {
        pending.push(value)
      },
    })
    if (!responded) return { intercepted: false as const, response: undefined }
    const response = await responded
    if (extra.awaitPending !== false) await Promise.all(pending)
    return { intercepted: true as const, response, pending }
  }
  const activate = async () => {
    const pending: Promise<unknown>[] = []
    listeners.get('activate')!({
      waitUntil: (value: Promise<unknown>) => {
        pending.push(value)
      },
    })
    await Promise.all(pending)
  }
  return { listeners, storage, calls, fetchImpl, dispatchFetch, activate, claimed: () => claimed, posted }
}

const get = (path: string, init?: RequestInit) => new Request(ORIGIN + path, init)

describe('unified service worker versioned asset cache', () => {
  it('ships the same worker for both paths and keeps the existing handlers', () => {
    const worker = createWorker()
    expect(previewWorkerScript()).toBe(unifiedWorkerScript())
    expect([...worker.listeners.keys()].sort()).toEqual([
      'activate',
      'fetch',
      'install',
      'message',
      'notificationclick',
      'push',
    ])
    expect(unifiedWorkerScript()).toContain('dsh-rc-assets-v1')
    expect(unifiedWorkerScript()).toContain('workspace-preview')
  })

  it('serves cacheable assets cache-first with zero network on a hit', async () => {
    const worker = createWorker({
      fetchImpl: async (request) =>
        new Response(`network:${request.url}`, {
          status: 200,
          headers: {
            'content-type': 'text/javascript; charset=utf-8',
            'cache-control': 'public, max-age=31536000, immutable',
            vary: 'accept-encoding',
          },
        }),
    })
    const path = '/assets/index-BX2k3_a9.js'
    const first = await worker.dispatchFetch(get(path))
    expect(first.intercepted).toBe(true)
    expect(first.response!.status).toBe(200)
    expect(await first.response!.text()).toBe(`network:${ORIGIN}${path}`)
    expect(worker.calls).toEqual([`${ORIGIN}${path}`])
    const bucket = worker.storage.buckets.get(ASSET_CACHE)!
    expect(bucket.urls()).toEqual([`${ORIGIN}${path}`])

    // A hit ignores Vary differences and never reaches the network.
    const second = await worker.dispatchFetch(get(path, { headers: { 'accept-encoding': 'identity' } }))
    expect(second.intercepted).toBe(true)
    expect(second.response!.status).toBe(200)
    expect(await second.response!.text()).toBe(`network:${ORIGIN}${path}`)
    expect(worker.calls).toHaveLength(1)
    expect(worker.fetchImpl).toHaveBeenCalledTimes(1)

    // A 200 without any host cache-control header is still eligible.
    const plainPath = '/plugins/plain.js?rev=r1'
    const plainFirst = await worker.dispatchFetch(get(plainPath))
    expect(await plainFirst.response!.text()).toBe(`network:${ORIGIN}${plainPath}`)
    const plainSecond = await worker.dispatchFetch(get(plainPath))
    expect(await plainSecond.response!.text()).toBe(`network:${ORIGIN}${plainPath}`)
    expect(worker.calls).toHaveLength(2)
  })

  it('returns the network response before the background cache write and cleanup finish', async () => {
    const storage = new MemoryCacheStorage()
    const bucket = await storage.open(ASSET_CACHE)
    const gate = Promise.withResolvers<void>()
    const originalPut = bucket.put.bind(bucket)
    const put = vi.spyOn(bucket, 'put').mockImplementation(async (request, response) => {
      await gate.promise
      await originalPut(request, response)
    })
    const worker = createWorker({
      storage,
      fetchImpl: async (request) => new Response(`fresh:${new URL(request.url).search}`, { status: 200 }),
    })
    const result = await worker.dispatchFetch(get('/app.js?rev=r1'), { awaitPending: false })
    expect(await result.response!.text()).toBe('fresh:?rev=r1')
    expect(put).toHaveBeenCalledOnce()
    expect(bucket.size).toBe(0)
    gate.resolve()
    await Promise.all(result.pending!)
    expect(bucket.urls()).toEqual([`${ORIGIN}/app.js?rev=r1`])
  })

  it('keeps cache write failures out of the response path without unhandled rejections', async () => {
    const storage = new MemoryCacheStorage()
    const bucket = await storage.open(ASSET_CACHE)
    bucket.put = async () => {
      throw new Error('quota exceeded')
    }
    const worker = createWorker({ storage })
    const { response } = await worker.dispatchFetch(get('/app.js?rev=r1'))
    expect(response!.status).toBe(200)
    expect(await response!.text()).toBe(`network:${ORIGIN}/app.js?rev=r1`)
    expect(bucket.size).toBe(0)
  })

  it('accepts only same-origin GETs with a valid rev or hashed /assets filename outside excluded paths', async () => {
    const worker = createWorker()
    const allowed = [
      '/app.js?rev=a',
      `/app.js?rev=${'a'.repeat(64)}`,
      '/app.js?rev=A_b-9',
      '/plugins/??one/client.js&rev=r1',
      '/plugins/??one/client.js,two/client.js&rev=batch',
      '/plugins/@deepseek-ai/dsh-web-app/assets/icon-0123456789ab.png',
      '/assets/index-BX2k3_a9.js',
      '/assets/app.3f9a2c1b.js',
      '/assets/chunks/vendor-1a2b3c4d.js',
      '/assets/app-abcdef.js',
    ]
    for (const path of allowed) {
      const before = worker.calls.length
      const result = await worker.dispatchFetch(get(path))
      expect(result.intercepted, path).toBe(true)
      expect(result.response!.status, path).toBe(200)
      expect(worker.calls.length, path).toBe(before + 1)
    }

    const rejected = [
      '/',
      '/?rev=r1',
      '/index.html',
      '/index.html?rev=r1',
      '/nested/index.html?rev=r1',
      '/api',
      '/api?rev=r1',
      '/pair?rev=r1',
      '/sessions?rev=r1',
      '/api/models?rev=r1',
      '/rc',
      '/rc/boot.js',
      '/rc/boot.js?rev=r1',
      '/rc/boot.js?v=short',
      '/rc/boot.js?v=bad%20ver',
      '/rc%2Fboot.js?v=123456789012',
      '/rc/pwa-sw.js?rev=r1',
      '/.well-known/acme/challenge?rev=r1',
      '/v1',
      '/v1/models?rev=r1',
      '/app.js',
      '/plugins/??one/client.js',
      '/app.js?rev=',
      '/app.js?rev=bad%20rev',
      '/app.js?rev=a.b',
      '/app.js?rev=a%2Fb',
      `/app.js?rev=${'a'.repeat(65)}`,
      '/assets/app.js',
      '/assets/app.js?rev=bad%20rev',
      '/assets/logo.png',
      '/assets/a-abc123.txt',
      '/assets/app-abc123.js.map',
      '/assets/foo%2F..%2Fapi%2Fsecret?rev=r1',
      '/assets/foo%5C..%5Capi%5Csecret?rev=r1',
      '/%2Fapi/secret?rev=r1',
      '/assets/%E0%A4%A?rev=r1',
    ]
    const before = worker.calls.length
    for (const path of rejected) {
      const result = await worker.dispatchFetch(get(path))
      expect(result.intercepted, path).toBe(false)
    }
    expect(worker.calls.length).toBe(before)

    const crossOrigin = await worker.dispatchFetch(new Request(`https://other.example/app.js?rev=r1`))
    expect(crossOrigin.intercepted).toBe(false)
    const post = await worker.dispatchFetch(get('/app.js?rev=r1', { method: 'POST' }))
    expect(post.intercepted).toBe(false)
    expect(worker.calls.length).toBe(before)
    const urls = worker.storage.buckets.get(ASSET_CACHE)?.urls() ?? []
    for (const path of rejected) expect(urls).not.toContain(ORIGIN + path)
  })

  it.each([false, true])('retains the last stored revision of each plugin batch (concurrent: %s)', async (parallel) => {
    const worker = createWorker()
    const bucket = await worker.storage.open(ASSET_CACHE)
    const scans = vi.spyOn(bucket, 'keys')
    const slots = [
      '/other.js?',
      '/plugins/??@deepseek-ai/dsh-client-modules/client.js&',
      '/plugins/??a/client.js,b/client.js&',
      '/plugins/??c/client.js&',
    ]
    const expected = new Map<string, string>()
    const load = async (path: string) => {
      const result = await worker.dispatchFetch(get(path))
      expect(await result.response!.text()).toBe(`network:${ORIGIN}${path}`)
    }
    const writes = [0, 1, 2, 3, 2, 0, 2].map((slot, i) => {
      const prefix = slots[slot]!
      const path = `${prefix}rev=r${i}`
      expected.set(prefix, path)
      return path
    })
    if (parallel) await Promise.all(writes.map(load))
    else for (const path of writes) await load(path)
    expect(bucket.urls().sort()).toEqual([...expected.values()].map((path) => ORIGIN + path).sort())
    if (parallel) expect(scans.mock.calls.length).toBeLessThan(writes.length)
    await Promise.all([...expected.values()].map(load))
    expect(worker.calls).toHaveLength(writes.length)
  })

  it('caches versioned /rc/boot.js?v= only when immutable and evicts older boot versions', async () => {
    const worker = createWorker({
      fetchImpl: async (request) => {
        const url = new URL(request.url)
        const v = url.searchParams.get('v')
        if (v === 'stale12345678') {
          return new Response('boot-stale', {
            status: 200,
            headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'private, no-cache' },
          })
        }
        return new Response(`boot:${v}`, {
          status: 200,
          headers: {
            'content-type': 'text/javascript; charset=utf-8',
            'cache-control': 'private, max-age=31536000, immutable',
          },
        })
      },
    })
    const stale = await worker.dispatchFetch(get('/rc/boot.js?v=stale12345678'))
    expect(stale.intercepted).toBe(true)
    expect(await stale.response!.text()).toBe('boot-stale')
    expect(worker.storage.buckets.get(ASSET_CACHE)?.size ?? 0).toBe(0)

    const v1 = await worker.dispatchFetch(get('/rc/boot.js?v=versionOne1234'))
    expect(await v1.response!.text()).toBe('boot:versionOne1234')
    const callsAfterV1 = worker.calls.length
    const hit = await worker.dispatchFetch(get('/rc/boot.js?v=versionOne1234'))
    expect(await hit.response!.text()).toBe('boot:versionOne1234')
    expect(worker.calls.length).toBe(callsAfterV1)

    const v2 = await worker.dispatchFetch(get('/rc/boot.js?v=versionTwo5678'))
    expect(await v2.response!.text()).toBe('boot:versionTwo5678')
    expect(worker.storage.buckets.get(ASSET_CACHE)!.urls()).toEqual([`${ORIGIN}/rc/boot.js?v=versionTwo5678`])
  })

  it('clears all dsh-rc-assets caches via message event and rc_clear_cache navigation query', async () => {
    const storage = new MemoryCacheStorage()
    const bucket = await storage.open(ASSET_CACHE)
    await bucket.put(get('/assets/index-BX2k3_a9.js'), new Response('cached', { status: 200 }))
    const unrelated = await storage.open('unrelated-cache')
    await unrelated.put(get('/keep.txt'), new Response('keep', { status: 200 }))
    const worker = createWorker({ storage })

    const posted: unknown[] = []
    const pending: Promise<unknown>[] = []
    worker.listeners.get('message')!({
      data: { type: 'dsh-clear-asset-cache' },
      ports: [{ postMessage: (msg: unknown) => posted.push(msg) }],
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    })
    await Promise.all(pending)
    expect(posted).toEqual([{ ok: true, cleared: 1 }])
    expect(await storage.has(ASSET_CACHE)).toBe(false)
    expect(await storage.has('unrelated-cache')).toBe(true)

    // Re-populate and verify navigation with ?rc_clear_cache=1 wipes asset caches before forwarding.
    const refilled = await storage.open(ASSET_CACHE)
    await refilled.put(get('/plugins/??a/client.js&rev=r1'), new Response('old', { status: 200 }))
    const nav = await worker.dispatchFetch(get('/?rc_clear_cache=1'))
    expect(nav.intercepted).toBe(true)
    expect(nav.response!.status).toBe(200)
    expect(await storage.has(ASSET_CACHE)).toBe(false)
    expect(await storage.has('unrelated-cache')).toBe(true)

    // Deep-path navigation with ?rc_clear_cache=1 also clears asset caches (P2-12).
    const deepRefilled = await storage.open(ASSET_CACHE)
    await deepRefilled.put(get('/assets/index-BX2k3_a9.js'), new Response('stale', { status: 200 }))
    const deepNav = await worker.dispatchFetch(
      { url: `${ORIGIN}/chat/session-42?rc_clear_cache=1`, method: 'GET', mode: 'navigate' },
      { preloadResponse: Promise.resolve(new Response('<html>chat</html>', { status: 200 })) },
    )
    expect(deepNav.intercepted).toBe(true)
    expect(await deepNav.response!.text()).toBe('<html>chat</html>')
    expect(await storage.has(ASSET_CACHE)).toBe(false)
    expect(await storage.has('unrelated-cache')).toBe(true)

    // Non-navigation API fetch with rc_clear_cache query does not wipe asset caches.
    const apiRefilled = await storage.open(ASSET_CACHE)
    await apiRefilled.put(get('/assets/index-BX2k3_a9.js'), new Response('keep-asset', { status: 200 }))
    const apiReq = await worker.dispatchFetch(get('/api/state?rc_clear_cache=1'))
    expect(apiReq.intercepted).toBe(false)
    expect(await storage.has(ASSET_CACHE)).toBe(true)
  })

  it('enables navigation preload on activate and consumes preloadResponse on document navigations', async () => {
    const enable = vi.fn(async () => {})
    const storage = new MemoryCacheStorage()
    const worker = createWorker({ storage, navigationPreload: { enable } })
    await worker.activate()
    expect(enable).toHaveBeenCalledOnce()
    expect(worker.claimed()).toBe(1)

    // Failing navigationPreload.enable() must never break activation or clients.claim().
    const failing = createWorker({
      navigationPreload: {
        enable: async () => {
          throw new Error('unsupported')
        },
      },
    })
    await failing.activate()
    expect(failing.claimed()).toBe(1)

    // Standard document navigation reuses preloadResponse without issuing a duplicate fetch().
    const preloaded = new Response('<html>preloaded</html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
    const nav = await worker.dispatchFetch(
      { url: `${ORIGIN}/`, method: 'GET', mode: 'navigate' },
      { preloadResponse: Promise.resolve(preloaded) },
    )
    expect(nav.intercepted).toBe(true)
    expect(await nav.response!.text()).toBe('<html>preloaded</html>')
    expect(worker.calls).toHaveLength(0)

    // When preloadResponse resolves undefined, fall back cleanly to fetch().
    const fallback = await worker.dispatchFetch(
      { url: `${ORIGIN}/`, method: 'GET', mode: 'navigate' },
      { preloadResponse: Promise.resolve(undefined) },
    )
    expect(fallback.intercepted).toBe(true)
    expect(worker.calls).toEqual([`${ORIGIN}/`])

    // `/?rc_clear_cache=1` clears dsh-rc-assets* first, then consumes preloadResponse.
    const bucket = await storage.open(ASSET_CACHE)
    await bucket.put(get('/assets/index-BX2k3_a9.js'), new Response('stale', { status: 200 }))
    const clearNav = await worker.dispatchFetch(
      { url: `${ORIGIN}/?rc_clear_cache=1`, method: 'GET', mode: 'navigate' },
      { preloadResponse: Promise.resolve(new Response('<html>fresh</html>', { status: 200 })) },
    )
    expect(clearNav.intercepted).toBe(true)
    expect(await clearNav.response!.text()).toBe('<html>fresh</html>')
    expect(await storage.has(ASSET_CACHE)).toBe(false)
    expect(worker.calls).toHaveLength(1)

    // Rejected preloadResponse or Gecko network-error Response must fall back to fetch().
    const rejectedNav = await worker.dispatchFetch(
      { url: `${ORIGIN}/`, method: 'GET', mode: 'navigate' },
      { preloadResponse: Promise.reject(new TypeError('preload aborted')) },
    )
    expect(rejectedNav.intercepted).toBe(true)
    expect(await rejectedNav.response!.text()).toBe(`network:${ORIGIN}/`)
    expect(worker.calls).toHaveLength(2)

    const errorTypeNav = await worker.dispatchFetch(
      { url: `${ORIGIN}/`, method: 'GET', mode: 'navigate' },
      { preloadResponse: Promise.resolve({ type: 'error', status: 0 } as unknown as Response) },
    )
    expect(errorTypeNav.intercepted).toBe(true)
    expect(await errorTypeNav.response!.text()).toBe(`network:${ORIGIN}/`)
    expect(worker.calls).toHaveLength(3)

    // Rejected preload on `/?rc_clear_cache=1` still clears asset caches and falls back to fetch().
    const refilled = await storage.open(ASSET_CACHE)
    await refilled.put(get('/assets/index-BX2k3_a9.js'), new Response('stale2', { status: 200 }))
    const clearRejected = await worker.dispatchFetch(
      { url: `${ORIGIN}/?rc_clear_cache=1`, method: 'GET', mode: 'navigate' },
      { preloadResponse: Promise.reject(new TypeError('preload timeout')) },
    )
    expect(clearRejected.intercepted).toBe(true)
    expect(await clearRejected.response!.text()).toBe(`network:${ORIGIN}/?rc_clear_cache=1`)
    expect(await storage.has(ASSET_CACHE)).toBe(false)
    expect(worker.calls).toHaveLength(4)

    // Rejected preload on workspace-preview fallback also falls back to fetch().
    const previewPath = `/rc/workspace-preview/${'b'.repeat(43)}/index.html`
    const previewRejected = await worker.dispatchFetch(
      { url: `${ORIGIN}${previewPath}`, method: 'GET', mode: 'navigate' },
      { preloadResponse: Promise.reject(new TypeError('preview preload failed')) },
    )
    expect(previewRejected.intercepted).toBe(true)
    expect(await previewRejected.response!.text()).toBe(`network:${ORIGIN}${previewPath}`)
    expect(worker.calls).toHaveLength(5)
  })

  it('skips no-store, non-200, and does not evict an older rev when the new one is not stored', async () => {
    const worker = createWorker({
      fetchImpl: async (request) => {
        const url = new URL(request.url)
        if (url.pathname === '/nostore.js')
          return new Response('secret', { status: 200, headers: { 'cache-control': 'private, no-store, max-age=0' } })
        if (url.pathname === '/upper.js')
          return new Response('secret', { status: 200, headers: { 'cache-control': 'NO-STORE' } })
        if (url.pathname === '/missing.js') return new Response('missing', { status: 404 })
        if (url.pathname === '/partial.js') return new Response('part', { status: 206 })
        if (url.pathname === '/error.js') return new Response('boom', { status: 500 })
        if (url.pathname === '/keep.js' && url.searchParams.get('rev') === 'r2')
          return new Response('secret-v2', { status: 200, headers: { 'cache-control': 'no-store' } })
        return new Response(`ok:${url.search}`, { status: 200 })
      },
    })
    for (const path of [
      '/nostore.js?rev=r1',
      '/upper.js?rev=r1',
      '/missing.js?rev=r1',
      '/partial.js?rev=r1',
      '/error.js?rev=r1',
    ]) {
      const before = worker.calls.length
      const first = await worker.dispatchFetch(get(path))
      const second = await worker.dispatchFetch(get(path))
      expect(first.intercepted && second.intercepted, path).toBe(true)
      expect(worker.calls.length, path).toBe(before + 2)
    }
    expect(worker.storage.buckets.get(ASSET_CACHE)?.size ?? 0).toBe(0)

    const cached = await worker.dispatchFetch(get('/keep.js?rev=r1'))
    expect(await cached.response!.text()).toBe('ok:?rev=r1')
    const rejected = await worker.dispatchFetch(get('/keep.js?rev=r2'))
    expect(await rejected.response!.text()).toBe('secret-v2')
    const bucket = worker.storage.buckets.get(ASSET_CACHE)!
    expect(bucket.urls()).toEqual([`${ORIGIN}/keep.js?rev=r1`])
    const callsBefore = worker.calls.length
    const hit = await worker.dispatchFetch(get('/keep.js?rev=r1'))
    expect(await hit.response!.text()).toBe('ok:?rev=r1')
    expect(worker.calls.length).toBe(callsBefore)
  })

  it('keeps at most 400 entries with FIFO eviction', async () => {
    const worker = createWorker({
      fetchImpl: async (request) => new Response(`asset:${new URL(request.url).pathname}`, { status: 200 }),
    })
    for (let i = 1; i <= 405; i++) {
      const result = await worker.dispatchFetch(get(`/asset-${i}.js?rev=r${i}`))
      expect(await result.response!.text()).toBe(`asset:/asset-${i}.js`)
    }
    const bucket = worker.storage.buckets.get(ASSET_CACHE)!
    expect(bucket.size).toBe(400)
    const urls = bucket.urls()
    expect(urls).toHaveLength(400)
    expect(urls[0]).toBe(`${ORIGIN}/asset-6.js?rev=r6`)
    expect(urls[399]).toBe(`${ORIGIN}/asset-405.js?rev=r405`)
    for (let i = 1; i <= 5; i++) expect(urls).not.toContain(`${ORIGIN}/asset-${i}.js?rev=r${i}`)
  })

  it('activate deletes old asset cache buckets but keeps the current and unrelated caches', async () => {
    const storage = new MemoryCacheStorage()
    const current = await storage.open(ASSET_CACHE)
    await current.put(get('/assets/index-BX2k3_a9.js'), new Response('current', { status: 200 }))
    for (const name of ['dsh-rc-assets-v0', 'dsh-rc-assets-legacy', 'other-app-cache']) {
      const bucket = await storage.open(name)
      await bucket.put(get('/assets/index-old.js'), new Response(name, { status: 200 }))
    }
    const worker = createWorker({ storage })
    await worker.activate()
    expect((await storage.keys()).sort()).toEqual(['dsh-rc-assets-v1', 'other-app-cache'])
    expect(storage.buckets.get(ASSET_CACHE)!.urls()).toEqual([`${ORIGIN}/assets/index-BX2k3_a9.js`])
    expect(worker.claimed()).toBe(1)
  })

  it('keeps the workspace-preview branch ahead of asset caching', async () => {
    const worker = createWorker()
    const path = `/rc/workspace-preview/${'a'.repeat(43)}/index.html?rev=r1`
    const first = await worker.dispatchFetch(get(path))
    expect(first.intercepted).toBe(true)
    expect(first.response!.status).toBe(200)
    expect(worker.calls).toEqual([`${ORIGIN}${path}`])
    expect(worker.storage.buckets.get(ASSET_CACHE)).toBeUndefined()
    await worker.dispatchFetch(get(path))
    expect(worker.calls).toHaveLength(2)
  })
  const nav = (path: string) => ({ url: ORIGIN + path, method: 'GET', mode: 'navigate' })
  const shell = (boot: string, rev: string) =>
    `<!doctype html><html><head><script src="/rc/boot.js?v=${boot}"></script><script src="/plugins/?rev=${rev}"></script></head></html>`
  const shellResponse = (html: string) => new Response(html, { status: 200, headers: { 'x-dsh-shell': '1' } })

  it('caches only x-dsh-shell: 1 root shells and serves the cached shell immediately during silent SWR', async () => {
    const storage = new MemoryCacheStorage()
    let html = shell('bootVersionOne1234', 'rev1')
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let gated = false
    let withHeader = false
    const worker = createWorker({
      storage,
      clients: [{ id: 'page-1' }],
      fetchImpl: async () => {
        if (gated) await gate
        return withHeader ? shellResponse(html) : new Response(html, { status: 200 })
      },
    })
    const plain = await worker.dispatchFetch(nav('/'))
    expect(plain.response!.status).toBe(200)
    expect((await storage.open(SHELL_CACHE)).urls()).toEqual([])

    withHeader = true
    const first = await worker.dispatchFetch(nav('/'))
    expect(await first.response!.text()).toBe(shell('bootVersionOne1234', 'rev1'))
    expect((await storage.open(SHELL_CACHE)).urls()).toEqual([ORIGIN + '/'])
    expect(worker.posted).toEqual([{ type: 'dsh-shell-cached' }])

    html = shell('bootVersionTwo5678', 'rev2')
    gated = true
    const second = await worker.dispatchFetch(nav('/'), { awaitPending: false })
    expect(await second.response!.text()).toBe(shell('bootVersionOne1234', 'rev1'))
    expect(worker.calls).toHaveLength(3)
    expect(worker.posted).toEqual([{ type: 'dsh-shell-cached' }])
    release()
    await Promise.all(second.pending ?? [])
    expect(worker.posted).toEqual([
      { type: 'dsh-shell-cached' },
      { type: 'dsh-shell-cached' },
      { type: 'dsh-shell-updated' },
    ])
    expect(await (await storage.open(SHELL_CACHE)).match(ORIGIN + '/').then((r) => r!.text())).toBe(html)
  })

  it('seeds SHELL_CACHE on visit #1 even when only-if-cached misses against no-cache, and posts dsh-shell-cached', async () => {
    const storage = new MemoryCacheStorage()
    const html = shell('bootFirstVisit1234', 'rev1')
    const initModes: Array<string | undefined> = []
    const worker = createWorker({
      storage,
      clients: [{ id: 'page-1', url: ORIGIN + '/?rc=lan' } as any],
      fetchImpl: async (_req, init) => {
        initModes.push(init?.cache)
        if (init?.cache === 'only-if-cached') throw new TypeError('only-if-cached miss')
        return shellResponse(html)
      },
    })
    await worker.activate()
    expect(initModes).toEqual(['only-if-cached', 'no-cache'])
    expect((await storage.open(SHELL_CACHE)).urls()).toEqual([ORIGIN + '/'])
    expect(worker.posted).toEqual([{ type: 'dsh-shell-cached' }])
  })

  it('serves cached shell immediately when offline and never wipes caches on network failure', async () => {
    const storage = new MemoryCacheStorage()
    const html = shell('bootOffline123456', 'rev1')
    await (await storage.open(SHELL_CACHE)).put(ORIGIN + '/', shellResponse(html))
    await (await storage.open(ASSET_CACHE)).put(
      ORIGIN + '/assets/index-BX2k3_a9.js',
      new Response('js', { status: 200 }),
    )
    const worker = createWorker({
      storage,
      clients: [{ id: 'page-1' }],
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch (offline)')
      },
    })
    const offline = await worker.dispatchFetch(nav('/'))
    expect(offline.response!.status).toBe(200)
    expect(await offline.response!.text()).toBe(html)
    expect(await storage.has(SHELL_CACHE)).toBe(true)
    expect(await storage.has(ASSET_CACHE)).toBe(true)
    expect(worker.posted).toEqual([])
  })

  it('reuses navigation preload for a warm shell and notices changed assets with the same boot version', async () => {
    const storage = new MemoryCacheStorage()
    const cache = await storage.open(SHELL_CACHE)
    const old = shell('bootVersionOne1234', 'rev1')
    await cache.put(ORIGIN + '/', shellResponse(old))
    const updated = old.replace('/plugins/', '/updated/')
    const worker = createWorker({ storage, clients: [{ id: 'page-1' }] })
    const warm = await worker.dispatchFetch(nav('/'), { preloadResponse: Promise.resolve(shellResponse(updated)) })
    expect(await warm.response!.text()).toBe(old)
    expect(worker.calls).toEqual([])
    expect(await (await cache.match(ORIGIN + '/'))!.text()).toBe(updated)
    expect(worker.posted).toEqual([{ type: 'dsh-shell-cached' }, { type: 'dsh-shell-updated' }])
  })

  it.each([true, false])('clears denied caches and distinguishes explicit revocation (%s)', async (revoked) => {
    const storage = new MemoryCacheStorage()
    const shellCache = await storage.open(SHELL_CACHE)
    await shellCache.put(ORIGIN + '/', shellResponse(shell('bootVersionOne1234', 'rev1')))
    const assetCache = await storage.open(ASSET_CACHE)
    await assetCache.put(ORIGIN + '/plugins/??a/client.js&rev=r1', new Response('old', { status: 200 }))
    const worker = createWorker({
      storage,
      clients: [{ id: 'page-1' }],
      fetchImpl: async () =>
        new Response('forbidden', { status: 403, headers: revoked ? { 'x-dsh-access': 'revoked' } : {} }),
    })
    const result = await worker.dispatchFetch(nav('/'))
    expect(result.response!.status).toBe(200)
    expect(await storage.has(SHELL_CACHE)).toBe(false)
    expect(await storage.has(ASSET_CACHE)).toBe(false)
    expect(worker.posted).toEqual([{ type: revoked ? 'dsh-shell-revoked' : 'dsh-check-access' }])
  })

  it('clears shell and asset caches via dsh-clear-asset-cache message and navigation query', async () => {
    const storage = new MemoryCacheStorage()
    const seed = async () => {
      const shellCache = await storage.open(SHELL_CACHE)
      await shellCache.put(ORIGIN + '/', shellResponse(shell('bootVersionOne1234', 'rev1')))
      const assetCache = await storage.open(ASSET_CACHE)
      await assetCache.put(ORIGIN + '/plugins/??a/client.js&rev=r1', new Response('old', { status: 200 }))
    }
    await seed()
    const worker = createWorker({ storage })
    const posted: unknown[] = []
    const pending: Promise<unknown>[] = []
    worker.listeners.get('message')!({
      data: { type: 'dsh-clear-asset-cache' },
      ports: [{ postMessage: (msg: unknown) => posted.push(msg) }],
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    })
    await Promise.all(pending)
    expect(posted).toEqual([{ ok: true, cleared: 2 }])
    expect(await storage.has(SHELL_CACHE)).toBe(false)
    expect(await storage.has(ASSET_CACHE)).toBe(false)
    await seed()
    const cleared = await worker.dispatchFetch(nav('/?dsh-clear-asset-cache=1'))
    expect(cleared.response!.status).toBe(200)
    expect(await storage.has(SHELL_CACHE)).toBe(false)
    expect(await storage.has(ASSET_CACHE)).toBe(false)
  })

  it('races uncached /plugins/ assets against WebRTC direct and falls back to the network', async () => {
    const immutable = { 'cache-control': 'public, max-age=31536000, immutable' }
    let aborted = false
    const racing = createWorker({
      clients: [{ id: 'page-1' }],
      directAsset: (url) => ({
        status: 200,
        headers: url.includes('/rc/boot.js') ? { 'cache-control': 'private, no-cache' } : immutable,
        body: 'direct-body',
      }),
      fetchImpl: async (_request, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              aborted = true
              reject(new DOMException('aborted', 'AbortError'))
            },
            { once: true },
          )
        }),
    })
    const path = '/plugins/??a/client.js&rev=r2'
    const winner = await racing.dispatchFetch(get(path))
    expect(await winner.response!.text()).toBe('direct-body')
    expect(aborted).toBe(true)
    expect(racing.storage.buckets.get(ASSET_CACHE)!.urls()).toEqual([ORIGIN + path])
    // boot.js still requires immutable even when the direct line wins.
    const boot = await racing.dispatchFetch(get('/rc/boot.js?v=versionOne1234'))
    expect(await boot.response!.text()).toBe('direct-body')
    expect(racing.storage.buckets.get(ASSET_CACHE)!.urls()).toEqual([ORIGIN + path])

    const fallback = createWorker({
      clients: [{ id: 'page-1' }],
      directAsset: () => null,
    })
    const network = await fallback.dispatchFetch(get(path))
    expect(await network.response!.text()).toBe(`network:${ORIGIN}${path}`)
    expect(fallback.storage.buckets.get(ASSET_CACHE)!.urls()).toEqual([ORIGIN + path])
  })

  it('coalesces concurrent asset misses without Response.clone() bodyUsed races when callers consume immediately', async () => {
    const gate = Promise.withResolvers<Response>()
    const worker = createWorker({
      fetchImpl: () => gate.promise,
    })
    const path = '/plugins/??shared/client.js&rev=r9'
    const first = worker.dispatchFetch(get(path)).then((res) => res.response!.text())
    const second = worker.dispatchFetch(get(path)).then((res) => res.response!.text())
    const third = worker.dispatchFetch(get(path)).then((res) => res.response!.text())
    await new Promise((resolve) => setTimeout(resolve, 0))
    gate.resolve(new Response('coalesced-body', { status: 200 }))
    expect(await Promise.all([first, second, third])).toEqual(['coalesced-body', 'coalesced-body', 'coalesced-body'])
    expect(worker.calls).toHaveLength(1)
  })
})

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

async function proxyFixture() {
  const folder = mkdtempSync(join(tmpdir(), 'dsh-rc-pwa-cache-'))
  cleanup.push(() => rmSync(folder, { recursive: true, force: true }))
  let gateway: Gateway
  let upstreamCalls = 0
  const upstream = createServer((req, res) => {
    upstreamCalls++
    const url = new URL(req.url ?? '/', 'http://upstream.invalid')
    if (url.pathname === '/assets/index-BX2k3_a9.js' || url.pathname === '/plugins/app.js') {
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'public, max-age=31536000, immutable',
        etag: '"asset-etag"',
      })
      res.end(url.pathname.startsWith('/assets/') ? 'export const asset = 1' : 'export const plugin = 1')
      return
    }
    if (url.pathname === '/assets/plain-abc12345.js' || url.pathname === '/plugins/plain.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', etag: '"plain-etag"' })
      res.end('export const plain = 1')
      return
    }
    if (url.pathname === '/api/state') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end('{"ok":true}')
      return
    }
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'set-cookie': 'host-secret=should-never-reach-client',
    })
    res.end('{"dynamic":true}')
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  cleanup.push(async () => {
    upstream.closeAllConnections()
    await new Promise<void>((resolve) => upstream.close(() => resolve()))
  })
  const pairing = new PairingService({ file: join(folder, 'devices.json'), onRevoke: (id) => gateway.revoke(id) })
  gateway = new Gateway({
    pairing,
    upstreamOrigin: loopbackOrigin((upstream.address() as { port: number }).port),
    upstreamCookie: () => 'host-private=secret',
    manage: async () => ({}),
    index: async () => '<!doctype html><html><body></body></html>',
    boot: () => '',
  })
  await gateway.listen('127.0.0.1')
  cleanup.push(() => gateway.close())
  const claim = pairing.request(pairing.issue().token, 'Test phone')
  pairing.approve(claim.id)
  const credential = pairing.claim(claim.id, claim.key).credential!
  const base = `http://127.0.0.1:${gateway.port}`
  return { base, cookie: `dsh_rc=${credential}`, upstreamCalls: () => upstreamCalls }
}

describe('gateway proxy versioned asset passthrough', () => {
  it('passes host cache headers through for rev/hash assets and never invents no-store', async () => {
    const f = await proxyFixture()
    const getProxied = (path: string, headers: Record<string, string> = {}) =>
      fetch(`${f.base}${path}`, { headers: { cookie: f.cookie, 'accept-encoding': 'identity', ...headers } })

    for (const path of ['/assets/index-BX2k3_a9.js', '/plugins/app.js?rev=r1', '/assets/index-BX2k3_a9.js?rev=r1']) {
      const response = await getProxied(path)
      expect(response.status, path).toBe(200)
      expect(response.headers.get('cache-control'), path).toBe('public, max-age=31536000, immutable')
      expect(response.headers.get('etag'), path).toBe('"asset-etag"')
      expect(response.headers.get('content-type'), path).toContain('text/javascript')
      expect(await response.text(), path).toContain('export const')
    }

    // The gzip leg also keeps the host cache headers untouched.
    const gzipped = await getProxied('/plugins/app.js?rev=r2', { 'accept-encoding': 'gzip' })
    expect(gzipped.status).toBe(200)
    expect(gzipped.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(gzipped.headers.get('etag')).toBe('"asset-etag"')
    expect(await gzipped.text()).toContain('export const plugin = 1')

    for (const path of ['/assets/plain-abc12345.js', '/plugins/plain.js?rev=r1']) {
      const response = await getProxied(path)
      expect(response.status, path).toBe(200)
      expect(response.headers.get('cache-control'), path).toBe('public, max-age=31536000, immutable')
      expect(response.headers.get('etag'), path).toBe('"plain-etag"')
      expect(await response.text(), path).toContain('export const plain = 1')
    }

    const state = await getProxied('/api/state')
    expect(state.status).toBe(200)
    expect(state.headers.get('cache-control')).toBe('no-store')
    expect(await state.json()).toEqual({ ok: true })

    const dynamic = await getProxied('/api/dynamic')
    expect(dynamic.status).toBe(200)
    expect(dynamic.headers.has('cache-control')).toBe(false)
    expect(dynamic.headers.get('set-cookie')).not.toContain('host-secret')
    expect(await dynamic.json()).toEqual({ dynamic: true })
  })

  it('keeps existing admission, same-origin, and header-stripping protections for static paths', async () => {
    const f = await proxyFixture()
    const before = f.upstreamCalls()
    const unpaired = await fetch(`${f.base}/assets/index-BX2k3_a9.js`)
    expect(unpaired.status).toBe(403)
    expect(await unpaired.json()).toMatchObject({ code: 'unpaired' })
    const crossSite = await fetch(`${f.base}/plugins/app.js?rev=r1`, {
      headers: { cookie: f.cookie, origin: 'https://evil.example' },
    })
    expect(crossSite.status).toBe(403)
    expect(f.upstreamCalls()).toBe(before)
    const proxied = await fetch(`${f.base}/plugins/app.js?rev=r1`, {
      headers: { cookie: f.cookie, 'accept-encoding': 'identity' },
    })
    expect(proxied.status).toBe(200)
    expect(proxied.headers.get('set-cookie')).toBeNull()
    expect(f.upstreamCalls()).toBe(before + 1)
  })
})
