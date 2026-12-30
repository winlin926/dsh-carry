import worker from './browser/worker.ts?carry-inline'
import { NOTIFICATION_ICONS } from './remote/pwa.js'
import { ASSET_REV, BOOT_VERSION_PATTERN } from './shared/asset-patterns.js'
import versionedAsset from './shared/versioned-asset.ts?carry-inline'
export const PWA_WORKER_PATH = '/rc/pwa-sw.js'
export const PREVIEW_WORKER_PATH = '/rc/preview-worker.js'
export const ASSET_CACHE_PREFIX = 'dsh-rc-assets'
export const SHELL_CACHE = ASSET_CACHE_PREFIX + '-shell-v1'
export const OFFLINE_CACHE_DB = 'dsh-rc-offline-v1'
export const CACHE_CLEAR_QUERY = 'rc_clear_cache'

export async function clearOfflineCache(): Promise<boolean> {
  const scope = globalThis as { __DSH_RC_CLEAR_OFFLINE_CACHE__?: () => void }
  scope.__DSH_RC_CLEAR_OFFLINE_CACHE__?.()
  try {
    if (!globalThis.indexedDB) return true
    const request = indexedDB.deleteDatabase(OFFLINE_CACHE_DB)
    return new Promise((resolve) => {
      // A parked tab may hold a connection. A timeout cannot confirm deletion.
      const timer = setTimeout(() => resolve(false), 1500)
      const finish = (deleted: boolean) => {
        clearTimeout(timer)
        resolve(deleted)
      }
      request.onsuccess = () => finish(true)
      request.onerror = () => finish(false)
    })
  } catch {
    return false
  }
}

export async function clearMobileAssetCaches(): Promise<number> {
  if (!(await clearOfflineCache())) throw new Error('Offline cache could not be cleared')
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
  return `;(${worker})(self,${JSON.stringify(ASSET_CACHE_PREFIX + '-v1')},${JSON.stringify(ASSET_CACHE_PREFIX)},${JSON.stringify(CACHE_CLEAR_QUERY)},${ASSET_REV},${BOOT_VERSION_PATTERN},${versionedAsset},${JSON.stringify(SHELL_CACHE)},${JSON.stringify(NOTIFICATION_ICONS)})`
}
