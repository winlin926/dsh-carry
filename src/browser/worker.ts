export default function installWorker(
  self: ServiceWorkerGlobalScope,
  ASSET_CACHE: string,
  ASSET_CACHE_PREFIX: string,
  CACHE_CLEAR_QUERY: string,
  ASSET_REV: RegExp,
  BOOT_VERSION: RegExp,
  versionedAsset: (url: URL, rev: RegExp, boot: RegExp) => boolean,
  SHELL_CACHE: string,
  notificationIcons: { icon: string; badge: string },
) {
  const ASSET_CACHE_LIMIT = 400
  const store = self.caches
  function assetRev(url: URL) {
    const rev = url.searchParams.get('rev')
    return rev && ASSET_REV.test(rev) ? rev : null
  }
  function bootVer(url: URL) {
    if (url.pathname !== '/rc/boot.js') return null
    const v = url.searchParams.get('v')
    return v && BOOT_VERSION.test(v) ? v : null
  }
  const isCacheableAsset = (url: URL) => versionedAsset(url, ASSET_REV, BOOT_VERSION)
  const loading = new Map<string, { pending: Promise<Response>; waiters: number }>()
  function reusable(response: Response, url: URL) {
    const control = response.headers.get('cache-control') ?? ''
    return (
      response.status === 200 &&
      !response.redirected &&
      !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(control) &&
      (!bootVer(url) || /(?:^|,)\s*immutable\s*(?:,|$)/i.test(control))
    )
  }
  async function notifyClients(
    type: 'dsh-shell-revoked' | 'dsh-shell-updated' | 'dsh-check-access' | 'dsh-shell-cached',
  ) {
    for (const page of await self.clients.matchAll({ type: 'window' })) page.postMessage({ type })
  }
  async function applyShellResponse(response: Response, fromRevalidation = false) {
    if (response.status === 401 || response.status === 403) {
      try {
        await clearAssetCaches()
      } catch {}
      if (!fromRevalidation) return
      await notifyClients(response.headers.get('x-dsh-access') === 'revoked' ? 'dsh-shell-revoked' : 'dsh-check-access')
      return
    }
    if (response.status !== 200 || response.headers.get('x-dsh-shell') !== '1') return
    const cache = await store.open(SHELL_CACHE)
    const key = self.location.origin + '/'
    const previous = await cache.match(key, { ignoreVary: true })
    let refresh = false
    if (previous) {
      try {
        const etag = response.headers.get('etag')
        if (etag?.startsWith('W/"shell-') && previous.headers.get('etag') === etag) return
        const before = await previous.text()
        const after = await response.clone().text()
        if (before === after) return
        // Nonces and other per-request metadata must never cause a reload loop.
        const assets = (html: string) =>
          [...html.matchAll(/(?:src|href)=["']([^"']+)["']|[?&]rev=([A-Za-z0-9_-]+)/gi)]
            .map((match) => match[0])
            .join('\n')
        refresh = assets(before) !== assets(after)
      } catch {
        // Keep the newest valid shell for the next launch.
      }
    }
    await cache.put(key, response)
    await notifyClients('dsh-shell-cached')
    if (refresh) await notifyClients('dsh-shell-updated')
  }
  type PageResponse = (ResponseInit & { body: BodyInit | null }) | null
  async function requestFromPage(
    page: Client,
    type: 'dsh-direct-asset' | 'dsh-preview',
    url: URL,
    signal?: AbortSignal,
  ) {
    const result = await new Promise<PageResponse>((resolve) => {
      const pipe = new MessageChannel()
      const finish = (value: PageResponse) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        pipe.port1.close()
        resolve(value)
      }
      const cancel = () => finish(null)
      const timer = setTimeout(cancel, type === 'dsh-preview' ? 2000 : 6000)
      signal?.addEventListener('abort', cancel)
      pipe.port1.onmessage = ({ data }) => finish(data)
      page.postMessage({ type, url: url.href }, [pipe.port2])
    })
    return result && new Response(result.body, result)
  }
  async function requestDirectAsset(event: FetchEvent, url: URL, signal: AbortSignal) {
    const owner = event.clientId && (await self.clients.get(event.clientId))
    const page = owner || (await self.clients.matchAll({ type: 'window' }))[0]
    return page && !signal.aborted ? requestFromPage(page, 'dsh-direct-asset', url, signal) : null
  }
  async function raceAssetFetch(event: FetchEvent, request: Request, url: URL): Promise<Response> {
    const netAbort = new AbortController()
    const directAbort = new AbortController()
    const network = fetch(request, { signal: netAbort.signal })
    const direct = requestDirectAsset(event, url, directAbort.signal)
    const candidate = async (pending: Promise<Response | null>, other: AbortController) => {
      const response = await pending
      if (response?.status !== 200) throw new Error('Asset unavailable')
      return { response, other }
    }
    try {
      const { response, other } = await Promise.any([candidate(network, directAbort), candidate(direct, netAbort)])
      other.abort()
      return response
    } catch {
      return network
    }
  }
  async function navigationResponse(event: FetchEvent) {
    const preloaded = await event.preloadResponse?.catch(() => undefined)
    return preloaded && preloaded.type !== 'error' ? preloaded : fetch(event.request)
  }
  async function clearAssetCaches(keepCurrent = false) {
    const targets = (await store.keys()).filter(
      (name) => name.startsWith(ASSET_CACHE_PREFIX) && (!keepCurrent || (name !== ASSET_CACHE && name !== SHELL_CACHE)),
    )
    await Promise.all(targets.map((name) => store.delete(name)))
    return targets.length
  }
  let cleanup = Promise.resolve()
  let queued = false
  function maintainAssetCache(cache: Cache) {
    if (queued) return cleanup
    queued = true
    cleanup = cleanup
      .then(async () => {
        // Writes during this scan share one follow-up scan, never a competing eviction.
        queued = false
        const latest = new Map<string, string>()
        let retained = 0
        const keys = await cache.keys()
        for (let i = keys.length - 1; i >= 0; i--) {
          const key = keys[i]!
          const url = new URL(key.url)
          const boot = bootVer(url)
          const version = boot ?? assetRev(url)
          url.searchParams.delete('rev')
          url.hash = ''
          const slot = boot ? url.origin + url.pathname : url.href
          const newer = latest.get(slot)
          if (retained >= ASSET_CACHE_LIMIT || (newer && newer !== version)) {
            await cache.delete(key)
            continue
          }
          if (version) latest.set(slot, version)
          retained++
        }
      })
      .catch(() => {})
    return cleanup
  }
  self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()))
  self.addEventListener('activate', (event) =>
    event.waitUntil(
      (async () => {
        await clearAssetCaches(true).catch(() => {})
        await self.registration.navigationPreload?.enable().catch(() => {})
        await self.clients.claim()
        // The document that registered this worker was not intercepted. Seed its shell
        // immediately on visit #1: try HTTP cache first, then fall back to a credentialed
        // fetch because '/' uses `no-cache, must-revalidate` which misses `only-if-cached`.
        try {
          const root = `${self.location.origin}/`
          const hasRootClient = (await self.clients.matchAll({ type: 'window' })).some((page) => {
            try {
              return new URL(page.url).pathname === '/'
            } catch {
              return page.url === root
            }
          })
          const hasShell =
            hasRootClient &&
            (await store.has(SHELL_CACHE)) &&
            (await store
              .open(SHELL_CACHE)
              .then((cache) => cache.match(root, { ignoreVary: true }))
              .then(Boolean)
              .catch(() => false))
          if (hasRootClient && !hasShell) {
            let seeded: Response | undefined
            try {
              const cached = await fetch(root, { mode: 'same-origin', cache: 'only-if-cached' })
              if (cached.status === 200 && cached.headers.get('x-dsh-shell') === '1') seeded = cached
            } catch {}
            if (!seeded) {
              seeded = await fetch(root, { mode: 'same-origin', credentials: 'same-origin', cache: 'no-cache' })
            }
            await applyShellResponse(seeded)
          }
        } catch {}
      })(),
    ),
  )
  self.addEventListener('message', (event) => {
    if (event.data?.type !== 'dsh-clear-asset-cache') return
    const port = event.ports?.[0]
    const work = clearAssetCaches().then(
      (cleared) => {
        if (port) port.postMessage({ ok: true, cleared })
      },
      () => {
        if (port) port.postMessage({ ok: false, cleared: 0 })
      },
    )
    event.waitUntil(work)
  })
  self.addEventListener('fetch', (event) => {
    const request = event.request
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.origin !== self.location.origin) return
    if (/^\/rc\/workspace-preview\/[A-Za-z0-9_-]{43}\//.test(url.pathname)) {
      event.respondWith(
        (async () => {
          const owner = event.clientId && (await self.clients.get(event.clientId))
          const pages = await self.clients.matchAll({ type: 'window' })
          for (const page of new Set([
            owner,
            ...pages.filter((page) => page.visibilityState === 'visible'),
            ...pages,
          ])) {
            if (!page) continue
            const path = new URL(page.url).pathname
            if (path !== '/' && path !== '/index.html') continue
            const moved = await requestFromPage(page, 'dsh-preview', url).catch(() => null)
            if (moved) {
              if (event.preloadResponse) event.waitUntil(event.preloadResponse.catch(() => {}))
              return moved
            }
          }
          return navigationResponse(event)
        })(),
      )
      return
    }
    const isClearCacheNav =
      (url.searchParams.has(CACHE_CLEAR_QUERY) || url.searchParams.has('dsh-clear-asset-cache')) &&
      (request.mode === 'navigate' ||
        (!isCacheableAsset(url) && !/^\/(?:api|rc|v1|\.well-known)(?:\/|$)/i.test(url.pathname)))
    if (isClearCacheNav) {
      event.respondWith(
        (async () => {
          try {
            await clearAssetCaches()
          } catch {}
          return navigationResponse(event)
        })(),
      )
      return
    }
    if (request.mode === 'navigate' && url.pathname === '/') {
      event.respondWith(
        (async () => {
          const cached = await store
            .open(SHELL_CACHE)
            .then((cache) => cache.match(self.location.origin + '/', { ignoreVary: true }))
            .catch(() => undefined)
          const fresh = navigationResponse(event)
          if (cached) {
            event.waitUntil(fresh.then((response) => applyShellResponse(response, true)).catch(() => {}))
            return cached
          }
          const response = await fresh
          event.waitUntil(applyShellResponse(response.clone()).catch(() => {}))
          return response
        })(),
      )
      return
    }
    if (request.mode === 'navigate' && 'preloadResponse' in event) {
      event.respondWith(navigationResponse(event))
      return
    }
    if (!isCacheableAsset(url) || request.headers.has('range') || request.headers.has('authorization')) return
    event.respondWith(
      (async () => {
        const cache = await store.open(ASSET_CACHE).catch(() => undefined)
        const hit = await cache?.match(request, { ignoreVary: true }).catch(() => undefined)
        if (hit) return hit
        // A preload and a module import can miss concurrently. Share only immutable, same-origin reads.
        const key = request.url
        const prior = loading.get(key)
        if (prior) {
          prior.waiters++
          const shared = await prior.pending.catch(() => null)
          prior.waiters--
          if (shared && !shared.bodyUsed && reusable(shared, url)) {
            try {
              return prior.waiters === 0 ? shared : shared.clone()
            } catch {
              // Fall through to a fresh fetch if the shared stream became unusable.
            }
          }
        }
        const entry = { pending: raceAssetFetch(event, request, url), waiters: 0 }
        loading.set(key, entry)
        let response: Response
        try {
          response = await entry.pending
        } finally {
          if (loading.get(key) === entry) loading.delete(key)
        }
        const canReuse = reusable(response, url)
        if (cache && canReuse) {
          event.waitUntil(
            cache
              .put(request, response.clone())
              .then(() => maintainAssetCache(cache))
              .catch(() => {}),
          )
        }
        return canReuse && entry.waiters > 0 ? response.clone() : response
      })(),
    )
  })
  self.addEventListener('push', (event) => {
    let data: { kind?: string; title?: string; body?: string; tag?: string; url?: string } = {}
    try {
      data = event.data ? event.data.json() : {}
    } catch {
      try {
        const text = event.data ? event.data.text() : ''
        data = text ? { body: text } : {}
      } catch {
        data = {}
      }
    }
    if (data && data.kind === 'dismiss') {
      if (data.tag) {
        event.waitUntil(
          self.registration.getNotifications({ tag: data.tag }).then((list) => {
            for (const notification of list) notification.close()
          }),
        )
      }
      return
    }
    const title = (data && typeof data.title === 'string' && data.title) || 'DSH'
    const body = (data && typeof data.body === 'string' && data.body) || ''
    const tag = (data && typeof data.tag === 'string' && data.tag) || 'dsh-notification'
    const url = (data && typeof data.url === 'string' && data.url) || '/'
    event.waitUntil(
      self.registration.showNotification(title, {
        body,
        tag,
        ...notificationIcons,
        renotify: true,
        data: { url },
      } as NotificationOptions),
    )
  })
  self.addEventListener('notificationclick', (event) => {
    event.notification.close()
    const rawUrl = typeof event.notification?.data?.url === 'string' ? event.notification.data.url : '/'
    const resolved = new URL(rawUrl, self.location.origin)
    const targetUrl = resolved.origin === self.location.origin ? resolved.href : self.location.origin + '/'
    event.waitUntil(
      (async () => {
        const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        for (const client of list) {
          try {
            if (new URL(client.url).origin === self.location.origin) {
              if (typeof client.focus === 'function') await client.focus()
              return
            }
          } catch {}
        }
        if (typeof self.clients.openWindow === 'function') {
          await self.clients.openWindow(targetUrl)
        }
      })(),
    )
  })
}
