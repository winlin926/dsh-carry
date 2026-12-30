import { OFFLINE_CACHE_DB } from '../pwa-paths.js'
import type { OfflineCacheState, OfflineSessionSnapshot, SessionControlBaselineLike } from './offline-protocol.js'

const STORE = 'state'
const KEY = 'v1'

type Header = { version: 2; writer: number; updatedAt: number }
type Updates = { activity: Map<string, number>; projections: SessionControlBaselineLike['projections'] }
type Part = Header | OfflineCacheState | { base: OfflineCacheState } | OfflineSessionSnapshot | Updates

/** v1 was one whole record. A legacy tab can also replace the header after a downgrade. */
export function restoreOfflineState(parts: Part[]): OfflineCacheState | undefined {
  const header = parts.find((row) => 'version' in row)
  if (!header || !('version' in header)) return
  if (header.version === 1) return header
  const state = parts.find((row) => 'base' in row)?.base
  if (!state) return
  state.updatedAt = header.updatedAt
  for (const row of parts) {
    if ('addressKey' in row) state.sessionSnapshots[row.addressKey] = row
    if ('activity' in row) {
      for (const item of state.sessionList?.items ?? []) {
        const time = row.activity.get(item.sessionId)
        if (time !== undefined) item.updatedAt = time
      }
      if (state.sessionControl)
        state.sessionControl = { projections: { ...state.sessionControl.projections, ...row.projections } }
    }
  }
  return state
}

function emptyUpdates(): Updates {
  return { activity: new Map(), projections: Object.create(null) }
}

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
  let previous: OfflineCacheState | undefined
  let writer: number
  let updates = emptyUpdates()
  let changed = false

  // Keep one base, the latest changes by session ID, and up to four independent histories.
  // Read the writer inside the same transaction so two tabs cannot mix their snapshots.
  function persist(store: IDBObjectStore, state: OfflineCacheState, header: Header | OfflineCacheState | undefined) {
    if (
      !previous ||
      header?.version !== 2 ||
      header.writer !== writer ||
      state.hostHome !== previous.hostHome ||
      state.fingerprint !== previous.fingerprint
    ) {
      store.clear()
      previous = undefined
    }
    if (
      !previous ||
      state.sessionList !== previous.sessionList ||
      state.sessionControl?.projections !== previous.sessionControl?.projections ||
      state.workspaceBaseline !== previous.workspaceBaseline ||
      state.modelCatalog !== previous.modelCatalog
    ) {
      store.put({ base: { ...state, sessionSnapshots: {} } }, 'base')
      if (previous) store.delete('updates')
      updates = emptyUpdates()
    } else if (changed) store.put(updates, 'updates')
    if (previous) for (const key in previous.sessionSnapshots) if (!state.sessionSnapshots[key]) store.delete(key)
    changed = false
    for (const [key, snapshot] of Object.entries(state.sessionSnapshots)) {
      if (snapshot !== previous?.sessionSnapshots[key]) store.put(snapshot, key)
    }
    writer = Math.random()
    store.put({ version: 2, writer, updatedAt: state.updatedAt } satisfies Header, KEY)
    previous = { ...state, sessionSnapshots: { ...state.sessionSnapshots } }
  }

  function close() {
    opening = undefined
    previous = undefined
    updates = emptyUpdates()
    changed = false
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
    activity(id: string, at: number) {
      updates.activity.set(id, at)
      changed = true
    },
    projection(id: string, entry: SessionControlBaselineLike['projections'][string]) {
      updates.projections[id] = entry
      changed = true
    },
    async read(): Promise<OfflineCacheState | undefined> {
      try {
        const db = await open()
        if (!db || db !== connection) return
        const request = db.transaction(STORE).objectStore(STORE).getAll()
        return new Promise((resolve) => {
          request.onsuccess = () => {
            try {
              resolve(restoreOfflineState(request.result))
            } catch {
              resolve(undefined)
            }
          }
          request.onerror = () => resolve(undefined)
        })
      } catch {
        return undefined
      }
    },
    async write(snapshot: OfflineCacheState) {
      try {
        const db = await open()
        if (!db || db !== connection) return
        const tx = db.transaction(STORE, 'readwrite')
        const store = tx.objectStore(STORE)
        const head = store.get(KEY)
        head.onsuccess = () => {
          if (db !== connection) return
          try {
            persist(store, snapshot, head.result)
          } catch {
            previous = undefined
            tx.abort()
          }
        }
      } catch {
        // Offline storage is optional. A denied write must not interrupt the live session.
      }
    },
  }
}
