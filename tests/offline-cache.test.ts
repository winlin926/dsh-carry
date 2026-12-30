import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDirectControl } from '../src/boot/direct-transport.js'
import { restoreOfflineState } from '../src/boot/offline-database.js'
import { createOfflineCache } from '../src/boot/offline-cache.js'
import {
  applySessionListEvent,
  extractAddressKey,
  foldSessionControlFrame,
  foldSessionEvent,
  foldSessionSnapshot,
  foldWorkspaceFrame,
  normalizeSessionList,
  type OfflineCacheState,
} from '../src/boot/offline-protocol.js'
import { installRecovery } from '../src/boot/recovery.js'
import { apply } from '../src/client/index.js'
import { clearOfflineCache, OFFLINE_CACHE_DB } from '../src/pwa-paths.js'
import { createRemoteRuntime } from '../src/remote-runtime.js'

// One snapshot database per test. A delete stays blocked until the last handle closes.
function createFakeIdb(initial?: OfflineCacheState) {
  let data = initial ? new Map<string, unknown>([['v1', initial]]) : undefined
  const writes: string[] = []
  const handles = new Set<IDBDatabase>()
  let release: (() => void) | undefined
  const open = vi.fn((name: string) => {
    if (name !== OFFLINE_CACHE_DB) throw new Error(name)
    const request = {} as IDBOpenDBRequest
    queueMicrotask(() => {
      const fresh = !data
      data ??= new Map()
      const store = data
      const db = {
        createObjectStore() {},
        close() {
          handles.delete(db)
          if (!handles.size) release?.()
        },
        transaction(name: string) {
          if (!handles.has(db) || name !== 'state') throw new Error('Unavailable store')
          return {
            objectStore: () => ({
              get(key: string) {
                const read = { result: structuredClone(store.get(key)) } as IDBRequest
                queueMicrotask(() => read.onsuccess?.(new Event('success')))
                return read
              },
              getAll() {
                const read = { result: structuredClone([...store.values()]) } as IDBRequest
                queueMicrotask(() => read.onsuccess?.(new Event('success')))
                return read
              },
              clear: () => store.clear(),
              delete: (key: string) => store.delete(key),
              put: (value: unknown, key: string) => {
                writes.push(key)
                store.set(key, structuredClone(value))
              },
            }),
          }
        },
      } as unknown as IDBDatabase
      handles.add(db)
      Object.assign(request, { result: db })
      if (fresh) request.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent)
      request.onsuccess?.(new Event('success'))
    })
    return request
  })
  const factory = {
    open,
    deleteDatabase(name: string) {
      if (name !== OFFLINE_CACHE_DB) throw new Error(name)
      const request = {} as IDBOpenDBRequest
      queueMicrotask(() => {
        const event = Object.assign(new Event('versionchange'), { newVersion: null }) as IDBVersionChangeEvent
        for (const db of handles) db.onversionchange?.(event)
        release = () => {
          release = undefined
          data = undefined
          request.onsuccess?.(new Event('success'))
        }
        if (!handles.size) release()
        else request.onblocked?.(event)
      })
      return request
    },
  } as unknown as IDBFactory
  return {
    factory,
    open,
    writes,
    readRaw: () =>
      restoreOfflineState(
        structuredClone(Array.from(data?.values() ?? [])) as Parameters<typeof restoreOfflineState>[0],
      ),
    hasDb: () => !!data,
  }
}

class FakeWebSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3
  readyState = 0
  binaryType: BinaryType = 'blob'
  extensions = ''
  protocol = ''
  bufferedAmount = 0
  onopen: ((ev: Event) => void) | null = null
  onmessage: ((ev: MessageEvent) => void) | null = null
  onclose: ((ev: CloseEvent) => void) | null = null
  onerror: ((ev: Event) => void) | null = null
  readonly sent: string[] = []

  constructor(readonly url: string) {
    super()
  }

  send(data: string) {
    this.sent.push(String(data))
  }

  close(code = 1000, reason = '') {
    if (this.readyState === 3) return
    this.readyState = 3
    const ev = new CloseEvent('close', { code, reason, wasClean: code === 1000 })
    this.dispatchEvent(ev)
    this.onclose?.(ev)
  }

  emitOpen() {
    this.readyState = 1
    const ev = new Event('open')
    this.dispatchEvent(ev)
    this.onopen?.(ev)
  }

  emitMessage(payload: unknown) {
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload)
    const ev = new MessageEvent('message', { data })
    this.dispatchEvent(ev)
    this.onmessage?.(ev)
  }
}

const makeRecord = (seq: number, text = `msg-${seq}`) => ({
  type: 'event' as const,
  event: { type: 'user/message', seq, time: 1000 + seq, data: { text } },
})

const makeSnapshot = (id: string, seqs: number[], hasMore = false) => ({
  type: 'snapshot' as const,
  header: { version: 2, id, createdAt: 100, isSeeded: false },
  cursor: seqs.length ? seqs[seqs.length - 1]! : -1,
  records: seqs.map((seq) => makeRecord(seq)),
  hasMore,
  projections: { asOfSeq: seqs.length ? seqs[seqs.length - 1]! : -1, values: { title: `Chat ${id}` } },
})

const sampleState = (overrides: Partial<OfflineCacheState> = {}): OfflineCacheState => ({
  version: 1,
  fingerprint: 'fp-host-a',
  hostHome: '/home/alice',
  ready: { host: { home: '/home/alice' } },
  workspaceBaseline: {
    items: [{ workspaceId: 'ws-1', title: 'Workspace 1', sessionIds: ['s-1'] }],
    environments: [{ environmentId: 'env-1' }],
    archivedSessionIds: [],
    pinnedSessionIds: ['s-1'],
  },
  sessionList: {
    items: [{ sessionId: 's-1', updatedAt: 2000, running: false, blank: false }],
  },
  sessionControl: {
    projections: { 's-1': { asOfSeq: 2, values: { title: 'Cached Title' } } },
  },
  sessionSnapshots: {
    'session:s-1': {
      addressKey: 'session:s-1',
      cursor: 2,
      header: { version: 2, id: 's-1', createdAt: 100, isSeeded: false },
      records: [makeRecord(1), makeRecord(2)],
      hasMore: false,
      projections: { asOfSeq: 2, values: { title: 'Cached Title' } },
      touchedAt: 2000,
    },
  },
  modelCatalog: { groups: [{ id: 'deepseek', models: [{ id: 'deepseek-chat' }] }] },
  updatedAt: 2000,
  ...overrides,
})

const flushMicrotasks = async (rounds = 6) => {
  for (let i = 0; i < rounds; i++) await Promise.resolve()
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  delete (globalThis as Record<string, unknown>).__DSH_RC_CLEAR_OFFLINE_CACHE__
})

describe('offline-cache protocol folding (TRAP #4)', () => {
  it('folds workspace/follow baseline and all increment frame types accurately', () => {
    let ws = foldWorkspaceFrame(null, {
      type: 'baseline',
      value: {
        items: [
          { workspaceId: 'w1', updatedAt: '2026-01-01T00:00:00Z' },
          { workspaceId: 'w2', updatedAt: '2026-01-01T00:00:00Z' },
        ],
        environments: [{ environmentId: 'e1', updatedAt: '2026-01-01T00:00:00Z' }],
        archivedSessionIds: ['a1'],
        pinnedSessionIds: ['p1'],
      },
    })
    ws = foldWorkspaceFrame(ws, {
      type: 'upsert',
      workspace: { workspaceId: 'w3', updatedAt: '2026-01-02T00:00:00Z' },
    })
    ws = foldWorkspaceFrame(ws, {
      type: 'upsert',
      workspace: { workspaceId: 'w3', updatedAt: '2025-12-01T00:00:00Z', stale: true },
    })
    expect(ws!.items.map((w) => w.workspaceId)).toEqual(['w3', 'w1', 'w2'])
    expect(ws!.items[0]!.stale).toBeUndefined()

    ws = foldWorkspaceFrame(ws, { type: 'order', workspaceIds: ['w2', 'w3', 'w1'] })
    ws = foldWorkspaceFrame(ws, { type: 'remove', workspaceId: 'w1' })
    ws = foldWorkspaceFrame(ws, { type: 'archived', archivedSessionIds: ['a1', 'a2'] })
    ws = foldWorkspaceFrame(ws, { type: 'pinned', pinnedSessionIds: ['p2'] })
    ws = foldWorkspaceFrame(ws, {
      type: 'environment',
      environment: { environmentId: 'e2', updatedAt: '2026-01-02T00:00:00Z' },
    })
    ws = foldWorkspaceFrame(ws, { type: 'environmentRemoved', environmentId: 'e1' })

    expect(ws!.items.map((w) => w.workspaceId)).toEqual(['w2', 'w3'])
    expect(ws!.archivedSessionIds).toEqual(['a1', 'a2'])
    expect(ws!.pinnedSessionIds).toEqual(['p2'])
    expect(ws!.environments.map((e) => e.environmentId)).toEqual(['e2'])

    ws = foldWorkspaceFrame(ws, {
      type: 'replace',
      value: { items: [], environments: [], archivedSessionIds: [], pinnedSessionIds: [] },
    })
    expect(ws).toEqual({ items: [], environments: [], archivedSessionIds: [], pinnedSessionIds: [] })
  })

  it('normalizes session/list with running: false and folds live $events session notifications', () => {
    const live = {
      items: [
        { sessionId: 's1', running: true, updatedAt: 100 },
        { sessionId: 's2', running: false, updatedAt: 50 },
      ],
    }
    const normalized = normalizeSessionList(live)
    expect(normalized.items.map((item) => item.running)).toEqual([false, false])
    expect(live.items[0]!.running).toBe(true)

    const st = sampleState()
    expect(applySessionListEvent(st, 'api-session/added', [{ sessionId: 's-2', running: true, updatedAt: 3000 }])).toBe(
      true,
    )
    expect(st.sessionList!.items[0]).toEqual({ sessionId: 's-2', running: false, updatedAt: 3000 })
    expect(applySessionListEvent(st, 'api-session/activity', ['s-2', 5000])).toBe(true)
    expect(st.sessionList!.items[0]!.updatedAt).toBe(5000)
    expect(applySessionListEvent(st, 'api-session/removed', ['s-1'])).toBe(true)
    expect(st.sessionList!.items.map((i) => i.sessionId)).toEqual(['s-2'])
    expect(st.sessionSnapshots['session:s-1']).toBeUndefined()
    expect(st.sessionControl!.projections['s-1']).toBeUndefined()
  })

  it('indexes only owned session rows and drops stale activity after removal or replacement', () => {
    const source = { items: [{ sessionId: 's1', updatedAt: 1, running: true }] }
    const st = sampleState({ sessionList: normalizeSessionList(source) })
    const update = (at: number) => applySessionListEvent(st, 'api-session/activity', ['s1', at])
    expect(update(2)).toBe(true)
    expect(update(1)).toBe(false)
    expect(source.items[0]!.updatedAt).toBe(1)
    expect(st.sessionList!.items[0]!.updatedAt).toBe(2)
    applySessionListEvent(st, 'api-session/removed', ['s1'])
    expect(update(3)).toBe(false)
    applySessionListEvent(st, 'api-session/added', [{ sessionId: 's1', updatedAt: 4 }])
    expect(update(5)).toBe(true)
    expect(st.sessionList!.items[0]!.updatedAt).toBe(5)
    st.sessionList = structuredClone(source)
    expect(update(6)).toBe(true)
    expect(st.sessionList.items[0]!.updatedAt).toBe(6)
  })

  it('updates one projection without enumerating unrelated chats or mutating the live baseline', () => {
    const raw = { s1: { asOfSeq: 1, values: { title: 'Original' } } }
    const ctrl = foldSessionControlFrame(null, { type: 'baseline', value: { projections: raw } })!
    const keys = vi.fn((target: typeof ctrl.projections) => Reflect.ownKeys(target))
    const frame = { type: 'projection', sessionId: 's1', seq: 2, changes: [{ key: 'title', val: 'Changed' }] }
    const next = foldSessionControlFrame({ projections: new Proxy(ctrl.projections, { ownKeys: keys }) }, frame)!
    expect(keys).not.toHaveBeenCalled()
    expect(next.projections.s1?.values.title).toBe('Changed')
    expect(raw.s1.values.title).toBe('Original')
    const restored = structuredClone(ctrl)
    const prototype = Object.getPrototypeOf(restored.projections)
    const updated = foldSessionControlFrame(restored, { ...frame, sessionId: '__proto__' })!
    expect(Object.hasOwn(updated.projections, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(updated.projections)).toBe(prototype)
  })

  it('folds session/control baseline and projection updates preserving null sentinels', () => {
    let ctrl = foldSessionControlFrame(null, {
      type: 'baseline',
      value: { projections: { s1: { asOfSeq: 5, values: { title: 'Old' } } } },
    })
    ctrl = foldSessionControlFrame(ctrl, {
      type: 'projection',
      sessionId: 's1',
      seq: 8,
      changes: [
        { key: 'title', val: 'New' },
        { key: 'goal', val: null },
      ],
    })
    expect(ctrl!.projections.s1).toEqual({ asOfSeq: 8, values: { title: 'New', goal: null } })
  })

  it('enforces RemoteJournalStream contiguity, 120-record cap, and seq === cursor + 1 invariants', () => {
    expect(foldSessionSnapshot('session:bad', makeSnapshot('bad', [1, 3]))).toBeNull()
    expect(foldSessionSnapshot('session:bad2', { ...makeSnapshot('bad2', [1, 2]), cursor: 5 })).toBeNull()
    const empty = foldSessionSnapshot('session:empty', makeSnapshot('empty', []))
    expect(empty?.cursor).toBe(-1)
    expect(empty?.records).toEqual([])

    const seqs = Array.from({ length: 135 }, (_, i) => i + 1)
    const snap = foldSessionSnapshot('session:long', makeSnapshot('long', seqs, false))!
    expect(snap.records).toHaveLength(120)
    expect(snap.records[0]!.event.seq).toBe(16)
    expect(snap.records.at(-1)!.event.seq).toBe(135)
    expect(snap.cursor).toBe(135)
    expect(snap.hasMore).toBe(true)

    expect(foldSessionEvent(snap, makeRecord(135))).toBeNull()
    expect(foldSessionEvent(snap, makeRecord(137))).toBeNull()
    const next = foldSessionEvent(snap, makeRecord(136))!
    expect(next.records).toHaveLength(120)
    expect(next.records[0]!.event.seq).toBe(17)
    expect(next.cursor).toBe(136)
    expect(next.hasMore).toBe(true)
  })

  it('extracts both wrapped (DSH 0.4.0-rc.1) and direct address shapes', () => {
    expect(extractAddressKey({ args: { request: { address: { kind: 'session', sessionId: 's1' } } } })).toBe(
      'session:s1',
    )
    expect(extractAddressKey({ args: { address: { kind: 'session', sessionId: 's2' } } })).toBe('session:s2')
    expect(
      extractAddressKey({
        args: {
          request: { address: { kind: 'subagent', parentSessionId: 'p1', childSessionId: 'c1', mode: 'one-shot' } },
        },
      }),
    ).toBe('subagent:c1')
  })
})

describe('offline-cache storage, fast online race, Gen 1 hydration, Gen 2 cutover, and all 7 traps', () => {
  it('is a graceful no-op when indexedDB is unavailable or throws', async () => {
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
    const globals: Record<string, any> = {}
    const cache = createOfflineCache({
      globals,
      unavailable: () => false,
      liveFetch: vi.fn(),
      openLiveMux: () => ({
        socket: new FakeWebSocket('wss://example.test/api/remote.mux') as unknown as WebSocket,
        route: 'public',
      }),
      setVirtualHydration: vi.fn(),
      onCutover: vi.fn(),
      idb: null,
    })
    expect(cache.enabled).toBe(false)
    expect(await cache.ready).toBe(false)
    expect(cache.canServeVirtualGen1()).toBe(false)
    expect(globals.__DSH_RC_OFFLINE_READY__).toBe(false)

    const throwingIdb = {
      open: () => {
        throw new DOMException('Blocked', 'SecurityError')
      },
      deleteDatabase: () => {
        throw new DOMException('Blocked', 'SecurityError')
      },
    } as unknown as IDBFactory
    vi.stubGlobal('indexedDB', throwingIdb)
    const blocked = createOfflineCache({
      globals: {},
      unavailable: () => false,
      liveFetch: vi.fn(),
      openLiveMux: () => ({
        socket: new FakeWebSocket('wss://example.test/api/remote.mux') as unknown as WebSocket,
        route: 'public',
      }),
      setVirtualHydration: vi.fn(),
      onCutover: vi.fn(),
      idb: throwingIdb,
    })
    expect(await blocked.ready).toBe(false)
    expect(await clearOfflineCache()).toBe(false)
  })

  it('waits for other tabs to release their database and never confirms a timed-out deletion', async () => {
    vi.useFakeTimers()
    const idb = createFakeIdb(sampleState())
    vi.stubGlobal('indexedDB', idb.factory)
    const tab = idb.factory.open(OFFLINE_CACHE_DB)
    await flushMicrotasks()
    const result = vi.fn()
    const clearing = clearOfflineCache().then(result)
    await vi.advanceTimersByTimeAsync(100)
    expect(result).not.toHaveBeenCalled()
    tab.result.close()
    await clearing
    expect(result).toHaveBeenCalledWith(true)
    expect(idb.hasDb()).toBe(false)

    const stuck = idb.factory.open(OFFLINE_CACHE_DB)
    await flushMicrotasks()
    const expired = clearOfflineCache()
    await vi.runAllTimersAsync()
    expect(await expired).toBe(false)
    expect(idb.hasDb()).toBe(true)
    stuck.result.close()
  })

  it('cannot hydrate from a pending open after clearing the workspace', async () => {
    const idb = createFakeIdb(sampleState())
    const cache = createOfflineCache({
      globals: {},
      idb: idb.factory,
      unavailable: () => true,
      liveFetch: vi.fn(),
      openLiveMux: vi.fn(),
      setVirtualHydration: vi.fn(),
      onCutover: vi.fn(),
    })
    cache.wipeMemory()
    expect(await cache.ready).toBe(false)
    idb.factory.deleteDatabase(OFFLINE_CACHE_DB)
    await flushMicrotasks()
    expect(idb.hasDb()).toBe(false)
  })

  it('taps live mux frames + RPC responses, enforces 4-session LRU, and flushes on hidden/pagehide', async () => {
    vi.useFakeTimers()
    const win = new EventTarget()
    const doc = Object.assign(new EventTarget(), { hidden: false })
    vi.stubGlobal('window', win)
    vi.stubGlobal('document', doc)
    const idb = createFakeIdb()
    const liveSock = new FakeWebSocket('wss://example.test/api/remote.mux')

    const cache = createOfflineCache({
      globals: {},
      fingerprint: 'fp-1',
      unavailable: () => false,
      liveFetch: vi.fn(),
      openLiveMux: () => ({ socket: liveSock as unknown as WebSocket, route: 'public' }),
      setVirtualHydration: vi.fn(),
      onCutover: vi.fn(),
      idb: idb.factory,
    })
    await flushMicrotasks()
    const tapped = cache.attachLiveTap(liveSock as unknown as WebSocket)
    liveSock.emitOpen()

    // workspace/follow arriving BEFORE $events ready is still retained and persisted once ready arrives
    tapped.send(JSON.stringify({ type: 'open', streamId: 'ws', endpoint: 'workspace/follow', payload: { args: {} } }))
    liveSock.emitMessage({
      type: 'item',
      streamId: 'ws',
      value: {
        type: 'baseline',
        value: { items: [{ workspaceId: 'w1' }], environments: [], archivedSessionIds: [], pinnedSessionIds: [] },
      },
    })
    tapped.send(JSON.stringify({ type: 'open', streamId: 'ev', endpoint: '$events', payload: { args: {} } }))
    liveSock.emitMessage({
      type: 'item',
      streamId: 'ev',
      value: { type: 'ready', clientId: 'c1', host: { home: '/home/u1' } },
    })

    await cache.observeFetch(
      '/api/session/list',
      Promise.resolve(
        Response.json({
          type: 'server-response',
          rpcId: 'r1',
          result: { ok: true, value: { items: [{ sessionId: 's1', running: true, updatedAt: 100 }] } },
        }),
      ),
    )
    await cache.observeFetch(
      '/api/models/catalog',
      Promise.resolve(
        Response.json({
          type: 'server-response',
          rpcId: 'r2',
          result: { ok: true, value: { groups: [{ id: 'g1' }] } },
        }),
      ),
    )

    for (let i = 1; i <= 5; i++) {
      vi.setSystemTime(1000 * i)
      const sid = `s${i}`
      tapped.send(
        JSON.stringify({
          type: 'open',
          streamId: `f-${i}`,
          endpoint: 'session/follow',
          payload: { args: { request: { address: { kind: 'session', sessionId: sid } } } },
        }),
      )
      liveSock.emitMessage({ type: 'item', streamId: `f-${i}`, value: makeSnapshot(sid, [1, 2]) })
    }
    liveSock.emitMessage({ type: 'item', streamId: 'f-5', value: makeRecord(3) })
    liveSock.emitMessage({ type: 'item', streamId: 'f-5', value: makeRecord(5) })

    await flushMicrotasks()
    expect(idb.readRaw()).toBeUndefined()
    doc.hidden = true
    doc.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()

    const saved = idb.readRaw()!
    expect(saved.hostHome).toBe('/home/u1')
    expect(saved.workspaceBaseline?.items.map((w) => w.workspaceId)).toEqual(['w1'])
    expect(saved.sessionList?.items).toEqual([{ sessionId: 's1', running: false, updatedAt: 100 }])
    expect(saved.modelCatalog).toEqual({ groups: [{ id: 'g1' }] })
    expect(Object.keys(saved.sessionSnapshots).sort()).toEqual(['session:s2', 'session:s3', 'session:s4', 'session:s5'])
    expect(saved.sessionSnapshots['session:s5']!.cursor).toBe(3)
    expect(saved.sessionSnapshots['session:s5']!.records.map((r) => r.event.seq)).toEqual([1, 2, 3])
    idb.writes.length = 0
    liveSock.emitMessage({ type: 'item', streamId: 'ws', value: { type: 'unrelated' } })
    liveSock.emitMessage({
      type: 'item',
      streamId: 'ev',
      value: { type: 'emit', event: 'api-session/activity', args: ['s1', 99] },
    })
    doc.dispatchEvent(new Event('visibilitychange'))
    await flushMicrotasks()
    expect(idb.writes).toEqual([])
    liveSock.emitMessage({ type: 'item', streamId: 'f-5', value: makeRecord(4) })
    cache.flushNow()
    await flushMicrotasks()
    expect(idb.writes).toEqual(['session:s5', 'v1'])
    expect(idb.readRaw()!.sessionSnapshots['session:s5']!.cursor).toBe(4)
    tapped.send(JSON.stringify({ type: 'open', streamId: 'control', endpoint: 'session/control' }))
    liveSock.emitMessage({ type: 'item', streamId: 'control', value: { type: 'baseline', value: { projections: {} } } })
    cache.flushNow()
    await flushMicrotasks()
    idb.writes.length = 0
    liveSock.emitMessage({
      type: 'item',
      streamId: 'control',
      value: { type: 'projection', sessionId: 's1', seq: 1, changes: [{ key: 'title', val: 'Changed' }] },
    })
    liveSock.emitMessage({
      type: 'item',
      streamId: 'ev',
      value: { type: 'emit', event: 'api-session/activity', args: ['s1', 120] },
    })
    cache.flushNow()
    await flushMicrotasks()
    expect(idb.writes).toEqual(['updates', 'v1'])
    const restored = idb.readRaw()!
    expect(restored.sessionList?.items[0]?.updatedAt).toBe(120)
    expect(restored.sessionControl?.projections.s1?.values.title).toBe('Changed')
    expect(restored.modelCatalog).toEqual(saved.modelCatalog)
    idb.writes.length = 0
    liveSock.emitMessage({
      type: 'item',
      streamId: 'ev',
      value: { type: 'emit', event: 'api-session/removed', args: ['s1'] },
    })
    cache.flushNow()
    await flushMicrotasks()
    expect(idb.writes).toEqual(['base', 'v1'])
    expect(idb.readRaw()!.sessionSnapshots['session:s5']!.cursor).toBe(4)
    expect(idb.readRaw()!.sessionControl?.projections.s1).toBeUndefined()
    expect(idb.readRaw()!.sessionList?.items).toEqual([])
  })

  it('forgets pending offline writes after Android deletes the database without closing the current chat', async () => {
    const idb = createFakeIdb(sampleState())
    const cache = createOfflineCache({
      globals: {},
      unavailable: () => true,
      liveFetch: vi.fn(),
      openLiveMux: vi.fn(),
      setVirtualHydration: vi.fn(),
      onCutover: vi.fn(),
      idb: idb.factory,
    })
    expect(await cache.ready).toBe(true)
    const mux = cache.openVirtualMux('wss://example.test/api/remote.mux')
    const earlier = Promise.withResolvers<Response>()
    const observed = cache.observeFetch('/api/models/catalog', earlier.promise)
    cache.recordRpcValue('/api/models/catalog', { groups: [] })
    idb.factory.deleteDatabase(OFFLINE_CACHE_DB)
    await flushMicrotasks()
    cache.flushNow()
    await flushMicrotasks()
    expect(idb.hasDb()).toBe(false)
    expect(mux.readyState).toBe(1)
    const messages: unknown[] = []
    mux.onmessage = (event) => messages.push(JSON.parse(event.data))
    mux.send(JSON.stringify({ type: 'open', streamId: '1', endpoint: 'workspace/follow' }))
    await flushMicrotasks()
    expect(messages).toMatchObject([{ type: 'error' }])

    // Fresh data can be cached again. An old response must not contaminate the new session.
    const live = new FakeWebSocket('wss://example.test/api/remote.mux')
    const tapped = cache.attachLiveTap(live as unknown as WebSocket)
    live.emitOpen()
    tapped.send(JSON.stringify({ type: 'open', streamId: 'ev', endpoint: '$events' }))
    live.emitMessage({ type: 'item', streamId: 'ev', value: { type: 'ready', host: { home: 'new' } } })
    earlier.resolve(Response.json({ type: 'server-response', result: { ok: true, value: { groups: ['stale'] } } }))
    await observed
    cache.flushNow()
    await flushMicrotasks()
    expect(idb.readRaw()).toMatchObject({ hostHome: 'new', modelCatalog: null })
  })

  it('fast online launch (<200ms) hands live WS straight to DSH with zero Virtual Gen 1 churn', async () => {
    vi.useFakeTimers()
    const sockets: FakeWebSocket[] = []
    class TrackedWS extends FakeWebSocket {
      constructor(url: string) {
        super(url)
        sockets.push(this)
      }
    }
    const win = Object.assign(new EventTarget(), { WebSocket: TrackedWS, isSecureContext: true })
    vi.stubGlobal('window', win)
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
    vi.stubGlobal('location', new URL('https://example.test/'))
    vi.stubGlobal('navigator', { onLine: true, userAgent: 'Mozilla/5.0 Phone' })

    const idb = createFakeIdb(sampleState())
    vi.stubGlobal('indexedDB', idb.factory)

    const liveFetch = vi.fn(async () => new Response(null, { status: 204 }))
    const globals: Record<string, any> = { EventSource: class {} }
    const runtime = createRemoteRuntime('public')
    createDirectControl({
      globals,
      context: { entry: 'public', fingerprint: 'fp-host-a' },
      originalFetch: liveFetch as unknown as typeof fetch,
      runtime,
      onMuxLost: vi.fn(),
    })
    await flushMicrotasks()
    expect(globals.__DSH_RC_OFFLINE_READY__).toBe(true)

    const reconnect = vi.fn()
    let connState: 'connecting' | 'connected' = 'connecting'
    let connGen: unknown
    const listeners = new Set<() => void>()
    runtime.api.bindConnection({
      state: {
        getSnapshot: () => connState,
        subscribe: (l) => {
          listeners.add(l)
          return () => listeners.delete(l)
        },
      },
      generation: {
        getSnapshot: () => connGen,
        subscribe: (l) => {
          listeners.add(l)
          return () => listeners.delete(l)
        },
      },
      reconnect,
    })

    // DSH opens /api/remote.mux while online -> dials 1 real WS and races for 200ms
    const mux = new globals.WebSocket('wss://example.test/api/remote.mux') as WebSocket
    let opened = false
    const received: unknown[] = []
    mux.addEventListener('open', () => {
      opened = true
    })
    mux.addEventListener('message', (e) => received.push(JSON.parse(String((e as MessageEvent).data))))
    expect(sockets).toHaveLength(1)
    expect(opened).toBe(false)

    // Real WS opens at t = 40ms (<200ms) -> wins directly, ZERO Virtual Gen 1!
    await vi.advanceTimersByTimeAsync(40)
    sockets[0]!.emitOpen()
    expect(opened).toBe(true)
    expect(mux.readyState).toBe(1)
    expect(globals.__DSH_RC_OFFLINE_HYDRATED__).toBeUndefined()
    expect(reconnect).not.toHaveBeenCalled()
    expect(liveFetch).not.toHaveBeenCalled() // zero prefetch RPC

    // DSH talks directly through the live WS and runtime flips straight to 'connected'
    mux.send(JSON.stringify({ type: 'open', streamId: 'ev', endpoint: '$events', payload: { args: {} } }))
    sockets[0]!.emitMessage({
      type: 'item',
      streamId: 'ev',
      value: { type: 'ready', clientId: 'live-1', host: { home: '/home/alice' } },
    })
    expect(received).toHaveLength(1)
    connState = 'connected'
    connGen = { id: 1, host: { home: '/home/alice' } }
    for (const l of listeners) l()
    expect(runtime.api.getSnapshot().phase).toBe('connected')

    // Even after 500ms more, no grace timer or second socket fires
    await vi.advanceTimersByTimeAsync(500)
    expect(sockets).toHaveLength(1)
    expect(reconnect).not.toHaveBeenCalled()
  })

  it('serves Virtual Gen 1 at 0ms in Airplane Mode, keeps runtime NOT connected (TRAP #2), errors uncached sessions cleanly, and fails writes fast (TRAP #6, #7)', async () => {
    const win = Object.assign(new EventTarget(), { WebSocket: FakeWebSocket, isSecureContext: true })
    vi.stubGlobal('window', win)
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
    vi.stubGlobal('location', new URL('https://example.test/'))
    vi.stubGlobal('navigator', { onLine: false, userAgent: 'Mozilla/5.0 Phone' })

    const idb = createFakeIdb(sampleState())
    vi.stubGlobal('indexedDB', idb.factory)

    const globals: Record<string, any> = { EventSource: class {} }
    const runtime = createRemoteRuntime('public')
    const liveFetchMock = vi.fn(async () => new Response('should-not-hit-network', { status: 200 }))
    const control = createDirectControl({
      globals,
      context: { entry: 'public', fingerprint: 'fp-host-a' },
      originalFetch: liveFetchMock as unknown as typeof fetch,
      runtime,
      onMuxLost: vi.fn(),
    })

    await vi.waitFor(() => expect(globals.__DSH_RC_OFFLINE_READY__).toBe(true))

    let connState: 'connecting' | 'connected' | 'disconnected' = 'disconnected'
    let connGen: unknown
    const listeners = new Set<() => void>()
    const setConn = (state: typeof connState, gen: unknown) => {
      connState = state
      connGen = gen
      for (const l of listeners) l()
    }
    runtime.api.bindConnection({
      state: {
        getSnapshot: () => connState,
        subscribe: (l) => {
          listeners.add(l)
          return () => listeners.delete(l)
        },
      },
      generation: {
        getSnapshot: () => connGen,
        subscribe: (l) => {
          listeners.add(l)
          return () => listeners.delete(l)
        },
      },
      reconnect: vi.fn(),
    })

    const virt = new globals.WebSocket('wss://example.test/api/remote.mux') as WebSocket
    const received: Array<{ type: string; streamId: string; value?: any; error?: any }> = []
    virt.addEventListener('message', (e) => received.push(JSON.parse(String((e as MessageEvent).data))))
    await flushMicrotasks()
    expect(virt.readyState).toBe(1)

    virt.send(JSON.stringify({ type: 'open', streamId: 's-ev', endpoint: '$events', payload: { args: {} } }))
    virt.send(JSON.stringify({ type: 'open', streamId: 's-ws', endpoint: 'workspace/follow', payload: { args: {} } }))
    virt.send(JSON.stringify({ type: 'open', streamId: 's-ctrl', endpoint: 'session/control', payload: { args: {} } }))
    virt.send(
      JSON.stringify({
        type: 'open',
        streamId: 's-follow',
        endpoint: 'session/follow',
        payload: { args: { request: { address: { kind: 'session', sessionId: 's-1' } } } },
      }),
    )
    virt.send(
      JSON.stringify({ type: 'open', streamId: 's-acl', endpoint: 'remoteAccess/follow', payload: { args: {} } }),
    )
    // Uncached session tapped while offline emits clean gateway/unavailable error instead of hanging
    virt.send(
      JSON.stringify({
        type: 'open',
        streamId: 's-miss',
        endpoint: 'session/follow',
        payload: { args: { request: { address: { kind: 'session', sessionId: 'unknown' } } } },
      }),
    )
    await flushMicrotasks()

    const byStream = Object.fromEntries(received.map((f) => [f.streamId, f]))
    expect(Object.keys(byStream['s-ev']!.value).sort()).toEqual(['clientId', 'host', 'type'])
    expect(byStream['s-ev']!.value.host).toEqual({ home: '/home/alice' })
    expect(byStream['s-ws']!.value).toEqual({ type: 'baseline', value: sampleState().workspaceBaseline })
    expect(byStream['s-ctrl']!.value).toEqual({ type: 'baseline', value: sampleState().sessionControl })
    expect(byStream['s-acl']!.value).toEqual({ type: 'baseline', owner: true })
    expect(byStream['s-follow']!.value.type).toBe('snapshot')
    expect(byStream['s-follow']!.value.cursor).toBe(2)
    expect(byStream['s-follow']!.value.assistantStream).toEqual({ revision: 0 })
    expect(byStream['s-miss']).toEqual({
      type: 'error',
      streamId: 's-miss',
      error: { code: 'gateway/unavailable', message: 'Session is not cached offline', details: {} },
    })

    // TRAP #2: runtime MUST NOT report 'connected' during Gen 1
    setConn('connected', { id: 1, host: { home: '/home/alice' } })
    expect(runtime.api.getSnapshot().phase).toBe('reconnecting')
    expect(runtime.api.getSnapshot().route).toBeUndefined()

    // Cached reads answer immediately echoing rpcId
    const listRes = await control.routedFetch('/api/session/list', {
      method: 'POST',
      body: JSON.stringify({
        type: 'client-request',
        rpcId: 'rpc-list-1',
        method: 'session/list',
        payload: { args: {} },
      }),
    })
    const listJson = await listRes.json()
    expect(listJson.rpcId).toBe('rpc-list-1')
    expect(listJson.result.value.items[0].running).toBe(false)

    const catRes = await control.routedFetch('/api/models/catalog', {
      method: 'POST',
      body: JSON.stringify({
        type: 'client-request',
        rpcId: 'rpc-cat-1',
        method: 'models/catalog',
        payload: { args: {} },
      }),
    })
    expect((await catRes.json()).rpcId).toBe('rpc-cat-1')

    // TRAP #6 & #7: Writes and uncached secondary POSTs NEVER come from cache and fail fast offline
    for (const path of [
      '/api/session/prompt',
      '/api/session/create',
      '/api/session/cancel',
      '/api/workspace/create',
      '/api/$events/result',
      '/api/pluginInventory/list',
    ]) {
      await expect(
        control.routedFetch(path, { method: 'POST', body: JSON.stringify({ type: 'client-request', rpcId: 'w' }) }),
      ).rejects.toThrow(/Offline/)
    }
    expect(liveFetchMock).not.toHaveBeenCalled()
  })

  it('slow online launch (>200ms) falls back to Virtual Gen 1 on the same socket, pre-fetches live session/list (TRAP #5), cuts over to Gen 2, and guards cursor regression (TRAP #3)', async () => {
    vi.useFakeTimers()
    const sockets: FakeWebSocket[] = []
    class TrackedWS extends FakeWebSocket {
      constructor(url: string) {
        super(url)
        sockets.push(this)
      }
    }
    const win = Object.assign(new EventTarget(), { WebSocket: TrackedWS, isSecureContext: true })
    const reload = vi.fn()
    vi.stubGlobal('window', win)
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
    vi.stubGlobal('location', Object.assign(new URL('https://example.test/'), { reload }))
    vi.stubGlobal('navigator', { onLine: true, userAgent: 'Mozilla/5.0 Phone' })

    const seeded = sampleState({
      sessionSnapshots: {
        'session:s-1': {
          addressKey: 'session:s-1',
          cursor: 50,
          header: { version: 2, id: 's-1', createdAt: 100, isSeeded: false },
          records: [makeRecord(49), makeRecord(50)],
          hasMore: true,
          projections: { asOfSeq: 50, values: { title: 'Cached 50' } },
          touchedAt: 2000,
        },
      },
    })
    const idb = createFakeIdb(seeded)
    vi.stubGlobal('indexedDB', idb.factory)

    const liveListCalls: string[] = []
    const liveFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/session/list')) {
        const req = JSON.parse(String(init?.body))
        liveListCalls.push(req.rpcId)
        return Response.json({
          type: 'server-response',
          rpcId: req.rpcId,
          result: { ok: true, value: { items: [{ sessionId: 's-1', running: true, updatedAt: 9999 }] } },
        })
      }
      return new Response(null, { status: 204 })
    })

    const globals: Record<string, any> = { EventSource: class {} }
    const runtime = createRemoteRuntime('public')
    const control = createDirectControl({
      globals,
      context: { entry: 'public', fingerprint: 'fp-host-a' },
      originalFetch: liveFetch as unknown as typeof fetch,
      runtime,
      onMuxLost: vi.fn(),
    })
    await flushMicrotasks()
    expect(globals.__DSH_RC_OFFLINE_READY__).toBe(true)

    let connState: 'connecting' | 'connected' | 'disconnected' = 'connecting'
    let connGen: unknown
    const listeners = new Set<() => void>()
    const updateConn = (s: typeof connState, g: unknown) => {
      connState = s
      connGen = g
      for (const l of listeners) l()
    }
    let gen2Socket: WebSocket | undefined
    const reconnect = vi.fn(() => {
      updateConn('connecting', undefined)
      gen2Socket = new globals.WebSocket('wss://example.test/api/remote.mux')
    })
    runtime.api.bindConnection({
      state: {
        getSnapshot: () => connState,
        subscribe: (l) => {
          listeners.add(l)
          return () => listeners.delete(l)
        },
      },
      generation: {
        getSnapshot: () => connGen,
        subscribe: (l) => {
          listeners.add(l)
          return () => listeners.delete(l)
        },
      },
      reconnect,
    })

    // 1) Online dial starts 1 real WS; after 200ms without open -> falls back to Virtual Gen 1 on same facade!
    const virt = new globals.WebSocket('wss://example.test/api/remote.mux') as WebSocket
    let virtClosed = false
    virt.addEventListener('close', () => {
      virtClosed = true
    })
    expect(sockets).toHaveLength(1)
    expect(virt.readyState).toBe(0)

    await vi.advanceTimersByTimeAsync(200)
    expect(virt.readyState).toBe(1)
    expect(sockets).toHaveLength(1) // reused the exact same in-flight WS as standby!

    virt.send(
      JSON.stringify({
        type: 'open',
        streamId: 'v-follow',
        endpoint: 'session/follow',
        payload: { args: { request: { address: { kind: 'session', sessionId: 's-1' } } } },
      }),
    )
    await flushMicrotasks()
    updateConn('connected', { id: 1, host: { home: '/home/alice' } })
    expect(runtime.api.getSnapshot().phase).toBe('reconnecting')

    // 2) Same live WS finally opens -> pre-fetches live /api/session/list -> cuts over to Gen 2!
    const standby = sockets[0]!
    standby.emitOpen()
    await flushMicrotasks(10)
    expect(reconnect).toHaveBeenCalledOnce()
    expect(virtClosed).toBe(true)
    expect(liveListCalls).toHaveLength(1)
    expect(gen2Socket).toBeDefined()
    expect(sockets).toHaveLength(1) // adopted without creating a 2nd real WS!
    expect(gen2Socket!.readyState).toBe(1)

    // TRAP #5: Gen 2's first POST /api/session/list served in 0ms from pre-fetch
    const gen2ListRes = await control.routedFetch('/api/session/list', {
      method: 'POST',
      body: JSON.stringify({
        type: 'client-request',
        rpcId: 'gen2-rpc',
        method: 'session/list',
        payload: { args: {} },
      }),
    })
    const gen2List = await gen2ListRes.json()
    expect(gen2List.rpcId).toBe('gen2-rpc')
    expect(gen2List.result.value.items[0].updatedAt).toBe(9999)
    expect(liveListCalls).toHaveLength(1)

    updateConn('connected', { id: 2, host: { home: '/home/alice' } })
    expect(runtime.api.getSnapshot().phase).toBe('connected')

    // TRAP #3: Gen 2 session/follow receives liveCursor 42 < cachedCursor 50 -> suppressed, IDB wiped, event fired
    const gen2Messages: unknown[] = []
    gen2Socket!.addEventListener('message', (e) => gen2Messages.push((e as MessageEvent).data))
    const regressionEvents: string[] = []
    win.addEventListener('dsh-rc-cursor-regression', (e) => {
      e.preventDefault()
      regressionEvents.push((e as CustomEvent<{ addressKey: string }>).detail.addressKey)
    })

    gen2Socket!.send(
      JSON.stringify({
        type: 'open',
        streamId: 'live-f1',
        endpoint: 'session/follow',
        payload: { args: { request: { address: { kind: 'session', sessionId: 's-1' } } } },
      }),
    )
    standby.emitMessage({ type: 'item', streamId: 'live-f1', value: makeSnapshot('s-1', [41, 42]) })
    await flushMicrotasks()

    expect(gen2Messages).toEqual([])
    expect(regressionEvents).toEqual(['session:s-1'])
    expect(standby.sent.some((s) => JSON.parse(s).type === 'cancel' && JSON.parse(s).streamId === 'live-f1')).toBe(true)
    expect(idb.hasDb()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('discards pending/adopted public sockets synchronously BEFORE changeEntry reconnect during Android LAN handover', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let registeredPort: MessagePort | undefined
    const publicSockets: FakeWebSocket[] = []
    class TrackedPublicWS extends FakeWebSocket {
      constructor(url: string) {
        super(url)
        publicSockets.push(this)
      }
    }
    const win = Object.assign(new EventTarget(), {
      WebSocket: TrackedPublicWS,
      isSecureContext: true,
      dshCarryNative: {
        getBridgeVersion: () => 1,
        getPlatform: () => 'android',
        getAppVersion: () => '1.5.0',
        setKeepScreenOn: () => true,
      },
      postMessage: (_msg: unknown, _origin: string, transfer?: MessagePort[]) => {
        registeredPort = transfer?.[0]
      },
    })
    vi.stubGlobal('window', win)
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
    vi.stubGlobal('location', new URL('https://example.test/'))
    vi.stubGlobal('navigator', { onLine: true, userAgent: 'Mozilla/5.0 DshCarry/1.5' })

    const idb = createFakeIdb(sampleState())
    vi.stubGlobal('indexedDB', idb.factory)

    const globals: Record<string, any> = { EventSource: class {} }
    const runtime = createRemoteRuntime('public')
    createDirectControl({
      globals,
      context: { entry: 'public', fingerprint: 'fp-host-a' },
      originalFetch: (async () =>
        Response.json({
          type: 'server-response',
          rpcId: 'x',
          result: { ok: true, value: { items: [] } },
        })) as unknown as typeof fetch,
      runtime,
      onMuxLost: vi.fn(),
    })
    await flushMicrotasks()
    expect(registeredPort).toBeDefined()

    const lanSocketOps: unknown[] = []
    registeredPort!.onmessage = ({ data }) => {
      if (data.op === 'socket') lanSocketOps.push(data)
    }

    // 1) Start online race -> fallback at 200ms -> public standby opens & arms `adopted` (before DSH consumes it)
    const first = new globals.WebSocket('wss://example.test/api/remote.mux') as WebSocket
    expect(publicSockets).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(first.readyState).toBe(1)
    publicSockets[0]!.emitOpen()
    await flushMicrotasks(10)
    expect(publicSockets[0]!.readyState).toBe(1) // sitting armed in `adopted`

    // 2) Bind DSH connection and deliver Android LAN entry handover -> discardPending() MUST drop `adopted` BEFORE changeEntry() -> reconnect()!
    let nextMux: WebSocket | undefined
    runtime.api.bindConnection({
      state: { getSnapshot: () => 'connected', subscribe: () => () => {} },
      generation: { getSnapshot: () => ({ id: 1 }), subscribe: () => () => {} },
      reconnect: () => {
        nextMux = new globals.WebSocket('wss://example.test/api/remote.mux')
      },
    })
    registeredPort!.postMessage({ type: 'entry', entry: 'lan', remote: true, resume: true, generation: 1 })
    await vi.waitFor(() => expect(lanSocketOps).toHaveLength(1))

    expect(publicSockets[0]!.readyState).toBe(3) // stale adopted public socket closed synchronously
    expect(nextMux).toBeDefined()
    expect(publicSockets).toHaveLength(1) // Gen 2 opened on LAN transport, NEVER reusing stale public socket!
  })

  it('probes auth on first WS handshake loss and stops all background redials immediately on revoke/wipe', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))

    const idb = createFakeIdb(sampleState())
    vi.stubGlobal('indexedDB', idb.factory)

    const dialed: FakeWebSocket[] = []
    const onRevoked = vi.fn()
    const cache = createOfflineCache({
      globals: {},
      fingerprint: 'fp-host-a',
      unavailable: () => false,
      liveFetch: vi.fn(),
      openLiveMux: () => {
        const sock = new FakeWebSocket('wss://example.test/api/remote.mux')
        dialed.push(sock)
        return { socket: sock as unknown as WebSocket, route: 'public' }
      },
      setVirtualHydration: vi.fn(),
      onCutover: vi.fn(),
      onRevoked,
      idb: idb.factory,
    })
    expect(await cache.ready).toBe(true)

    // Open while online -> live WS fails handshake (e.g. HTTP 403 upgrade) -> falls back to Gen 1 AND calls onRevoked once
    const virt = cache.openVirtualMux('wss://example.test/api/remote.mux')
    expect(dialed).toHaveLength(1)
    dialed[0]!.close(1006, 'forbidden')
    await flushMicrotasks()
    expect(virt.readyState).toBe(1)
    expect(onRevoked).toHaveBeenCalledTimes(1)

    // First backoff tick dials once more; another failure does NOT spam onRevoked
    await vi.advanceTimersByTimeAsync(1500)
    expect(dialed).toHaveLength(2)
    dialed[1]!.close(1006, 'forbidden')
    expect(onRevoked).toHaveBeenCalledTimes(1)

    // Revocation calls clearOfflineCache() -> wipeMemory() closes virtualSocket and stops all future redials!
    await clearOfflineCache()
    expect(virt.readyState).toBe(3)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(dialed).toHaveLength(2) // ZERO further dials!
    expect(cache.canServeVirtualGen1()).toBe(false)
  })

  it('skips eager IDB open when skipInitialLoad is set (no ?rc_clear_cache=1 race)', async () => {
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
    const idb = createFakeIdb(sampleState())
    vi.stubGlobal('indexedDB', idb.factory)

    const globals: Record<string, any> = {}
    const cache = createOfflineCache({
      globals,
      unavailable: () => true,
      liveFetch: vi.fn(),
      openLiveMux: () => ({
        socket: new FakeWebSocket('wss://example.test/api/remote.mux') as unknown as WebSocket,
        route: 'public',
      }),
      setVirtualHydration: vi.fn(),
      onCutover: vi.fn(),
      skipInitialLoad: true,
      idb: idb.factory,
    })
    expect(await cache.ready).toBe(false)
    expect(idb.open).not.toHaveBeenCalled()
    expect(globals.__DSH_RC_OFFLINE_READY__).toBe(false)
    expect(cache.canServeVirtualGen1()).toBe(false)
  })

  it('auto-wipes IndexedDB on hostHome mismatch, fingerprint mismatch, and 401/403 during parallel pre-fetch', async () => {
    const win = new EventTarget()
    const doc = Object.assign(new EventTarget(), { hidden: false })
    const reload = vi.fn()
    vi.stubGlobal('window', win)
    vi.stubGlobal('document', doc)
    vi.stubGlobal('location', Object.assign(new URL('https://example.test/'), { reload }))

    // 1) hostHome mismatch during live $events ready
    const idbHome = createFakeIdb(sampleState({ hostHome: '/home/alice' }))
    vi.stubGlobal('indexedDB', idbHome.factory)
    const liveSock = new FakeWebSocket('wss://example.test/api/remote.mux')
    const homeCache = createOfflineCache({
      globals: {},
      unavailable: () => false,
      liveFetch: vi.fn(),
      openLiveMux: () => ({ socket: liveSock as unknown as WebSocket, route: 'public' }),
      setVirtualHydration: vi.fn(),
      onCutover: vi.fn(),
      idb: idbHome.factory,
    })
    expect(await homeCache.ready).toBe(true)
    const tapped = homeCache.attachLiveTap(liveSock as unknown as WebSocket)
    liveSock.emitOpen()
    tapped.send(JSON.stringify({ type: 'open', streamId: 'ev', endpoint: '$events', payload: { args: {} } }))
    liveSock.emitMessage({
      type: 'item',
      streamId: 'ev',
      value: { type: 'ready', clientId: 'c-other', host: { home: '/home/bob' } },
    })
    await flushMicrotasks()
    expect(idbHome.hasDb()).toBe(false)

    // 2) Fingerprint mismatch at boot
    const idbMismatch = createFakeIdb(sampleState({ fingerprint: 'fp-old-host' }))
    vi.stubGlobal('indexedDB', idbMismatch.factory)
    const globals1: Record<string, any> = {}
    const mismatched = createOfflineCache({
      globals: globals1,
      fingerprint: 'fp-new-host',
      unavailable: () => false,
      liveFetch: vi.fn(),
      openLiveMux: () => ({
        socket: new FakeWebSocket('wss://example.test/api/remote.mux') as unknown as WebSocket,
        route: 'public',
      }),
      setVirtualHydration: vi.fn(),
      onCutover: vi.fn(),
      idb: idbMismatch.factory,
    })
    expect(await mismatched.ready).toBe(false)
    expect(globals1.__DSH_RC_OFFLINE_READY__).toBe(false)
    await flushMicrotasks()
    expect(idbMismatch.hasDb()).toBe(false)

    // 3) Parallel pre-fetch receives 401 -> wipes IDB, invokes onRevoked, does NOT cut over
    vi.useFakeTimers()
    const idbRevoked = createFakeIdb(sampleState())
    vi.stubGlobal('indexedDB', idbRevoked.factory)
    const standby = new FakeWebSocket('wss://example.test/api/remote.mux')
    const onCutover = vi.fn()
    const onRevoked = vi.fn()
    const cache = createOfflineCache({
      globals: {},
      fingerprint: 'fp-host-a',
      unavailable: () => false,
      liveFetch: vi.fn(async () => Response.json({ error: { code: 'AUTH_REQUIRED' } }, { status: 401 })),
      openLiveMux: () => ({ socket: standby as unknown as WebSocket, route: 'public' }),
      setVirtualHydration: vi.fn(),
      onCutover,
      onRevoked,
      raceGraceMs: 50,
      idb: idbRevoked.factory,
    })
    expect(await cache.ready).toBe(true)
    cache.openVirtualMux('wss://example.test/api/remote.mux')
    await vi.advanceTimersByTimeAsync(50)
    standby.emitOpen()
    await flushMicrotasks(10)
    expect(onRevoked).toHaveBeenCalledOnce()
    expect(onCutover).not.toHaveBeenCalled()
    expect(idbRevoked.hasDb()).toBe(false)
  })

  it('wipes IndexedDB on 403 revocation (TRAP #7)', async () => {
    const win = new EventTarget()
    const doc = Object.assign(new EventTarget(), {
      documentElement: { setAttribute: vi.fn(), removeAttribute: vi.fn() },
      body: { append: vi.fn() },
      getElementById: () => null,
      createElement: () => ({
        setAttribute: vi.fn(),
        addEventListener: vi.fn(),
        append: vi.fn(),
        remove: vi.fn(),
        showModal: vi.fn(),
        style: {},
      }),
    })
    vi.stubGlobal('window', win)
    vi.stubGlobal('document', doc)
    vi.stubGlobal('location', new URL('https://example.test/'))
    vi.stubGlobal('navigator', { onLine: true })

    const idb = createFakeIdb(sampleState())
    vi.stubGlobal('indexedDB', idb.factory)
    const runtime = createRemoteRuntime('public')
    installRecovery({
      runtime,
      entryFetch: async () => Response.json({ code: 'unpaired' }, { status: 403 }),
      routedFetch: async () => Response.json({ code: 'unpaired' }, { status: 403 }),
      unavailable: () => false,
      link: undefined,
      say: (_zh, en) => en,
    })
    await (win as unknown as { fetch: typeof fetch }).fetch('/api/session/list', { method: 'POST' })
    await flushMicrotasks()
    expect(runtime.api.getSnapshot().phase).toBe('blocked')
    expect(idb.hasDb()).toBe(false)
  })

  it('triggers one-shot reconnect in Airplane Mode (TRAP #1), resyncs on cursor regression (TRAP #3), and falls back on deleted cached session (TRAP #6)', () => {
    const win = Object.assign(new EventTarget(), {
      __DSH_REMOTE_CONTROL__: true,
      __DSH_RC_OFFLINE_READY__: true,
      __DSH_RC_OFFLINE_HYDRATED__: true,
    })
    const doc = Object.assign(new EventTarget(), {
      head: { append: vi.fn() },
      createElement: () => ({ dataset: {}, textContent: '', remove: vi.fn() }),
    })
    vi.stubGlobal('window', win)
    vi.stubGlobal('document', doc)
    vi.stubGlobal('navigator', { onLine: false })

    const runtime = createRemoteRuntime('public')
    ;(win as any).__DSH_RC_CONNECTION__ = runtime.api

    let connState: 'connecting' | 'connected' | 'disconnected' = 'disconnected'
    let connGen: unknown
    const stateListeners = new Set<() => void>()
    const genListeners = new Set<() => void>()
    const reconnect = vi.fn()

    let mainSnap = { openState: 'open', removed: false }
    const mainListeners = new Set<() => void>()
    const resync = vi.fn(async () => {})
    const openSession = vi.fn()
    let listSnap = {
      phase: 'ready',
      ids: ['deleted-s', 'live-old', 'live-new'],
      byId: {
        'deleted-s': { id: 'deleted-s', blank: false, updatedAt: 500, retainedBy: { mainView: 1 } },
        'live-old': { id: 'live-old', blank: false, updatedAt: 100 },
        'live-new': { id: 'live-new', blank: false, updatedAt: 900 },
      },
    }
    const listListeners = new Set<() => void>()

    const cleanups: Array<() => void> = []
    apply({
      connection: {
        state: {
          getSnapshot: () => connState,
          subscribe: (l: () => void) => {
            stateListeners.add(l)
            return () => stateListeners.delete(l)
          },
        },
        generation: {
          getSnapshot: () => connGen,
          subscribe: (l: () => void) => {
            genListeners.add(l)
            return () => genListeners.delete(l)
          },
        },
        reconnect,
      },
      get: (name: string) => {
        if (name === 'sessions') {
          return {
            list: {
              getSnapshot: () => listSnap,
              subscribe: (l: () => void) => {
                listListeners.add(l)
                return () => listListeners.delete(l)
              },
            },
            binding: (id: string) =>
              id === 'deleted-s'
                ? {
                    ctx: {},
                    session: {
                      getSnapshot: () => mainSnap,
                      subscribe: (l: () => void) => {
                        mainListeners.add(l)
                        return () => mainListeners.delete(l)
                      },
                      resync,
                    },
                  }
                : undefined,
          }
        }
        if (name === 'uiWorkspace') return { openSession }
        if (name === 'workspaces') return { list: { getSnapshot: () => ({ archivedSessionIds: [] }) } }
        return undefined
      },
      effect: (run) => {
        const stop = run()
        if (typeof stop === 'function') cleanups.push(stop)
      },
      slots: { inject: vi.fn(), register: vi.fn() },
    })

    // TRAP #1
    expect(reconnect).toHaveBeenCalledTimes(1)
    for (const l of stateListeners) l()
    expect(reconnect).toHaveBeenCalledTimes(1)

    // TRAP #3
    const regEv = new CustomEvent('dsh-rc-cursor-regression', {
      cancelable: true,
      detail: { addressKey: 'session:deleted-s' },
    })
    expect(win.dispatchEvent(regEv)).toBe(false)
    expect(resync).toHaveBeenCalledOnce()

    // TRAP #6
    connState = 'connected'
    connGen = { id: 2, host: { home: '/home/alice' } }
    for (const l of stateListeners) l()
    for (const l of genListeners) l()
    expect(runtime.api.getSnapshot().phase).toBe('connected')

    listSnap = {
      phase: 'ready',
      ids: ['live-old', 'live-new'],
      byId: {
        'deleted-s': { id: 'deleted-s', blank: false, updatedAt: 500, retainedBy: { mainView: 1 } },
        'live-old': { id: 'live-old', blank: false, updatedAt: 100 },
        'live-new': { id: 'live-new', blank: false, updatedAt: 900 },
      },
    }
    mainSnap = { openState: 'error', removed: true }
    for (const l of mainListeners) l()
    expect(openSession).toHaveBeenCalledExactlyOnceWith('live-new')

    for (const stop of cleanups) stop()
  })
})
