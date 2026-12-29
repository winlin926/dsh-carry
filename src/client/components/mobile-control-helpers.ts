import { clearMobileAssetCaches } from '../../pwa-paths.js'
import type { RemoteRuntime } from '../../remote-runtime.js'
import type { MobileStatus } from '../../shared/manage-contract.js'
import type { DshCarryNativeBridge } from '../../shared/native-bridge.js'

export const WAKELOCK_KEY = 'dsh-rc-wakelock'
export const PUSH_ENABLED_KEY = 'dsh-rc-push-enabled'
export const LOCAL_NOTIFY_KEY = 'dsh-rc-local-notify'
export const HTTP_ALERTS_KEY = 'dsh-rc-http-alerts'
export const HAS_HOSTS_SESSION_KEY = 'dsh-rc-has-hosts'
export const ANDROID_APP_DISMISSED_KEY = 'dsh-rc-android-app-dismissed'
export const ANDROID_UPDATE_DISMISSED_PREFIX = 'dsh-rc-android-update-dismissed:'
export const PUSH_WORKER_TIMEOUT_MS = 10_000

export function openNativeSettings(bridge: DshCarryNativeBridge, section?: 'routes'): boolean {
  try {
    return bridge.openAppSettings?.(section) === true
  } catch {
    // The native bridge can disconnect while the panel stays open.
    return false
  }
}

/** `serviceWorker.ready` never rejects when no worker activates; bound it with a deadline. */
export async function waitForPushRegistration<T extends { active: unknown }>(
  registration: T,
  timeoutMs = PUSH_WORKER_TIMEOUT_MS,
  failureMessage = '推送服务启动超时，请稍后重试。',
): Promise<T> {
  if (registration.active) return registration
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(failureMessage)), timeoutMs)
  })
  try {
    return await Promise.race([navigator.serviceWorker.ready.then(() => registration), timeout])
  } finally {
    clearTimeout(timer)
  }
}

export async function clearBrowserCaches(): Promise<number> {
  return clearMobileAssetCaches()
}

export async function cleanupLocalPushSubscription(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration()
    const existing = await reg?.pushManager?.getSubscription()
    await existing?.unsubscribe()
  } catch {
    /* local unsubscribe is best-effort once the Host revoked the subscription */
  }
}

export interface NativeBackgroundNotifyState {
  targetName?: string
  enabled: boolean
  permissionGranted: boolean
}

export interface NativeBackgroundNotifyUi extends NativeBackgroundNotifyState {
  error: string
  pending?: boolean
}

export function parseNativeBackgroundNotifyState(raw: unknown): NativeBackgroundNotifyState | null {
  if (typeof raw !== 'string') return null
  try {
    const row = JSON.parse(raw) as Partial<NativeBackgroundNotifyState> | null
    if (typeof row?.enabled !== 'boolean' || typeof row.permissionGranted !== 'boolean') return null
    const targetName = typeof row.targetName === 'string' ? row.targetName.trim().slice(0, 100) : ''
    return { enabled: row.enabled, permissionGranted: row.permissionGranted, ...(targetName ? { targetName } : {}) }
  } catch {
    return null
  }
}

/** Convert a VAPID base64url public key into a Uint8Array for `PushManager.subscribe`. */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const output = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i)
  return output
}

/** Encode a PushSubscription key ArrayBuffer into unpadded base64url. */
export function arrayBufferToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return ''
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function isStandalonePwa(): boolean {
  return (
    globalThis.window?.matchMedia?.('(display-mode: standalone)').matches ||
    (globalThis.navigator as Navigator & { standalone?: boolean })?.standalone === true
  )
}

export function isIosBrowser(): boolean {
  const nav = globalThis.navigator
  return /iPhone|iPad|iPod/i.test(nav?.userAgent ?? '') || (nav?.platform === 'MacIntel' && nav.maxTouchPoints > 1)
}

export function isAndroidBrowser(userAgent = globalThis.navigator?.userAgent ?? ''): boolean {
  return /Android/i.test(userAgent)
}

export function isWeChatBrowser(userAgent = globalThis.navigator?.userAgent ?? ''): boolean {
  return /MicroMessenger/i.test(userAgent)
}

/** Only a same-origin /rc/app-download/ capability URL may be launched by the LAN relay button. */
export function resolveSameOriginAndroidDownload(rawUrl: string, pageOrigin?: string): string | null {
  try {
    const origin = pageOrigin ?? globalThis.window?.location?.origin ?? globalThis.location?.origin
    const url = new URL(rawUrl, origin)
    if (!url.pathname.startsWith('/rc/app-download/')) return null
    if (!origin || url.origin !== origin) return null
    return url.href
  } catch {
    return null
  }
}

/** Click a hidden anchor so async LAN preparation still starts a browser download instead of navigating away. */
export function triggerAndroidApkDownload(url: string): boolean {
  const doc = globalThis.document
  if (!doc?.createElement || !doc.body) return false
  try {
    const anchor = doc.createElement('a')
    anchor.href = url
    anchor.rel = 'noopener noreferrer'
    anchor.style.display = 'none'
    doc.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    return true
  } catch {
    return false
  }
}

export function canOpenHostsPage(state: MobileStatus, pageOrigin = globalThis.location?.origin): boolean {
  if (state.local) return false
  const relayOrigin = state.serviceNode?.origin
  if (!relayOrigin) return state.node.kind === 'service'
  if (!pageOrigin) return false
  try {
    return new URL(relayOrigin).origin === new URL(pageOrigin).origin
  } catch {
    return false
  }
}

export function readStorage(key: string): string | null {
  try {
    return globalThis.window?.localStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}

export function writeStorage(key: string, value: string): void {
  try {
    globalThis.window?.localStorage?.setItem(key, value)
  } catch {
    /* storage optional */
  }
}

export function readWakeLockBootState(): { active?: boolean; error?: 'unsupported' | 'failed' } | undefined {
  return (
    globalThis.window as Window & { __DSH_RC_WAKELOCK_STATE__?: { active?: boolean; error?: 'unsupported' | 'failed' } }
  )?.__DSH_RC_WAKELOCK_STATE__
}

export function measureBrowserRoutes(entry: 'lan' | 'public', allowDirect: boolean) {
  const runtime = (window as Window & { __DSH_RC_CONNECTION__?: RemoteRuntime }).__DSH_RC_CONNECTION__
  if (!runtime?.measureRoute) {
    // Older boot scripts may fall back to another line during a check.
    return [{ route: 'current' as const, reading: runtime?.reprobe?.() }]
  }
  const routes: { route: 'lan' | 'public' | 'direct'; reading: Promise<number | undefined> | undefined }[] = [
    { route: entry, reading: runtime.measureRoute('entry') },
  ]
  const direct = allowDirect && runtime.measureRoute('direct')
  if (direct) routes.push({ route: 'direct', reading: direct })
  return routes
}

/** Returns true when `installed` is a valid semver strictly older than `latest`. */
export function isOlderAppVersion(installed: string, latest: string): boolean {
  const parse = (raw: string): number[] | null => {
    const core = raw.trim().replace(/^v/i, '').split(/[-+]/)[0] ?? ''
    if (!/^\d+(\.\d+)*$/.test(core)) return null
    return core.split('.').map((part) => Number(part))
  }
  const a = parse(installed)
  const b = parse(latest)
  if (!a || !b) return false
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0
    const bv = b[i] ?? 0
    if (av !== bv) return av < bv
  }
  return false
}
