import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { afterEach, expect, it, vi } from 'vitest'
import * as Plugin from '../src/index.js'
import { MANAGE_PATH } from '../src/gateway.js'
import type { QuickPublicOpening } from '../src/host/quick-public.js'

const TS_ORIGIN = 'https://machine.tail1234.ts.net'
const CF_ORIGIN = 'https://calm-river-1234.trycloudflare.com'

/**
 * The provider is the only part a machine without a logged-in Tailscale cannot supply: the tunnel
 * itself is stubbed here so both the stable and the temporary branch run through the real Host.
 */
const tunnel = vi.hoisted(() => ({
  opening: undefined as { provider: 'tailscale' | 'cloudflared'; url: string } | undefined,
  stopped: 0,
}))

vi.mock('../src/host/quick-public.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/host/quick-public.js')>()
  return {
    ...actual,
    openQuickPublic: async (): Promise<QuickPublicOpening> => {
      const opening = tunnel.opening
      if (!opening) throw new actual.QuickPublicError('没有可用的隧道。')
      return {
        provider: opening.provider,
        tunnel: {
          url: opening.url,
          stop: async () => {
            tunnel.stopped += 1
          },
        },
      }
    },
    waitForPublicEntry: async () => true,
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
    tunnel.opening = undefined
    tunnel.stopped = 0
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(folder, { recursive: true, force: true })
  }
}

afterEach(() => {
  tunnel.opening = undefined
  tunnel.stopped = 0
})

/** The real network call, kept aside: the probe itself is stubbed per test. */
const wire = globalThis.fetch

/** The discovery document this Host really serves, so a probe has something true to confirm. */
async function ownDocument(port: number): Promise<string> {
  const response = await wire(`http://127.0.0.1:${port}/.well-known/dsh-remote`)
  expect(response.status).toBe(200)
  return response.text()
}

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
