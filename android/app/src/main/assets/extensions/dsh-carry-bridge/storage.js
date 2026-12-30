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
  try {
    if (!(await IOUtils.exists(path))) return 0
    const rows = await query(
      path,
      `SELECT s.key, SUM(IFNULL(e.response_body_disk_size, 0))
      FROM storage s JOIN entries e ON s.cache_id = e.cache_id WHERE s.namespace = 0 GROUP BY s.key`,
    )
    let size = 0
    for (const row of rows) {
      if (matchesAssets(row.getResultByIndex(0))) size += Math.max(0, Number(row.getResultByIndex(1)) || 0)
    }
    return size
  } catch {
    return 0
  }
}

// Like Firefox DevTools, resolve the actual database name instead of guessing its hashed filename.
async function offlineBytes(dir) {
  const idb = PathUtils.join(dir, 'idb')
  let children
  try {
    if (!(await IOUtils.exists(idb))) return 0
    children = await IOUtils.getChildren(idb)
  } catch {
    return 0
  }
  for (const path of children) {
    if (!path.endsWith('.sqlite')) continue
    let rows
    try {
      rows = await query(path, 'SELECT name FROM database')
    } catch {
      continue
    }
    if (rows[0]?.getResultByIndex(0) !== DATABASE) continue
    const files = `${path.slice(0, -7)}.files`
    const parts = [path]
    if (children.includes(`${path}-wal`)) parts.push(`${path}-wal`)
    if (children.includes(files)) {
      try {
        parts.push(...(await IOUtils.getChildren(files)))
      } catch {}
    }
    const stats = await Promise.allSettled(parts.map((file) => IOUtils.stat(file)))
    return stats.reduce(
      (sum, result) =>
        sum + (result.status === 'fulfilled' && result.value.type === 'regular' ? Math.max(0, result.value.size) : 0),
      0,
    )
  }
  return 0
}

function siteDirectory(origin) {
  return PathUtils.join(PathUtils.profileDir, 'storage', 'default', origin.replace(/[:/]/g, '+'))
}

function canonicalHttpOrigin(value) {
  if (typeof value !== 'string' || value.includes('^')) return ''
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value ? value : ''
  } catch {
    return ''
  }
}

async function erase(origin, web, offline) {
  const dir = siteDirectory(origin)
  const [assets, chats] = await Promise.all([
    web && IOUtils.exists(PathUtils.join(dir, 'cache')),
    offline && IOUtils.exists(PathUtils.join(dir, 'idb')),
  ])
  if (!assets && !chats) return
  // A content principal gives CacheStorage and IndexedDB exactly the same scope as the
  // top-level workspace. No navigation, service worker startup or network access is needed.
  const principal = Services.scriptSecurityManager.createContentPrincipal(Services.io.newURI(origin), {})
  const site = Cu.Sandbox(principal, { wantGlobalProperties: ['caches', 'indexedDB'] })
  try {
    if (assets && site.caches) {
      const names = await site.caches.keys()
      await Promise.all(names.filter((name) => name.startsWith(ASSETS)).map((name) => site.caches.delete(name)))
    }
    if (chats) {
      await new Promise((resolve, reject) => {
        const request = site.indexedDB.deleteDatabase(DATABASE)
        // Blocked is non-terminal: an open or parked workspace closes on versionchange, then onsuccess fires.
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error ?? new Error('Offline cache unavailable'))
      })
    }
  } finally {
    Cu.nukeSandbox(site)
  }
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
  return new Promise((resolve, reject) => {
    let pending = 1 // the walk itself
    let failed = false
    function done() {
      if (--pending > 0) return
      if (failed) reject(new Error('Cache deletion failed'))
      else resolve()
    }
    const listener = {
      onCacheEntryDoomed(status) {
        if (status !== Cr.NS_OK && status !== Cr.NS_ERROR_NOT_AVAILABLE) failed = true
        done()
      },
    }
    Services.cache2.asyncVisitAllStorages(
      {
        QueryInterface: ChromeUtils.generateQI(['nsICacheStorageVisitor']),
        onCacheStorageInfo() {},
        onCacheEntryInfo(uri, extension, bytes, alt, _count, _time, _expiry, pinned, info) {
          if (pinned || !(uri.schemeIs('https') || uri.schemeIs('http'))) return
          try {
            const origin = networkOwner(uri, info, origins)
            if (sites) {
              const entry = sites.get(origin)
              if (entry) entry.web += Math.max(0, Number(bytes) || 0) + Math.max(0, Number(alt) || 0)
            } else if (selected.has(origin)) {
              pending++
              try {
                Services.cache2.diskCacheStorage(info).asyncDoomURI(uri, extension, listener)
              } catch {
                pending--
                failed = true
              }
            }
          } catch {
            if (!sites) failed = true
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
async function measureSites(sites) {
  const targets = new Set()
  for (const origin of sites.keys()) {
    const canonical = canonicalHttpOrigin(origin)
    if (canonical) targets.add(canonical)
  }
  try {
    const listed = await new Promise((resolve, reject) => {
      Services.qms.listOrigins().callback = (request) => {
        if (request.resultCode === Cr.NS_OK) resolve(request.result)
        else reject(new Error('Storage origins unavailable'))
      }
    })
    for (const raw of listed) {
      const canonical = canonicalHttpOrigin(raw)
      if (canonical) targets.add(canonical)
    }
  } catch {}
  await Promise.allSettled(
    Array.from(targets, async (origin) => {
      const dir = siteDirectory(origin)
      const [web, offline] = await Promise.all([assetBytes(dir), offlineBytes(dir)])
      if (sites.has(origin)) {
        const item = sites.get(origin)
        item.web += web
        item.offline = offline
      } else if (web || offline) {
        sites.set(origin, { origin, web, offline })
      }
    }),
  )
}

async function manage(origins, targets, web, offline, shared) {
  const known = new Set(origins)
  if (!web && !offline) {
    const sites = new Map([...origins, ''].map((origin) => [origin, { origin, web: 0, offline: 0 }]))
    await Promise.all([measureSites(sites), visitNetwork(known, { sites })])
    return { ok: true, sites: Array.from(sites.values()) }
  }
  // Acknowledgements are authoritative. Opening the live SQLite indexes again during
  // Gecko's cleanup can hit SQLITE_BUSY and would rescan unrelated computers.
  const work = targets.map((origin) => erase(origin, web, offline))
  if (web) {
    const selected = new Set(targets)
    if (shared) selected.add('')
    work.push(visitNetwork(known, { selected }))
  }
  const results = await Promise.allSettled(work)
  return { ok: results.every((result) => result.status === 'fulfilled') }
}
