import * as React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { canOpenHostsPage, MobileControlCenter } from '../src/client/components/MobileControlCenter.js'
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
  useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, vi.fn()],
  useRef: (initial: unknown) => ({ current: initial }),
  useEffect: vi.fn(),
  useCallback: (callback: unknown) => callback,
  useId: () => 'test-id',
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
  keepAwake: false,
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

describe('DeviceRow online status & latency subtitle', () => {
  it('shows relative activity time and no online badge for offline devices', () => {
    const tree = DeviceRow({ device: baseDevice({ online: false }), disabled: false, act: vi.fn(), locale: zhLocale })
    expect(elements(tree).some((el) => el.props.className === 'dsrc-dev-glyph-dot')).toBe(false)
    expect(textOf(tree)).not.toContain('-- ms')
    expect(textOf(tree)).not.toContain('在线')
  })

  it('shows localized route + ms online pill and green glyph dot for online devices', () => {
    const withRoute = DeviceRow({
      device: baseDevice({ online: true, route: 'lan', latencyMs: 12 }),
      disabled: false,
      act: vi.fn(),
      locale: zhLocale,
    })
    expect(elements(withRoute).some((el) => el.props.className === 'dsrc-dev-glyph-dot')).toBe(true)
    const pill1 = elements(withRoute).find((el) => el.props.className === 'dsrc-device-pill')!
    expect(pill1.props['data-tone']).toBe('good')
    expect(textOf(pill1)).toBe('局域网 · 12 ms')

    const fairEn = DeviceRow({
      device: baseDevice({ online: true, route: 'public', latencyMs: 185 }),
      disabled: false,
      act: vi.fn(),
      locale: enLocale,
    })
    const pill2 = elements(fairEn).find((el) => el.props.className === 'dsrc-device-pill')!
    expect(pill2.props['data-tone']).toBe('fair')
    expect(textOf(pill2)).toBe('Public · 185 ms')

    const noLatency = DeviceRow({
      device: baseDevice({ online: true }),
      disabled: false,
      act: vi.fn(),
      locale: enLocale,
    })
    const pill3 = elements(noLatency).find((el) => el.props.className === 'dsrc-device-pill')!
    expect(pill3.props['data-tone']).toBe('good')
    expect(textOf(pill3)).toBe('Online')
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

      runtime.reportLatency({ directLatencyMs: 14, upstreamLatencyMs: 42 })
      expect(updates).toHaveLength(1)

      runtime.reportLatency({ directLatencyMs: Number.POSITIVE_INFINITY, upstreamLatencyMs: 0 })
      expect(runtime.api.getSnapshot().directLatencyMs).toBeUndefined()
      expect(runtime.api.getSnapshot().upstreamLatencyMs).toBeUndefined()
    } finally {
      vi.stubGlobal('document', prevDoc)
      vi.stubGlobal('window', prevWin)
    }
  })

  it('renders clean latency pill in MobileControlCenter for active route', () => {
    const tree = MobileControlCenter({
      state: mobileStatus(),
      remote: { phase: 'connected', route: 'direct', directLatencyMs: 14, upstreamLatencyMs: 180 },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act: vi.fn(async () => true),
      locale: zhLocale,
    })
    const pill = elements(tree).find((el) => String(el.props.className ?? '').includes('dsrc-m-route-sub'))!
    expect(pill.props['data-tone']).toBe('good')
    expect(textOf(pill)).toBe('局域网高速直连 · 14 ms')
  })

  it('shows /hosts switch link only on active self-hosted service origin', () => {
    const relayState: Status = {
      ...mobileStatus(),
      node: { ...mobileStatus().node, kind: 'service' },
      serviceNode: { origin: 'https://relay.example.com', connected: true, pendingPairings: [] },
    }
    expect(canOpenHostsPage(relayState, 'https://relay.example.com')).toBe(true)
    expect(canOpenHostsPage({ ...relayState, local: true }, 'https://relay.example.com')).toBe(false)
    expect(canOpenHostsPage(mobileStatus(), 'https://gateway.example.com')).toBe(false)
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

      vi.advanceTimersByTime(17)
      onMessage?.(encodeDirectFrame({ t: 'pong', id: 'ka', payload: controlPayload({ at: pingAt - 999 }) }))
      expect(reported).toHaveLength(0)

      onMessage?.(encodeDirectFrame({ t: 'pong', id: 'ka', payload: controlPayload({ at: pingAt }) }))
      expect(reported).toEqual([{ deviceId: 'dev-direct-1', ms: 17 }])
    } finally {
      void host.close()
      vi.useRealTimers()
    }
  })
})
