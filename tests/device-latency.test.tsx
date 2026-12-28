// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { en, zh } from './fixtures/panel.js'
import { makeMobileStatus as mobileStatus } from './fixtures/panel-status.js'
import { describe, expect, it, vi } from 'vitest'
import { canOpenHostsPage } from '../src/client/components/mobile-control-helpers.js'
import { MobileControlCenter } from '../src/client/components/MobileControlCenter.js'
import { DeviceRow } from '../src/client/components/PairingAndDevices.js'
import { latencyTone, type RemoteSnapshot, type Status } from '../src/client/model.js'
import { DirectHost } from '../src/direct/peer.js'
import {
  DIRECT_PROTOCOL,
  controlPayload,
  decodeDirectFrame,
  encodeDirectFrame,
  readControl,
} from '../src/direct/protocol.js'
import { createRemoteRuntime } from '../src/remote-runtime.js'

const baseDevice = (overrides: Partial<Status['devices'][number]> = {}): Status['devices'][number] => ({
  id: 'dev-1',
  name: 'iPhone · Safari',
  createdAt: 1_700_000_000_000,
  lastSeenAt: 1_700_000_500_000,
  online: false,
  ...overrides,
})

describe('latencyTone', () => {
  it('maps thresholds to good (<100ms), fair (100-300ms), and poor (>300ms)', () => {
    expect(latencyTone(undefined)).toBeUndefined()
    expect(latencyTone(0)).toBeUndefined()
    expect(latencyTone(Number.NaN)).toBeUndefined()
    expect(latencyTone(12)).toBe('good')
    expect(latencyTone(99)).toBe('good')
    expect(latencyTone(100)).toBe('fair')
    expect(latencyTone(300)).toBe('fair')
    expect(latencyTone(301)).toBe('poor')
  })
})

it('shows localized route, activity and online state even without latency', () => {
  const row = (device: Status['devices'][number], locale = zh) => (
    <DeviceRow device={device} disabled={false} act={vi.fn()} locale={locale} />
  )
  const { rerender, container } = render(row(baseDevice()))
  expect(container.textContent).toContain('离线')
  expect(container.textContent).toContain('上次活跃')
  expect(screen.queryByText('在线')).toBeNull()
  rerender(row(baseDevice({ online: true, route: 'lan', latencyMs: 12 })))
  expect(container.textContent).toContain('局域网 · ')
  expect(screen.getByText('在线')).toBeTruthy()
  rerender(row(baseDevice({ online: true, route: 'public', latencyMs: 185 }), en))
  expect(container.textContent).toContain('Public · ')
  expect(screen.getByText('Online')).toBeTruthy()
  rerender(row(baseDevice({ online: true }), en))
  expect(screen.getByText('Online')).toBeTruthy()
})

describe('mobile remote summary latency', () => {
  it('propagates valid direct/upstream latency through createRemoteRuntime and ignores invalid readings', () => {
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
  })
  it('shows latency for the active route only', () => {
    render(
      <MobileControlCenter
        state={mobileStatus()}
        remote={{ phase: 'connected', route: 'direct', directLatencyMs: 14, upstreamLatencyMs: 180 }}
        disabled={false}
        workingAction=""
        feedback={null}
        copy={vi.fn()}
        act={vi.fn()}
        locale={zh}
      />,
    )
    expect(screen.getByText('14').closest('[data-tone]')?.getAttribute('data-tone')).toBe('good')
    expect(screen.getByText('14').parentElement?.textContent).toBe('14 ms')
    expect(screen.queryByText('180')).toBeNull()
  })
  it('shows /hosts switch link only on active self-hosted service origin', () => {
    const relayState: Status = {
      ...mobileStatus(),
      node: { ...mobileStatus().node, kind: 'service' },
      serviceNode: { origin: 'https://relay.example.com', connected: true, pendingPairings: [] },
    }
    expect(canOpenHostsPage(relayState, 'https://relay.example.com')).toBe(true)
    expect(canOpenHostsPage(relayState, 'https://gateway.example.com')).toBe(false)
    expect(canOpenHostsPage({ ...relayState, serviceNode: { origin: 'invalid' } }, 'https://relay.example.com')).toBe(
      false,
    )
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
    let onState: ((state: RTCDataChannelState) => void) | undefined
    const fakeChannel = {
      stateChanged: {
        subscribe: (fn: (state: RTCDataChannelState) => void) => {
          onState = fn
        },
      },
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
      onState?.('closed')
      expect(host.state()).toEqual([])
    } finally {
      void host.close()
      vi.useRealTimers()
    }
  })
})
