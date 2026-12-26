import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { afterEach, expect, it, vi } from 'vitest'
import * as Plugin from '../src/index.js'
import { MANAGE_PATH } from '../src/gateway.js'
import { ServiceNode } from '../src/service-node.js'
import QRCode from 'qrcode'
import type { QuickPublicOpening, QuickPublicOptions, QuickPublicWaitOptions } from '../src/host/quick-public.js'

const TS_ORIGIN = 'https://machine.tail1234.ts.net'
const CF_ORIGIN = 'https://calm-river-1234.trycloudflare.com'

vi.mock('../src/public-access.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/public-access.js')>()
  const { createServer } = await import('node:net')
  const listener = createServer()
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve))
  const address = listener.address()
  await new Promise<void>((resolve, reject) => listener.close((error) => (error ? reject(error) : resolve())))
  if (!address || typeof address === 'string') throw new Error('Could not reserve a test gateway port')
  return { ...actual, PUBLIC_PORT: address.port }
})

/**
 * The provider is the only part a machine without a logged-in Tailscale cannot supply: the tunnel
 * itself is stubbed here so both the stable and the temporary branch run through the real Host.
 */
const tunnel = vi.hoisted(() => ({
  opening: undefined as { provider: 'tailscale' | 'cloudflared'; url: string } | undefined,
  prepare: undefined as ((options: QuickPublicOptions) => Promise<void>) | undefined,
  verify: undefined as ((options: QuickPublicWaitOptions) => Promise<boolean>) | undefined,
  exit: undefined as (() => void) | undefined,
  exits: [] as Array<() => void>,
  stopFailure: false,
  stopped: 0,
  stops: [] as string[],
}))

vi.mock('../src/host/quick-public.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/host/quick-public.js')>()
  return {
    ...actual,
    detectQuickPublicTools: async () => ({}),
    openQuickPublic: async (options: QuickPublicOptions): Promise<QuickPublicOpening> => {
      await tunnel.prepare?.(options)
      const opening = tunnel.opening
      if (!opening) throw new actual.QuickPublicError('没有可用的隧道。')
      const exit = () => options.onExit?.(new actual.QuickPublicError('cloudflared 已退出。'))
      tunnel.exit = exit
      tunnel.exits.push(exit)
      return {
        provider: opening.provider,
        tunnel: {
          url: opening.url,
          stop: async () => {
            tunnel.stopped += 1
            tunnel.stops.push(opening.url)
            if (tunnel.stopFailure) throw new actual.QuickPublicError('Tailscale Funnel 未能关闭。')
          },
        },
      }
    },
    waitForPublicEntry: async (options: QuickPublicWaitOptions) => tunnel.verify?.(options) ?? true,
  }
})

const OWNER = { principal: { kind: 'owner' } } as Connection.PeerScope

interface Harness {
  command(action: string, fields?: Record<string, unknown>): Promise<any>
  /** The plugin's own storage for the pinned `default` profile. */
  storage: string
}

async function withHost(run: (host: Harness) => Promise<void>) {
  const folder = mkdtempSync(join(tmpdir(), 'dsh-rc-quick-host-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = folder
  const ctx = new Context()
  let record: unknown
  const remove = ctx.provide('credentials', {
    modifyRecord: async (_key: unknown, update: (value: unknown) => Promise<unknown>) => {
      const next = await update(record)
      if (next !== undefined) record = next
      return record
    },
  })
  try {
    await ctx.plugin(Connection, {})
    await ctx.plugin(Plugin, { certificateDir: join(folder, 'certificates') })
    const command = async (action: string, fields: Record<string, unknown> = {}) => {
      const response = await ctx.connection.createSharedFetchHandler('/api').fetch(
        new Request('http://desktop.internal' + MANAGE_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action, ...fields }),
        }),
        OWNER,
      )
      const data = await response.json()
      return { ...data, status: response.status }
    }
    await vi.waitFor(async () => expect((await command('status')).status).toBe(200))
    await run({ command, storage: join(folder, 'dsh-remote-connect', 'default') })
  } finally {
    ctx.registry.delete(Plugin)
    ctx.registry.delete(Connection)
    await new Promise((resolve) => setTimeout(resolve, 100))
    await remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(folder, { recursive: true, force: true })
  }
}

afterEach(() => {
  tunnel.opening = undefined
  tunnel.prepare = undefined
  tunnel.verify = undefined
  tunnel.exit = undefined
  tunnel.exits = []
  tunnel.stopFailure = false
  tunnel.stopped = 0
  tunnel.stops = []
})

/** The real network call, kept aside: the probe itself is stubbed per test. */
const wire = globalThis.fetch

/** The discovery document this Host really serves, so a probe has something true to confirm. */
async function ownDocument(port: number): Promise<string> {
  const response = await wire(`http://127.0.0.1:${port}/.well-known/dsh-remote`)
  expect(response.status).toBe(200)
  return response.text()
}

it('uses the tunnel port and entry when a relay was selected, then restores that relay if the tunnel exits', async () => {
  const relayOrigin = 'https://relay.example.com'
  const relayUrl = `${relayOrigin}/pair#v=1&ticket=test-ticket&key=test-key`
  tunnel.opening = { provider: 'cloudflared', url: CF_ORIGIN }
  await withHost(async ({ command }) => {
    const startRelay = vi.spyOn(ServiceNode.prototype, 'start').mockResolvedValue()
    const stopRelay = vi.spyOn(ServiceNode.prototype, 'stop')
    vi.spyOn(ServiceNode.prototype, 'status').mockReturnValue({
      origin: relayOrigin,
      connected: true,
      pendingPairings: [],
    })
    vi.spyOn(ServiceNode.prototype, 'issueTicket').mockResolvedValue({ url: relayUrl, expiresAt: Date.now() + 60_000 })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          protocol: 1,
          kind: 'service',
          name: 'Test relay',
          version: '1.0.0',
          capabilities: ['pairing'],
          hostId: 'A'.repeat(43),
          fingerprint: 'a'.repeat(32),
        }),
      ),
    )
    const added = await command('addPublicNode', { url: relayOrigin })
    expect(added.ok).toBe(true)
    await command('setCurrentPublicNode', { id: added.node.id })
    await command('preferences', { mode: 'public', proxyMode: 'off' })
    const relay = await command('start')
    expect(relay).toMatchObject({
      entry: 'public',
      links: [
        {
          base: relayOrigin,
          url: expect.stringMatching(/^https:\/\/relay\.example\.com\/pair#v=1&ticket=test-ticket&key=test-key&lan=/),
        },
      ],
    })
    await ownDocument(relay.gatewayPort)

    let tunnelPort = 0
    const targets: string[] = []
    tunnel.prepare = async ({ port }) => {
      tunnelPort = port
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const target = new URL(input)
        targets.push(target.href)
        // The fake public edge forwards to the configured port with the public Host header.
        return new Promise<Response>((resolve, reject) => {
          const req = request(
            {
              hostname: '127.0.0.1',
              port: tunnelPort,
              path: target.pathname,
              headers: { host: target.host },
            },
            async (response) => {
              try {
                const body = await Array.fromAsync(response)
                resolve(new Response(Buffer.concat(body), { status: response.statusCode }))
              } catch (failure) {
                reject(failure)
              }
            },
          )
          req.on('error', reject)
          req.end()
        })
      }),
    )
    tunnel.verify = ({ probe }) => probe()
    await command('quickPublicStart')
    await vi.waitFor(async () => expect((await command('status')).quickPublic.phase).toBe('ready'))
    const quick = await command('status')
    expect(tunnelPort).toBe(quick.publicPort)
    expect(tunnelPort).not.toBe(relay.gatewayPort)
    expect(quick).toMatchObject({
      gatewayPort: tunnelPort,
      entry: 'public',
      publicUrl: CF_ORIGIN,
      publicNodes: { current: added.node.id },
      serviceNode: { connected: false },
      links: [
        { base: CF_ORIGIN, url: expect.stringMatching(/^https:\/\/calm-river-1234\.trycloudflare\.com\/pair#pair=/) },
      ],
    })
    expect(quick.qr).toBe(
      await QRCode.toDataURL(quick.links[0].url, { width: 260, margin: 2, errorCorrectionLevel: 'M' }),
    )
    expect(targets).toEqual([`${CF_ORIGIN}/.well-known/dsh-remote`])
    expect(startRelay).toHaveBeenCalledTimes(1)
    expect(stopRelay).toHaveBeenCalledTimes(1)

    tunnel.exit?.()
    await vi.waitFor(async () =>
      expect(await command('status')).toMatchObject({
        activeMode: 'public',
        quickPublic: { phase: 'error' },
        gatewayPort: relay.gatewayPort,
        entry: 'public',
        links: relay.links,
        qr: relay.qr,
        serviceNode: { origin: relayOrigin, connected: true },
      }),
    )
    await ownDocument(relay.gatewayPort)
    expect(startRelay).toHaveBeenCalledTimes(2)
    expect(targets).toEqual([`${CF_ORIGIN}/.well-known/dsh-remote`])
    await expect(ownDocument(tunnelPort)).rejects.toThrow()
  })
})

function answering(body: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })),
  )
}

function failing() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('fetch failed')
    }),
  )
}

it('keeps a Tailscale funnel address as the saved entry across a restart', async () => {
  tunnel.opening = { provider: 'tailscale', url: TS_ORIGIN }
  await withHost(async ({ command, storage }) => {
    failing()
    await command('quickPublicStart')
    await vi.waitFor(async () =>
      expect((await command('status')).quickPublic).toMatchObject({ phase: 'ready', provider: 'tailscale' }),
    )
    const ready = await command('status')
    expect(ready).toMatchObject({
      activeMode: 'public',
      publicUrl: TS_ORIGIN,
      savedPublicUrl: TS_ORIGIN,
      phase: 'ready',
    })
    // Funnel hands out a stable name, so it belongs in the file the next start reads.
    expect(readFileSync(join(storage, 'public-url.json'), 'utf8')).toContain('machine.tail1234.ts.net')

    const document = await ownDocument(ready.publicPort)
    answering(document)
    expect(await command('checkPublicUrl')).toMatchObject({
      entry: 'public',
      links: [{ base: TS_ORIGIN }],
      publicUrlCheck: { reachable: true },
    })
    // A fixed entry has no tunnel process to keep alive, so a failed probe is a real outage.
    failing()
    expect(await command('checkPublicUrl')).toMatchObject({ entry: 'lan', publicUrl: TS_ORIGIN })

    const off = await command('quickPublicStop')
    expect(off).toMatchObject({ entry: 'lan', quickPublic: { phase: 'idle' } })
    expect(tunnel.stopped).toBe(1)
    // The saved address stays: the same Tailscale name comes back on the next start.
    expect(off.publicUrl).toBe(TS_ORIGIN)
    expect(existsSync(join(storage, 'public-url.json'))).toBe(true)
  })
})

it('rides out a quick tunnel blink, then drops it without leaving a stale address behind', async () => {
  tunnel.opening = { provider: 'cloudflared', url: CF_ORIGIN }
  await withHost(async ({ command, storage }) => {
    failing()
    await command('quickPublicStart')
    await vi.waitFor(async () =>
      expect((await command('status')).quickPublic).toMatchObject({ phase: 'ready', provider: 'cloudflared' }),
    )
    const ready = await command('status')
    expect(ready).toMatchObject({ activeMode: 'public', publicUrl: CF_ORIGIN, savedPublicUrl: null })
    // A name that dies with the process is never written, or the next start would trust it.
    expect(existsSync(join(storage, 'public-url.json'))).toBe(false)

    const document = await ownDocument(ready.publicPort)
    answering(document)
    expect(await command('checkPublicUrl')).toMatchObject({ entry: 'public', publicUrlCheck: { reachable: true } })

    // The edge drops a probe now and then: one phone in the middle of a session must not lose its
    // address to a LAN code it cannot reach.
    failing()
    expect(await command('checkPublicUrl')).toMatchObject({ entry: 'public', links: [{ base: CF_ORIGIN }] })
    expect((await command('checkPublicUrl')).entry).toBe('public')
    const lost = await command('checkPublicUrl')
    expect(lost).toMatchObject({ entry: 'lan', quickPublic: { phase: 'ready' } })
    expect(lost.links[0].url).toMatch(/^http:\/\/.+\/pair#pair=/)

    // One answered probe brings the tunnel's own address back.
    answering(document)
    expect(await command('checkPublicUrl')).toMatchObject({ entry: 'public', links: [{ base: CF_ORIGIN }] })

    const off = await command('quickPublicStop')
    expect(off).toMatchObject({ entry: 'lan', quickPublic: { phase: 'idle' }, publicUrl: null })
    expect(tunnel.stopped).toBe(1)
    expect(existsSync(join(storage, 'public-url.json'))).toBe(false)
  })
})

it.each(['probing', 'starting'] as const)('accepts cancellation while %s and keeps the LAN gateway', async (phase) => {
  const waiting = Promise.withResolvers<void>()
  tunnel.prepare = async ({ signal, onStarting }) => {
    if (phase === 'starting') onStarting?.('cloudflared')
    waiting.resolve()
    await new Promise<void>((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(signal!.reason), { once: true })
    })
  }
  await withHost(async ({ command }) => {
    const lan = await command('start')
    await command('quickPublicStart')
    await waiting.promise
    expect(await command('status')).toMatchObject({ busy: true, quickPublic: { phase } })
    expect(await command('quickPublicStop', { cancel: true })).toMatchObject({
      enabled: true,
      gatewayPort: lan.gatewayPort,
      qr: lan.qr,
      quickPublic: { phase: 'idle' },
    })
    await ownDocument(lan.gatewayPort)
  })
})

it('aborts the in-flight verification request and restores the original LAN port', async () => {
  tunnel.opening = { provider: 'cloudflared', url: CF_ORIGIN }
  tunnel.verify = ({ probe }) => probe()
  const waiting = Promise.withResolvers<AbortSignal>()
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
    const signal = init.signal!
    waiting.resolve(signal)
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
  })
  await withHost(async ({ command }) => {
    await command('preferences', { proxyMode: 'off' })
    const lan = await command('start')
    await command('quickPublicStart')
    const probe = await waiting.promise
    expect(await command('status')).toMatchObject({ busy: true, quickPublic: { phase: 'verifying' } })
    expect(await command('quickPublicStop', { cancel: true })).toMatchObject({
      enabled: true,
      activeMode: 'lan',
      gatewayPort: lan.gatewayPort,
      publicUrl: null,
      quickPublic: { phase: 'idle' },
    })
    expect(probe.aborted).toBe(true)
    expect(tunnel.stopped).toBe(1)
    await ownDocument(lan.gatewayPort)
  })
})

it('rolls back a failed Tailscale verification to the original LAN port and saved domain', async () => {
  tunnel.opening = { provider: 'tailscale', url: TS_ORIGIN }
  tunnel.verify = async () => false
  await withHost(async ({ command, storage }) => {
    const previousDomain = 'https://previous.example.com'
    await command('preferences', { publicUrl: previousDomain })
    const lan = await command('start')
    await command('quickPublicStart')
    await vi.waitFor(async () =>
      expect(await command('status')).toMatchObject({
        enabled: true,
        activeMode: 'lan',
        gatewayPort: lan.gatewayPort,
        savedPublicUrl: previousDomain,
        quickPublic: { phase: 'error', reason: expect.stringContaining('没有验证通过') },
      }),
    )
    expect(readFileSync(join(storage, 'public-url.json'), 'utf8')).toContain(previousDomain)
    expect(tunnel.stopped).toBe(1)
    await ownDocument(lan.gatewayPort)
  })
})

it('reports an unexpected cloudflared exit and can start again', async () => {
  tunnel.opening = { provider: 'cloudflared', url: CF_ORIGIN }
  await withHost(async ({ command }) => {
    failing()
    const lan = await command('start')
    await command('quickPublicStart')
    await vi.waitFor(async () => expect((await command('status')).quickPublic).toMatchObject({ phase: 'ready' }))
    tunnel.exit!()
    await vi.waitFor(async () =>
      expect(await command('status')).toMatchObject({
        busy: false,
        activeMode: 'lan',
        gatewayPort: lan.gatewayPort,
        publicUrl: null,
        quickPublic: { phase: 'error', reason: 'cloudflared 已退出。' },
      }),
    )
    await ownDocument(lan.gatewayPort)
    expect((await command('quickPublicStart')).status).toBe(200)
    await vi.waitFor(async () => expect((await command('status')).quickPublic.phase).toBe('ready'))
  })
})

it('reports failed Funnel cleanup and retries it before opening a new tunnel', async () => {
  tunnel.opening = { provider: 'tailscale', url: TS_ORIGIN }
  await withHost(async ({ command }) => {
    failing()
    await command('quickPublicStart')
    await vi.waitFor(async () => expect((await command('status')).quickPublic.phase).toBe('ready'))
    tunnel.stopFailure = true
    const failed = await command('quickPublicStop')
    expect(failed.status).toBe(400)
    expect(failed.error).toBe('Tailscale Funnel 未能关闭。')
    expect(await command('status')).toMatchObject({
      enabled: false,
      quickPublic: { phase: 'error', provider: 'tailscale', reason: 'Tailscale Funnel 未能关闭。' },
    })
    // A new tunnel must not start while the previous one is not confirmed closed.
    expect((await command('quickPublicStart')).status).toBe(200)
    await vi.waitFor(async () =>
      expect(await command('status')).toMatchObject({
        busy: false,
        quickPublic: { phase: 'error', reason: 'Tailscale Funnel 未能关闭。' },
      }),
    )
    expect(tunnel.stopped).toBe(2)
    tunnel.stopFailure = false
    await command('quickPublicStart')
    await vi.waitFor(async () => expect((await command('status')).quickPublic.phase).toBe('ready'))
    expect(tunnel.stopped).toBe(3)
  })
})

it('keeps the existing quick tunnel online when switching provider fails before launch', async () => {
  tunnel.opening = { provider: 'cloudflared', url: CF_ORIGIN }
  await withHost(async ({ command }) => {
    failing()
    await command('quickPublicStart')
    await vi.waitFor(async () =>
      expect((await command('status')).quickPublic).toMatchObject({ phase: 'ready', provider: 'cloudflared' }),
    )
    const ready = await command('status')
    expect(tunnel.stopped).toBe(0)
    tunnel.prepare = async () => {
      throw new Error('未检测到 Tailscale，请先安装并登录 Tailscale。')
    }

    await command('quickPublicStart', { provider: 'tailscale' })
    await vi.waitFor(async () => {
      expect((await command('status')).quickPublic).toMatchObject({
        phase: 'ready',
        provider: 'cloudflared',
        url: CF_ORIGIN,
        reason: expect.stringContaining('未检测到 Tailscale'),
      })
    })
    const after = await command('status')
    expect(after).toMatchObject({
      enabled: true,
      busy: false,
      phase: 'ready',
      activeMode: 'public',
      activePublicChannel: 'cloudflared',
      gatewayPort: ready.gatewayPort,
      publicUrl: CF_ORIGIN,
      qr: ready.qr,
    })
    expect(tunnel.stopped).toBe(0)
    expect(tunnel.stops).toEqual([])
    await ownDocument(ready.gatewayPort)
  })
})

it('rolls back a failed verification during a provider switch to the still-running previous tunnel', async () => {
  tunnel.opening = { provider: 'cloudflared', url: CF_ORIGIN }
  await withHost(async ({ command }) => {
    failing()
    await command('quickPublicStart')
    await vi.waitFor(async () =>
      expect((await command('status')).quickPublic).toMatchObject({ phase: 'ready', provider: 'cloudflared' }),
    )
    const ready = await command('status')
    tunnel.opening = { provider: 'tailscale', url: TS_ORIGIN }
    tunnel.verify = async () => false

    await command('quickPublicStart', { provider: 'tailscale' })
    await vi.waitFor(async () => {
      expect((await command('status')).quickPublic).toMatchObject({
        phase: 'ready',
        provider: 'cloudflared',
        url: CF_ORIGIN,
        reason: expect.stringContaining('没有验证通过'),
      })
    })
    const after = await command('status')
    expect(after).toMatchObject({
      enabled: true,
      busy: false,
      phase: 'ready',
      activeMode: 'public',
      activePublicChannel: 'cloudflared',
      gatewayPort: ready.gatewayPort,
      publicUrl: CF_ORIGIN,
      quickPublic: { phase: 'ready', provider: 'cloudflared', url: CF_ORIGIN },
    })
    // Only the failed replacement tunnel was stopped; the previous tunnel never was.
    expect(tunnel.stops).toEqual([TS_ORIGIN])
    await ownDocument(ready.gatewayPort)
  })
})

it('does not report the previous tunnel as ready when the failed replacement cannot be stopped', async () => {
  tunnel.opening = { provider: 'cloudflared', url: CF_ORIGIN }
  await withHost(async ({ command }) => {
    failing()
    await command('quickPublicStart')
    await vi.waitFor(async () =>
      expect((await command('status')).quickPublic).toMatchObject({ phase: 'ready', provider: 'cloudflared' }),
    )
    tunnel.opening = { provider: 'tailscale', url: TS_ORIGIN }
    tunnel.verify = async () => false
    // The replacement was launched and then failed verification, and its cleanup also fails.
    tunnel.stopFailure = true

    await command('quickPublicStart', { provider: 'tailscale' })
    await vi.waitFor(async () => {
      const state = (await command('status')).quickPublic
      expect(state.phase).toBe('error')
      expect(state.reason).toContain('没有验证通过')
      expect(state.reason).toContain('Tailscale Funnel 未能关闭。')
    })
    const after = await command('status')
    expect(after.quickPublic.phase).not.toBe('ready')
    expect(after.quickPublic).toMatchObject({ phase: 'error', provider: 'tailscale' })
    // The old tunnel was never stopped, so cleanup of the stuck replacement is still pending.
    expect(tunnel.stops).toEqual([TS_ORIGIN])

    tunnel.stopFailure = false
    expect((await command('quickPublicStop')).status).toBe(200)
    expect(await command('status')).toMatchObject({ enabled: false, busy: false, phase: 'off' })
    // The failed replacement was retained as pending cleanup and retried when closing.
    expect(tunnel.stops.filter((url) => url === TS_ORIGIN)).toHaveLength(2)
    expect(tunnel.stops).toContain(CF_ORIGIN)
  })
})

it('never restores a dead previous tunnel as ready when it exits during a provider switch', async () => {
  tunnel.opening = { provider: 'cloudflared', url: CF_ORIGIN }
  await withHost(async ({ command }) => {
    failing()
    await command('quickPublicStart')
    await vi.waitFor(async () =>
      expect((await command('status')).quickPublic).toMatchObject({ phase: 'ready', provider: 'cloudflared' }),
    )
    const ready = await command('status')
    const previousExit = tunnel.exits[0]!
    tunnel.opening = { provider: 'tailscale', url: TS_ORIGIN }
    const gate = Promise.withResolvers<void>()
    tunnel.verify = async () => {
      await gate.promise
      return false
    }
    await command('quickPublicStart', { provider: 'tailscale' })
    await vi.waitFor(async () => expect((await command('status')).quickPublic.phase).toBe('verifying'))

    // The old cloudflared process dies while the replacement is still being verified.
    previousExit()
    gate.resolve()
    await vi.waitFor(async () => {
      expect((await command('status')).quickPublic).toMatchObject({
        phase: 'error',
        reason: expect.stringContaining('没有验证通过'),
      })
    })
    const after = await command('status')
    expect(after).toMatchObject({ enabled: false, busy: false, phase: 'off', activePublicChannel: null })
    expect(after.quickPublic.phase).not.toBe('ready')
    await expect(ownDocument(ready.gatewayPort)).rejects.toThrow()
  })
})

it('retries a failed replacement cleanup before opening a new tunnel', async () => {
  tunnel.opening = { provider: 'cloudflared', url: CF_ORIGIN }
  await withHost(async ({ command }) => {
    failing()
    await command('quickPublicStart')
    await vi.waitFor(async () => expect((await command('status')).quickPublic.phase).toBe('ready'))
    tunnel.opening = { provider: 'tailscale', url: TS_ORIGIN }
    tunnel.verify = async () => false
    tunnel.stopFailure = true

    await command('quickPublicStart', { provider: 'tailscale' })
    await vi.waitFor(async () => expect((await command('status')).quickPublic.phase).toBe('error'))
    expect(tunnel.stops.filter((url) => url === TS_ORIGIN)).toHaveLength(1)

    tunnel.stopFailure = false
    tunnel.verify = undefined
    tunnel.opening = { provider: 'cloudflared', url: CF_ORIGIN }
    await command('quickPublicStart')
    await vi.waitFor(async () =>
      expect((await command('status')).quickPublic).toMatchObject({ phase: 'ready', provider: 'cloudflared' }),
    )
    expect(tunnel.stops.filter((url) => url === TS_ORIGIN)).toHaveLength(2)
    expect(tunnel.stops).toContain(CF_ORIGIN)
  })
})

it('does not relaunch a stopped previous quick plan when the replacement tunnel later exits', async () => {
  tunnel.opening = { provider: 'cloudflared', url: CF_ORIGIN }
  await withHost(async ({ command }) => {
    failing()
    await command('quickPublicStart')
    await vi.waitFor(async () =>
      expect((await command('status')).quickPublic).toMatchObject({ phase: 'ready', provider: 'cloudflared' }),
    )
    const first = await command('status')
    tunnel.opening = { provider: 'tailscale', url: TS_ORIGIN }
    tunnel.verify = undefined

    await command('quickPublicStart', { provider: 'tailscale' })
    await vi.waitFor(async () =>
      expect((await command('status')).quickPublic).toMatchObject({
        phase: 'ready',
        provider: 'tailscale',
        url: TS_ORIGIN,
      }),
    )
    const switched = await command('status')
    expect(switched).toMatchObject({ enabled: true, activePublicChannel: 'tailscale', publicUrl: TS_ORIGIN })
    expect(tunnel.stops).toEqual([CF_ORIGIN])

    tunnel.exit!()
    await vi.waitFor(async () => {
      expect((await command('status')).quickPublic).toMatchObject({
        phase: 'error',
        provider: 'tailscale',
        reason: expect.stringContaining('已退出'),
      })
    })
    const after = await command('status')
    expect(after).toMatchObject({ enabled: false, busy: false, phase: 'off', publicUrl: null })
    expect(tunnel.stops).toEqual([CF_ORIGIN, TS_ORIGIN])
    await expect(ownDocument(first.gatewayPort)).rejects.toThrow()
  })
})

it('supports provider-targeted quickPublicStart, activatePublicDomain, disablePublicAccess, and probeRoutes', async () => {
  const seenProviders: Array<string | undefined> = []
  tunnel.opening = { provider: 'tailscale', url: TS_ORIGIN }
  tunnel.prepare = async ({ preferredProvider }) => {
    seenProviders.push(preferredProvider)
  }
  await withHost(async ({ command }) => {
    answering(JSON.stringify({ protocol: 2, kind: 'gateway', name: 'Host' }))

    // 1. Explicit provider quickPublicStart -> tailscale
    await command('quickPublicStart', { provider: 'tailscale' })
    await vi.waitFor(async () => expect((await command('status')).activePublicChannel).toBe('tailscale'))
    expect(seenProviders).toEqual(['tailscale'])

    // 2. Reject invalid provider with 400
    expect((await command('quickPublicStart', { provider: 'invalid' })).status).toBe(400)

    // 3. Seamless switch to custom domain via activatePublicDomain (closes quick tunnel automatically)
    const customDomain = 'https://dsh.custom.example'
    const switched = await command('activatePublicDomain', { publicUrl: customDomain })
    expect(switched).toMatchObject({
      status: 200,
      enabled: true,
      mode: 'public',
      activeMode: 'public',
      activePublicChannel: 'domain',
      publicUrl: customDomain,
      savedPublicUrl: customDomain,
      quickPublic: { phase: 'idle' },
    })
    expect(tunnel.stopped).toBe(1)

    // 4. Probe routes returns structured latency results & bestId
    const valid = await ownDocument(switched.gatewayPort)
    answering(valid)
    const probed = await command('probeRoutes')
    expect(probed.status).toBe(200)
    expect(probed.routeProbes).toMatchObject({
      testedAt: expect.any(Number),
      bestId: 'domain',
      results: {
        domain: { ok: true, kind: 'real', ms: expect.any(Number) },
        cloudflared: { ok: true, kind: 'edge', ms: expect.any(Number) },
      },
    })

    await command('removeCustomDomain', { publicUrl: TS_ORIGIN })
    answering('<html>Maintenance</html>')
    const failed = await command('checkPublicUrl', { publicUrl: customDomain })
    expect(failed.routeProbes).toMatchObject({ bestId: null, bestDomain: null, results: { domain: { ok: false } } })
    answering(valid)
    const recovered = await command('checkPublicUrl', { publicUrl: customDomain })
    expect(recovered.routeProbes).toMatchObject({ bestId: 'domain', bestDomain: customDomain })

    const lan = await command('disablePublicAccess')
    const removed = await command('removeCustomDomain', { publicUrl: customDomain })
    expect(removed.routeProbes.bestId).toBeNull()
    expect(removed.routeProbes.results.domain).toBeUndefined()
    expect(lan).toMatchObject({
      status: 200,
      enabled: true,
      mode: 'lan',
      activeMode: 'lan',
      activePublicChannel: null,
      entry: 'lan',
    })
  })
})
