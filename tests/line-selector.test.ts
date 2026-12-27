import { describe, expect, it } from 'vitest'
import { LineSelector } from '../src/boot/line-selector.js'

describe('LineSelector bidirectional RTT selection', () => {
  it('uses the same latency margin in both directions after settling', () => {
    for (const [slow, fast, switchLine] of [
      [40, 5, true],
      [30, 2, true],
      [8, 4, true],
      [5, 3, false],
      [40, 38, false],
      [900, 850, false],
    ] as const) {
      for (const start of ['direct', 'upstream'] as const) {
        const selector = new LineSelector()
        selector.line = start
        selector.markDirectConnected()
        const fromDirect = start === 'direct'
        for (const time of [1_000, 6_000, 11_000]) {
          selector.recordUpstreamSuccess(time, time + (fromDirect ? fast : slow))
          selector.recordDirectPong(time, time + (fromDirect ? slow : fast))
          selector.select(time + slow)
        }
        expect(selector.line !== start, `${start}: ${slow} -> ${fast}`).toBe(switchLine)
      }
    }
  })

  it('drops the direct recovery streak when a new upstream measurement closes the gap', () => {
    const selector = new LineSelector()
    selector.markDirectConnected()
    selector.recordUpstreamSuccess(1_000, 1_040)
    selector.recordDirectPong(1_000, 1_005)
    selector.recordUpstreamSuccess(11_000, 11_006)
    expect(selector.select(11_006).line).toBe('upstream')
    selector.recordUpstreamSuccess(12_000, 12_040)
    selector.recordDirectPong(12_000, 12_005)
    expect(selector.select(12_040).line).toBe('upstream')
  })

  it('waits for a fresh upstream result when the direct pong arrives first after probe backoff', () => {
    for (const latency of [5, 80]) {
      const selector = new LineSelector()
      selector.recordUpstreamSuccess(1_000, 1_005)
      selector.recordDirectPong(1_000, 1_001)
      selector.select(1_005)
      selector.markDirectConnected()
      for (const time of [21_000, 26_000]) {
        selector.recordDirectPong(time, time + 40)
        expect(selector.select(time + 40).line).toBe('direct')
      }
      selector.recordUpstreamSuccess(26_050, 26_050 + latency)
      expect(selector.select(26_050 + latency).line).toBe(latency === 5 ? 'upstream' : 'direct')
    }
  })

  it('defaults to lan auto-selection and picks a faster direct line immediately on first connect', () => {
    const selector = new LineSelector()
    expect(selector.preference).toBe('lan')
    selector.recordUpstreamSuccess(1_000, 1_100)
    selector.recordDirectPong(1_000, 1_050)
    expect(selector.select(1_100)).toEqual({ line: 'direct', changed: true })
  })

  it('does not force a slower direct line when upstream is faster', () => {
    const selector = new LineSelector('lan')
    selector.recordUpstreamSuccess(1_000, 1_060)
    selector.recordDirectPong(1_000, 1_100)
    selector.markDirectConnected()
    expect(selector.select(30_000)).toEqual({ line: 'upstream', changed: false })
  })

  it('switches immediately to a fast direct line before upstream has a lower sample', () => {
    const selector = new LineSelector('lan')
    selector.recordDirectPong(1_000, 1_050)
    expect(selector.select(1_050)).toEqual({ line: 'direct', changed: true })

    const returning = new LineSelector('lan')
    returning.markDirectConnected()
    returning.recordDirectPong(1_000, 1_050)
    expect(returning.select(10_999)).toEqual({ line: 'upstream', changed: false })
    expect(returning.select(11_000)).toEqual({ line: 'direct', changed: true })
  })

  it('waits 10s before automatically returning to a later, faster direct sample', () => {
    const selector = new LineSelector('lan')
    selector.recordUpstreamSuccess(1_000, 1_100)
    selector.recordDirectPong(1_000, 1_200)
    selector.markDirectConnected()
    expect(selector.select(1_100)).toEqual({ line: 'upstream', changed: false })
    selector.recordDirectPong(2_000, 2_050)
    expect(selector.select(11_999)).toEqual({ line: 'upstream', changed: false })
    expect(selector.select(12_000)).toEqual({ line: 'direct', changed: true })
  })

  it('keeps direct through 900ms vs 850ms samples that are not significantly worse', () => {
    const selector = new LineSelector('lan')
    selector.recordUpstreamSuccess(1_000, 1_850)
    selector.recordDirectPong(1_000, 1_010)
    expect(selector.select(1_850)).toEqual({ line: 'direct', changed: true })
    selector.markDirectConnected()
    selector.recordDirectPong(2_000, 2_900)
    selector.recordDirectPong(3_000, 3_900)
    expect(selector.select(3_900)).toEqual({ line: 'direct', changed: false })
  })

  it('falls back after two consecutive samples that are significantly worse than upstream', () => {
    const selector = new LineSelector('lan')
    selector.recordUpstreamSuccess(1_000, 1_200)
    selector.recordDirectPong(1_000, 1_010)
    expect(selector.select(1_200)).toEqual({ line: 'direct', changed: true })
    selector.markDirectConnected()
    selector.recordDirectPong(2_000, 2_900)
    expect(selector.select(2_900)).toEqual({ line: 'direct', changed: false })
    selector.recordDirectPong(3_000, 3_900)
    expect(selector.select(3_900)).toEqual({ line: 'upstream', changed: true })
  })

  it('never switches to a slower upstream line just because direct RTT crossed 800ms', () => {
    const selector = new LineSelector('lan')
    selector.recordUpstreamSuccess(1_000, 1_100)
    selector.recordDirectPong(1_000, 1_010)
    expect(selector.select(1_100)).toEqual({ line: 'direct', changed: true })
    selector.markDirectConnected()
    selector.recordUpstreamSuccess(2_000, 3_000)
    selector.recordDirectPong(3_000, 3_850)
    selector.recordDirectPong(4_000, 4_850)
    expect(selector.select(4_850)).toEqual({ line: 'direct', changed: false })
  })

  it('falls back immediately when the direct line errors or disconnects', () => {
    const selector = new LineSelector('lan')
    selector.recordUpstreamSuccess(1_000, 1_100)
    selector.recordDirectPong(1_000, 1_010)
    expect(selector.select(1_100)).toEqual({ line: 'direct', changed: true })
    selector.markDirectConnected()
    selector.resetDirect()
    expect(selector.select(1_500)).toEqual({ line: 'upstream', changed: true })
  })

  it('ignores marginal improvements but switches promptly after a failed automatic route', () => {
    const selector = new LineSelector()
    selector.markDirectConnected()
    selector.recordUpstreamSuccess(1000, 1040)
    selector.recordDirectPong(1000, 1038)
    expect(selector.select(15000).line).toBe('upstream')
    selector.recordUpstreamFailure()
    expect(selector.select(15001).line).toBe('direct')
  })

  it('respects a manual public lock even when direct is faster', () => {
    const selector = new LineSelector('public')
    selector.recordUpstreamSuccess(1_000, 1_100)
    selector.recordDirectPong(1_000, 1_050)
    selector.markDirectConnected()
    expect(selector.select(30_000)).toEqual({ line: 'upstream', changed: false })
  })
})
