/** Browser-safe contract between the web plugin and the dsh-carry native shell. */
export type NativePlatform = 'android' | 'ios' | 'harmony'

export interface DshCarryNativeBridge {
  getBridgeVersion(): number
  getPlatform(): NativePlatform
  getAppVersion(): string
  /** Empty when the app has no pending update. Older bridges leave update checks to the panel. */
  getAvailableAppVersion?(): string
  setKeepScreenOn(enabled: boolean): boolean
  openPreview?(url: string): boolean
  openHostList?(mode?: 'pick'): void
  /** A completed sample of the current HTTP entry, never the WebRTC channel. */
  reportEntryLatency?(ms: number, generation: number): void
  reportAccessRevoked?(): boolean
  requestPublicEntry?(): boolean
  /** Optional v1 extension: Optional targetName identifies the monitored computer on multi-host phones. */
  getBackgroundNotifyState?(): string
  /** Optional v1 extension: enable/disable the lightweight background alert service. */
  setBackgroundNotifyEnabled?(enabled: boolean): boolean
  /** Optional v1 extension: cleaned, human-friendly device name from the native shell. */
  getDeviceName?(): string
  /** Available on the app's LAN pairing page for an HTTPS gateway. */
  getPairingBootstrapKey?(): string
  /** Optional v1 extension: pushes the current boot stage JSON to the native startup screen. */
  reportBootState?(jsonPayload: string): void
  /** Optional v1 extension: reports a cold-start milestone to the native timing recorder. */
  reportLaunchTiming?(jsonPayload: string): boolean
  /** Optional v1 extension: current Android transport label (wifi/cellular/ethernet/vpn/none). */
  getNetworkType?(): string
  /** Optional v1 extension: JSON `{"physical":"wifi"|"ethernet"|"cellular"|"none"|"unknown","vpn":boolean}` for transport + VPN detection. */
  getNetworkState?(): string
  /** Optional v1 extension: opens the native full-screen App Settings page without closing the current session. */
  openAppSettings?(section?: 'routes'): boolean
  /** Present when the native shell manages routes for this computer. No origin is exposed. */
  getRoutePreference?(): string
  /** Optional v1 extension: opens the native in-app update dialog (using the connected host for LAN acceleration). */
  openAppUpdate?(): boolean
  /** Optional v1 extension: replies to a native back-press query from the Android shell. */
  replyBack?(requestId: string, consumed: boolean): void
}

export function getNativeRoutePreference(
  bridge = getNativeBridge(),
): 'auto' | 'lan-only' | 'public-only' | 'lan' | 'public' | undefined {
  try {
    const pref = bridge?.getRoutePreference?.()
    if (pref === 'auto' || pref === 'lan-only' || pref === 'public-only' || pref === 'lan' || pref === 'public')
      return pref
  } catch {
    /* Older bridges use the web controls. */
  }
}

export type PhysicalNetworkType = 'wifi' | 'ethernet' | 'cellular' | 'none' | 'unknown'

export interface NativeNetworkState {
  physical: PhysicalNetworkType
  vpn: boolean
}

const NATIVE_PLATFORMS: readonly NativePlatform[] = ['android', 'ios', 'harmony']

function normalizePhysicalNetwork(raw: unknown): PhysicalNetworkType {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (value === 'wifi' || value === 'wi-fi' || value === 'wlan') return 'wifi'
  if (value === 'ethernet' || value === 'lan' || value === 'wired') return 'ethernet'
  if (value === 'cellular' || value === 'cell' || value === 'mobile') return 'cellular'
  if (value === 'none' || value === 'offline') return 'none'
  return 'unknown'
}

export function getNativeNetworkState(
  bridge: DshCarryNativeBridge | null = getNativeBridge(),
): NativeNetworkState | null {
  if (!bridge) return null
  try {
    const rawState = bridge.getNetworkState?.()
    if (typeof rawState === 'string' && rawState.trim()) {
      const parsed = JSON.parse(rawState) as { physical?: unknown; vpn?: unknown } | null
      if (parsed && typeof parsed === 'object') {
        return {
          physical: normalizePhysicalNetwork(parsed.physical),
          vpn: parsed.vpn === true,
        }
      }
    }
  } catch {
    /* fall back to legacy getNetworkType() */
  }
  try {
    const rawType = bridge.getNetworkType?.()
    if (typeof rawType === 'string' && rawType.trim()) {
      const value = rawType.trim().toLowerCase()
      if (value === 'vpn') return { physical: 'unknown', vpn: true }
      return { physical: normalizePhysicalNetwork(value), vpn: false }
    }
  } catch {
    /* bridge method unavailable */
  }
  return null
}

export function isNativeShell(): boolean {
  return typeof navigator !== 'undefined' && /\bDshCarry\//.test(navigator.userAgent ?? '')
}

export function getNativeBridge(): DshCarryNativeBridge | null {
  if (typeof window === 'undefined') return null
  try {
    const native = (window as Window & { dshCarryNative?: Partial<DshCarryNativeBridge> | null }).dshCarryNative
    if (
      !native ||
      typeof native.getBridgeVersion !== 'function' ||
      typeof native.getPlatform !== 'function' ||
      typeof native.getAppVersion !== 'function' ||
      typeof native.setKeepScreenOn !== 'function'
    ) {
      return null
    }
    if (native.getBridgeVersion() !== 1) return null
    if (!NATIVE_PLATFORMS.includes(native.getPlatform() as NativePlatform)) return null
    return native as DshCarryNativeBridge
  } catch {
    return null
  }
}
