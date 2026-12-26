import { describe, expect, it, vi } from 'vitest'
import type { PublicAccess } from '../src/public-access.js'
import { QuickPublicCoordinator, type QuickPublicCoordinatorDeps } from '../src/host/quick-public-coordinator.js'
import {
  cleanupStaleTailscaleFunnel,
  openQuickPublic,
  waitForPublicEntry,
  type QuickPublicTunnel,
} from '../src/host/quick-public.js'
import type { LaunchPlan } from '../src/host/types.js'

vi.mock('../src/host/quick-public.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/host/quick-public.js')>()
  return {
    ...actual,
    cleanupStaleTailscaleFunnel: vi.fn(async () => false),
    openQuickPublic: vi.fn(),
    waitForPublicEntry: vi.fn(),
  }
})

const CF = 'https://calm-river-1234.trycloudflare.com'
const TS = 'https://machine.tail1234.ts.net'

function harness() {
  let gateway: object | undefined
  let plan: LaunchPlan | undefined
  let gatewaySequence = 0
  const tunnels: QuickPublicTunnel[] = []
  const exits: Array<(failure: Error) => void> = []
  const openings = [CF, TS]
  const verifications = [true, false]
  const stops: string[] = []
  const access = {
    savedDomain: null as string | null,
    saveDomain: vi.fn(async (url: string) => {
      access.savedDomain = url || null
      return access.savedDomain
    }),
  }
  const startMonitor = vi.fn()
  vi.mocked(openQuickPublic).mockImplementation(async (options) => {
    const url = openings.shift()
    if (!url) throw new Error('no opening left')
    const tunnel: QuickPublicTunnel = {
      url,
      stop: vi.fn(async () => {
        stops.push(url)
      }),
    }
    tunnels.push(tunnel)
    exits.push((failure) => options.onExit?.(failure as never))
    return { provider: url === TS ? 'tailscale' : 'cloudflared', tunnel }
  })
  vi.mocked(waitForPublicEntry).mockImplementation(async () => verifications.shift() ?? true)
  const deps: QuickPublicCoordinatorDeps = {
    access: access as unknown as PublicAccess,
    storage: '/tmp/test-quick-storage',
    publicPort: () => 43128,
    resolveProxy: async () => undefined,
    isDisposed: () => false,
    isGatewayBusy: () => false,
    currentGateway: () => gateway,
    currentPlan: () => plan,
    launch: async (next) => {
      gateway = { id: ++gatewaySequence }
      plan = next
    },
    stopGateway: async () => {
      gateway = undefined
      plan = undefined
    },
    clearEphemeral: vi.fn(),
    onQuickReady: vi.fn(),
    issueQr: vi.fn(),
    startMonitor,
  }
  return { coordinator: new QuickPublicCoordinator(deps), startMonitor, stops, exits, tunnels }
}

describe('QuickPublicCoordinator rollback lifecycle', () => {
  it('restarts the domain monitor after restoring a still-running previous quick tunnel', async () => {
    const h = harness()
    h.coordinator.start('cloudflared')
    await vi.waitFor(() =>
      expect(h.coordinator.state).toMatchObject({ phase: 'ready', provider: 'cloudflared', url: CF }),
    )
    expect(h.startMonitor).toHaveBeenCalledTimes(1)

    h.coordinator.start('tailscale')
    await vi.waitFor(() =>
      expect(h.coordinator.state).toMatchObject({
        phase: 'ready',
        provider: 'cloudflared',
        url: CF,
        reason: expect.stringContaining('没有验证通过'),
      }),
    )
    expect(h.startMonitor).toHaveBeenCalledTimes(2)
    expect(h.startMonitor).toHaveBeenLastCalledWith(false)
    expect(h.stops).toEqual([TS])
  })

  it('delegates stale Tailscale Funnel cleanup to quick-public with configured storage', async () => {
    const h = harness()
    vi.mocked(cleanupStaleTailscaleFunnel).mockResolvedValueOnce(true)
    expect(await h.coordinator.cleanupStaleTailscaleFunnel()).toBe(true)
    expect(cleanupStaleTailscaleFunnel).toHaveBeenCalledWith({
      storage: '/tmp/test-quick-storage',
      log: undefined,
    })
  })
})
