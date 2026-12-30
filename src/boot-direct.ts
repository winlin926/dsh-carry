import { ChannelSocket, DIRECT_MAX_BUFFERED_AMOUNT } from './boot/channel-socket.js'
import { LineSelector, type DirectRouteLine, type RoutePreference } from './boot/line-selector.js'
import {
  UPSTREAM_WIFI_MEMORY_TTL_MS,
  directAttemptAllowed,
  networkFingerprint,
  resolveNetworkState,
  type NetworkHint,
  type RouteMemoryAccess,
  type RouteLine,
} from './boot/route-cache.js'
import {
  DIRECT_PROTOCOL,
  controlPayload,
  decodeDirectFrame,
  encodeDirectFrame,
  readControl,
  type DirectFrame,
  type DirectFrameType,
} from './direct/protocol.js'

export { ChannelSocket, LineSelector, type DirectRouteLine, type RoutePreference }

import {
  type DirectStreamOptions,
  createDirectStreams,
  UPLOAD_HIGH_WATER,
  UPLOAD_LOW_WATER,
} from './boot/direct-streams.js'
export { DirectUnsentError } from './boot/direct-streams.js'

export interface RemoteDirectOptions extends DirectStreamOptions {
  signalPath: string
  visible?: () => boolean
  preference: () => RoutePreference
  allowDirect?: () => boolean
  localPreference?: () => RoutePreference | undefined
  network?: () => NetworkHint
  routeMemory?: RouteMemoryAccess
  onUpstreamSample?: (ms: number) => void
  onState?: (state: {
    ready: boolean
    line: DirectRouteLine
    reason?: string
    directLatencyMs?: number
    upstreamLatencyMs?: number
  }) => void
  log?: (line: string) => void
  setInterval: (fn: () => void, ms: number) => any
  clearInterval: (handle: any) => void
}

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
  const recallLine = (hint = currentHint()) => options.routeMemory?.read(networkFingerprint(hint))?.line
  const rememberLine = (line: RouteLine) => options.routeMemory?.write(currentFingerprint(), line)
  const clearUpstreamMemory = (): void => {
    const fp = currentFingerprint()
    if (options.routeMemory?.read(fp)?.line === 'upstream') options.routeMemory.clear?.(fp)
  }
  const policyDecision = (hint: NetworkHint, now = Date.now()) => {
    if (options.allowDirect?.() === false) return { allowed: false, reason: 'restricted' }
    const remembered = options.routeMemory?.read(networkFingerprint(hint))
    const allowed = directAttemptAllowed(hint, remembered, selector.upstreamFailures, now)
    if (allowed) return { allowed: true }
    const { physical, vpn } = resolveNetworkState(hint)
    const reason =
      remembered?.line === 'upstream' ? 'remembered-upstream' : physical === 'cellular' && !vpn ? 'cellular' : 'offline'
    return { allowed: false, reason }
  }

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

  const streams = createDirectStreams(
    options,
    () => (selector.ready ? channel : undefined),
    newId,
    send,
    (ms, bytes) => {
      if (bytes >= 65536) selector.traffic.direct.record(ms, false, bytes)
    },
  )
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
    const policy = policyDecision(hint, now)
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
    if (options.allowDirect?.() === false) return Promise.resolve()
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
        options.onUpstreamSample?.(selector.upstreamLatencyMs!)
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
          !selector.preferenceSwitchPending &&
          !selector.directSlow &&
          selector.directWorse === 0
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
    startTicker()
  }

  function startTicker() {
    if (ticker === undefined && options.visible?.() !== false) ticker = options.setInterval(() => probe(), 5_000)
  }

  function pauseProbes() {
    if (ticker !== undefined) options.clearInterval(ticker)
    ticker = undefined
    if (probing !== undefined) options.clearTimeout(probing)
    probing = undefined
    pendingPingId = ''
    probingUrgent = false
  }

  function probe(opts: { urgent?: boolean } = {}): void {
    if (closed || options.visible?.() === false || !channel || channel.readyState !== 'open') return
    const urgent = opts.urgent === true
    const now = Date.now()
    if (urgent || (now >= nextUpstreamProbeAt && !selector.isUpstreamFresh(now))) void probeUpstream()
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
    selector.recordDirectPong(startedAt, Date.now())
    if (selector.directSlow || selector.directWorse > 0) resetUpstreamBackoff()
    const previousLine = selector.line
    selectLine()
    selector.markDirectConnected()
    if (selector.line === previousLine) {
      if (selector.line === 'direct') rememberLine('direct')
      report()
    }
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
    streams.onFrame(frame)
  }

  function releasePeer(reason: string) {
    const previous = peer
    const previousChannel = channel
    offerAnswered = false
    cancelIceGathering?.()
    cancelIceGathering = undefined
    signalAbort?.abort()
    signalAbort = undefined
    peer = undefined
    channel = undefined
    opened = false
    sessionId = ''
    pauseProbes()
    pendingPingStarted = 0
    helloSentAt = 0
    suspectDisconnect = false
    lastDrainAt = 0
    selector.resetDirect()
    if (connectTimer !== undefined) options.clearTimeout(connectTimer)
    connectTimer = undefined
    connectTimerTimeoutMs = 0
    selectLine(reason)
    streams.reset(reason)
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
  }

  function tearDownStalePeer(reason: string) {
    if (!peer || channel?.readyState === 'open') return
    options.log?.(reason)
    releasePeer(reason)
  }

  function reset(reason: string, countIceFailure = false) {
    const upstreamWasHealthy = selector.isUpstreamHealthy || (offerAnswered && selector.upstreamFailures === 0)
    if (countIceFailure && !opened) consecutiveIceFailures++
    invalidateUpstream()
    releasePeer(reason)
    schedule(upstreamWasHealthy)
  }

  function schedule(upstreamWasHealthy = false): void {
    if (closed || retry !== undefined) return
    const hint = currentHint()
    const policy = policyDecision(hint)
    if (!policy.allowed) {
      pauseIce('跳过自动直连重试：' + policy.reason, 'skipped-' + policy.reason)
      return
    }
    const limit = maxIceFailuresFor(hint)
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
    const hint = currentHint()
    if (!force || options.allowDirect?.() === false) {
      const policy = policyDecision(hint)
      if (!policy.allowed) {
        pauseIce('跳过自动直连探测：' + policy.reason, 'skipped-' + policy.reason)
        return
      }
    }
    const connecting = connect(hint)
    const owner = peer
    try {
      await connecting
    } catch (error) {
      if (peer !== owner || closed) return
      options.log?.('直连建立失败：' + (error instanceof Error ? error.message : String(error)))
      reset('直连线路建立失败。', !opened)
    }
  }

  function checkOpenChannel(hint: NetworkHint): void {
    const { physical, vpn } = resolveNetworkState(hint)
    if (physical === 'cellular' && !vpn && selector.upstreamFailures === 0 && recallLine(hint) !== 'direct') {
      reset('网络已切换到蜂窝数据，已回退公网。')
      void probeUpstream()
      return
    }
    suspectDisconnect = true
    probe({ urgent: true })
  }

  async function connect(hint: NetworkHint): Promise<void> {
    if (closed || peer || options.visible?.() === false) return
    const Connection = globalThis.RTCPeerConnection
    if (!Connection) return
    lastKnownFingerprint = networkFingerprint(hint)
    offerAnswered = false
    const local = new Connection({ iceServers: [] })
    peer = local
    // Measure the current entry during ICE gathering, before the first direct pong.
    if (!selector.isUpstreamFresh() && selector.upstreamFailures === 0) void probeUpstream()
    const handleConnectionState = () => {
      if (peer !== local) return
      const state = local.connectionState
      const ice = local.iceConnectionState
      if (state === 'failed' || state === 'closed' || ice === 'failed' || ice === 'closed') {
        reset('直连连接已断开。', !opened)
        return
      }
      if ((state === 'disconnected' || ice === 'disconnected') && channel?.readyState === 'open') {
        checkOpenChannel(currentHint())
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
    const offer = await local.createOffer()
    if (peer !== local) return
    await local.setLocalDescription(offer)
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
        if (peer === local) stop()
        return
      }
      if (peer !== local) return
      if (!response.ok) throw new Error('直连协商被拒绝（HTTP ' + response.status + '）。')
      const answer = await response.json()
      if (peer !== local) return
      if (typeof answer?.sessionId !== 'string' || typeof answer.sdp !== 'string') throw new Error('直连应答无效。')
      offerAnswered = true
      sessionId = answer.sessionId
      await local.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
      if (dataChannel.readyState === 'open') dataChannel.onopen?.(new Event('open'))
    } finally {
      options.clearTimeout(timeout)
      if (signalAbort === abort) signalAbort = undefined
    }
  }

  return {
    get ready(): boolean {
      return selector.ready
    },
    get line(): DirectRouteLine {
      return selector.line
    },
    get probingUpstream() {
      return publicProbe !== undefined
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
    sample(line: DirectRouteLine, ms: number, failed: boolean, bytes?: number) {
      selector.traffic[line].record(ms, failed, bytes)
    },
    probe: probeUpstream,
    invalidateUpstream,
    resetIceBackoff,
    reprobe(nextPreference?: RoutePreference) {
      if (options.allowDirect?.() === false) return
      resetIceBackoff(nextPreference !== 'public')
      const manual = nextPreference === 'lan' || nextPreference === 'public'
      if (manual) {
        selector.setPreference(nextPreference)
        if (nextPreference === 'public') rememberLine('upstream')
      }
      invalidateUpstream()
      // A manual preference must be on the live line before the reprobe request is routed and measured.
      // Waiting for the next pong or upstream probe left an open peer on the old line, so the caller
      // measured the previous line. The peer itself stays alive; only the selected line moves.
      if (manual && selector.ready) {
        const target: DirectRouteLine = selector.preference === 'public' ? 'upstream' : 'direct'
        if (selector.line !== target) {
          selector.line = target
          if (target === 'direct') rememberLine('direct')
          report()
        }
      }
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
      const policy = policyDecision(hint)
      if (!policy.allowed) {
        if (retry !== undefined) {
          options.clearTimeout(retry)
          retry = undefined
        }
        if (options.allowDirect?.() === false) {
          invalidateUpstream()
          if (peer) releasePeer('直连已停用。')
        } else if (peer && channel?.readyState !== 'open') {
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
    pauseProbes,
    checkLines(networkChanged = false) {
      if (options.allowDirect?.() === false) return
      resetUpstreamBackoff()
      const hint = currentHint()
      const fp = networkFingerprint(hint)
      if (networkChanged) {
        selector.traffic.direct.reset()
        selector.traffic.upstream.reset()
      }
      const fpChanged = lastKnownFingerprint !== '' && fp !== lastKnownFingerprint
      lastKnownFingerprint = fp
      if (peer && channel?.readyState === 'open') {
        startTicker()
        if (networkChanged || fpChanged) checkOpenChannel(hint)
        else probe()
        return
      }
      if (peer && (networkChanged || fpChanged)) {
        tearDownStalePeer('网络已切换，中止旧直连协商。')
      }
      void probeUpstream()
      const canAttempt = !icePaused || maybeResumeIce()
      if (!peer && canAttempt) void start()
    },
    start,
    stop,
    fetch: streams.fetch,
    socket: streams.socket,
  }
}
