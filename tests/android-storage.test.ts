import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const STORAGE_JS = readFileSync(
  resolve(import.meta.dirname, '../android/app/src/main/assets/extensions/dsh-carry-bridge/storage.js'),
  'utf8',
)

const NS_OK = 0
const NS_ERROR_FAILURE = 0x80004005
const NS_ERROR_NOT_AVAILABLE = 0x804b006d

function utf16Bytes(value: string): Uint8Array {
  const buf = new Uint16Array(value.length)
  for (let i = 0; i < value.length; i++) buf[i] = value.charCodeAt(i)
  return new Uint8Array(buf.buffer)
}

function fakeRow(values: unknown[]) {
  return { getResultByIndex: (index: number) => values[index] }
}

interface NetworkEntry {
  url: string
  extension?: string
  bytes: number
  alt?: number
  pinned?: boolean
  partitionKey?: string
  schemelessSite?: string
  throwOnSite?: boolean
  doomStatus?: number
  syncDoom?: boolean
  throwOnDoom?: boolean
}

interface HarnessOptions {
  listedOrigins?: string[] | 'error'
  files?: Record<string, { type?: 'regular' | 'directory'; size?: number; children?: string[]; statError?: boolean }>
  sqlite?: Record<string, { rows?: unknown[][]; error?: boolean }>
  networkEntries?: NetworkEntry[]
  sandboxes?: Record<
    string,
    {
      caches?: Record<string, boolean> | null
      deleteDatabase?: (name: string) => (req: any) => void
    }
  >
}

function loadCarryStorage(options: HarnessOptions = {}) {
  const files = options.files ?? {}
  const sqlite = options.sqlite ?? {}
  const nuked: string[] = []
  const deletedCaches: Array<{ origin: string; name: string }> = []
  const doomedUrls: string[] = []

  const joinPath = (...parts: string[]) => parts.join('/').replace(/\/+/g, '/')
  const IOUtils = {
    exists: vi.fn(async (path: string) => Object.hasOwn(files, path)),
    getChildren: vi.fn(async (path: string) => {
      const entry = files[path]
      if (!entry?.children) throw new Error(`missing dir ${path}`)
      return entry.children
    }),
    stat: vi.fn(async (path: string) => {
      const entry = files[path]
      if (!entry || entry.statError) throw new Error(`stat failed ${path}`)
      return { type: entry.type ?? 'regular', size: entry.size ?? 0 }
    }),
  }

  const Sqlite = {
    openConnection: vi.fn(async ({ path }: { path: string }) => {
      const spec = sqlite[path]
      if (!spec || spec.error) throw new Error(`SQLITE_CORRUPT: ${path}`)
      return {
        execute: vi.fn(async () => (spec.rows ?? []).map(fakeRow)),
        close: vi.fn(async () => {}),
      }
    }),
  }

  const ChromeUtils = {
    importESModule: vi.fn(() => ({ Sqlite })),
    generateQI: vi.fn(() => () => {}),
  }

  const Services = {
    io: {
      newURI: (origin: string) => ({ spec: origin }),
    },
    scriptSecurityManager: {
      createContentPrincipal: (uri: { spec: string }) => ({ origin: uri.spec }),
    },
    eTLD: {
      getSchemelessSite: (uri: { _entry?: NetworkEntry; host: string }) => {
        if (uri._entry?.throwOnSite) throw new Error('bad host')
        return uri._entry?.schemelessSite ?? uri.host
      },
    },
    qms: {
      listOrigins: () => {
        const req: { callback?: (r: any) => void } = {}
        queueMicrotask(() => {
          if (options.listedOrigins === 'error') {
            req.callback?.({ resultCode: NS_ERROR_FAILURE, result: [] })
          } else {
            req.callback?.({ resultCode: NS_OK, result: options.listedOrigins ?? [] })
          }
        })
        return req
      },
    },
    cache2: {
      asyncVisitAllStorages: (visitor: any) => {
        queueMicrotask(() => {
          for (const entry of options.networkEntries ?? []) {
            const parsed = new URL(entry.url)
            const port = parsed.port ? Number(parsed.port) : -1
            const uri = {
              spec: entry.url,
              prePath: parsed.origin,
              scheme: parsed.protocol.slice(0, -1),
              host: parsed.hostname,
              port,
              schemeIs: (scheme: string) => parsed.protocol === `${scheme}:`,
              _entry: entry,
            }
            const info = {
              originAttributes: entry.partitionKey ? { partitionKey: entry.partitionKey } : {},
              _entry: entry,
            }
            visitor.onCacheEntryInfo(
              uri,
              entry.extension ?? '',
              entry.bytes,
              entry.alt ?? 0,
              1,
              0,
              0,
              Boolean(entry.pinned),
              info,
            )
          }
          visitor.onCacheEntryVisitCompleted()
        })
      },
      diskCacheStorage: (info: { _entry: NetworkEntry }) => ({
        asyncDoomURI: (uri: { spec: string }, _ext: string, listener: { onCacheEntryDoomed: (s: number) => void }) => {
          if (info._entry.throwOnDoom) throw new Error('doom sync throw')
          doomedUrls.push(uri.spec)
          const status = info._entry.doomStatus ?? NS_OK
          if (info._entry.syncDoom) listener.onCacheEntryDoomed(status)
          else queueMicrotask(() => listener.onCacheEntryDoomed(status))
        },
      }),
    },
  }

  const Cu = {
    Sandbox: vi.fn((principal: { origin: string }) => {
      const spec = options.sandboxes?.[principal.origin] ?? {}
      const cacheMap = spec.caches === undefined ? {} : spec.caches
      return {
        _origin: principal.origin,
        caches:
          cacheMap === null
            ? undefined
            : {
                keys: vi.fn(async () => Object.keys(cacheMap)),
                delete: vi.fn(async (name: string) => {
                  deletedCaches.push({ origin: principal.origin, name })
                  return true
                }),
              },
        indexedDB: {
          deleteDatabase: vi.fn((name: string) => {
            const req: any = { onsuccess: null, onerror: null, onblocked: null, error: null }
            const drive = spec.deleteDatabase?.(name)
            if (drive) drive(req)
            else queueMicrotask(() => req.onsuccess?.())
            return req
          }),
        },
      }
    }),
    nukeSandbox: vi.fn((box: { _origin: string }) => {
      nuked.push(box._origin)
    }),
  }

  class ExtensionAPI {}

  const sandbox: Record<string, unknown> = {
    ExtensionAPI,
    ChromeUtils,
    IOUtils,
    PathUtils: { profileDir: '/profile', join: joinPath },
    Services,
    Cu,
    Cr: { NS_OK, NS_ERROR_NOT_AVAILABLE },
    URL,
    Uint8Array,
    Uint16Array,
    Promise,
    Set,
    Map,
    Array,
    Error,
    Number,
    Math,
    String,
    Object,
  }

  runInNewContext(STORAGE_JS, sandbox)
  const ApiCtor = sandbox.carryStorage as new () => {
    getAPI(): {
      carryStorage: {
        manage(
          origins: string[],
          targets: string[],
          web: boolean,
          offline: boolean,
          shared: boolean,
        ): Promise<{ ok: boolean; sites?: Array<{ origin: string; web: number; offline: number }> }>
      }
    }
  }
  const api = new ApiCtor().getAPI().carryStorage
  return { manage: api.manage, nuked, deletedCaches, doomedUrls }
}

describe('Android GeckoView storage.js', () => {
  it('treats IndexedDB blocked as non-terminal while waiting for versionchange close and nukes sandbox', async () => {
    const origin = 'https://pc-a.example'
    const dir = '/profile/storage/default/https+++pc-a.example'
    const { manage, nuked } = loadCarryStorage({
      files: { [`${dir}/idb`]: { type: 'directory' } },
      sandboxes: {
        [origin]: {
          deleteDatabase: () => (req) => {
            queueMicrotask(() => {
              req.onblocked?.()
              queueMicrotask(() => req.onsuccess?.())
            })
          },
        },
      },
    })

    const result = await manage([origin], [origin], false, true, false)
    expect(result).toEqual({ ok: true })
    expect(nuked).toEqual([origin])
  })

  it('reports ok:false on terminal IndexedDB onerror while still nuking sandbox', async () => {
    const origin = 'https://pc-a.example'
    const dir = '/profile/storage/default/https+++pc-a.example'
    const { manage, nuked } = loadCarryStorage({
      files: { [`${dir}/idb`]: { type: 'directory' } },
      sandboxes: {
        [origin]: {
          deleteDatabase: () => (req) => {
            queueMicrotask(() => {
              req.error = new Error('disk full')
              req.onerror?.()
            })
          },
        },
      },
    })

    const result = await manage([origin], [origin], false, true, false)
    expect(result).toEqual({ ok: false })
    expect(nuked).toEqual([origin])
  })

  it('isolates per-site SQLite, malformed keys, missing .files, listOrigins failure, and bad HTTP entries', async () => {
    const good = 'https://good.example'
    const broken = 'https://broken.example'
    const lan = 'http://192.168.1.5:43128'
    const goodDir = '/profile/storage/default/https+++good.example'
    const brokenDir = '/profile/storage/default/https+++broken.example'
    const lanDir = '/profile/storage/default/http+++192.168.1.5+43128'

    const { manage } = loadCarryStorage({
      listedOrigins: 'error',
      files: {
        [`${goodDir}/cache/caches.sqlite`]: { type: 'regular' },
        [`${goodDir}/idb`]: {
          type: 'directory',
          children: [
            `${goodDir}/idb/corrupt.sqlite`,
            `${goodDir}/idb/offline.sqlite`,
            `${goodDir}/idb/offline.sqlite-wal`,
            `${goodDir}/idb/offline.files`,
          ],
        },
        [`${goodDir}/idb/offline.sqlite`]: { type: 'regular', size: 1200 },
        [`${goodDir}/idb/offline.sqlite-wal`]: { type: 'regular', size: 300 },
        [`${goodDir}/idb/offline.files`]: {
          type: 'directory',
          children: [`${goodDir}/idb/offline.files/1`, `${goodDir}/idb/offline.files/missing`],
        },
        [`${goodDir}/idb/offline.files/1`]: { type: 'regular', size: 500 },
        [`${goodDir}/idb/offline.files/missing`]: { type: 'regular', statError: true },
        [`${brokenDir}/cache/caches.sqlite`]: { type: 'regular' },
        [`${brokenDir}/idb`]: { type: 'directory' }, // missing children -> getChildren throws
        [`${lanDir}/cache/caches.sqlite`]: { type: 'regular' },
      },
      sqlite: {
        [`${goodDir}/cache/caches.sqlite`]: {
          rows: [
            [utf16Bytes('dsh-rc-assets-v1'), 4000],
            ['dsh-rc-assets-str', 1000],
            [new Uint8Array([1, 2, 3]), 9999], // short odd blob must not throw RangeError
            [utf16Bytes('unrelated-cache'), 8888],
          ],
        },
        [`${goodDir}/idb/corrupt.sqlite`]: { error: true },
        [`${goodDir}/idb/offline.sqlite`]: { rows: [['dsh-rc-offline-v1']] },
        [`${brokenDir}/cache/caches.sqlite`]: { error: true },
        [`${lanDir}/cache/caches.sqlite`]: { rows: [[utf16Bytes('dsh-rc-assets'), 2500]] },
      },
      networkEntries: [
        // Own non-default port partition -> belongs to lan
        {
          url: `${lan}/app.js`,
          bytes: 600,
          alt: 100,
          partitionKey: '(http,192.168.1.5,43128)',
          schemelessSite: '192.168.1.5',
        },
        // Different port partition on same IP -> isolated to shared ('')
        {
          url: `${lan}/embed.js`,
          bytes: 400,
          partitionKey: '(http,192.168.1.5,9999)',
          schemelessSite: '192.168.1.5',
        },
        // Cross-site partition -> isolated to shared ('')
        {
          url: `${good}/embed.js`,
          bytes: 300,
          partitionKey: '(https,third-party.example)',
          schemelessSite: 'good.example',
        },
        // Malformed entry that throws during site lookup -> skipped cleanly
        {
          url: `${good}/bad.js`,
          bytes: 777,
          partitionKey: '(https,good.example)',
          throwOnSite: true,
        },
      ],
    })

    const result = await manage([good, broken, lan], [], false, false, false)
    expect(result.ok).toBe(true)
    const byOrigin = Object.fromEntries((result.sites ?? []).map((s) => [s.origin, s]))
    expect(byOrigin[good]).toEqual({ origin: good, web: 5000, offline: 2000 })
    expect(byOrigin[broken]).toEqual({ origin: broken, web: 0, offline: 0 })
    expect(byOrigin[lan]).toEqual({ origin: lan, web: 3200, offline: 0 })
    expect(byOrigin['']).toEqual({ origin: '', web: 700, offline: 0 })
  })

  it('clears only the targeted computer and leaves other computers and shared entries untouched', async () => {
    const pcA = 'http://192.168.1.5:43128'
    const pcB = 'http://192.168.1.5:43129'
    const dirA = '/profile/storage/default/http+++192.168.1.5+43128'
    const { manage, deletedCaches, doomedUrls } = loadCarryStorage({
      files: { [`${dirA}/cache`]: { type: 'directory' } },
      sandboxes: {
        [pcA]: { caches: { 'dsh-rc-assets-v1': true, unrelated: true } },
      },
      networkEntries: [
        {
          url: `${pcA}/a.js`,
          bytes: 100,
          partitionKey: '(http,192.168.1.5,43128)',
          schemelessSite: '192.168.1.5',
          syncDoom: true,
        },
        {
          url: `${pcB}/b.js`,
          bytes: 100,
          partitionKey: '(http,192.168.1.5,43129)',
          schemelessSite: '192.168.1.5',
        },
        {
          url: `${pcA}/shared-embed.js`,
          bytes: 100,
          partitionKey: '(http,192.168.1.5,43129)',
          schemelessSite: '192.168.1.5',
        },
      ],
    })

    const result = await manage([pcA, pcB], [pcA], true, false, false)
    expect(result).toEqual({ ok: true })
    expect(deletedCaches).toEqual([{ origin: pcA, name: 'dsh-rc-assets-v1' }])
    expect(doomedUrls).toEqual([`${pcA}/a.js`])
  })
})
