/** Browser-safe contract between the web plugin and the dsh-carry native shell. */
export type NativePlatform = 'android' | 'ios' | 'harmony'

export interface DshCarryNativeBridge {
  getBridgeVersion(): number
  getPlatform(): NativePlatform
  getAppVersion(): string
  setKeepScreenOn(enabled: boolean): boolean
  openPreview?(url: string): boolean
  openHostList?(): void
  reportAccessRevoked?(): boolean
  requestPublicEntry?(): boolean
  /** Optional v1 extension: JSON `{"enabled":boolean,"permissionGranted":boolean}` for background alerts. */
  getBackgroundNotifyState?(): string
  /** Optional v1 extension: enable/disable the lightweight background alert service. */
  setBackgroundNotifyEnabled?(enabled: boolean): boolean
  /** Optional v1 extension: cleaned, human-friendly device name from the native shell. */
  getDeviceName?(): string
  /** Optional v1 extension: pushes the current boot stage JSON to the native startup screen. */
  reportBootState?(jsonPayload: string): void
  /** Optional v1 extension: reports a cold-start milestone to the native timing recorder. */
  reportLaunchTiming?(jsonPayload: string): boolean
  /** Optional v1 extension: current Android transport label (wifi/cellular/ethernet/vpn/none). */
  getNetworkType?(): string
  /** Optional v1 extension: JSON `{"physical":"wifi"|"ethernet"|"cellular"|"none"|"unknown","vpn":boolean}` for transport + VPN detection. */
  getNetworkState?(): string
  /** Optional v1 extension: opens the native full-screen App Settings page without closing the current session. */
  openAppSettings?(): boolean
  /** Optional v1 extension: opens the native in-app update dialog (using the connected host for LAN acceleration). */
  openAppUpdate?(): boolean
  /** Optional v1 extension: replies to a native back-press query from the Android shell. */
  replyBack?(requestId: string, consumed: boolean): void
}

const NATIVE_PLATFORMS: readonly NativePlatform[] = ['android', 'ios', 'harmony']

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
