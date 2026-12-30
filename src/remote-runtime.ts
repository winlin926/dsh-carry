export interface ConnectionFace {
  state: {
    getSnapshot(): 'connecting' | 'connected' | 'disconnected' | undefined
    subscribe(listener: () => void): () => void
  }
  generation: { getSnapshot(): unknown; subscribe(listener: () => void): () => void }
  reconnect(): void
}

export interface RemoteSnapshot {
  version?: string
  entry?: 'lan' | 'public'
  /** Changes only on a native entry handover, including between two entries of the same kind. */
  entryGeneration?: number
  route?: 'lan' | 'direct' | 'public'
  phase: 'starting' | 'reconnecting' | 'connected' | 'blocked'
  reason?: 'network' | 'host-unavailable' | 'unpaired' | 'identity-mismatch'
  durationMs?: number
  directLatencyMs?: number
  upstreamLatencyMs?: number
}

export interface RemoteRuntime {
  fingerprint?: string
  getSnapshot(): RemoteSnapshot
  subscribe(listener: () => void): () => void
  bindConnection(connection: ConnectionFace): () => void
  /** A missing job means the line isn't offered. A job without a reading didn't answer. */
  measureRoute?(line: 'entry' | 'direct'): Promise<number | undefined> | undefined
  ensureEntryLatency?(): void
  reprobe?(line?: 'lan' | 'public'): Promise<number | undefined>
  /** A string crosses Gecko's isolated world without publishing draft text in DOM events. */
  sessionDraft?(id: string, restore?: string): string | undefined
}

/** Serialized into the boot script, so it must have no runtime imports. */
export function createRemoteRuntime(entry?: RemoteSnapshot['entry'], version?: string) {
  if (version && !/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,31}$/.test(version)) version = undefined
  let connection: ConnectionFace | undefined
  let release: (() => void) | undefined
  type Carrier = Pick<WebSocket, 'addEventListener' | 'close'>
  let mux:
    | { socket: Carrier; open: boolean; moving: boolean; route: RemoteSnapshot['route']; messages: number }
    | undefined
  let seenMux = false
  let virtualHydrating = false
  let entryGeneration: number | undefined
  let reason: RemoteSnapshot['reason']
  let directLatencyMs: number | undefined
  let upstreamLatencyMs: number | undefined
  let started = performance.now()
  let snapshot: RemoteSnapshot = { version, entry, phase: 'starting' }
  const listeners = new Set<() => void>()
  const refresh = () => {
    const state = connection?.state.getSnapshot()
    const ready =
      !virtualHydrating &&
      state === 'connected' &&
      connection?.generation.getSnapshot() != null &&
      (!seenMux || mux?.open)
    let phase = snapshot.phase
    if (reason === 'unpaired') phase = 'blocked'
    else if (ready) {
      phase = 'connected'
      reason = undefined
    } else if (reason || virtualHydrating || phase === 'connected' || (seenMux && !mux) || state === 'disconnected')
      phase = 'reconnecting'
    const route = phase === 'connected' ? mux?.route : undefined
    if (
      snapshot.phase === phase &&
      snapshot.entry === entry &&
      snapshot.entryGeneration === entryGeneration &&
      snapshot.route === route &&
      snapshot.reason === reason &&
      snapshot.directLatencyMs === directLatencyMs &&
      snapshot.upstreamLatencyMs === upstreamLatencyMs
    )
      return
    if (phase === 'reconnecting' && snapshot.phase === 'connected') started = performance.now()
    const durationMs =
      phase === 'connected' || phase === 'blocked'
        ? snapshot.phase === phase
          ? snapshot.durationMs
          : Math.max(0, Math.round(performance.now() - started))
        : undefined
    snapshot = {
      version,
      entry,
      entryGeneration,
      route,
      phase,
      reason,
      durationMs,
      ...(directLatencyMs !== undefined ? { directLatencyMs } : {}),
      ...(upstreamLatencyMs !== undefined ? { upstreamLatencyMs } : {}),
    }
    for (const listener of listeners) listener()
  }
  const api: RemoteRuntime = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    bindConnection(next) {
      release?.()
      connection = next
      const offState = next.state.subscribe(refresh),
        offGeneration = next.generation.subscribe(refresh)
      const unbind = () => {
        if (release !== unbind) return
        offState()
        offGeneration()
        release = undefined
        connection = undefined
        refresh()
      }
      release = unbind
      refresh()
      return unbind
    },
  }
  const report = (failure: RemoteSnapshot['reason']) => {
    if (reason === 'unpaired') return
    reason = failure
    refresh()
  }
  const normalizeMs = (value?: number): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.max(1, Math.round(value)) : undefined
  const reportLatency = (next: { directLatencyMs?: number; upstreamLatencyMs?: number }) => {
    const nextDirect = normalizeMs(next.directLatencyMs)
    const nextUpstream = normalizeMs(next.upstreamLatencyMs)
    if (nextDirect === directLatencyMs && nextUpstream === upstreamLatencyMs) return
    directLatencyMs = nextDirect
    upstreamLatencyMs = nextUpstream
    refresh()
  }
  const observeMux = (socket: Carrier, route: RemoteSnapshot['route'], onLost: () => void) => {
    const candidate = { socket, open: false, moving: false, route, messages: 0 }
    mux = candidate
    seenMux = true
    socket.addEventListener('open', () => {
      if (mux === candidate) {
        candidate.open = true
        refresh()
      }
    })
    socket.addEventListener('message', () => {
      candidate.messages++
    })
    socket.addEventListener('close', () => {
      if (mux === candidate) {
        mux = undefined
        refresh()
        if (!candidate.moving) onLost()
      }
    })
    refresh()
  }
  // Let DSH replace its own stream generation. During bootstrap the mux may
  // already exist before the connection controller has started.
  let move: ReturnType<typeof setTimeout> | undefined
  const changeEntry = (next: 'lan' | 'public', resume: boolean, generation: number) => {
    clearTimeout(move)
    if (snapshot.phase === 'blocked') return
    entry = next
    entryGeneration = generation
    upstreamLatencyMs = directLatencyMs = undefined
    if (mux) mux.moving = true
    // A paused controller waits for online. Otherwise replace its current
    // generation, including a dial that is still waiting on the old network.
    const paused = resume && connection?.state.getSnapshot() === 'disconnected'
    if (resume) window.dispatchEvent(new Event('online'))
    if (!connection) mux?.socket.close()
    else if (!paused) connection.reconnect()
    refresh()
    window.dispatchEvent(new Event('dsh-rc-entry-changed'))
  }
  const moveCarrier = (direct: boolean) => {
    clearTimeout(move)
    const active = mux
    if (!active || active.moving || (active.route === 'direct') === direct) return
    move = setTimeout(() => {
      if (mux !== active || snapshot.phase === 'blocked') return
      active.moving = true
      if (connection && snapshot.phase === 'connected') connection.reconnect()
      else active.socket.close()
    }, 0)
  }
  const retry = (): 'offline' | 'reload' | 'reconnect' | undefined => {
    if (snapshot.phase === 'blocked' || snapshot.phase === 'connected') return
    if (navigator.onLine === false) return 'offline'
    if (!connection || connection.state.getSnapshot() === undefined) return 'reload'
    connection.reconnect()
    return 'reconnect'
  }
  // A successful ping can race the Host's own online handler. Aborting its new
  // WebSocket here would start yet another browser reconnect delay.
  let lastWake = -Infinity
  const checkCarrier = (mark?: (event: string) => void) => {
    const owner = connection
    const attempt = mux
    if (!owner || !attempt?.open || attempt.route === 'direct' || snapshot.phase !== 'connected') return
    const generation = owner.generation.getSnapshot()
    const messages = attempt.messages
    return () => {
      if (
        owner !== connection ||
        generation !== owner.generation.getSnapshot() ||
        mux !== attempt ||
        attempt.moving ||
        messages !== attempt.messages ||
        snapshot.phase !== 'connected' ||
        document.hidden
      )
        return
      lastWake = performance.now()
      owner.reconnect()
      mark?.('carrier_wake')
    }
  }
  const wakeCarrier = (available: () => boolean, mark?: (event: string) => void) => {
    const owner = connection
    const attempt = mux
    const allowed = () => owner === connection && available() && !document.hidden && snapshot.phase === 'reconnecting'
    const resume = () => {
      if (performance.now() - lastWake < 1000) return
      if (retry() === 'reconnect') {
        lastWake = performance.now()
        mark?.('carrier_wake')
      }
    }
    if (!allowed()) return
    if (!attempt) {
      resume()
      return
    }
    // A socket from before the network change can still report OPEN (on both LAN and public entries).
    // Only replace that particular attempt if it makes no further progress.
    const opened = attempt.open
    const timer = setTimeout(
      () => {
        if (allowed() && mux === attempt && attempt.open === opened) resume()
      },
      opened ? 2900 : 1800,
    )
    return () => clearTimeout(timer)
  }
  let wake: ReturnType<typeof setTimeout> | undefined
  let nudged = false
  const wakeForeground = () => {
    if (entry === 'lan' || document.hidden || nudged || wake !== undefined) return
    wake = setTimeout(() => {
      wake = undefined
      if (document.hidden || !seenMux || mux || navigator.onLine === false || snapshot.phase !== 'reconnecting') return
      const state = connection?.state.getSnapshot()
      if (
        !connection ||
        (state !== 'connecting' && state !== 'disconnected') ||
        connection.generation.getSnapshot() != null
      )
        return
      nudged = true
      connection.reconnect()
    }, 0)
  }
  const resetWake = () => {
    clearTimeout(wake)
    wake = undefined
    nudged = false
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetWake()
    else wakeForeground()
  })
  window.addEventListener('pagehide', resetWake)
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) wakeForeground()
  })
  const setVirtualHydration = (active: boolean) => {
    if (virtualHydrating === active) return
    virtualHydrating = active
    refresh()
  }
  const cutoverVirtual = () => {
    virtualHydrating = false
    if (connection && snapshot.phase !== 'blocked') connection.reconnect()
    refresh()
  }
  return {
    api,
    observeMux,
    moveCarrier,
    changeEntry,
    report,
    reportLatency,
    retry,
    wakeCarrier,
    checkCarrier,
    setVirtualHydration,
    cutoverVirtual,
  }
}
