import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLaunchTiming } from '../src/boot/launch-timing.js'

function bridge(report: (payload: string) => boolean | void) {
  return {
    getBridgeVersion: () => 1,
    getPlatform: () => 'android',
    getAppVersion: () => '1.3.0',
    setKeepScreenOn: () => true,
    reportLaunchTiming: report,
  }
}

describe('web launch timing emitter', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('buffers native milestones until the bridge is ready, then flushes once each', () => {
    const target = new EventTarget()
    vi.stubGlobal('window', Object.assign(target, { dshCarryNative: undefined as unknown }))
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 DshCarry/1.3.0', onLine: true })
    const received: string[] = []
    const mark = createLaunchTiming()
    mark('graph_ready', { total: 116, check: 'same' })
    mark('ready', { route: 'upstream' })
    expect(received).toHaveLength(0)
    ;(window as unknown as { dshCarryNative: unknown }).dshCarryNative = bridge((payload) => {
      received.push(payload)
      return true
    })
    window.dispatchEvent(new Event('dsh-rc-native-ready'))
    expect(received).toHaveLength(2)
    const first = JSON.parse(received[0]!) as Record<string, unknown>
    expect(first.event).toBe('graph_ready')
    expect(first.total).toBe(116)
    expect(first.check).toBe('same')
    expect(typeof first.pageMs).toBe('number')
    expect(JSON.parse(received[1]!).event).toBe('ready')
    window.dispatchEvent(new Event('dsh-rc-native-ready'))
    expect(received).toHaveLength(2)
  })

  it('is a no-op in ordinary browsers and tolerates an older native bridge', () => {
    const target = new EventTarget()
    vi.stubGlobal('window', target)
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Firefox/150.0', onLine: true })
    const mark = createLaunchTiming()
    expect(() => mark('ready')).not.toThrow()

    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 DshCarry/1.3.0', onLine: true })
    const legacy = bridge(() => true)
    delete (legacy as { reportLaunchTiming?: unknown }).reportLaunchTiming
    ;(window as unknown as { dshCarryNative: unknown }).dshCarryNative = legacy
    expect(() => mark('graph_ready')).not.toThrow()
  })
})
