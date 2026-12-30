import { OFFLINE_CACHE_DB } from '../pwa-paths.js'
import type { OfflineCacheState } from './offline-protocol.js'

const STORE = 'state'
const KEY = 'v1'

function browserDatabase() {
  try {
    return globalThis.indexedDB
  } catch {
    return null
  }
}

/** One connection per workspace. Closing also invalidates any outstanding open request. */
export function offlineDatabase(factory: IDBFactory | null = browserDatabase(), onDelete: () => void) {
  let opening: Promise<IDBDatabase | null> | undefined
  let connection: IDBDatabase | undefined

  function close() {
    opening = undefined
    connection?.close()
    connection = undefined
  }

  function open() {
    if (!factory || opening) return opening
    const request = factory.open(OFFLINE_CACHE_DB, 1)
    const pending = new Promise<IDBDatabase | null>((resolve) => {
      request.onupgradeneeded = () => request.result.createObjectStore(STORE)
      request.onerror = request.onblocked = () => {
        if (opening === pending) opening = undefined
        resolve(null)
      }
      request.onsuccess = () => {
        const db = request.result
        if (opening !== pending) {
          db.close()
          resolve(null)
          return
        }
        connection = db
        db.onversionchange = (event) => {
          close()
          if (event.newVersion === null) onDelete()
        }
        resolve(db)
      }
    })
    opening = pending
    return pending
  }

  return {
    enabled: !!factory,
    close,
    async read(): Promise<OfflineCacheState | undefined> {
      try {
        const db = await open()
        if (!db || db !== connection) return
        const request = db.transaction(STORE).objectStore(STORE).get(KEY)
        return new Promise((resolve) => {
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => resolve(undefined)
        })
      } catch {
        return undefined
      }
    },
    async write(snapshot: OfflineCacheState) {
      try {
        const db = await open()
        if (db && db === connection) db.transaction(STORE, 'readwrite').objectStore(STORE).put(snapshot, KEY)
      } catch {
        // Offline storage is optional. A denied write must not interrupt the live session.
      }
    },
  }
}
