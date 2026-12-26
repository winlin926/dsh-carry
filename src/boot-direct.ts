import { ChannelSocket, DIRECT_MAX_BUFFERED_AMOUNT, assertSocketSendCapacity } from './boot/channel-socket.js'
import { LineSelector, type DirectRouteLine, type RoutePreference } from './boot/line-selector.js'
import {
  UPSTREAM_WIFI_MEMORY_TTL_MS,
  directAttemptAllowed,
  networkFingerprint,
  resolveNetworkState,
  type NetworkHint,
  type RouteMemoryAccess,
  type RouteMemoryEntry,
  type RouteLine,
} from './boot/route-cache.js'
import {
  DIRECT_MAX_FRAME,
  DIRECT_MAX_SOCKET_MESSAGE,
  DIRECT_PROTOCOL,
  controlPayload,
  decodeDirectFrame,
  encodeDirectFrame,
  readControl,
  type DirectFrame,
  type DirectFrameType,
} from './direct/protocol.js'

export { ChannelSocket, LineSelector, type DirectRouteLine, type RoutePreference }

/** Thrown when a direct-channel fetch fails before the `open` frame was written to SCTP, so rerouting is safe. */
export class DirectUnsentError extends Error {
  readonly directUnsent = true
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'DirectUnsentError'
  }
}

export interface RemoteDirectOptions {
  signalPath: string
  baseUrl: () => string
  visible?: () => boolean
  preference: () => RoutePreference
  localPreference?: () => RoutePreference | undefined
  network?: () => NetworkHint
  routeMemory?: RouteMemoryAccess
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  onState?: (state: {
    ready: boolean
    line: DirectRouteLine
    reason?: string
    directLatencyMs?: number
    upstreamLatencyMs?: number
  }) => void
  log?: (line: string) => void
  setTimeout: (fn: () => void, ms: number) => any
  clearTimeout: (handle: any) => void
  setInterval: (fn: () => void, ms: number) => any
  clearInterval: (handle: any) => void
}

const UPLOAD_HIGH_WATER = 128 * 1024
const UPLOAD_LOW_WATER = 32 * 1024
const DOWNLOAD_HIGH_WATER = 256 * 1024
const MAX_CELLULAR_ICE_FAILURES = 3
/** A public entry can take several seconds to answer; only a missing response is a probe failure. */
const UPSTREAM_PROBE_TIMEOUT_MS = 10_000
const CONNECT_TIMEOUT_MS = 30_000
const CELLULAR_VPN_CONNECT_TIMEOUT_MS = 6_000
const ICE_GATHERING_TIMEOUT_MS = 3_000
const CELLULAR_VPN_ICE_GATHERING_TIMEOUT_MS = 1_500
const OFFER_TIMEOUT_MS = 15_000
const PING_TIMEOUT_MS = 2_000
const URGENT_PING_TIMEOUT_MS = 800

export function remoteDirect(options: RemoteDirectOptions) {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const selector = new LineSelector(options.localPreference?.() ?? options.preference())

  let peer: RTCPeerConnection | undefined
  let channel: RTCDataChannel | undefined
  let sessionId = ''
  let closed = false
  let retry: any
  let attempt = 0
  let probing: any
  let probingUrgent = false
  let ticker: any
  let failures = 0
  let opened = false
  let sequence = 0
  let pendingPingId = ''
  let pendingPingStarted = 0
  let helloSentAt = 0
  let suspectDisconnect = false
  let lastDrainAt = 0
  let publicProbe: Promise<void> | undefined
  let probeGeneration = 0
  let upstreamAbort: AbortController | undefined
  let signalAbort: AbortController | undefined
  let cancelIceGathering: (() => void) | undefined
  let connectTimer: ReturnType<typeof options.setTimeout> | undefined
  let connectTimerTimeoutMs = 0
  let consecutiveIceFailures = 0
  let icePaused = false
  let icePausedAt = 0
  let icePausedFingerprint = ''
  let lastKnownFingerprint = ''
  let offerAnswered = false
  let stableUpstreamStreak = 0
  let nextUpstreamProbeAt = 0

  const currentHint = (): NetworkHint => options.network?.() ?? { type: 'unknown' }
  const currentFingerprint = (): string => networkFingerprint(currentHint())
  const isCellularVpn = (hint: NetworkHint): boolean => {
    const { physical, vpn } = resolveNetworkState(hint)
    return physical === 'cellular' && vpn
  }
  const maxIceFailuresFor = (hint: NetworkHint): number => (isCellularVpn(hint) ? 1 : MAX_CELLULAR_ICE_FAILURES)
  const connectTimeoutFor = (hint: NetworkHint): number =>
    isCellularVpn(hint) ? CELLULAR_VPN_CONNECT_TIMEOUT_MS : CONNECT_TIMEOUT_MS
  const recallLine = (): 'direct' | 'upstream' | undefined => {
    try {
      return options.routeMemory?.read(currentFingerprint())?.line
    } catch {
      return undefined
    }
  }
  const rememberLine = (line: RouteLine): void => {
    try {
      options.routeMemory?.write(currentFingerprint(), line)
    } catch {
      /* route memory is an optimisation only */
    }
  }
  const clearUpstreamMemory = (): void => {
    try {
      const fp = currentFingerprint()
      if (options.routeMemory?.read(fp)?.line === 'upstream') {
        options.routeMemory.clear?.(fp)
      }
    } catch {
      /* route memory is an optimisation only */
    }
  }
  const policyDecision = (now = Date.now()): { allowed: boolean; reason?: string } => {
    const hint = currentHint()
    let remembered: RouteMemoryEntry | undefined
    try {
      remembered = options.routeMemory?.read(networkFingerprint(hint))
    } catch {
      remembered = undefined
    }
    const allowed = directAttemptAllowed(hint, remembered, selector.upstreamFailures, now)
    if (allowed) return { allowed: true }
    const { physical, vpn } = resolveNetworkState(hint)
    const reason =
      remembered?.line === 'upstream' ? 'remembered-upstream' : physical === 'cellular' && !vpn ? 'cellular' : 'offline'
    return { allowed: false, reason }
  }

  interface Call {
    resolve: (response: Response) => void
    reject: (error: unknown) => void
    head: boolean
    openSent: boolean
    progressed: number
    timer?: ReturnType<typeof options.setTimeout>
    cleanup?: () => void
    stopUpload?: () => void
    controller?: ReadableStreamDefaultController<Uint8Array>
    flowPaused?: boolean
  }

  const calls = new Map<string, Call>()
  const sockets = new Map<string, { socket: ChannelSocket; chunks: Uint8Array[]; size: number; binary?: boolean }>()

  const report = (reason?: string): void => {
    const directLatencyMs = selector.directLatencyMs
    const upstreamLatencyMs = selector.upstreamLatencyMs
    options.onState?.({
      ready: selector.ready,
      line: selector.line,
      ...(reason ? { reason } : {}),
      ...(directLatencyMs !== undefined ? { directLatencyMs } : {}),
      ...(upstreamLatencyMs !== undefined ? { upstreamLatencyMs } : {}),
    })
  }
  const newId = (): string => 'r' + (++sequence).toString(36)

  function selectLine(reason?: string): void {
    const { changed } = selector.select(Date.now())
    if (changed) {
      resetUpstreamBackoff()
      if (selector.line === 'direct') rememberLine('direct')
      else if (!closed && selector.preference === 'public') rememberLine('upstream')
    }
    if (changed || reason) report(reason)
  }

  function resetUpstreamBackoff(): void {
    stableUpstreamStreak = 0
    nextUpstreamProbeAt = 0
  }

  function pauseIce(logLine?: string, reportReason?: string): void {
    const wasPaused = icePaused
    icePaused = true
    icePausedAt = Date.now()
    icePausedFingerprint = currentFingerprint()
    if (!wasPaused) {
      if (logLine) options.log?.(logLine)
      if (reportReason) report(reportReason)
    }
  }

  function resetIceBackoff(clearMemory = false): void {
    consecutiveIceFailures = 0
    icePaused = false
    icePausedAt = 0
    icePausedFingerprint = ''
    attempt = 0
    if (clearMemory) clearUpstreamMemory()
    if (retry !== undefined) {
      options.clearTimeout(retry)
      retry = undefined
    }
  }

  function maybeResumeIce(now = Date.now()): boolean {
    if (!icePaused) return true
    if (selector.preference === 'public' && selector.upstreamFailures === 0) return false
    const hint = currentHint()
    const fp = networkFingerprint(hint)
    const policy = policyDecision(now)
    if (!policy.allowed) return false
    const fpChanged = icePausedFingerprint !== '' && fp !== icePausedFingerprint
    const ttlExpired = icePausedAt > 0 && now - icePausedAt >= UPSTREAM_WIFI_MEMORY_TTL_MS
    const limitReached = consecutiveIceFailures >= maxIceFailuresFor(hint)
    if (!limitReached || fpChanged || ttlExpired) {
      resetIceBackoff(false)
      return true
    }
    return false
  }

  function invalidateUpstream(): void {
    probeGeneration++
    resetUpstreamBackoff()
    selector.invalidateUpstream()
    upstreamAbort?.abort()
    upstreamAbort = undefined
    publicProbe = undefined
  }

  function probeUpstream(): Promise<void> {
    if (publicProbe || closed) return publicProbe ?? Promise.resolve()
    const generation = probeGeneration
    const started = Date.now()
    const abort = new AbortController()
    upstreamAbort = abort
    const timer = options.setTimeout(() => abort.abort(), UPSTREAM_PROBE_TIMEOUT_MS)
    let wakeAfterProbe = false
    publicProbe = options
      .fetch(options.signalPath, { method: 'GET', cache: 'no-store', signal: abort.signal, redirect: 'error' })
      .then(async (response) => {
        if (generation !== probeGeneration) return
        if (
          response.status === 403 &&
          response.headers.get('content-type')?.includes('application/json') &&
          (await response.json().catch(() => null))?.code === 'unpaired'
        ) {
          if (generation === probeGeneration) stop()
          return
        }
        if (generation !== probeGeneration) return
        if (response.status !== 204 || abort.signal.aborted) throw new Error('入口不可达。')
        const preferred = options.localPreference?.() ?? response.headers.get('x-dsh-line-preference')
        const { preferenceChanged } = selector.recordUpstreamSuccess(started, Date.now(), preferred)
        // Do not poison or refresh Wi-Fi/VPN route memory on every probe while `icePaused` or `public`.
        // Record `upstream` only when preference explicitly switches to `public` or on an initial plain-cellular probe.
        if (selector.line === 'upstream') {
          if (preferenceChanged && selector.preference === 'public') {
            rememberLine('upstream')
          } else {
            const { physical, vpn } = resolveNetworkState(currentHint())
            if (physical === 'cellular' && !vpn && !recallLine()) {
              rememberLine('upstream')
            }
          }
        }
        if (preferenceChanged && selector.preference === 'lan') {
          clearUpstreamMemory()
        }
        if (preferenceChanged && icePaused) {
          resetIceBackoff()
          wakeAfterProbe = true
        }
        if (
          selector.line === 'direct' &&
          selector.isUpstreamHealthy &&
          selector.upstreamFailures === 0 &&
          !selector.preferenceSwitchPending &&
          selector.directSlow === 0
        ) {
          stableUpstreamStreak++
          const interval = stableUpstreamStreak >= 4 ? 30_000 : stableUpstreamStreak >= 3 ? 15_000 : 5_000
          nextUpstreamProbeAt = started + interval
        } else {
          resetUpstreamBackoff()
        }
      })
      .catch(() => {
        if (generation !== probeGeneration) return
        resetUpstreamBackoff()
        selector.recordUpstreamFailure()
      })
      .finally(() => {
        options.clearTimeout(timer)
        if (generation !== probeGeneration) return
        upstreamAbort = undefined
        publicProbe = undefined
        const previousLine = selector.line
        selectLine()
        if (selector.line === previousLine) report()
        if (!closed && selector.upstreamFailures > 0 && !peer) {
          resetIceBackoff()
          void start(true)
        }
        if (wakeAfterProbe && !peer && !closed) void start()
      })
    return publicProbe
  }

  function send(t: DirectFrameType, id: string, payload: Uint8Array): void {
    if (channel?.readyState !== 'open') throw new Error('直连通道不可用。')
    if (channel.bufferedAmount > DIRECT_MAX_BUFFERED_AMOUNT) throw new Error('直连发送队列已满。')
    channel.send(encodeDirectFrame({ t, id, payload }))
  }

  function waitForDrain(dc: RTCDataChannel, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted()
      const cleanup = () => {
        dc.removeEventListener('bufferedamountlow', drain)
        signal.removeEventListener('abort', abort)
      }
      const drain = () => {
        cleanup()
        resolve()
      }
      const abort = () => {
        cleanup()
        reject(signal.reason)
      }
      dc.addEventListener('bufferedamountlow', drain)
      signal.addEventListener('abort', abort)
      if (dc.bufferedAmount <= UPLOAD_LOW_WATER) drain()
    })
  }

  function settle(id: string, error?: Error): void {
    const call = calls.get(id)
    if (!call) return
    calls.delete(id)
    if (call.timer !== undefined) options.clearTimeout(call.timer)
    call.stopUpload?.()
    call.cleanup?.()
    if (error !== undefined) {
      try {
        call.controller?.error(error)
      } catch {
        /* stream already closed or cancelled */
      }
      call.reject(error)
    }
  }

  function openChannel(): void {
    if (opened || closed) return
    opened = true
    consecutiveIceFailures = 0
    icePaused = false
    icePausedAt = 0
    icePausedFingerprint = ''
    suspectDisconnect = false
    lastDrainAt = 0
    lastKnownFingerprint = currentFingerprint()
    resetUpstreamBackoff()
    helloSentAt = Date.now()
    send('hello', 'hello', controlPayload({ protocol: DIRECT_PROTOCOL, sessionId }))
    probe()
    ticker = options.setInterval(() => probe(), 5_000)
  }

  function probe(opts: { urgent?: boolean } = {}): void {
    if (closed || options.visible?.() === false || !channel || channel.readyState !== 'open') return
    const urgent = opts.urgent === true
    const now = Date.now()
    if (urgent || now >= nextUpstreamProbeAt) void probeUpstream()
    if (probing !== undefined) {
      if (!urgent || probingUrgent) return
      options.clearTimeout(probing)
      probing = undefined
    }
    const ignoreBacklog = urgent || suspectDisconnect
    if (!ignoreBacklog && channel.bufferedAmount > UPLOAD_HIGH_WATER) {
      // Only defer a ping during a healthy, actively draining upload; never deadlock after a disconnect or stall.
      const activelyDraining = lastDrainAt > 0 && now - lastDrainAt < 5_000
      if (activelyDraining) return
    }
    if (!urgent && pendingPingId && now - pendingPingStarted < PING_TIMEOUT_MS) return
    const id = newId()
    pendingPingId = id
    pendingPingStarted = now
    probingUrgent = urgent || suspectDisconnect
    const timeoutMs = probingUrgent ? URGENT_PING_TIMEOUT_MS : PING_TIMEOUT_MS
    probing = options.setTimeout(() => {
      probing = undefined
      const wasUrgent = probingUrgent
      probingUrgent = false
      if (options.visible?.() === false) return
      if (!wasUrgent && !suspectDisconnect && channel && channel.bufferedAmount > UPLOAD_HIGH_WATER) {
        const activelyDraining = lastDrainAt > 0 && Date.now() - lastDrainAt < 5_000
        if (activelyDraining) return
      }
      failures++
      if (failures >= 2) {
        reset('直连线路超时。')
        return
      }
      // Retry immediately on first failure instead of waiting for the next 5s tick.
      probe({ urgent: true })
    }, timeoutMs)
    try {
      send('ping', id, new Uint8Array())
    } catch {
      reset('直连通道已断开。')
    }
  }

  function noteLiveness(): void {
    if (probing !== undefined) {
      options.clearTimeout(probing)
      probing = undefined
      probingUrgent = false
    }
    failures = 0
    suspectDisconnect = false
    consecutiveIceFailures = 0
    icePaused = false
    icePausedAt = 0
    icePausedFingerprint = ''
    attempt = 0
  }

  function recordRtt(startedAt: number): void {
    const { initial } = selector.recordDirectPong(startedAt, Date.now())
    if (selector.directSlow > 0) resetUpstreamBackoff()
    const previousLine = selector.line
    selectLine()
    selector.markDirectConnected()
    if (selector.line === 'direct') rememberLine('direct')
    if (initial || selector.line === previousLine) report()
  }

  function failProtocol(reason: string): void {
    if (closed) return
    closed = true
    if (retry !== undefined) {
      options.clearTimeout(retry)
      retry = undefined
    }
    options.log?.(reason)
    reset(reason)
  }

  function onFrame(bytes: Uint8Array): void {
    let frame: DirectFrame
    try {
      frame = decodeDirectFrame(bytes)
    } catch {
      return
    }
    if (frame.t === 'hello') {
      const hello = readControl(frame)
      if (hello.protocol !== DIRECT_PROTOCOL) {
        failProtocol('直连协议版本不兼容，请刷新页面后重试。')
        return
      }
      noteLiveness()
      if (!selector.ready) {
        recordRtt(helloSentAt || pendingPingStarted || Date.now())
      }
      return
    }
    if (frame.t === 'fail' && frame.id === 'hello') {
      const failure = readControl(frame)
      failProtocol(
        typeof failure.message === 'string' && failure.message
          ? failure.message
          : '直连协议版本不兼容，请刷新页面后重试。',
      )
      return
    }
    noteLiveness()
    if (frame.t === 'ping') {
      try {
        send('pong', frame.id, frame.payload)
      } catch {
        /* gone */
      }
      return
    }
    if (frame.t === 'pong') {
      if (pendingPingId && frame.id === pendingPingId) {
        const started = pendingPingStarted
        pendingPingId = ''
        pendingPingStarted = 0
        recordRtt(started)
      }
      return
    }
    const pending = sockets.get(frame.id)
    if (frame.t === 'ws.ack') {
      if (!pending) return
      const answer = readControl(frame)
      if (answer.ok !== true) {
        sockets.delete(frame.id)
        pending.socket.emitError()
        pending.socket.emitClose(1006, 'Connection failed', false)
        return
      }
      pending.socket.emitOpen(typeof answer.protocol === 'string' ? answer.protocol : '')
      return
    }
    if (frame.t === 'ws.text' || frame.t === 'ws.bin' || frame.t === 'ws.cont') {
      if (!pending || !frame.payload.length || (frame.payload[0] !== 0 && frame.payload[0] !== 1)) return
      if (frame.t !== 'ws.cont') {
        if (pending.binary !== undefined) {
          pending.socket.close(1002, 'Invalid message sequence')
          return
        }
        pending.binary = frame.t === 'ws.bin'
      } else if (pending.binary === undefined) {
        pending.socket.close(1002, 'Unexpected continuation')
        return
      }
      const chunk = frame.payload.slice(1)
      pending.size += chunk.length
      if (pending.size > DIRECT_MAX_SOCKET_MESSAGE) {
        pending.socket.close(1009, 'Message too large')
        return
      }
      pending.chunks.push(chunk)
      if (frame.payload[0] === 0) return
      const value = new Uint8Array(pending.size)
      let offset = 0
      for (const part of pending.chunks) {
        value.set(part, offset)
        offset += part.length
      }
      const binary = pending.binary
      pending.chunks = []
      pending.size = 0
      pending.binary = undefined
      if (binary) pending.socket.emitBinary(value)
      else pending.socket.emitText(decoder.decode(value))
      return
    }
    if (frame.t === 'ws.close') {
      if (!pending) return
      sockets.delete(frame.id)
      const head = readControl(frame)
      pending.socket.emitClose(
        typeof head.code === 'number' ? head.code : 1000,
        typeof head.reason === 'string' ? head.reason : '',
        true,
      )
      return
    }
    if (frame.t === 'result') {
      const call = calls.get(frame.id)
      if (!call) return
      const head = readControl(frame)
      const headers = new Headers()
      const source = head.headers && typeof head.headers === 'object' ? head.headers : {}
      for (const [name, value] of Object.entries(source)) {
        if (typeof value === 'string') headers.set(name, value)
        else if (Array.isArray(value))
          for (const item of value) if (typeof item === 'string') headers.append(name, item)
      }
      let controller: ReadableStreamDefaultController<Uint8Array> | undefined
      const status = typeof head.status === 'number' ? head.status : 502
      const noBody = call.head || [204, 205, 304].includes(status)
      const stream = noBody
        ? null
        : new ReadableStream<Uint8Array>(
            {
              start(next) {
                controller = next
              },
              pull() {
                if (!call.flowPaused) return
                call.flowPaused = false
                try {
                  send('resume', frame.id, new Uint8Array())
                } catch {
                  /* the channel is closing */
                }
              },
              cancel() {
                cancelCall(frame.id)
              },
            },
            { highWaterMark: DOWNLOAD_HIGH_WATER, size: (chunk) => chunk.byteLength },
          )
      if (call.stopUpload) {
        call.stopUpload()
        call.stopUpload = undefined
        try {
          send('end', frame.id, new Uint8Array())
        } catch {
          /* the channel is closing */
        }
      }
      call.controller = controller
      call.progressed = Date.now()
      if (
        headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() === 'text/event-stream' &&
        call.timer !== undefined
      ) {
        options.clearTimeout(call.timer)
        call.timer = undefined
      }
      const gzipped = head.gzip === true && typeof DecompressionStream === 'function'
      const responseStream =
        stream && gzipped
          ? stream.pipeThrough(
              new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>,
            )
          : stream
      call.resolve(new Response(responseStream, { status, headers }))
      return
    }
    if (frame.t === 'chunk') {
      const call = calls.get(frame.id)
      if (call?.controller && frame.payload.length) {
        try {
          call.controller.enqueue(frame.payload.slice())
          call.progressed = Date.now()
          if (call.controller.desiredSize !== null && call.controller.desiredSize <= 0 && !call.flowPaused) {
            call.flowPaused = true
            try {
              send('pause', frame.id, new Uint8Array())
            } catch {
              /* the channel is closing */
            }
          }
        } catch {
          /* the reader went away */
        }
      }
      return
    }
    if (frame.t === 'done') {
      const call = calls.get(frame.id)
      if (call) {
        try {
          call.controller?.close()
        } catch {
          /* already closed */
        }
        settle(frame.id)
      }
      return
    }
    if (frame.t === 'fail') {
      const head = readControl(frame)
      const error = new Error(typeof head.message === 'string' ? head.message : '直连请求失败。')
      const call = calls.get(frame.id)
      if (call) settle(frame.id, error)
      if (pending) {
        sockets.delete(frame.id)
        pending.socket.emitError()
        pending.socket.emitClose(1006, 'Connection failed', false)
      }
    }
  }

  function cancelCall(id: string, error?: Error): void {
    const call = calls.get(id)
    if (!call) return
    if (call.openSent) {
      try {
        send('cancel', id, new Uint8Array())
      } catch {
        /* the channel already closed */
      }
    }
    settle(id, error)
  }

  function tearDownStalePeer(reason: string): boolean {
    if (!peer || channel?.readyState === 'open') return false
    const previous = peer
    const previousChannel = channel
    cancelIceGathering?.()
    cancelIceGathering = undefined
    signalAbort?.abort()
    signalAbort = undefined
    if (connectTimer !== undefined) {
      options.clearTimeout(connectTimer)
      connectTimer = undefined
      connectTimerTimeoutMs = 0
    }
    peer = undefined
    channel = undefined
    opened = false
    offerAnswered = false
    sessionId = ''
    pendingPingId = ''
    pendingPingStarted = 0
    helloSentAt = 0
    suspectDisconnect = false
    probingUrgent = false
    options.log?.(reason)
    try {
      previousChannel?.close()
    } catch {
      /* already closed */
    }
    try {
      void Promise.resolve(previous.close()).catch(() => {})
    } catch {
      /* already closed */
    }
    return true
  }

  function reset(reason: string, countIceFailure = false): void {
    const previous = peer
    const previousChannel = channel
    const upstreamWasHealthy = selector.isUpstreamHealthy || (offerAnswered && selector.upstreamFailures === 0)
    if (countIceFailure && !opened) consecutiveIceFailures++
    offerAnswered = false
    cancelIceGathering?.()
    cancelIceGathering = undefined
    signalAbort?.abort()
    signalAbort = undefined
    resetUpstreamBackoff()
    invalidateUpstream()
    peer = undefined
    channel = undefined
    opened = false
    sessionId = ''
    pendingPingId = ''
    pendingPingStarted = 0
    helloSentAt = 0
    suspectDisconnect = false
    probingUrgent = false
    lastDrainAt = 0
    selector.resetDirect()
    if (ticker !== undefined) options.clearInterval(ticker)
    if (probing !== undefined) options.clearTimeout(probing)
    if (connectTimer !== undefined) options.clearTimeout(connectTimer)
    ticker = probing = connectTimer = undefined
    connectTimerTimeoutMs = 0
    selectLine(reason)
    for (const [id, call] of [...calls.entries()]) {
      settle(id, call.openSent ? new Error(reason) : new DirectUnsentError(reason))
    }
    const previousSockets = [...sockets.values()]
    sockets.clear()
    for (const { socket } of previousSockets) socket.emitClose(1006, reason, false)
    try {
      previousChannel?.close()
    } catch {
      /* already closed */
    }
    try {
      void Promise.resolve(previous?.close()).catch(() => {})
    } catch {
      /* already closed */
    }
    schedule(upstreamWasHealthy)
  }

  function schedule(upstreamWasHealthy = false): void {
    if (closed || retry !== undefined) return
    const policy = policyDecision()
    if (!policy.allowed) {
      pauseIce('跳过自动直连重试：' + policy.reason, 'skipped-' + policy.reason)
      return
    }
    const limit = maxIceFailuresFor(currentHint())
    // On cellular+VPN or remote Wi-Fi, upstream is healthy while local WebRTC ICE times out.
    // Pause background retries to save battery until network changes, TTL expires, or manual reprobe.
    if (consecutiveIceFailures >= limit && upstreamWasHealthy) {
      pauseIce('公网线路健康但直连连续握手失败，已暂停后台直连重试以节省电量。')
      rememberLine('upstream')
      return
    }
    const wait = Math.min(30_000, 1_000 * 2 ** attempt++)
    retry = options.setTimeout(() => {
      retry = undefined
      void start()
    }, wait)
  }

  function stop(): void {
    if (closed) return
    closed = true
    if (retry !== undefined) {
      options.clearTimeout(retry)
      retry = undefined
    }
    reset('直连已关闭。')
  }

  async function start(force = false): Promise<void> {
    if (!force) {
      const policy = policyDecision()
      if (!policy.allowed) {
        pauseIce('跳过自动直连探测：' + policy.reason, 'skipped-' + policy.reason)
        return
      }
    }
    try {
      await connect()
    } catch (error) {
      options.log?.('直连建立失败：' + (error instanceof Error ? error.message : String(error)))
      reset('直连线路建立失败。', !opened)
    }
  }

  async function connect(): Promise<void> {
    if (closed || peer || options.visible?.() === false) return
    const Connection = globalThis.RTCPeerConnection
    if (!Connection) return
    const hint = currentHint()
    lastKnownFingerprint = networkFingerprint(hint)
    offerAnswered = false
    const local = new Connection({ iceServers: [] })
    peer = local
    const handleConnectionState = () => {
      if (peer !== local) return
      const state = local.connectionState
      const ice = local.iceConnectionState
      if (state === 'failed' || state === 'closed' || ice === 'failed' || ice === 'closed') {
        reset('直连连接已断开。', !opened)
        return
      }
      if (state === 'disconnected' || ice === 'disconnected') {
        if (channel?.readyState === 'open') {
          const current = currentHint()
          const { physical, vpn } = resolveNetworkState(current)
          if (physical === 'cellular' && !vpn && recallLine() !== 'direct' && selector.upstreamFailures === 0) {
            reset('网络已切换到蜂窝数据，已回退公网。')
            void probeUpstream()
            return
          }
          suspectDisconnect = true
          probe({ urgent: true })
        }
      }
    }
    local.onconnectionstatechange = handleConnectionState
    local.oniceconnectionstatechange = handleConnectionState
    const dataChannel = local.createDataChannel('rc-direct', { ordered: true })
    dataChannel.binaryType = 'arraybuffer'
    dataChannel.bufferedAmountLowThreshold = UPLOAD_LOW_WATER
    dataChannel.addEventListener?.('bufferedamountlow', () => {
      if (peer === local) lastDrainAt = Date.now()
    })
    channel = dataChannel
    failures = 0
    connectTimerTimeoutMs = connectTimeoutFor(hint)
    connectTimer = options.setTimeout(() => {
      if (peer === local) reset('直连协商超时。', true)
    }, connectTimerTimeoutMs)
    dataChannel.onmessage = (event) => {
      if (peer !== local) return
      const data: unknown = event.data
      if (data instanceof ArrayBuffer) onFrame(new Uint8Array(data))
      else if (data instanceof Uint8Array) onFrame(data)
    }
    dataChannel.onopen = () => {
      if (peer !== local) return
      options.clearTimeout(connectTimer)
      connectTimer = undefined
      connectTimerTimeoutMs = 0
      try {
        openChannel()
      } catch {
        reset('直连协商失败。', true)
      }
    }
    dataChannel.onclose = () => {
      if (peer === local) reset('直连通道已断开。', !opened)
    }
    await local.setLocalDescription(await local.createOffer())
    await new Promise<void>((resolve) => {
      if (local.iceGatheringState === 'complete' || peer !== local) {
        resolve()
        return
      }
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        options.clearTimeout(timeout)
        local.removeEventListener('icegatheringstatechange', check)
        if (cancelIceGathering === finish) cancelIceGathering = undefined
        resolve()
      }
      const check = () => {
        if (local.iceGatheringState === 'complete') finish()
      }
      cancelIceGathering = finish
      const gatherTimeoutMs = isCellularVpn(hint) ? CELLULAR_VPN_ICE_GATHERING_TIMEOUT_MS : ICE_GATHERING_TIMEOUT_MS
      const timeout = options.setTimeout(finish, gatherTimeoutMs)
      local.addEventListener('icegatheringstatechange', check)
    })
    if (peer !== local) return
    const abort = new AbortController()
    signalAbort = abort
    const timeout = options.setTimeout(() => abort.abort(), OFFER_TIMEOUT_MS)
    try {
      const response = await options.fetch(options.signalPath, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        redirect: 'error',
        body: JSON.stringify({ op: 'offer', sdp: local.localDescription?.sdp ?? '' }),
        signal: abort.signal,
      })
      if (peer !== local) return
      if (
        response.status === 403 &&
        response.headers.get('content-type')?.includes('application/json') &&
        (await response.json().catch(() => null))?.code === 'unpaired'
      ) {
        stop()
        return
      }
      if (!response.ok) throw new Error('直连协商被拒绝（HTTP ' + response.status + '）。')
      const answer = await response.json()
      if (peer !== local) return
      if (typeof answer?.sessionId !== 'string' || typeof answer.sdp !== 'string') throw new Error('直连应答无效。')
      offerAnswered = true
      sessionId = answer.sessionId
      await local.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
      if (dataChannel.readyState === 'open') dataChannel.onopen?.(new Event('open'))
    } catch (error) {
      if (peer === local) throw error
    } finally {
      options.clearTimeout(timeout)
      if (signalAbort === abort) signalAbort = undefined
    }
  }

  function sendSocketMessage(id: string, data: Uint8Array, binary: boolean): void {
    assertSocketSendCapacity(channel, id, data.length)
    const type = binary ? 'ws.bin' : 'ws.text'
    const limit = DIRECT_MAX_FRAME - 1
    let offset = 0
    do {
      const end = Math.min(offset + limit, data.length)
      const payload = new Uint8Array(end - offset + 1)
      payload[0] = end === data.length ? 1 : 0
      payload.set(data.subarray(offset, end), 1)
      send(offset === 0 ? type : 'ws.cont', id, payload)
      offset = end
    } while (offset < data.length)
  }

  return {
    get ready(): boolean {
      return selector.ready
    },
    get line(): DirectRouteLine {
      return selector.line
    },
    state() {
      return {
        ready: selector.ready,
        line: selector.line,
        failures,
        session: sessionId,
        icePaused,
        fingerprint: currentFingerprint(),
        remembered: recallLine() ?? null,
      }
    },
    probe: probeUpstream,
    invalidateUpstream,
    resetIceBackoff,
    reprobe(nextPreference?: RoutePreference) {
      resetIceBackoff(nextPreference !== 'public')
      resetUpstreamBackoff()
      if (nextPreference === 'lan' || nextPreference === 'public') {
        selector.setPreference(nextPreference)
        if (nextPreference === 'public') rememberLine('upstream')
      }
      invalidateUpstream()
      if (peer && channel?.readyState === 'open') {
        probe({ urgent: true })
        return
      }
      if (peer) tearDownStalePeer('重新探测直连线路，已中止旧协商。')
      void probeUpstream()
      if (!peer) void start(nextPreference !== 'public')
    },
    reconcileNetworkPolicy() {
      if (closed) return
      const hint = currentHint()
      lastKnownFingerprint = networkFingerprint(hint)
      const policy = policyDecision()
      if (!policy.allowed) {
        if (retry !== undefined) {
          options.clearTimeout(retry)
          retry = undefined
        }
        if (peer && channel?.readyState !== 'open') {
          tearDownStalePeer('原生网络状态就绪，取消无效直连协商。')
        }
        pauseIce('跳过自动直连探测：' + policy.reason, 'skipped-' + policy.reason)
        return
      }
      if (
        peer &&
        channel?.readyState !== 'open' &&
        isCellularVpn(hint) &&
        connectTimer !== undefined &&
        connectTimerTimeoutMs > CELLULAR_VPN_CONNECT_TIMEOUT_MS
      ) {
        const currentPeer = peer
        options.clearTimeout(connectTimer)
        connectTimerTimeoutMs = CELLULAR_VPN_CONNECT_TIMEOUT_MS
        connectTimer = options.setTimeout(() => {
          if (peer === currentPeer) reset('直连协商超时。', true)
        }, connectTimerTimeoutMs)
      }
      if (!peer && icePaused && maybeResumeIce()) {
        void start()
      }
    },
    async preferDirectForWrite() {
      if (!selector.ready) return false
      if (selector.line === 'direct' || selector.upstreamFailures > 0) return true
      // Never hold a write behind an RTT probe. Refresh in the background and let this write use
      // the already-working upstream line; the next write can use direct if upstream just failed.
      if (!selector.isUpstreamFresh(Date.now())) void probeUpstream()
      return false
    },
    checkLines(networkChanged = false) {
      resetUpstreamBackoff()
      const hint = currentHint()
      const fp = networkFingerprint(hint)
      const fpChanged = lastKnownFingerprint !== '' && fp !== lastKnownFingerprint
      lastKnownFingerprint = fp
      if (peer && channel?.readyState === 'open') {
        if (networkChanged || fpChanged) {
          const { physical, vpn } = resolveNetworkState(hint)
          if (physical === 'cellular' && !vpn && recallLine() !== 'direct' && selector.upstreamFailures === 0) {
            reset('网络已切换到蜂窝数据，已回退公网。')
            void probeUpstream()
            return
          }
          suspectDisconnect = true
          probe({ urgent: true })
          return
        }
        probe()
        return
      }
      if (peer && (networkChanged || fpChanged)) {
        tearDownStalePeer('网络已切换，中止旧直连协商。')
      }
      void probeUpstream()
      const canAttempt = !icePaused || maybeResumeIce()
      if (!peer && canAttempt) void start()
    },
    reconnectSockets() {
      for (const { socket } of sockets.values()) socket.close()
    },
    start,
    stop,
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const base = options.baseUrl()
      // Fail before touching Request/body when the direct channel is already unavailable so writes can safely reroute.
      if (!selector.ready || !channel || channel.readyState !== 'open') {
        throw new DirectUnsentError('直连线路不可用。')
      }
      const request =
        input instanceof Request ? new Request(input, init) : new Request(new URL(String(input), base), init)
      const url = new URL(request.url)
      if (url.origin !== new URL(base).origin) return options.fetch(request)
      const headers: Record<string, string> = {}
      request.headers.forEach((value, name) => {
        headers[name] = value
      })
      const method = request.method.toUpperCase()
      // Gecko exposes Blob.stream even on versions without Request.body.
      const stream =
        request.body ??
        (init?.body instanceof Blob && typeof init.body.stream === 'function' ? init.body.stream() : undefined)
      const reader = typeof stream?.getReader === 'function' ? stream.getReader() : undefined
      const bufferedBody = method !== 'GET' && method !== 'HEAD' && !reader
      request.signal.throwIfAborted()
      const dc = channel
      const requestId = newId()
      return new Promise<Response>((resolve, reject) => {
        const call: Call = { resolve, reject, head: method === 'HEAD', openSent: false, progressed: Date.now() }
        calls.set(requestId, call)
        const abort = () =>
          cancelCall(requestId, request.signal.reason ?? new DOMException('Request aborted', 'AbortError'))
        request.signal.addEventListener('abort', abort, { once: true })
        call.cleanup = () => request.signal.removeEventListener('abort', abort)
        const timeout = () => {
          const remaining = 120_000 - (Date.now() - call.progressed)
          if (remaining > 0) call.timer = options.setTimeout(timeout, remaining)
          else cancelCall(requestId, new Error('直连请求超时。'))
        }
        call.timer = options.setTimeout(timeout, 120_000)
        const upload = new AbortController()
        call.stopUpload = () => {
          if (upload.signal.aborted) return
          upload.abort()
          if (reader) void reader.cancel().catch(() => {})
        }
        void (async () => {
          try {
            const buffered = bufferedBody ? new Uint8Array(await request.arrayBuffer()) : undefined
            upload.signal.throwIfAborted()
            const canGzip = typeof DecompressionStream === 'function'
            try {
              send(
                'open',
                requestId,
                controlPayload({
                  method,
                  path: url.pathname + url.search,
                  headers,
                  ...(canGzip ? { gzip: true } : {}),
                }),
              )
            } catch (sendError) {
              const message = sendError instanceof Error ? sendError.message : '直连请求发送失败。'
              throw new DirectUnsentError(message, { cause: sendError })
            }
            call.openSent = true
            if (reader) {
              while (!upload.signal.aborted) {
                while (dc.bufferedAmount >= UPLOAD_HIGH_WATER) await waitForDrain(dc, upload.signal)
                const { done, value } = await reader.read()
                if (done) break
                for (let offset = 0; offset < value.byteLength; offset += DIRECT_MAX_FRAME) {
                  const part = value.subarray(offset, offset + DIRECT_MAX_FRAME)
                  while (dc.bufferedAmount + 3 + requestId.length + part.byteLength > UPLOAD_HIGH_WATER)
                    await waitForDrain(dc, upload.signal)
                  upload.signal.throwIfAborted()
                  send('body', requestId, part)
                  call.progressed = Date.now()
                }
              }
            } else if (buffered) {
              for (let offset = 0; offset < buffered.byteLength; offset += DIRECT_MAX_FRAME) {
                const part = buffered.subarray(offset, offset + DIRECT_MAX_FRAME)
                while (dc.bufferedAmount + 3 + requestId.length + part.byteLength > UPLOAD_HIGH_WATER)
                  await waitForDrain(dc, upload.signal)
                upload.signal.throwIfAborted()
                send('body', requestId, part)
                call.progressed = Date.now()
              }
            }
            if (!upload.signal.aborted) {
              call.stopUpload = undefined
              send('end', requestId, new Uint8Array())
            }
          } catch (error) {
            if (!upload.signal.aborted)
              cancelCall(requestId, error instanceof Error ? error : new Error('直连请求发送失败。'))
          } finally {
            reader?.releaseLock()
          }
        })()
      })
    },
    socket(target: string, protocols?: string | string[]) {
      const url = new URL(target, options.baseUrl())
      const socketId = newId()
      const list = protocols ? (Array.isArray(protocols) ? protocols : [protocols]) : []
      const socket = new ChannelSocket(
        url.href,
        (data) => sendSocketMessage(socketId, encoder.encode(data), false),
        (data) => sendSocketMessage(socketId, data, true),
        (code, reason) => {
          try {
            send('ws.close', socketId, controlPayload({ code, reason }))
          } catch {
            sockets.delete(socketId)
            socket.emitClose(1006, reason || 'Connection closed', false)
          }
        },
      )
      sockets.set(socketId, { socket, chunks: [], size: 0 })
      try {
        send('ws.open', socketId, controlPayload({ path: url.pathname + url.search, protocols: list }))
      } catch {
        sockets.delete(socketId)
        options.setTimeout(() => {
          socket.emitError()
          socket.emitClose(1006, 'Connection failed', false)
        }, 0)
      }
      return socket
    },
  }
}
