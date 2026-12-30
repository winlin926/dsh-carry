import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { runInNewContext } from 'node:vm'
import { setImmediate } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import { tempDir } from './fixtures/resources.js'

const source = readFileSync(
  new URL('../android/app/src/main/assets/extensions/dsh-carry-bridge/storage.js', import.meta.url),
  'utf8',
)
const a = 'http://192.168.1.5:43128'
const b = 'http://192.168.1.5:43129'
const former = 'https://old.example'
const database = 'dsh-rc-offline-v1'
const assets = 'dsh-rc-assets-v1'
type Site = { origin: string; web: number; offline: number }
type Manage = (
  origins: string[],
  targets: string[],
  web: boolean,
  offline: boolean,
  shared: boolean,
) => Promise<{ ok: boolean; partial?: boolean; sites: Site[] }>
type Entry = { url: string; partitionKey?: string; pinned?: boolean; status?: number; broken?: boolean }

function fixture(entries: Entry[] = []) {
  const profileDir = tempDir()
  const dir = (origin: string, name: string) => {
    const path = join(profileDir, 'storage', 'default', origin.replace(/[:/]/g, '+'), name)
    mkdirSync(path, { recursive: true })
    return path
  }
  const Sqlite = {
    openConnection({ path, readOnly }: { path: string; readOnly: boolean }) {
      const db = new DatabaseSync(path, { readOnly })
      return {
        execute: (sql: string) =>
          db
            .prepare(sql)
            .all()
            .map((row) => ({ getResultByIndex: (i: number) => Object.values(row)[i] })),
        close: () => db.close(),
      }
    },
  }
  const IOUtils = {
    exists: existsSync,
    getChildren: (path: string) => readdirSync(path).map((name) => join(path, name)),
    stat: async (path: string) => ({ type: 'regular', size: statSync(path).size }),
  }
  const deleted: string[] = []
  const caches = new Map([a, b].map((origin) => [origin, new Set([assets, 'unrelated'])]))
  const deletion = {} as IDBOpenDBRequest
  const deleteDatabase = vi.fn(() => deletion)
  const nukeSandbox = vi.fn()
  const Cu = {
    Sandbox(origin: string) {
      const bucket = caches.get(origin)!
      return {
        caches: { keys: async () => [...bucket], delete: async (name: string) => bucket.delete(name) },
        indexedDB: { deleteDatabase },
      }
    },
    nukeSandbox,
  }
  function newURI(value: string) {
    const uri = new URL(value)
    return Object.assign(uri, {
      prePath: uri.origin,
      userPass: uri.username || uri.password,
      scheme: uri.protocol.slice(0, -1),
      schemeIs: (s: string) => uri.protocol === s + ':',
    })
  }
  const Services = {
    io: { newURI },
    scriptSecurityManager: { createContentPrincipal: (uri: ReturnType<typeof newURI>) => uri.prePath },
    eTLD: { getSchemelessSite: (uri: URL) => uri.hostname },
    qms: {
      listOrigins: () => ({
        set callback(cb: (r: unknown) => void) {
          cb({ resultCode: 0, result: [former, former + '^userContextId=1'] })
        },
      }),
    },
    cache2: {
      asyncVisitAllStorages(visitor: any) {
        for (const entry of entries) {
          const uri = newURI(entry.url)
          visitor.onCacheEntryInfo(uri, '', 100, 20, 0, 0, 0, entry.pinned, { originAttributes: entry, entry })
        }
        visitor.onCacheEntryVisitCompleted()
      },
      diskCacheStorage: ({ entry }: { entry: Entry }) => ({
        asyncDoomURI(uri: URL, _extension: string, listener: { onCacheEntryDoomed(status: number): void }) {
          if (entry.broken) throw new Error('storage closed')
          deleted.push(uri.href)
          queueMicrotask(() => listener.onCacheEntryDoomed(entry.status ?? 0))
        },
      }),
    },
  }
  const context = {
    ExtensionAPI: class {},
    Services,
    Cu,
    IOUtils,
    PathUtils: { profileDir, join },
    ChromeUtils: { generateQI: vi.fn(), importESModule: () => ({ Sqlite }) },
    Cr: { NS_OK: 0, NS_ERROR_NOT_AVAILABLE: 2 },
  }
  const manage: Manage = runInNewContext(source + '; new carryStorage().getAPI().carryStorage.manage', context)
  return { dir, manage, caches, deleted, deletion, deleteDatabase, nukeSandbox, IOUtils, Services }
}

it.each(['success', 'error'])('holds the origin open while blocked, then reports IndexedDB %s', async (outcome) => {
  const { manage, dir, deletion, deleteDatabase, nukeSandbox } = fixture()
  dir(a, 'idb')
  const settled = vi.fn()
  const result = manage([a], [a], false, true, false)
  void result.then(settled)
  await setImmediate()
  expect(deleteDatabase).toHaveBeenCalledExactlyOnceWith(database)
  deletion.onblocked?.(new Event('blocked') as IDBVersionChangeEvent)
  await setImmediate()
  expect(settled).not.toHaveBeenCalled()
  expect(nukeSandbox).not.toHaveBeenCalled()
  if (outcome === 'success') deletion.onsuccess?.(new Event('success'))
  else deletion.onerror?.(new Event('error'))
  expect((await result).ok).toBe(outcome === 'success')
  expect(nukeSandbox).toHaveBeenCalledOnce()
})

it('reads Carry SQL rows, former origins and offline bodies without counting unrelated databases', async () => {
  const { dir, manage, IOUtils } = fixture()
  const cache = new DatabaseSync(join(dir(former, 'cache'), 'caches.sqlite'))
  cache.exec(`
    CREATE TABLE storage(key,cache_id,namespace);
    CREATE TABLE entries(cache_id,response_body_disk_size);
    INSERT INTO entries VALUES(1,400),(1,100),(2,999),(3,60);
    INSERT INTO storage VALUES('unrelated',2,0),(x'010203',2,0),('dsh-rc-assets-shell-v1',3,0);
  `)
  cache.prepare('INSERT INTO storage VALUES(?,1,0)').run(Buffer.from(assets, 'utf16le'))
  cache.close()
  const folder = dir(a, 'idb')
  const path = join(folder, 'offline.sqlite')
  for (const [file, name] of [
    [path, database],
    [join(folder, 'other.sqlite'), 'other'],
  ] as const) {
    const db = new DatabaseSync(file)
    db.exec('CREATE TABLE database(name)')
    db.prepare('INSERT INTO database VALUES(?)').run(name)
    db.close()
  }
  writeFileSync(join(dir(a, 'idb/offline.files'), '1'), Buffer.alloc(150))
  // A WAL can disappear after enumeration when Gecko checkpoints the database.
  const children = IOUtils.getChildren
  IOUtils.getChildren = (dir) => (dir === folder ? [...children(dir), path + '-wal'] : children(dir))
  const stat = IOUtils.stat
  IOUtils.stat = async (file) => (file === path + '-wal' ? { type: 'regular', size: 240 } : stat(file))
  const result = await manage([a], [], false, false, false)
  expect(result.partial).toBe(false)
  expect(result.sites).toEqual(
    expect.arrayContaining([
      { origin: former, web: 560, offline: 0 },
      { origin: a, web: 0, offline: statSync(path).size + 390 },
    ]),
  )
  IOUtils.stat = stat
  const partial = await manage([a], [], false, false, false)
  expect(partial.partial).toBe(true)
  expect(partial.sites).toContainEqual({ origin: a, web: 0, offline: statSync(path).size + 150 })
})

it('reports partial size on a corrupt cache index and retains independent network measurements', async () => {
  const { dir, manage } = fixture([{ url: b + '/image' }])
  writeFileSync(join(dir(a, 'cache'), 'caches.sqlite'), 'corrupt')
  const result = await manage([a, b], [], false, false, false)
  expect(result.partial).toBe(true)
  expect(result.sites).toContainEqual({ origin: b, web: 120, offline: 0 })
})

it('retains known sites when Gecko cannot enumerate former origins', async () => {
  const { manage, Services } = fixture([{ url: a + '/app' }])
  Services.qms.listOrigins = () => {
    throw new Error('unavailable')
  }
  const result = await manage([a], [], false, false, false)
  expect(result.partial).toBe(true)
  expect(result.sites).toContainEqual({ origin: a, web: 120, offline: 0 })
})

it('uses identical port and partition ownership for totals and deletion, leaving pinned and foreign caches alone', async () => {
  const { manage, dir, caches, deleted } = fixture([
    { url: a + '/own', partitionKey: '(http,192.168.1.5,43128)' },
    { url: b + '/other' },
    { url: a + '/embedded', partitionKey: '(http,192.168.1.5,43129)' },
    { url: a + '/foreign', partitionKey: '(https,other.example)' },
    { url: a + '/pinned', pinned: true },
  ])
  dir(a, 'cache')
  dir(b, 'cache')
  const measured = await manage([a, b], [], false, false, false)
  expect(measured.sites).toEqual(
    expect.arrayContaining([
      { origin: a, web: 120, offline: 0 },
      { origin: b, web: 120, offline: 0 },
      { origin: '', web: 240, offline: 0 },
    ]),
  )
  expect(await manage([a, b], [a], true, false, false)).toEqual({ ok: true })
  expect(deleted).toEqual([a + '/own'])
  expect(caches.get(a)).toEqual(new Set(['unrelated']))
  expect(caches.get(b)).toEqual(new Set([assets, 'unrelated']))
  expect(await manage([a, b], [], true, false, true)).toEqual({ ok: true })
  expect(deleted.sort()).toEqual([a + '/embedded', a + '/foreign', a + '/own'])
})

it.each([
  { status: 1, ok: false },
  { broken: true, ok: false },
  { status: 2, ok: true },
])('handles cache removal $status, synchronous failure $broken', async ({ ok, ...entry }) => {
  const { manage } = fixture([{ url: a + '/image', ...entry }])
  expect(await manage([a], [a], true, false, false)).toEqual({ ok })
})
