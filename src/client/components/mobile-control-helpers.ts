import { ASSET_CACHE_PREFIX, PWA_WORKER_PATH } from '../../pwa-paths.js'
import type { Status } from '../model.js'

export const WAKELOCK_KEY = 'dsh-rc-wakelock'
export const PUSH_ENABLED_KEY = 'dsh-rc-push-enabled'
export const LOCAL_NOTIFY_KEY = 'dsh-rc-local-notify'
export const HTTP_ALERTS_KEY = 'dsh-rc-http-alerts'
export const HAS_HOSTS_SESSION_KEY = 'dsh-rc-has-hosts'
export const ANDROID_APP_DISMISSED_KEY = 'dsh-rc-android-app-dismissed'
export const ANDROID_UPDATE_DISMISSED_PREFIX = 'dsh-rc-android-update-dismissed:'
export const PWA_SW_PATH = PWA_WORKER_PATH
export const PUSH_WORKER_TIMEOUT_MS = 10_000
const CACHE_CLEAR_SW_TIMEOUT_MS = 1_500

export function canClearAssetCache(): boolean {
  const store = (globalThis as { caches?: { keys?: unknown; delete?: unknown } }).caches
  return typeof store?.keys === 'function' && typeof store?.delete === 'function'
}

/**
 * Deletes only Carry's versioned asset CacheStorage buckets (`dsh-rc-assets*`),
 * leaving pairing cookies and local preferences intact.
 */
export async function clearMobileAssetCaches(): Promise<number> {
  const store = (globalThis as { caches?: Pick<CacheStorage, 'keys' | 'delete'> }).caches
  if (!store || typeof store.keys !== 'function' || typeof store.delete !== 'function') return 0
  const names = await store.keys()
  const targets = names.filter((name) => name.startsWith(ASSET_CACHE_PREFIX))
  const results = await Promise.all(targets.map((name) => store.delete(name)))
  let cleared = results.filter(Boolean).length

  // Best-effort notify the controlling service worker in case it holds an open cache bucket.
  const controller = globalThis.navigator?.serviceWorker?.controller
  if (controller && typeof controller.postMessage === 'function' && typeof MessageChannel === 'function') {
    const swCleared = await new Promise<number>((resolve) => {
      let settled = false
      const channel = new MessageChannel()
      const finish = (value: number) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        channel.port1.close()
        resolve(value)
      }
      const timer = setTimeout(() => finish(0), CACHE_CLEAR_SW_TIMEOUT_MS)
      channel.port1.onmessage = (event) => {
        const count = typeof event.data?.cleared === 'number' ? event.data.cleared : 0
        finish(count)
      }
      try {
        controller.postMessage({ type: 'dsh-clear-asset-cache' }, [channel.port2])
      } catch {
        finish(0)
      }
    })
    if (swCleared > cleared) cleared = swCleared
  }
  return cleared
}

/** `serviceWorker.ready` never rejects when no worker activates; bound it with a deadline. */
export async function waitForPushRegistration<T>(
  registration: T | null | undefined,
  timeoutMs = PUSH_WORKER_TIMEOUT_MS,
  failureMessage = '推送服务启动超时，请稍后重试。',
): Promise<T> {
  if (!registration) throw new Error(failureMessage)
  if ((registration as unknown as ServiceWorkerRegistration).active) return registration
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(failureMessage)), timeoutMs)
  })
  try {
    return await Promise.race([navigator.serviceWorker.ready.then(() => registration), timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export async function cleanupLocalPushSubscription(): Promise<void> {
  try {
    const sw = globalThis.navigator?.serviceWorker
    if (!sw || typeof sw.getRegistration !== 'function') return
    const reg = await sw.getRegistration()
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
  supported: boolean
  error: string
}

/** Parse the optional v1 native bridge payload defensively; malformed JSON falls back to null. */
export function parseNativeBackgroundNotifyState(raw: unknown): NativeBackgroundNotifyState | null {
  if (typeof raw !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const row = parsed as Record<string, unknown>
    if (typeof row.enabled !== 'boolean' || typeof row.permissionGranted !== 'boolean') return null
    const targetName = typeof row.targetName === 'string' ? row.targetName.trim().slice(0, 100) : ''
    return { enabled: row.enabled, permissionGranted: row.permissionGranted, ...(targetName ? { targetName } : {}) }
  } catch {
    return null
  }
}

export interface BackgroundNotifyRefreshTarget {
  addEventListener?: (type: string, listener: () => void) => void
  removeEventListener?: (type: string, listener: () => void) => void
  hidden?: boolean
}

/** Refresh native background-alert state whenever the WebView regains focus or becomes visible. */
export function subscribeBackgroundNotifyRefresh(
  windowTarget: BackgroundNotifyRefreshTarget | undefined,
  documentTarget: BackgroundNotifyRefreshTarget | undefined,
  refresh: () => void,
): () => void {
  const onFocus = () => refresh()
  const onVisibilityChange = () => {
    if (!documentTarget?.hidden) refresh()
  }
  windowTarget?.addEventListener?.('focus', onFocus)
  documentTarget?.addEventListener?.('visibilitychange', onVisibilityChange)
  return () => {
    windowTarget?.removeEventListener?.('focus', onFocus)
    documentTarget?.removeEventListener?.('visibilitychange', onVisibilityChange)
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
  if (typeof window === 'undefined') return false
  try {
    if (window.matchMedia?.('(display-mode: standalone)')?.matches) return true
  } catch {
    /* matchMedia optional in tests */
  }
  return (globalThis.navigator as (Navigator & { standalone?: boolean }) | undefined)?.standalone === true
}

export function isIosBrowser(): boolean {
  const nav = globalThis.navigator as (Navigator & { maxTouchPoints?: number }) | undefined
  if (!nav) return false
  const ua = nav.userAgent ?? ''
  return /iPhone|iPad|iPod/i.test(ua) || (nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1)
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

export function canOpenHostsPage(state: Status, pageOrigin = globalThis.location?.origin): boolean {
  if (state.local) return false
  if (state.node.kind === 'service') return true
  const relayOrigin = state.serviceNode?.origin
  if (!relayOrigin) return false
  if (!pageOrigin) return true
  try {
    return new URL(relayOrigin).origin === new URL(pageOrigin).origin
  } catch {
    return true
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

export function triggerRouteReprobe(line?: 'lan' | 'public'): Promise<number | undefined> | undefined {
  const win = globalThis.window as
    | (Window & {
        __DSH_RC_CONNECTION__?: { reprobe?: (nextLine?: 'lan' | 'public') => Promise<number | undefined> | undefined }
      })
    | undefined
  if (win?.__DSH_RC_CONNECTION__?.reprobe) return win.__DSH_RC_CONNECTION__.reprobe(line)
  try {
    win?.dispatchEvent?.(new CustomEvent('dsh-rc-reprobe', { detail: { line } }))
  } catch {
    /* CustomEvent optional in minimal test harnesses */
  }
}

/** Returns true when `installed` is a valid semver strictly older than `latest`. */
export function isOlderAppVersion(installed: string, latest: string): boolean {
  const parse = (raw: string): number[] | null => {
    const core = raw.trim().replace(/^v/i, '').split(/[-+]/)[0] ?? ''
    if (!core || !/^\d+(\.\d+)*$/.test(core)) return null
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
