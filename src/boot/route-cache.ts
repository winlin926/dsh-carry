export type RouteLine = 'direct' | 'upstream'

export interface NetworkHint {
  type?: string
  physical?: string
  vpn?: boolean
  entry?: 'lan' | 'public'
  effectiveType?: string
}

export interface RouteMemoryEntry {
  line: RouteLine
  at: number
}

export interface RouteMemoryAccess {
  read(fingerprint: string): RouteMemoryEntry | undefined
  write(fingerprint: string, line: RouteLine, now?: number): void
  clear?(fingerprint: string): void
}

const STORAGE_KEY = 'dsh-rc-route-memory-v1'
const MAX_ENTRIES = 8
/** Remember a proven direct line long enough to cover a normal day's cold starts. */
export const ROUTE_MEMORY_TTL_MS = 24 * 60 * 60 * 1000
/**
 * Non-cellular fingerprints (e.g. `wifi:public`) do not distinguish SSID/subnet, so a negative
 * `upstream` memory must expire quickly to avoid locking out home LAN after using an external Wi-Fi.
 */
export const UPSTREAM_WIFI_MEMORY_TTL_MS = 5 * 60 * 1000

export function normalizeNetworkType(raw?: string): string {
  const value = (raw ?? '').trim().toLowerCase()
  if (!value) return 'unknown'
  if (value === 'wifi' || value === 'wi-fi' || value === 'wlan') return 'wifi'
  if (value === 'ethernet' || value === 'lan' || value === 'wired') return 'ethernet'
  if (value === 'cellular' || value === 'cell' || value === 'mobile') return 'cellular'
  if (value === 'none' || value === 'offline') return 'none'
  if (value === 'vpn') return 'vpn'
  if (value === 'other') return 'other'
  return 'unknown'
}

export function resolveNetworkState(hint: NetworkHint): { physical: string; vpn: boolean } {
  if (hint.physical !== undefined) {
    const physical = normalizeNetworkType(hint.physical)
    return { physical: physical === 'vpn' ? 'unknown' : physical, vpn: hint.vpn === true }
  }
  const type = normalizeNetworkType(hint.type)
  if (type === 'vpn') return { physical: 'unknown', vpn: true }
  return { physical: type, vpn: hint.vpn === true }
}

/** Stable per-network key so a successful line on Wi-Fi does not suppress probing on cellular or across VPN states. */
export function networkFingerprint(hint: NetworkHint): string {
  const legacyVpnOnly =
    hint.physical === undefined && hint.vpn === undefined && normalizeNetworkType(hint.type) === 'vpn'
  const { physical, vpn } = resolveNetworkState(hint)
  const net = legacyVpnOnly ? 'vpn' : vpn ? physical + '+vpn' : physical
  const entry = hint.entry === 'lan' || hint.entry === 'public' ? hint.entry : 'unknown'
  const effective =
    physical === 'unknown' && !legacyVpnOnly && typeof hint.effectiveType === 'string'
      ? hint.effectiveType.trim().toLowerCase().slice(0, 12)
      : ''
  return effective ? net + ':' + entry + ':' + effective : net + ':' + entry
}

export function freshRouteMemory(
  entry: RouteMemoryEntry | undefined,
  now = Date.now(),
  maxAgeMs = ROUTE_MEMORY_TTL_MS,
): RouteMemoryEntry | undefined {
  if (!entry || (entry.line !== 'direct' && entry.line !== 'upstream')) return undefined
  if (!Number.isFinite(entry.at)) return undefined
  const age = now - entry.at
  if (age < -60_000 || age > maxAgeMs) return undefined
  return entry
}

/**
 * Decide whether an automatic direct/LAN attempt is worthwhile.
 * - Same Wi-Fi/LAN without a fresh negative memory: attempt direct first.
 * - Plain cellular (without VPN): skip doomed LAN ICE attempts unless this network recently proved direct works.
 * - Cellular + VPN: allow a short direct/LAN probe (supports WireGuard/Tailscale while failing fast on local proxy VPNs).
 * - Negative `upstream` memory on non-plain-cellular networks uses a short TTL (5 min) because `wifi:public`
 *   and `cellular+vpn:public` span different SSIDs/tunnels; positive `direct` memory lasts 24h.
 * - Upstream failures always allow a direct fallback attempt.
 */
export function directAttemptAllowed(
  hint: NetworkHint,
  remembered: RouteMemoryEntry | undefined,
  upstreamFailures: number,
  now = Date.now(),
): boolean {
  if (upstreamFailures > 0) return true
  const { physical, vpn } = resolveNetworkState(hint)
  if (physical === 'none') return false
  const plainCellular = physical === 'cellular' && !vpn
  const ttl = remembered?.line === 'upstream' && !plainCellular ? UPSTREAM_WIFI_MEMORY_TTL_MS : ROUTE_MEMORY_TTL_MS
  const fresh = freshRouteMemory(remembered, now, ttl)
  if (fresh?.line === 'upstream') return false
  if (fresh?.line === 'direct') return true
  if (plainCellular) return false
  return true
}

interface StoredRouteMemory {
  version: number
  entries: Record<string, RouteMemoryEntry>
}

export function createLocalRouteMemory(storage?: Pick<Storage, 'getItem' | 'setItem'> | null): RouteMemoryAccess {
  let store: Pick<Storage, 'getItem' | 'setItem'> | null = storage ?? null
  if (storage === undefined) {
    try {
      store = typeof localStorage === 'undefined' ? null : localStorage
    } catch {
      store = null
    }
  }
  const load = (): StoredRouteMemory => {
    try {
      const parsed = JSON.parse(store?.getItem(STORAGE_KEY) ?? 'null') as Partial<StoredRouteMemory> | null
      if (parsed && parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') {
        return { version: 1, entries: parsed.entries }
      }
    } catch {
      /* corrupt or unavailable storage falls back to no memory */
    }
    return { version: 1, entries: {} }
  }
  return {
    read(fingerprint) {
      return freshRouteMemory(load().entries[fingerprint])
    },
    write(fingerprint, line, now = Date.now()) {
      if (!store) return
      const state = load()
      state.entries[fingerprint] = { line, at: now }
      const ordered = Object.entries(state.entries)
        .filter(([, entry]) => Boolean(freshRouteMemory(entry, now)))
        .sort((left, right) => right[1].at - left[1].at)
        .slice(0, MAX_ENTRIES)
      try {
        store.setItem(STORAGE_KEY, JSON.stringify({ version: 1, entries: Object.fromEntries(ordered) }))
      } catch {
        /* storage quota/privacy errors must never break networking */
      }
    },
    clear(fingerprint) {
      if (!store) return
      const state = load()
      if (!Object.hasOwn(state.entries, fingerprint)) return
      delete state.entries[fingerprint]
      try {
        store.setItem(STORAGE_KEY, JSON.stringify({ version: 1, entries: state.entries }))
      } catch {
        /* storage quota/privacy errors must never break networking */
      }
    },
  }
}
