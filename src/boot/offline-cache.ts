/**
 * L4 Transport-Layer IndexedDB Offline Hydration for DSH 0.4.0-rc.1.
 *
 * Passively taps live `/api/remote.mux` frames + `/api/session/list` + `/api/models/catalog` into
 * IndexedDB (`dsh-rc-offline-v1`). Offline launches hydrate Virtual Gen 1 at 0ms; online launches
 * race the real live WS first (200ms grace) so fast connections have zero double-hydration churn.
 */
import { clearOfflineCache, OFFLINE_CACHE_DB } from '../pwa-paths.js'
import {
  applySessionListEvent,
  extractAddressKey,
  foldSessionControlFrame,
  foldSessionEvent,
  foldSessionSnapshot,
  foldWorkspaceFrame,
  isHydratableState,
  normalizeSessionList,
  trimSessionLru,
  type OfflineCacheState,
  type SessionListValueLike,
} from './offline-protocol.js'

const STORE_NAME = 'state'
const STATE_KEY = 'v1'
const FLUSH_DEBOUNCE_MS = 500
const PREFETCH_TIMEOUT_MS = 1200
const PREFETCH_TTL_MS = 5000
const DEFAULT_RACE_GRACE_MS = 200
const LIVE_DIAL_BACKOFF_MS = [1500, 3000, 6000, 10_000] as const

type MuxRoute = 'lan' | 'public' | 'direct' | undefined
type MuxCandidate = { socket: WebSocket; route: MuxRoute }
type ServerFrame =
  | { type: 'item'; streamId: string; value: unknown }
  | { type: 'error'; streamId: string; error: { code: string; message: string; details: object } }

interface StreamTap {
  onSend: (data: unknown) => void
  onMessage: (data: unknown, raw?: WebSocket) => boolean
}

/**
 * Single lightweight mux socket facade supporting:
 * - `'virtual'`: local cached Gen 1 replies (0ms offline or after online grace timeout)
 * - `'racing'`: online 200ms grace window waiting for the real WS before falling back to `'virtual'`
 * - `'live'`: passthrough to an adopted/live WS with outbound/inbound frame tapping & TRAP #3 filter
 */
class HybridMuxSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3
  readyState = 0
  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null

  private mode: 'racing' | 'virtual' | 'live'
  private inner: WebSocket | null = null
  private tap: StreamTap | null = null
  private _binaryType: BinaryType = 'blob'

  constructor(
    private readonly _url: string,
    mode: 'racing' | 'virtual' | 'live',
    private readonly onVirtualOpen?: (
      streamId: string,
      endpoint: string,
      payload: unknown,
      reply: (frame: ServerFrame) => void,
    ) => void,
    private readonly onDetach?: () => void,
  ) {
    super()
    this.mode = mode
    if (mode === 'virtual') {
      queueMicrotask(() => {
        if (this.readyState !== 0 || this.mode !== 'virtual') return
        this.readyState = 1
        this.emit(new Event('open'))
      })
    }
  }

  get url() {
    return this.inner?.url ?? this._url
  }
  get protocol() {
    return this.inner?.protocol ?? ''
  }
  get extensions() {
    return this.inner?.extensions ?? ''
  }
  get bufferedAmount() {
    return this.inner?.bufferedAmount ?? 0
  }
  get binaryType() {
    return this.inner?.binaryType ?? this._binaryType
  }
  set binaryType(type: BinaryType) {
    this._binaryType = type
    if (this.inner) this.inner.binaryType = type
  }

  private emit(event: Event): void {
    this.dispatchEvent(event)
    if (event.type === 'open') this.onopen?.(event)
    else if (event.type === 'message') this.onmessage?.(event as MessageEvent)
    else if (event.type === 'close') this.onclose?.(event as CloseEvent)
    else if (event.type === 'error') this.onerror?.(event)
  }

  attachLive(
    inner: WebSocket,
    openMode: 'event' | 'microtask' | 'sync',
    tap: StreamTap,
    onBeforeOpen?: () => void,
  ): void {
    if (this.readyState >= 2) return
    this.mode = 'live'
    this.inner = inner
    this.tap = tap
    inner.binaryType = this._binaryType
    inner.addEventListener('message', (event) => {
      if (this.readyState !== 1 || !this.tap?.onMessage(event.data, inner)) return
      this.emit(new MessageEvent('message', { data: event.data, origin: event.origin }))
    })
    inner.addEventListener('error', () => {
      if (this.readyState !== 3) this.emit(new Event('error'))
    })
    inner.addEventListener('close', (event) => {
      if (this.readyState === 3) return
      this.readyState = 3
      const ev = event as CloseEvent
      this.emit(new CloseEvent('close', { code: ev.code ?? 1006, reason: ev.reason ?? '', wasClean: !!ev.wasClean }))
    })
    const open = () => {
      if (this.readyState !== 0) return
      if (inner.readyState === 1) {
        onBeforeOpen?.()
        this.readyState = 1
        this.emit(new Event('open'))
      } else {
        this.readyState = 3
        this.emit(new CloseEvent('close', { code: 1006, wasClean: false }))
      }
    }
    if (openMode === 'sync') open()
    else if (openMode === 'microtask') queueMicrotask(open)
    else inner.addEventListener('open', open, { once: true })
  }

  enterVirtual(): void {
    if (this.readyState !== 0 || this.mode !== 'racing') return
    this.mode = 'virtual'
    this.readyState = 1
    this.emit(new Event('open'))
  }

  send(data: Parameters<WebSocket['send']>[0]): void {
    if (this.readyState === 0) throw new DOMException('WebSocket is not open', 'InvalidStateError')
    if (this.readyState !== 1) return
    if (this.mode === 'live') {
      this.tap?.onSend(data)
      this.inner?.send(data)
      return
    }
    if (typeof data !== 'string') return
    let msg: { type?: string; streamId?: string; endpoint?: string; payload?: unknown }
    try {
      msg = JSON.parse(data)
    } catch {
      return
    }
    if (msg.type !== 'open' || typeof msg.streamId !== 'string' || typeof msg.endpoint !== 'string') return
    this.onVirtualOpen?.(msg.streamId, msg.endpoint, msg.payload, (frame) => {
      queueMicrotask(() => {
        if (this.readyState !== 1 || this.mode !== 'virtual') return
        this.emit(new MessageEvent('message', { data: JSON.stringify(frame) }))
      })
    })
  }

  forceClose(code = 1006, reason = 'live-cutover', wasClean = false): void {
    if (this.readyState === 3) return
    this.readyState = 3
    if (this.mode !== 'live') this.onDetach?.()
    this.emit(new CloseEvent('close', { code, reason, wasClean }))
  }

  close(code = 1000, reason = ''): void {
    if (this.readyState >= 2) return
    this.readyState = 2
    if (this.mode === 'live' && this.inner) {
      this.inner.close(code, reason)
      return
    }
    this.onDetach?.()
    queueMicrotask(() => this.forceClose(code, reason, code === 1000))
  }
}

export interface OfflineCacheOptions {
  globals: Record<string, any>
  fingerprint?: string
  unavailable: () => boolean
  liveFetch: typeof fetch
  openLiveMux: () => MuxCandidate
  onObserveLiveMux?: (socket: WebSocket, route: MuxRoute) => void
  setVirtualHydration: (active: boolean) => void
  onCutover: () => void
  onRevoked?: () => void
  skipInitialLoad?: boolean
  raceGraceMs?: number
  idb?: IDBFactory | null
}

function emptyState(hostHome: string, fingerprint?: string): OfflineCacheState {
  return {
    version: 1,
    ...(fingerprint ? { fingerprint } : {}),
    hostHome,
    ready: { host: { home: hostHome } },
    workspaceBaseline: null,
    sessionList: null,
    sessionControl: null,
    sessionSnapshots: {},
    modelCatalog: null,
    updatedAt: Date.now(),
  }
}

function closeQuietly(socket: WebSocket | null | undefined): void {
  try {
    if (socket && socket.readyState < 2) socket.close()
  } catch {}
}

export function createOfflineCache(options: OfflineCacheOptions) {
  const {
    globals,
    fingerprint,
    unavailable,
    liveFetch,
    openLiveMux,
    onObserveLiveMux,
    setVirtualHydration,
    onCutover,
    onRevoked,
    skipInitialLoad = false,
    raceGraceMs = DEFAULT_RACE_GRACE_MS,
  } = options
  const resolveIdb = (): IDBFactory | null => {
    if (options.idb !== undefined) return options.idb
    try {
      return globalThis.indexedDB ?? null
    } catch {
      return null
    }
  }
  const enabled = resolveIdb() !== null

  let db: IDBDatabase | null = null
  let dbOpening: Promise<IDBDatabase | null> | null = null
  let state: OfflineCacheState | null = null
  let dirty = false
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  let virtualUsed = false
  let virtualActive = false
  let didHydrateVirtual = false
  let authProbedOnLoss = false
  let virtualSocket: HybridMuxSocket | null = null
  let racing: {
    facade: HybridMuxSocket
    candidate: MuxCandidate
    timer: ReturnType<typeof setTimeout>
    cleanup: () => void
  } | null = null
  let standby: MuxCandidate | null = null
  let adopted: MuxCandidate | null = null
  let dialTimer: ReturnType<typeof setTimeout> | undefined
  let dialAttempt = 0
  let prefetchedList: { value: SessionListValueLike; expiresAt: number } | null = null
  const hydratedCursors = new Map<string, number>()

  globals.__DSH_RC_OFFLINE_READY__ = false

  const openDb = (): Promise<IDBDatabase | null> => {
    if (db) return Promise.resolve(db)
    if (dbOpening) return dbOpening
    const factory = resolveIdb()
    if (!factory?.open) return Promise.resolve(null)
    dbOpening = new Promise<IDBDatabase | null>((resolve) => {
      let settled = false
      const done = (result: IDBDatabase | null) => {
        if (settled) return
        settled = true
        dbOpening = null
        resolve(result)
      }
      try {
        const req = factory.open(OFFLINE_CACHE_DB, 1)
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(STORE_NAME)) req.result.createObjectStore(STORE_NAME)
        }
        req.onsuccess = () => {
          if (settled) {
            try {
              req.result.close()
            } catch {}
            return
          }
          db = req.result
          db.onversionchange = (event) => {
            // Android may remove this origin's offline copy while the workspace stays open.
            // Cancel pending writes without touching live sockets or the editor.
            if (event.newVersion === null) forgetSnapshot()
            db?.close()
            db = null
          }
          done(db)
        }
        req.onerror = () => done(null)
        req.onblocked = () => done(null)
      } catch {
        done(null)
      }
    })
    return dbOpening
  }

  const flushNow = (): void => {
    clearTimeout(flushTimer)
    flushTimer = undefined
    if (!dirty || !state?.hostHome) return
    const snapshot = state
    dirty = false
    void openDb().then((database) => {
      if (!database || state !== snapshot) return
      try {
        database.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(snapshot, STATE_KEY)
      } catch {}
    })
  }

  const scheduleFlush = (): void => {
    if (!enabled || !state?.hostHome) return
    dirty = true
    state.updatedAt = Date.now()
    if (flushTimer === undefined) flushTimer = setTimeout(flushNow, FLUSH_DEBOUNCE_MS)
  }

  const cancelStandby = (): void => {
    clearTimeout(dialTimer)
    dialTimer = undefined
    const pending = standby
    standby = null
    closeQuietly(pending?.socket)
  }

  const cancelRace = (closeFacade: boolean): void => {
    if (!racing) return
    const current = racing
    racing = null
    clearTimeout(current.timer)
    current.cleanup()
    closeQuietly(current.candidate.socket)
    if (closeFacade) current.facade.forceClose(1006, 'cancelled', false)
  }

  /** Synchronously drop any pending standby, adopted, or racing socket before an entry handover. */
  const discardPending = (): void => {
    cancelRace(true)
    cancelStandby()
    const stale = adopted
    adopted = null
    closeQuietly(stale?.socket)
  }

  const endVirtual = (): void => {
    if (!virtualActive) return
    virtualActive = false
    virtualSocket = null
    cancelStandby()
    setVirtualHydration(false)
  }

  const forgetSnapshot = (): void => {
    clearTimeout(flushTimer)
    flushTimer = undefined
    dirty = false
    state = null
    prefetchedList = null
    virtualUsed = true
    globals.__DSH_RC_OFFLINE_READY__ = false
  }

  const wipeMemory = (): void => {
    forgetSnapshot()
    hydratedCursors.clear()
    discardPending()
    const virt = virtualSocket
    endVirtual()
    virt?.forceClose(1006, 'revoked', false)
    try {
      db?.close()
    } catch {}
    db = null
    dbOpening = null
  }

  globals.__DSH_RC_CLEAR_OFFLINE_CACHE__ = wipeMemory
  ;(globalThis as Record<string, unknown>).__DSH_RC_CLEAR_OFFLINE_CACHE__ = wipeMemory

  const loadReady: Promise<boolean> =
    enabled && !skipInitialLoad
      ? openDb()
          .then(
            (database) =>
              new Promise<OfflineCacheState | null>((resolve) => {
                if (!database) return resolve(null)
                try {
                  const req = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(STATE_KEY)
                  req.onsuccess = () => resolve((req.result as OfflineCacheState | undefined) ?? null)
                  req.onerror = () => resolve(null)
                } catch {
                  resolve(null)
                }
              }),
          )
          .then((loaded) => {
            if (!loaded || !db) return false
            if (fingerprint && loaded.fingerprint && loaded.fingerprint !== fingerprint) {
              void clearOfflineCache()
              return false
            }
            if (!isHydratableState(loaded)) return false
            if (!state) state = loaded
            globals.__DSH_RC_OFFLINE_READY__ = true
            try {
              window.dispatchEvent(new Event('dsh-rc-offline-ready'))
            } catch {}
            return true
          })
          .catch(() => false)
      : Promise.resolve(false)

  const ensureState = (): OfflineCacheState => (state ??= emptyState('', fingerprint))

  const recordRpcValue = (pathname: string, value: unknown): void => {
    if (!enabled || !value || typeof value !== 'object') return
    if (pathname === '/api/session/list') {
      ensureState().sessionList = normalizeSessionList(value as SessionListValueLike)
      scheduleFlush()
    } else if (pathname === '/api/models/catalog') {
      ensureState().modelCatalog = value
      scheduleFlush()
    }
  }

  const prefetchSessionList = async (): Promise<'ok' | 'revoked' | 'failed'> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), PREFETCH_TIMEOUT_MS)
    try {
      const response = await liveFetch('/api/session/list', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'client-request',
          rpcId: `carry-prefetch-${Math.random().toString(36).slice(2)}`,
          method: 'session/list',
          payload: { args: { _request: {} } },
        }),
        signal: controller.signal,
      })
      if (response.status === 401 || response.status === 403) {
        void clearOfflineCache()
        onRevoked?.()
        return 'revoked'
      }
      if (!response.ok) return 'failed'
      const body = (await response.json()) as {
        type?: string
        result?: { ok?: boolean; value?: SessionListValueLike }
      }
      if (body?.type === 'server-response' && body.result?.ok === true && body.result.value) {
        prefetchedList = { value: body.result.value, expiresAt: Date.now() + PREFETCH_TTL_MS }
        recordRpcValue('/api/session/list', body.result.value)
        return 'ok'
      }
      return 'failed'
    } catch {
      return 'failed'
    } finally {
      clearTimeout(timer)
    }
  }

  const scheduleRedial = (): void => {
    if (!virtualActive || standby || dialTimer !== undefined || unavailable()) return
    const delay = LIVE_DIAL_BACKOFF_MS[Math.min(dialAttempt++, LIVE_DIAL_BACKOFF_MS.length - 1)]!
    dialTimer = setTimeout(() => {
      dialTimer = undefined
      dialParallelLive()
    }, delay)
  }

  const attachStandby = (candidate: MuxCandidate): void => {
    standby = candidate
    let opened = false
    const onOpen = () => {
      if (standby !== candidate || !virtualActive) return closeQuietly(candidate.socket)
      opened = true
      authProbedOnLoss = false
      void prefetchSessionList().then((outcome) => {
        if (outcome === 'revoked') return cancelStandby()
        if (standby !== candidate || !virtualActive || candidate.socket.readyState !== 1) {
          if (standby === candidate) {
            standby = null
            scheduleRedial()
          }
          return
        }
        standby = null
        adopted = candidate
        const virt = virtualSocket
        virtualActive = false
        virtualSocket = null
        clearTimeout(dialTimer)
        dialTimer = undefined
        setVirtualHydration(false)
        onCutover()
        virt?.forceClose(1006, 'live-cutover', false)
      })
    }
    const onLost = () => {
      if (standby !== candidate) return
      standby = null
      if (!virtualActive || opened) return
      if (!unavailable() && !authProbedOnLoss) {
        authProbedOnLoss = true
        onRevoked?.()
      }
      scheduleRedial()
    }
    if (candidate.socket.readyState === 1) queueMicrotask(onOpen)
    else candidate.socket.addEventListener('open', onOpen, { once: true })
    candidate.socket.addEventListener('close', onLost, { once: true })
    candidate.socket.addEventListener('error', onLost, { once: true })
  }

  const dialParallelLive = (): void => {
    if (!virtualActive || standby || unavailable()) return
    clearTimeout(dialTimer)
    dialTimer = undefined
    try {
      attachStandby(openLiveMux())
    } catch {
      scheduleRedial()
    }
  }

  const wakeLiveDial = (): void => {
    if (!virtualActive) return
    dialAttempt = 0
    authProbedOnLoss = false
    if (!standby && !unavailable()) dialParallelLive()
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => (document.hidden ? flushNow() : wakeLiveDial()))
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushNow)
    window.addEventListener('online', wakeLiveDial)
    window.addEventListener('dsh-rc-network-changed', wakeLiveDial)
    window.addEventListener('dsh-rc-entry-changed', () => {
      discardPending()
      wakeLiveDial()
    })
  }

  const createStreamTap = (): StreamTap => {
    const streams = new Map<string, { endpoint: string; addressKey?: string }>()
    const onSend = (data: unknown): void => {
      if (typeof data !== 'string') return
      let msg: { type?: string; streamId?: string; endpoint?: string; payload?: unknown }
      try {
        msg = JSON.parse(data)
      } catch {
        return
      }
      if (msg.type === 'open' && typeof msg.streamId === 'string' && typeof msg.endpoint === 'string') {
        const addressKey = msg.endpoint === 'session/follow' ? (extractAddressKey(msg.payload) ?? undefined) : undefined
        streams.set(msg.streamId, { endpoint: msg.endpoint, ...(addressKey ? { addressKey } : {}) })
      } else if ((msg.type === 'cancel' || msg.type === 'end') && typeof msg.streamId === 'string') {
        streams.delete(msg.streamId)
      }
    }

    const onMessage = (data: unknown, rawSocket?: WebSocket): boolean => {
      if (typeof data !== 'string') return true
      let msg: { type?: string; streamId?: string; value?: Record<string, unknown> }
      try {
        msg = JSON.parse(data)
      } catch {
        return true
      }
      if (!msg.streamId) return true
      if (msg.type === 'end' || msg.type === 'error') {
        streams.delete(msg.streamId)
        return true
      }
      const meta = msg.type === 'item' && msg.value && typeof msg.value === 'object' ? streams.get(msg.streamId) : null
      if (!meta) return true
      const val = msg.value!

      if (meta.endpoint === '$events') {
        if (val.type === 'ready') {
          const home = (val.host as { home?: unknown } | undefined)?.home
          if (typeof home === 'string' && home.length > 0) {
            if (state?.hostHome && state.hostHome !== home) {
              const wasHydrated = didHydrateVirtual
              void clearOfflineCache()
              if (wasHydrated) {
                try {
                  location.reload()
                } catch {}
                return false
              }
            }
            const target = ensureState()
            target.hostHome = home
            target.ready = { host: { home } }
            if (fingerprint) target.fingerprint = fingerprint
            scheduleFlush()
          }
        } else if (val.type === 'emit' && typeof val.event === 'string' && Array.isArray(val.args) && state) {
          if (applySessionListEvent(state, val.event, val.args)) scheduleFlush()
        }
        return true
      }

      if (meta.endpoint === 'workspace/follow') {
        const target = ensureState()
        target.workspaceBaseline = foldWorkspaceFrame(target.workspaceBaseline, val)
        scheduleFlush()
      } else if (meta.endpoint === 'session/control') {
        const target = ensureState()
        target.sessionControl = foldSessionControlFrame(target.sessionControl, val)
        scheduleFlush()
      } else if (meta.endpoint === 'session/follow' && meta.addressKey) {
        if (val.type === 'snapshot') {
          const cachedCursor = hydratedCursors.get(meta.addressKey)
          hydratedCursors.delete(meta.addressKey)
          if (cachedCursor !== undefined && typeof val.cursor === 'number' && val.cursor < cachedCursor) {
            // TRAP #3: live cursor behind cached Gen 1 cursor -> wipe IDB, suppress frame, resync.
            void clearOfflineCache()
            streams.delete(msg.streamId)
            try {
              if (rawSocket?.readyState === 1)
                rawSocket.send(JSON.stringify({ type: 'cancel', streamId: msg.streamId }))
            } catch {}
            let handled = false
            try {
              const ev = new CustomEvent('dsh-rc-cursor-regression', {
                cancelable: true,
                detail: { addressKey: meta.addressKey },
              })
              handled = !window.dispatchEvent(ev)
            } catch {}
            if (!handled) {
              try {
                location.reload()
              } catch {}
            }
            return false
          }
          const folded = foldSessionSnapshot(meta.addressKey, val)
          if (folded) {
            const target = ensureState()
            target.sessionSnapshots[meta.addressKey] = folded
            trimSessionLru(target.sessionSnapshots)
            scheduleFlush()
          }
        } else if (val.type === 'event' && state?.sessionSnapshots[meta.addressKey]) {
          const next = foldSessionEvent(state.sessionSnapshots[meta.addressKey]!, val)
          if (next) {
            state.sessionSnapshots[meta.addressKey] = next
            scheduleFlush()
          }
        }
      }
      return true
    }

    return { onSend, onMessage }
  }

  const handleVirtualOpen = (
    streamId: string,
    endpoint: string,
    payload: unknown,
    reply: (frame: ServerFrame) => void,
  ): void => {
    const snapshot = state
    if (!snapshot) {
      reply({
        type: 'error',
        streamId,
        error: { code: 'gateway/unavailable', message: 'Offline cache cleared', details: {} },
      })
      return
    }
    const item = (value: unknown) => reply({ type: 'item', streamId, value })
    if (endpoint === '$events') {
      item({
        type: 'ready',
        clientId: `offline-cache-${Math.random().toString(36).slice(2)}`,
        host: { home: snapshot.hostHome },
      })
    } else if (endpoint === 'workspace/follow' && snapshot.workspaceBaseline) {
      item({ type: 'baseline', value: snapshot.workspaceBaseline })
    } else if (endpoint === 'session/control') {
      item({ type: 'baseline', value: snapshot.sessionControl ?? { projections: {} } })
    } else if (endpoint === 'session/follow') {
      const key = extractAddressKey(payload)
      const snap = key ? snapshot.sessionSnapshots[key] : undefined
      if (key && snap) {
        hydratedCursors.set(key, snap.cursor)
        item({
          type: 'snapshot',
          header: snap.header,
          cursor: snap.cursor,
          records: snap.records,
          hasMore: snap.hasMore,
          projections: snap.projections,
          assistantStream: { revision: 0 },
        })
      } else if (unavailable()) {
        reply({
          type: 'error',
          streamId,
          error: { code: 'gateway/unavailable', message: 'Session is not cached offline', details: {} },
        })
      }
    } else if (endpoint === 'remoteAccess/follow') {
      item({ type: 'baseline', owner: true })
    }
  }

  const readRpcId = async (input: RequestInfo | URL, init?: RequestInit): Promise<string | null> => {
    try {
      const raw =
        typeof init?.body === 'string' ? init.body : input instanceof Request ? await input.clone().text() : undefined
      const parsed = raw ? (JSON.parse(raw) as { rpcId?: unknown }) : null
      return typeof parsed?.rpcId === 'string' ? parsed.rpcId : null
    } catch {
      return null
    }
  }

  const rpcJsonResponse = (rpcId: string, value: unknown): Response =>
    new Response(JSON.stringify({ type: 'server-response', rpcId, result: { ok: true, value } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })

  return {
    get enabled() {
      return enabled
    },
    get ready() {
      return loadReady
    },
    get virtualActive() {
      return virtualActive
    },
    canServeVirtualGen1: () => enabled && !virtualUsed && isHydratableState(state),
    openVirtualMux(url: string): WebSocket {
      virtualUsed = true

      // Offline / Airplane Mode: hydrate Virtual Gen 1 immediately at 0ms.
      if (unavailable()) {
        virtualActive = didHydrateVirtual = true
        globals.__DSH_RC_OFFLINE_HYDRATED__ = true
        setVirtualHydration(true)
        const sock = new HybridMuxSocket(url, 'virtual', handleVirtualOpen, endVirtual)
        virtualSocket = sock
        return sock as unknown as WebSocket
      }

      // Online fast-path: race one real live WS for `raceGraceMs` (~200ms) first.
      // Fast LAN/Wi-Fi launches win live directly (0 double-hydration churn, 0 extra RPCs).
      let candidate: MuxCandidate
      try {
        candidate = openLiveMux()
      } catch {
        virtualActive = didHydrateVirtual = true
        globals.__DSH_RC_OFFLINE_HYDRATED__ = true
        setVirtualHydration(true)
        const sock = new HybridMuxSocket(url, 'virtual', handleVirtualOpen, endVirtual)
        virtualSocket = sock
        scheduleRedial()
        return sock as unknown as WebSocket
      }

      const facade = new HybridMuxSocket(url, 'racing', handleVirtualOpen, () => {
        if (racing?.facade === facade) cancelRace(false)
        endVirtual()
      })
      const cleanup = () => {
        candidate.socket.removeEventListener('open', onLiveWin)
        candidate.socket.removeEventListener('close', onLiveFail)
        candidate.socket.removeEventListener('error', onLiveFail)
      }
      const fallbackToVirtual = (keepCandidate: boolean) => {
        if (racing?.facade !== facade) return
        clearTimeout(racing.timer)
        cleanup()
        racing = null
        virtualActive = didHydrateVirtual = true
        virtualSocket = facade
        globals.__DSH_RC_OFFLINE_HYDRATED__ = true
        setVirtualHydration(true)
        facade.enterVirtual()
        if (keepCandidate) attachStandby(candidate)
        else {
          if (!unavailable() && !authProbedOnLoss) {
            authProbedOnLoss = true
            onRevoked?.()
          }
          scheduleRedial()
        }
      }
      const onLiveWin = () => {
        if (racing?.facade !== facade) return
        clearTimeout(racing.timer)
        cleanup()
        racing = null
        const sock = facade as unknown as WebSocket
        facade.attachLive(candidate.socket, 'sync', createStreamTap(), () => onObserveLiveMux?.(sock, candidate.route))
      }
      const onLiveFail = () => fallbackToVirtual(false)
      const timer = setTimeout(() => fallbackToVirtual(true), raceGraceMs)
      racing = { facade, candidate, timer, cleanup }
      if (candidate.socket.readyState === 1) queueMicrotask(onLiveWin)
      else candidate.socket.addEventListener('open', onLiveWin, { once: true })
      candidate.socket.addEventListener('close', onLiveFail, { once: true })
      candidate.socket.addEventListener('error', onLiveFail, { once: true })
      return facade as unknown as WebSocket
    },
    takeAdoptedMux(): MuxCandidate | null {
      if (!adopted) return null
      const next = adopted
      adopted = null
      if (next.socket.readyState !== 1) return null
      const facade = new HybridMuxSocket(next.socket.url, 'live')
      facade.attachLive(next.socket, 'microtask', createStreamTap())
      return { socket: facade as unknown as WebSocket, route: next.route }
    },
    attachLiveTap(socket: WebSocket): WebSocket {
      if (!enabled) return socket
      const tap = createStreamTap()
      if (hydratedCursors.size > 0) {
        const facade = new HybridMuxSocket(socket.url, 'live')
        facade.attachLive(socket, socket.readyState === 1 ? 'microtask' : 'event', tap)
        return facade as unknown as WebSocket
      }
      const rawSend = typeof socket.send === 'function' ? socket.send.bind(socket) : undefined
      if (rawSend) {
        socket.send = ((data: Parameters<WebSocket['send']>[0]) => {
          tap.onSend(data)
          return rawSend(data)
        }) as WebSocket['send']
      }
      socket.addEventListener('message', (event) => {
        tap.onMessage((event as MessageEvent).data, socket)
      })
      return socket
    },
    interceptFetch(
      pathname: string,
      method: string,
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> | undefined {
      if (method !== 'POST') return undefined
      if (!virtualActive && pathname === '/api/session/list' && prefetchedList) {
        const hit = prefetchedList
        prefetchedList = null
        if (Date.now() <= hit.expiresAt) {
          return readRpcId(input, init).then((rpcId) =>
            rpcId ? rpcJsonResponse(rpcId, hit.value) : liveFetch(input, init),
          )
        }
      }
      if (!virtualActive) return undefined
      if (pathname === '/api/session/list' && state?.sessionList) {
        const cached = state.sessionList
        return readRpcId(input, init).then((rpcId) =>
          rpcId ? rpcJsonResponse(rpcId, cached) : Promise.reject(new TypeError('Offline')),
        )
      }
      if (pathname === '/api/models/catalog' && state?.modelCatalog != null) {
        const cached = state.modelCatalog
        return readRpcId(input, init).then((rpcId) =>
          rpcId ? rpcJsonResponse(rpcId, cached) : Promise.reject(new TypeError('Offline')),
        )
      }
      if (pathname.startsWith('/api/') && unavailable()) return Promise.reject(new TypeError('Offline'))
      return undefined
    },
    observeFetchResponse(pathname: string, method: string, response: Response): void {
      if (!enabled || method !== 'POST' || !response.ok) return
      if (pathname !== '/api/session/list' && pathname !== '/api/models/catalog') return
      void response
        .clone()
        .json()
        .then((body: { type?: string; result?: { ok?: boolean; value?: unknown } }) => {
          if (body?.type === 'server-response' && body.result?.ok === true && body.result.value !== undefined) {
            recordRpcValue(pathname, body.result.value)
          }
        })
        .catch(() => {})
    },
    recordRpcValue,
    discardPending,
    flushNow,
    wakeLiveDial,
    wipeMemory,
  }
}
