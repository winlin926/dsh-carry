import worker from './browser/worker.ts?carry-inline'
import {
  ASSET_REV,
  BOOT_VERSION_PATTERN,
  HASHED_ASSET_PATH,
  PACKAGE_HASHED_ASSET_PATH,
} from './shared/asset-patterns.js'
export const PWA_MANIFEST_PATH = '/rc/manifest.webmanifest'
export const PWA_ICON_PATH = '/rc/icon-512.png'
export const PWA_BADGE_PATH = '/rc/notification-badge.png'
export const APPLE_TOUCH_ICON_PATH = '/apple-touch-icon.png'
export const PWA_WORKER_PATH = '/rc/pwa-sw.js'
export const PREVIEW_WORKER_PATH = '/rc/preview-worker.js'
export const ASSET_CACHE_PREFIX = 'dsh-rc-assets'
export const SHELL_CACHE = ASSET_CACHE_PREFIX + '-shell-v1'
export const CACHE_CLEAR_QUERY = 'rc_clear_cache'

export async function clearMobileAssetCaches(): Promise<number> {
  const store = window.caches
  if (!store) return 0
  const names = (await store.keys()).filter((name) => name.startsWith(ASSET_CACHE_PREFIX))
  const deleted = await Promise.all(names.map((name) => store.delete(name)))
  return deleted.filter(Boolean).length
}

/**
 * Unified Service Worker script shared by `/rc/pwa-sw.js` and legacy `/rc/preview-worker.js`.
 * Combines direct workspace HTML preview proxying with Web Push notification display,
 * remote dismissal, notification click window focusing, and versioned asset caching.
 */
export function unifiedWorkerScript(): string {
  const patterns = [ASSET_REV, BOOT_VERSION_PATTERN, HASHED_ASSET_PATH, PACKAGE_HASHED_ASSET_PATH]
  return `;(${worker})(self,${JSON.stringify(ASSET_CACHE_PREFIX + '-v1')},${JSON.stringify(ASSET_CACHE_PREFIX)},${JSON.stringify(CACHE_CLEAR_QUERY)},${patterns.join(',')},${JSON.stringify(SHELL_CACHE)})`
}
