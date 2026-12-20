import { describe, expect, it } from 'vitest'
import { LineSelector } from '../src/boot/line-selector.js'

describe('LineSelector bidirectional RTT selection', () => {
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

  it('respects a manual public lock even when direct is faster', () => {
    const selector = new LineSelector('public')
    selector.recordUpstreamSuccess(1_000, 1_100)
    selector.recordDirectPong(1_000, 1_050)
    selector.markDirectConnected()
    expect(selector.select(30_000)).toEqual({ line: 'upstream', changed: false })
  })
})
