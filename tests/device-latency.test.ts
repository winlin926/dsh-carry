import * as React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { HostCard, canSwitchRelayHost } from '../src/client/components/HostCard.js'
import { DeviceRow } from '../src/client/components/PairingAndDevices.js'
import { latencyTone, type ClientLocale, type RemoteSnapshot, type Status } from '../src/client/model.js'
import { DirectHost } from '../src/direct/peer.js'
import {
  DIRECT_PROTOCOL,
  controlPayload,
  decodeDirectFrame,
  encodeDirectFrame,
  readControl,
} from '../src/direct/protocol.js'
import { createRemoteRuntime } from '../src/remote-runtime.js'

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: (initial: unknown) => [initial, vi.fn()],
  useRef: (initial: unknown) => ({ current: initial }),
  useEffect: vi.fn(),
  useCallback: (callback: unknown) => callback,
  useSyncExternalStore: () => undefined,
}))

interface ElementProps {
  className?: string
  children?: React.ReactNode
  'data-tone'?: string
  'data-way'?: string
  'data-section'?: string
  'data-action'?: string
  href?: string
}

function elements(node: React.ReactNode): React.ReactElement<ElementProps>[] {
  return React.Children.toArray(node).flatMap((child) =>
    React.isValidElement<ElementProps>(child) ? [child, ...elements(child.props.children)] : [],
  )
}

function textOf(node: React.ReactNode): string {
  return React.Children.toArray(node)
    .map((child) =>
      typeof child === 'string' || typeof child === 'number'
        ? String(child)
        : React.isValidElement<ElementProps>(child)
          ? textOf(child.props.children)
          : '',
    )
    .join('')
}

const zhLocale: ClientLocale = {
  resolveText: ({ zh }) => zh,
  getSnapshot: () => ({ revision: 1 }),
  subscribe: () => () => {},
}

const enLocale: ClientLocale = {
  resolveText: ({ en }) => en,
  getSnapshot: () => ({ revision: 1 }),
  subscribe: () => () => {},
}

const baseDevice = (overrides: Partial<Status['devices'][number]> = {}): Status['devices'][number] => ({
  id: 'dev-1',
  name: 'iPhone · Safari',
  createdAt: 1_700_000_000_000,
  lastSeenAt: 1_700_000_500_000,
  online: false,
  ...overrides,
})

const mobileStatus = (): Status => ({
  enabled: true,
  busy: false,
  mode: 'public',
  activeMode: 'public',
  line: 'lan',
  entry: 'public',
  autoStart: false,
  proxyConfigured: false,
  publicPort: 43128,
  node: {
    name: 'My PC',
    kind: 'gateway',
    protocol: 2,
    fingerprint: 'e5029063f54829c639dac06e7a3de8cd',
    fingerprintGroups: 'e502 9063 f548 29c6 39da c06e 7a3d e8cd',
  },
  repairRequired: 0,
  phase: 'ready',
  gatewayPort: 43128,
  local: false,
  links: [],
  requests: [],
  devices: [],
  lanHint: '',
})

describe('latencyTone', () => {
  it('maps thresholds to good (<100ms), fair (100-300ms), and poor (>300ms)', () => {
    expect(latencyTone(undefined)).toBe('good')
    expect(latencyTone(12)).toBe('good')
    expect(latencyTone(99)).toBe('good')
    expect(latencyTone(100)).toBe('fair')
    expect(latencyTone(300)).toBe('fair')
    expect(latencyTone(301)).toBe('poor')
  })
})

describe('DeviceRow latency pill', () => {
  it('hides the latency pill and renders no offline placeholder for offline devices', () => {
    const tree = DeviceRow({ device: baseDevice({ online: false }), disabled: false, act: vi.fn(), locale: zhLocale })
    const pills = elements(tree).filter((el) => el.props.className === 'dsrc-latency-pill')
    expect(pills).toHaveLength(0)
    expect(textOf(tree)).not.toContain('-- ms')
    expect(textOf(tree)).not.toContain('离线')
  })

  it('shows only the route or Online label when an online device has no latency reading yet', () => {
    const withRoute = DeviceRow({
      device: baseDevice({ online: true, route: 'lan' }),
      disabled: false,
      act: vi.fn(),
      locale: zhLocale,
    })
    const pill1 = elements(withRoute).find((el) => el.props.className === 'dsrc-latency-pill')!
    expect(pill1.props['data-tone']).toBe('good')
    expect(textOf(pill1)).toBe('局域网')

    const noRoute = DeviceRow({
      device: baseDevice({ online: true }),
      disabled: false,
      act: vi.fn(),
      locale: enLocale,
    })
    const pill2 = elements(noRoute).find((el) => el.props.className === 'dsrc-latency-pill')!
    expect(pill2.props['data-tone']).toBe('good')
    expect(textOf(pill2)).toBe('Online')
  })

  it('renders three semantic tones and localized route + ms labels for online devices', () => {
    const good = DeviceRow({
      device: baseDevice({ online: true, route: 'lan', latencyMs: 12 }),
      disabled: false,
      act: vi.fn(),
      locale: zhLocale,
    })
    const goodPill = elements(good).find((el) => el.props.className === 'dsrc-latency-pill')!
    expect(goodPill.props['data-tone']).toBe('good')
    expect(textOf(goodPill)).toBe('局域网12 ms')

    const fairEn = DeviceRow({
      device: baseDevice({ online: true, route: 'public', latencyMs: 185 }),
      disabled: false,
      act: vi.fn(),
      locale: enLocale,
    })
    const fairPill = elements(fairEn).find((el) => el.props.className === 'dsrc-latency-pill')!
    expect(fairPill.props['data-tone']).toBe('fair')
    expect(textOf(fairPill)).toBe('Public185 ms')

    const poor = DeviceRow({
      device: baseDevice({ online: true, latencyMs: 420 }),
      disabled: false,
      act: vi.fn(),
      locale: zhLocale,
    })
    const poorPill = elements(poor).find((el) => el.props.className === 'dsrc-latency-pill')!
    expect(poorPill.props['data-tone']).toBe('poor')
    expect(textOf(poorPill)).toBe('在线420 ms')
  })
})

describe('mobile remote summary latency', () => {
  it('propagates valid direct/upstream latency through createRemoteRuntime and ignores invalid readings', () => {
    const prevDoc = globalThis.document
    const prevWin = globalThis.window
    vi.stubGlobal('document', { hidden: false, addEventListener: vi.fn() })
    vi.stubGlobal('window', { addEventListener: vi.fn() })
    try {
      const runtime = createRemoteRuntime('public', '0.9.0')
      const updates: RemoteSnapshot[] = []
      runtime.api.subscribe(() => updates.push(runtime.api.getSnapshot()))

      runtime.reportLatency({ directLatencyMs: 14.2, upstreamLatencyMs: 42 })
      expect(runtime.api.getSnapshot()).toMatchObject({ directLatencyMs: 14, upstreamLatencyMs: 42 })
      expect(updates).toHaveLength(1)

      // Identical values do not re-emit.
      runtime.reportLatency({ directLatencyMs: 14, upstreamLatencyMs: 42 })
      expect(updates).toHaveLength(1)

      // Invalid readings normalize to undefined.
      runtime.reportLatency({ directLatencyMs: Number.POSITIVE_INFINITY, upstreamLatencyMs: 0 })
      expect(runtime.api.getSnapshot().directLatencyMs).toBeUndefined()
      expect(runtime.api.getSnapshot().upstreamLatencyMs).toBeUndefined()
    } finally {
      vi.stubGlobal('document', prevDoc)
      vi.stubGlobal('window', prevWin)
    }
  })

  it('renders side-by-side latency pills in mobile HostCard and hides the row when empty', () => {
    const emptyTree = HostCard({
      state: mobileStatus(),
      remote: { phase: 'connected', route: 'public' },
      store: null,
      feedback: null,
      copy: vi.fn(),
      locale: zhLocale,
    })
    expect(elements(emptyTree).some((el) => el.props['data-section'] === 'mobile-latency')).toBe(false)

    const dualTree = HostCard({
      state: mobileStatus(),
      remote: { phase: 'connected', route: 'direct', directLatencyMs: 14, upstreamLatencyMs: 180 },
      store: null,
      feedback: null,
      copy: vi.fn(),
      locale: zhLocale,
    })
    const pills = elements(dualTree).filter((el) => el.props.className === 'dsrc-latency-pill')
    expect(pills).toHaveLength(2)
    expect(pills[0]!.props['data-tone']).toBe('good')
    expect(textOf(pills[0]!)).toBe('局域网直连14 ms')
    expect(pills[1]!.props['data-tone']).toBe('fair')
    expect(textOf(pills[1]!)).toBe('公网180 ms')

    const enTree = HostCard({
      state: mobileStatus(),
      remote: { phase: 'connected', route: 'direct', directLatencyMs: 14, upstreamLatencyMs: 360 },
      store: null,
      feedback: null,
      copy: vi.fn(),
      locale: enLocale,
    })
    const enPills = elements(enTree).filter((el) => el.props.className === 'dsrc-latency-pill')
    expect(textOf(enPills[0]!)).toBe('Direct LAN14 ms')
    expect(enPills[1]!.props['data-tone']).toBe('poor')
    expect(textOf(enPills[1]!)).toBe('Public360 ms')
  })
})

describe('mobile HostCard switch-host link', () => {
  it('shows the /hosts switch entry only when accessed from the active self-hosted relay origin', () => {
    const relayState: Status = {
      ...mobileStatus(),
      node: { ...mobileStatus().node, kind: 'service' },
      serviceNode: { origin: 'https://relay.example.com', connected: true, pendingPairings: [] },
    }
    expect(canSwitchRelayHost(relayState, 'https://relay.example.com')).toBe(true)
    expect(canSwitchRelayHost(relayState, 'http://192.168.1.5:43128')).toBe(false)
    expect(canSwitchRelayHost(relayState, 'https://my-pc.ts.net')).toBe(false)
    expect(canSwitchRelayHost(relayState, 'https://temp.trycloudflare.com')).toBe(false)
    expect(canSwitchRelayHost({ ...relayState, local: true }, 'https://relay.example.com')).toBe(false)
    expect(canSwitchRelayHost(mobileStatus(), 'https://gateway.example.com')).toBe(false)

    vi.stubGlobal('location', { origin: 'https://relay.example.com' })
    try {
      const zhTree = HostCard({
        state: relayState,
        remote: { phase: 'connected', route: 'public' },
        store: null,
        feedback: null,
        copy: vi.fn(),
        locale: zhLocale,
      })
      const linkZh = elements(zhTree).find((el) => el.props['data-action'] === 'switch-host')
      expect(linkZh?.props.href).toBe('/hosts')
      expect(textOf(linkZh!)).toBe('切换电脑 →')

      const enTree = HostCard({
        state: relayState,
        remote: { phase: 'connected', route: 'public' },
        store: null,
        feedback: null,
        copy: vi.fn(),
        locale: enLocale,
      })
      const linkEn = elements(enTree).find((el) => el.props['data-action'] === 'switch-host')
      expect(textOf(linkEn!)).toBe('Switch host →')

      // Gateway / LAN origin must not render the /hosts link.
      vi.stubGlobal('location', { origin: 'http://192.168.1.5:43128' })
      const lanTree = HostCard({
        state: relayState,
        remote: { phase: 'connected', route: 'lan' },
        store: null,
        feedback: null,
        copy: vi.fn(),
        locale: zhLocale,
      })
      expect(elements(lanTree).some((el) => el.props['data-action'] === 'switch-host')).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('DirectHost WebRTC DataChannel RTT reporting', () => {
  it('measures real DataChannel ping/pong RTT and ignores mismatched pong timestamps', () => {
    vi.useFakeTimers()
    const reported: Array<{ deviceId: string; ms: number }> = []
    const host = new DirectHost({
      port: () => 0,
      keepAliveMs: 10_000,
      onLatency: (deviceId, ms) => reported.push({ deviceId, ms }),
    })
    const sent: Uint8Array[] = []
    let onMessage: ((data: Uint8Array) => void) | undefined
    const fakeChannel = {
      label: 'rc-direct',
      bufferedAmount: 0,
      bufferedAmountLowThreshold: 0,
      bufferedAmountLow: { subscribe: () => ({ unSubscribe: () => {} }) },
      send: (data: Uint8Array) => sent.push(data),
      close: () => {},
      onMessage: {
        subscribe: (fn: (data: Uint8Array) => void) => {
          onMessage = fn
          return { unSubscribe: () => {} }
        },
      },
    }
    const session = {
      sessionId: 'sess-1',
      deviceId: 'dev-direct-1',
      mark: 'mark-1',
      createdAt: Date.now(),
      peer: { close: () => {} },
      missed: 0,
      connected: false,
    }
    try {
      ;(host as unknown as { sessions: Map<string, unknown> }).sessions.set('sess-1', session)
      ;(host as unknown as { bindChannel: (s: unknown, c: unknown) => void }).bindChannel(session, fakeChannel)

      // Complete hello handshake -> host immediately sends a keepalive ping.
      onMessage?.(
        encodeDirectFrame({
          t: 'hello',
          id: 'hello',
          payload: controlPayload({ protocol: DIRECT_PROTOCOL, sessionId: 'sess-1' }),
        }),
      )
      const pingFrame = sent.map(decodeDirectFrame).find((f) => f.t === 'ping' && f.id === 'ka')!
      expect(pingFrame).toBeDefined()
      const pingAt = readControl(pingFrame).at as number

      // Mismatched/stale pong timestamp must not report a bogus latency.
      vi.advanceTimersByTime(17)
      onMessage?.(encodeDirectFrame({ t: 'pong', id: 'ka', payload: controlPayload({ at: pingAt - 999 }) }))
      expect(reported).toHaveLength(0)

      // Matching pong reports real elapsed RTT (17 ms).
      onMessage?.(encodeDirectFrame({ t: 'pong', id: 'ka', payload: controlPayload({ at: pingAt }) }))
      expect(reported).toEqual([{ deviceId: 'dev-direct-1', ms: 17 }])
    } finally {
      void host.close()
      vi.useRealTimers()
    }
  })
})
