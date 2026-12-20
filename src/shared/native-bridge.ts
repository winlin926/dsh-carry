/** Browser-safe contract between the web plugin and the dsh-carry native shell. */
export type NativePlatform = 'android' | 'ios' | 'harmony'

export interface DshCarryNativeBridge {
  getBridgeVersion(): number
  getPlatform(): NativePlatform
  getAppVersion(): string
  setKeepScreenOn(enabled: boolean): boolean
  openPreview?(url: string): boolean
  openHostList?(): void
  /** Optional v1 extension: JSON `{"enabled":boolean,"permissionGranted":boolean}` for background alerts. */
  getBackgroundNotifyState?(): string
  /** Optional v1 extension: enable/disable the lightweight background alert service. */
  setBackgroundNotifyEnabled?(enabled: boolean): boolean
  /** Optional v1 extension: cleaned, human-friendly device name from the native shell. */
  getDeviceName?(): string
  /** Optional v1 extension: pushes the current boot stage JSON to the native startup screen. */
  reportBootState?(jsonPayload: string): void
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
