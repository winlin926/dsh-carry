import worker from './browser/worker.ts?carry-inline'
import { ASSET_REV, BOOT_VERSION_PATTERN } from './shared/asset-patterns.js'
import versionedAsset from './shared/versioned-asset.ts?carry-inline'
export const PWA_MANIFEST_PATH = '/rc/manifest.webmanifest'
export const PWA_ICON_PATH = '/rc/icon-512.png'
export const PWA_BADGE_PATH = '/rc/notification-badge.png'
export const APPLE_TOUCH_ICON_PATH = '/apple-touch-icon.png'
export const PWA_WORKER_PATH = '/rc/pwa-sw.js'
export const PREVIEW_WORKER_PATH = '/rc/preview-worker.js'
export const ASSET_CACHE_PREFIX = 'dsh-rc-assets'
export const SHELL_CACHE = ASSET_CACHE_PREFIX + '-shell-v1'
export const OFFLINE_CACHE_DB = 'dsh-rc-offline-v1'
export const CACHE_CLEAR_QUERY = 'rc_clear_cache'

export function clearOfflineCache(): Promise<void> {
  try {
    ;(globalThis as { __DSH_RC_CLEAR_OFFLINE_CACHE__?: () => void }).__DSH_RC_CLEAR_OFFLINE_CACHE__?.()
  } catch {
    /* best-effort in-memory reset */
  }
  let idb: IDBFactory | undefined
  try {
    idb = globalThis.indexedDB
  } catch {
    return Promise.resolve()
  }
  if (!idb?.deleteDatabase) return Promise.resolve()
  return new Promise((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(done, 1500)
    try {
      const req = idb.deleteDatabase(OFFLINE_CACHE_DB)
      req.onsuccess = done
      req.onerror = done
      req.onblocked = done
    } catch {
      done()
    }
  })
}

export async function clearMobileAssetCaches(): Promise<number> {
  await clearOfflineCache()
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
  return `;(${worker})(self,${JSON.stringify(ASSET_CACHE_PREFIX + '-v1')},${JSON.stringify(ASSET_CACHE_PREFIX)},${JSON.stringify(CACHE_CLEAR_QUERY)},${ASSET_REV},${BOOT_VERSION_PATTERN},${versionedAsset},${JSON.stringify(SHELL_CACHE)})`
}
