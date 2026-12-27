export type DirectRouteLine = 'direct' | 'upstream'
export type RoutePreference = 'lan' | 'public'

const SLOW_RTT_MS = 800
const WORSE_SAMPLES = 2
const UPSTREAM_FAILURES_TO_FALLBACK = 3
const RECOVERY_DEBOUNCE_MS = 10_000
const UPSTREAM_FRESH_MS = 5_000
const FAST_DIRECT_RTT_MS = 150

// Same margin as Android's LanEntryPolicy. Ignore timer noise and small relative changes.
function faster(current: number, candidate: number): boolean {
  return current - candidate >= Math.max(3, current / 10)
}

/** Compare the in-page WebRTC channel with its HTTP/WS entry without flapping on RTT noise. */
export class LineSelector {
  line: DirectRouteLine = 'upstream'
  preference: RoutePreference
  preferenceSwitchPending = false
  hasConnected = false

  directLatencyMs?: number
  directHealthySince = 0
  directWorse = 0

  upstreamLatencyMs?: number
  upstreamHealthySince = 0
  upstreamFailures = 0
  healthyUntil = 0

  constructor(initialPreference: RoutePreference = 'lan') {
    this.preference = initialPreference
  }

  get ready(): boolean {
    return this.directLatencyMs !== undefined
  }

  get directSlow(): boolean {
    return (this.directLatencyMs ?? 0) >= SLOW_RTT_MS
  }

  get isUpstreamHealthy(): boolean {
    return this.upstreamLatencyMs !== undefined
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
    this.upstreamLatencyMs = Math.max(1, Math.round(now - started))
    this.upstreamFailures = 0
    // The HTTP response and direct pong may arrive in either order. A newer
    // measurement can invalidate a streak, but must not count the same pong twice.
    if (this.directLatencyMs !== undefined) {
      if (!faster(this.upstreamLatencyMs, this.directLatencyMs)) this.directHealthySince = 0
      if (!faster(this.directLatencyMs, this.upstreamLatencyMs)) this.directWorse = 0
    }
    // A completed response is healthy even when the public link is slow. Latency is useful for
    // preferring an already-working direct line, but it must never masquerade as an outage.
    this.upstreamHealthySince = this.upstreamHealthySince || started || now || 1
    this.healthyUntil = now + UPSTREAM_FRESH_MS
    return { preferenceChanged }
  }

  recordUpstreamFailure(): void {
    this.invalidateUpstream()
    this.upstreamFailures++
  }

  invalidateUpstream(): void {
    this.healthyUntil = 0
    this.upstreamHealthySince = 0
    this.upstreamLatencyMs = undefined
    this.directWorse = 0
    this.directHealthySince = 0
  }

  recordDirectPong(probeStarted: number, now: number): void {
    const direct = Math.max(1, Math.round(now - probeStarted))
    this.directLatencyMs = direct
    const upstream = this.upstreamLatencyMs
    this.directWorse = upstream !== undefined && faster(direct, upstream) ? this.directWorse + 1 : 0
    const preferred =
      upstream === undefined ? !this.directSlow : this.hasConnected ? faster(upstream, direct) : direct <= upstream
    if (!preferred) this.directHealthySince = 0
    else if (!this.directHealthySince) this.directHealthySince = probeStarted
  }

  markDirectConnected(): void {
    this.hasConnected = true
  }

  resetDirect(): void {
    this.directHealthySince = 0
    this.directLatencyMs = undefined
    this.directWorse = 0
  }

  select(now = Date.now()): { line: DirectRouteLine; changed: boolean } {
    const previous = this.line
    const direct = this.directLatencyMs
    const upstream = this.upstreamLatencyMs
    if (this.line === 'direct') {
      if (
        !this.ready ||
        (this.directWorse >= WORSE_SAMPLES && this.isUpstreamFresh(now)) ||
        (this.preference === 'public' &&
          this.isUpstreamHealthy &&
          (this.preferenceSwitchPending || now - this.upstreamHealthySince >= RECOVERY_DEBOUNCE_MS))
      ) {
        this.line = 'upstream'
      }
    } else if (direct !== undefined) {
      if (this.upstreamFailures >= (this.preference === 'public' ? UPSTREAM_FAILURES_TO_FALLBACK : 1)) {
        this.line = 'direct'
      } else if (this.preference === 'lan') {
        const preferred = upstream === undefined ? direct < FAST_DIRECT_RTT_MS : direct <= upstream
        const stable =
          this.directHealthySince > 0 && (!this.hasConnected || now - this.directHealthySince >= RECOVERY_DEBOUNCE_MS)
        if (preferred && (this.preferenceSwitchPending || stable)) this.line = 'direct'
        this.preferenceSwitchPending = false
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
