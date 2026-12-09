export type DirectRouteLine = 'direct' | 'upstream'
export type RoutePreference = 'lan' | 'public'

export interface LineSelectorSnapshot {
  line: DirectRouteLine
  preference: RoutePreference
  ready: boolean
  directLatencyMs?: number
  upstreamLatencyMs?: number
  upstreamFailures: number
}

const SLOW_RTT_MS = 1_500
const SLOW_STREAK_THRESHOLD = 3
const UPSTREAM_FAILURES_TO_FALLBACK = 2
const RECOVERY_DEBOUNCE_MS = 30_000
const UPSTREAM_FRESH_MS = 5_000

function normalizeLatencyMs(value: number): number | undefined {
  return Number.isFinite(value) && value >= 0 ? Math.max(1, Math.round(value)) : undefined
}

/**
 * Pure dual-route RTT hysteresis state machine.
 * Decides between the direct WebRTC DataChannel ('direct') and the HTTP/WS entry ('upstream')
 * while respecting manual preference switches, 30s auto-recovery debounce, and 2x latency hysteresis.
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

  upstreamLatency = Infinity
  upstreamHealthySince = 0
  upstreamFailures = 0
  upstreamSlow = 0
  healthyUntil = 0

  constructor(initialPreference: RoutePreference) {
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
    this.upstreamSlow = this.upstreamLatency >= SLOW_RTT_MS ? this.upstreamSlow + 1 : 0
    this.upstreamHealthySince = this.upstreamSlow ? 0 : this.upstreamHealthySince || started
    this.healthyUntil = this.upstreamSlow ? 0 : now + UPSTREAM_FRESH_MS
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
    this.directSlow = this.directLatency >= SLOW_RTT_MS ? this.directSlow + 1 : 0
    if (!this.directHealthySince && !this.directSlow) this.directHealthySince = probeStarted
    if (this.directSlow) this.directHealthySince = 0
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
  }

  select(now = Date.now()): { line: DirectRouteLine; changed: boolean } {
    const previous = this.line
    if (this.line === 'direct') {
      if (
        !this.ready ||
        (this.directSlow >= SLOW_STREAK_THRESHOLD && this.upstreamLatency * 2 < this.directLatency) ||
        (this.preference === 'public' &&
          this.upstreamHealthySince > 0 &&
          (this.preferenceSwitchPending || now - this.upstreamHealthySince >= RECOVERY_DEBOUNCE_MS))
      ) {
        this.line = 'upstream'
      }
    } else if (
      this.ready &&
      (this.upstreamFailures >= UPSTREAM_FAILURES_TO_FALLBACK ||
        (this.upstreamSlow >= SLOW_STREAK_THRESHOLD && this.directLatency * 2 < this.upstreamLatency) ||
        (this.preference === 'lan' &&
          (!this.hasConnected ||
            (this.directHealthySince > 0 &&
              (this.preferenceSwitchPending || now - this.directHealthySince >= RECOVERY_DEBOUNCE_MS)))))
    ) {
      this.line = 'direct'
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

  snapshot(): LineSelectorSnapshot {
    return {
      line: this.line,
      preference: this.preference,
      ready: this.ready,
      ...(this.directLatencyMs !== undefined ? { directLatencyMs: this.directLatencyMs } : {}),
      ...(this.upstreamLatencyMs !== undefined ? { upstreamLatencyMs: this.upstreamLatencyMs } : {}),
      upstreamFailures: this.upstreamFailures,
    }
  }
}
