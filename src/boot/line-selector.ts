export type DirectRouteLine = 'direct' | 'upstream'
export type RoutePreference = 'lan' | 'public'

const SLOW_RTT_MS = 800
const SLOW_STREAK_THRESHOLD = 2
const UPSTREAM_FAILURES_TO_FALLBACK = 3
const RECOVERY_DEBOUNCE_MS = 10_000
const UPSTREAM_FRESH_MS = 5_000
const FAST_DIRECT_RTT_MS = 150
const DIRECT_WORSE_FACTOR = 1.5
const DIRECT_WORSE_OFFSET_MS = 30

function normalizeLatencyMs(value: number): number | undefined {
  return Number.isFinite(value) && value >= 0 ? Math.max(1, Math.round(value)) : undefined
}

/**
 * Pure dual-route RTT hysteresis state machine.
 * Decides between the direct WebRTC DataChannel ('direct') and the HTTP/WS entry ('upstream')
 * while respecting manual preference switches, 10s auto-recovery debounce, and bidirectional RTT
 * comparison (direct falls back when consistently slow or significantly worse; upstream returns
 * to direct only when direct is actually faster).
 */
export class LineSelector {
  line: DirectRouteLine = 'upstream'
  preference: RoutePreference
  preferenceSwitchPending = false
  ready = false
  hasConnected = false

  directLatency = Infinity
  directHealthySince = 0
  directSlow = 0
  directWorse = 0

  upstreamLatency = Infinity
  upstreamHealthySince = 0
  upstreamFailures = 0
  healthyUntil = 0

  constructor(initialPreference: RoutePreference = 'lan') {
    this.preference = initialPreference
  }

  get directLatencyMs(): number | undefined {
    return normalizeLatencyMs(this.directLatency)
  }

  get upstreamLatencyMs(): number | undefined {
    return normalizeLatencyMs(this.upstreamLatency)
  }

  get isUpstreamHealthy(): boolean {
    return this.upstreamHealthySince > 0 && this.upstreamFailures === 0
  }

  isUpstreamFresh(now = Date.now()): boolean {
    return now < this.healthyUntil
  }

  setPreference(next: RoutePreference): boolean {
    if (next === this.preference) return false
    this.preference = next
    this.preferenceSwitchPending = true
    return true
  }

  recordUpstreamSuccess(started: number, now: number, preferredHeader?: string | null): { preferenceChanged: boolean } {
    const preferenceChanged =
      preferredHeader === 'lan' || preferredHeader === 'public' ? this.setPreference(preferredHeader) : false
    this.upstreamLatency = Math.max(0, now - started)
    this.upstreamFailures = 0
    // A completed response is healthy even when the public link is slow. Latency is useful for
    // preferring an already-working direct line, but it must never masquerade as an outage.
    this.upstreamHealthySince = this.upstreamHealthySince || started || now || 1
    this.healthyUntil = now + UPSTREAM_FRESH_MS
    return { preferenceChanged }
  }

  recordUpstreamFailure(): void {
    this.healthyUntil = 0
    this.upstreamFailures++
    this.upstreamHealthySince = 0
    this.upstreamLatency = Infinity
  }

  invalidateUpstream(): void {
    this.healthyUntil = 0
    this.upstreamHealthySince = 0
  }

  recordDirectPong(probeStarted: number, now: number): { initial: boolean } {
    this.directLatency = Math.max(0, now - probeStarted)
    const direct = normalizeLatencyMs(this.directLatency)
    const upstream = normalizeLatencyMs(this.upstreamLatency)
    const worseThanUpstream =
      direct !== undefined && upstream !== undefined && direct > upstream * DIRECT_WORSE_FACTOR + DIRECT_WORSE_OFFSET_MS
    const slow = this.directLatency >= SLOW_RTT_MS
    this.directSlow = slow ? this.directSlow + 1 : 0
    this.directWorse = worseThanUpstream ? this.directWorse + 1 : 0
    if (slow || worseThanUpstream) this.directHealthySince = 0
    else if (!this.directHealthySince) this.directHealthySince = probeStarted
    const initial = !this.ready
    this.ready = true
    return { initial }
  }

  markDirectConnected(): void {
    this.hasConnected = true
  }

  resetDirect(): void {
    this.ready = false
    this.directHealthySince = 0
    this.directLatency = Infinity
    this.directSlow = 0
    this.directWorse = 0
  }

  /** Direct is a viable choice only when it is measured faster than upstream, or fast enough before upstream is sampled. */
  private directPreferred(): boolean {
    if (!this.ready) return false
    const direct = normalizeLatencyMs(this.directLatency)
    const upstream = normalizeLatencyMs(this.upstreamLatency)
    if (direct === undefined) return false
    if (upstream !== undefined) return direct <= upstream
    return direct < FAST_DIRECT_RTT_MS
  }

  select(now = Date.now()): { line: DirectRouteLine; changed: boolean } {
    const previous = this.line
    if (this.line === 'direct') {
      const upstreamRecovered = this.upstreamHealthySince > 0 && this.upstreamFailures === 0
      const direct = normalizeLatencyMs(this.directLatency)
      const upstream = normalizeLatencyMs(this.upstreamLatency)
      const directWorse =
        this.directWorse >= SLOW_STREAK_THRESHOLD &&
        upstreamRecovered &&
        direct !== undefined &&
        upstream !== undefined &&
        direct > upstream * DIRECT_WORSE_FACTOR + DIRECT_WORSE_OFFSET_MS
      if (
        !this.ready ||
        directWorse ||
        (this.preference === 'public' &&
          upstreamRecovered &&
          (this.preferenceSwitchPending || now - this.upstreamHealthySince >= RECOVERY_DEBOUNCE_MS))
      ) {
        this.line = 'upstream'
      }
    } else if (this.ready) {
      if (this.upstreamFailures >= UPSTREAM_FAILURES_TO_FALLBACK) {
        this.line = 'direct'
      } else if (this.preference !== 'public' && this.preferenceSwitchPending) {
        this.line = 'direct'
      } else if (
        this.preference !== 'public' &&
        this.directPreferred() &&
        this.directHealthySince > 0 &&
        (!this.hasConnected || now - this.directHealthySince >= RECOVERY_DEBOUNCE_MS)
      ) {
        this.line = 'direct'
      }
    }

    if (
      this.preferenceSwitchPending &&
      ((this.preference === 'public' && this.line === 'upstream') ||
        (this.preference === 'lan' && this.line === 'direct'))
    ) {
      this.preferenceSwitchPending = false
    }

    return { line: this.line, changed: this.line !== previous }
  }
}
