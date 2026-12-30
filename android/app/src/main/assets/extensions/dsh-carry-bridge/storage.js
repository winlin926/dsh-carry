// GeckoView 150, lazy parent API of the bundled extension. No page or content script access.
// Read metadata only. All mutations go through Gecko, never through SQLite or profile paths.
this.carryStorage = class extends ExtensionAPI {
  getAPI() {
    return { carryStorage: { manage } }
  }
}

const DATABASE = 'dsh-rc-offline-v1'
const ASSETS = 'dsh-rc-assets'

async function query(path, sql) {
  const { Sqlite } = ChromeUtils.importESModule('resource://gre/modules/Sqlite.sys.mjs')
  const db = await Sqlite.openConnection({ path, readOnly: true })
  try {
    return await db.execute(sql)
  } finally {
    await db.close()
  }
}

function matchesAssets(key) {
  if (typeof key === 'string') return key.startsWith(ASSETS)
  if (!key || typeof key.length !== 'number' || key.length < ASSETS.length * 2) return false
  const prefix = new Uint16Array(Uint8Array.from(key.slice(0, ASSETS.length * 2)).buffer)
  return String.fromCharCode(...prefix) === ASSETS
}

// The Cache API stores DOMString keys as UTF-16 blobs. Count Carry bodies only, excluding
// unrelated caches, the service worker script and shared SQLite bookkeeping.
async function assetBytes(dir) {
  const path = PathUtils.join(dir, 'cache', 'caches.sqlite')
  if (!(await IOUtils.exists(path))) return 0
  const rows = await query(
    path,
    `SELECT s.key, SUM(IFNULL(e.response_body_disk_size, 0))
     FROM storage s JOIN entries e ON s.cache_id = e.cache_id WHERE s.namespace = 0 GROUP BY s.key`,
  )
  let size = 0
  for (const row of rows) {
    if (matchesAssets(row.getResultByIndex(0))) size += Math.max(0, row.getResultByIndex(1))
  }
  return size
}

// Resolve the actual database name instead of guessing Gecko's hashed filename.
async function offlineBytes(dir, read) {
  const idb = PathUtils.join(dir, 'idb')
  if (!(await IOUtils.exists(idb))) return 0
  const children = await IOUtils.getChildren(idb)
  for (const path of children) {
    if (!path.endsWith('.sqlite')) continue
    const rows = await read(query(path, 'SELECT name FROM database'), [])
    if (rows[0]?.getResultByIndex(0) !== DATABASE) continue
    const files = path.slice(0, -7) + '.files'
    const parts = [path]
    if (children.includes(path + '-wal')) parts.push(path + '-wal')
    if (children.includes(files)) parts.push(...(await read(IOUtils.getChildren(files), [])))
    const stats = await Promise.all(parts.map((file) => read(IOUtils.stat(file), null)))
    return stats.reduce((sum, stat) => sum + (stat?.type === 'regular' ? stat.size : 0), 0)
  }
  return 0
}

function siteDirectory(origin) {
  return PathUtils.join(PathUtils.profileDir, 'storage', 'default', origin.replace(/[:/]/g, '+'))
}

// Only QMS results need parsing. The parent API has Gecko services but no DOM URL.
function isWorkspaceOrigin(value) {
  if (value.includes('^')) return false
  try {
    const uri = Services.io.newURI(value)
    return (uri.schemeIs('http') || uri.schemeIs('https')) && !uri.userPass && uri.prePath === value
  } catch {
    return false
  }
}

async function erase(origin, web, offline) {
  const dir = siteDirectory(origin)
  const [assets, chats] = await Promise.all([
    web && IOUtils.exists(PathUtils.join(dir, 'cache')),
    offline && IOUtils.exists(PathUtils.join(dir, 'idb')),
  ])
  if (!assets && !chats) return true
  // A content principal gives CacheStorage and IndexedDB exactly the same scope as the
  // top-level workspace. No navigation, service worker startup or network access is needed.
  const principal = Services.scriptSecurityManager.createContentPrincipal(Services.io.newURI(origin), {})
  const site = Cu.Sandbox(principal, { wantGlobalProperties: ['caches', 'indexedDB'] })
  try {
    const tasks = []
    if (assets) tasks.push(clearAssets(site.caches))
    if (chats) tasks.push(clearChats(site.indexedDB))
    // Keep the sandbox alive until both APIs have finished, even if one fails.
    return await completed(tasks)
  } finally {
    Cu.nukeSandbox(site)
  }
}

async function completed(tasks) {
  const results = await Promise.allSettled(tasks)
  return results.every((item) => item.status === 'fulfilled' && item.value === true)
}

async function clearAssets(caches) {
  const names = (await caches.keys()).filter((name) => name.startsWith(ASSETS))
  return completed(names.map((name) => caches.delete(name)))
}

function clearChats(indexedDB) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE)
    // blocked only means another workspace still has this database open.
    request.onsuccess = () => resolve(true)
    request.onerror = () => reject(request.error)
  })
}

// Use the same key for accounting and deletion. An asset embedded under a different
// top-level site cannot safely be assigned to the computer serving that URL.
function networkOwner(uri, info, origins) {
  const origin = uri.prePath
  if (!origins.has(origin)) return ''
  const key = info?.originAttributes?.partitionKey
  if (key) {
    const site = Services.eTLD.getSchemelessSite(uri)
    const base = `(${uri.scheme},${site})`
    const withPort = uri.port > 0 ? `(${uri.scheme},${site},${uri.port})` : ''
    if (key !== base && (!withPort || key !== withPort)) return ''
  }
  return origin
}

// One walk and one completion callback, independent of the number of cache entries.
// Keep the original load context and enhancement for each removal inside Gecko.
function visitNetwork(origins, { sites, selected }) {
  return new Promise((resolve) => {
    let pending = 1 // the walk itself
    let complete = true
    function done() {
      if (--pending === 0) resolve(complete)
    }
    const listener = {
      onCacheEntryDoomed(status) {
        if (status !== Cr.NS_OK && status !== Cr.NS_ERROR_NOT_AVAILABLE) complete = false
        done()
      },
    }
    Services.cache2.asyncVisitAllStorages(
      {
        QueryInterface: ChromeUtils.generateQI(['nsICacheStorageVisitor']),
        onCacheStorageInfo() {},
        onCacheEntryInfo(uri, extension, bytes, alt, _count, _time, _expiry, pinned, info) {
          if (pinned || !(uri.schemeIs('https') || uri.schemeIs('http'))) return
          let origin
          try {
            origin = networkOwner(uri, info, origins)
          } catch {
            complete = false
            return
          }
          if (sites) {
            sites.get(origin).web += Math.max(0, bytes) + Math.max(0, alt)
          } else if (selected.has(origin)) {
            pending++
            try {
              Services.cache2.diskCacheStorage(info).asyncDoomURI(uri, extension, listener)
            } catch {
              complete = false
              done()
            }
          }
        },
        onCacheEntryVisitCompleted: done,
      },
      true,
    )
  })
}

// The current route list can omit a former LAN or relay address. Discover those
// origins from Gecko and include only named Carry data in the shared group.
async function measure(origins) {
  const sites = new Map([...origins, ''].map((origin) => [origin, { origin, web: 0, offline: 0 }]))
  let partial = false
  // A missing directory is empty. Failed reads leave the other measurements usable.
  async function read(task, fallback) {
    try {
      return await task
    } catch {
      partial = true
      return fallback
    }
  }
  const network = read(visitNetwork(origins, { sites }), false)
  const listed = await read(
    new Promise((resolve, reject) => {
      Services.qms.listOrigins().callback = (request) => {
        if (request.resultCode === Cr.NS_OK) resolve(request.result)
        else reject(new Error('Storage origins unavailable'))
      }
    }),
    [],
  )
  const targets = new Set(origins)
  for (const origin of listed) {
    if (!targets.has(origin) && isWorkspaceOrigin(origin)) targets.add(origin)
  }
  await Promise.all(
    Array.from(targets, async (origin) => {
      const dir = siteDirectory(origin)
      const [web, offline] = await Promise.all([read(assetBytes(dir), 0), read(offlineBytes(dir, read), 0)])
      if (!sites.has(origin) && !web && !offline) return
      const entry = sites.get(origin) ?? { origin, web: 0 }
      entry.web += web
      entry.offline = offline
      sites.set(origin, entry)
    }),
  )
  const networkComplete = await network
  return { ok: true, partial: partial || !networkComplete, sites: Array.from(sites.values()) }
}

async function manage(origins, targets, web, offline, shared) {
  const known = new Set(origins)
  if (!web && !offline) return measure(known)
  // Acknowledgements are authoritative. Opening the live SQLite indexes again during
  // Gecko's cleanup can hit SQLITE_BUSY and would rescan unrelated computers.
  const work = targets.map((origin) => erase(origin, web, offline))
  if (web) {
    const selected = new Set(targets)
    if (shared) selected.add('')
    work.push(visitNetwork(known, { selected }))
  }
  return { ok: await completed(work) }
}
