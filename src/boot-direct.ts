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

export interface RemoteDirectOptions {
  signalPath: string
  baseUrl: () => string
  visible?: () => boolean
  preference: () => 'lan' | 'public'
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  onState?: (state: {
    ready: boolean
    line: 'direct' | 'upstream'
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

export function remoteDirect(options: RemoteDirectOptions) {
  const UPLOAD_HIGH_WATER = 128 * 1024
  const UPLOAD_LOW_WATER = 32 * 1024
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()

  /** One WebSocket carried over the channel, shaped like the browser's own. */
  class ChannelSocket extends EventTarget {
    readyState = 0
    onopen: ((event: Event) => void) | null = null
    onmessage: ((event: MessageEvent) => void) | null = null
    onclose: ((event: CloseEvent) => void) | null = null
    onerror: ((event: Event) => void) | null = null
    binaryType: BinaryType = 'arraybuffer'
    readonly url: string
    extensions = ''
    protocol = ''
    bufferedAmount = 0
    readonly sendText: (data: string) => void
    readonly sendBinary: (data: Uint8Array) => void
    readonly sendClose: (code: number, reason: string) => void
    constructor(
      url: string,
      sendText: (data: string) => void,
      sendBinary: (data: Uint8Array) => void,
      sendClose: (code: number, reason: string) => void,
    ) {
      super()
      this.url = url
      this.sendText = sendText
      this.sendBinary = sendBinary
      this.sendClose = sendClose
    }
    emit(event: Event): void {
      this.dispatchEvent(event)
      if (event.type === 'open') this.onopen?.(event)
      else if (event.type === 'message') this.onmessage?.(event as MessageEvent)
      else if (event.type === 'close') this.onclose?.(event as CloseEvent)
      else if (event.type === 'error') this.onerror?.(event)
    }
    emitOpen(protocol: string): void {
      if (this.readyState !== 0) return
      this.protocol = protocol
      this.readyState = 1
      this.emit(new Event('open'))
    }
    emitText(data: string): void {
      if (this.readyState === 1) this.emit(new MessageEvent('message', { data }))
    }
    emitBinary(data: Uint8Array): void {
      if (this.readyState !== 1) return
      const copy = data.slice()
      const value = this.binaryType === 'blob' ? new Blob([copy]) : copy.buffer
      this.emit(new MessageEvent('message', { data: value }))
    }
    emitError(): void {
      this.emit(new Event('error'))
    }
    emitClose(code: number, reason: string, wasClean: boolean): void {
      if (this.readyState === 3) return
      this.readyState = 3
      this.emit(new CloseEvent('close', { code, reason, wasClean }))
    }
    send(data: string | ArrayBufferLike | ArrayBufferView | Blob): void {
      if (this.readyState === 0) throw new DOMException('WebSocket is not open.', 'InvalidStateError')
      if (this.readyState !== 1) return
      if (typeof data === 'string') {
        this.sendText(data)
        return
      }
      if (data instanceof ArrayBuffer) {
        this.sendBinary(new Uint8Array(data))
        return
      }
      if (ArrayBuffer.isView(data)) {
        this.sendBinary(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
        return
      }
      void (data as Blob)
        .arrayBuffer()
        .then((buffer) => {
          if (this.readyState === 1) this.sendBinary(new Uint8Array(buffer))
        })
        .catch(() => {})
    }
    close(code?: number, reason?: string): void {
      if (this.readyState >= 2) return
      this.readyState = 2
      try {
        this.sendClose(code ?? 1000, reason ?? '')
      } catch {
        this.emitClose(1006, reason ?? '', false)
      }
    }
  }

  let peer: RTCPeerConnection | undefined
  let channel: RTCDataChannel | undefined
  let sessionId = ''
  let ready = false
  let closed = false
  let retry: any
  let attempt = 0
  let probing: any
  let ticker: any
  let failures = 0
  let opened = false
  let sequence = 0
  let probeId: string | undefined
  let probeStarted = 0
  let directLatency = Infinity
  let directHealthySince = 0
  let hasConnected = false
  let upstreamLatency = Infinity
  let upstreamHealthySince = 0
  let upstreamFailures = 0
  let directSlow = 0
  let upstreamSlow = 0
  let publicProbe: Promise<void> | undefined
  let probeGeneration = 0
  let upstreamAbort: AbortController | undefined
  let healthyUntil = 0
  let line: 'direct' | 'upstream' = 'upstream'
  let preference = options.preference()
  let preferenceSwitchPending = false
  interface Call {
    resolve: (response: Response) => void
    reject: (error: unknown) => void
    head: boolean
    progressed: number
    timer?: ReturnType<typeof options.setTimeout>
    cleanup?: () => void
    stopUpload?: () => void
    controller?: ReadableStreamDefaultController<Uint8Array>
  }
  const calls = new Map<string, Call>()
  const sockets = new Map<string, { socket: ChannelSocket; chunks: Uint8Array[]; size: number; binary?: boolean }>()

  const validLatency = (value: number): number | undefined =>
    Number.isFinite(value) && value >= 0 ? Math.max(1, Math.round(value)) : undefined
  const report = (reason?: string): void => {
    const directLatencyMs = validLatency(directLatency)
    const upstreamLatencyMs = validLatency(upstreamLatency)
    options.onState?.({
      ready,
      line,
      ...(reason ? { reason } : {}),
      ...(directLatencyMs !== undefined ? { directLatencyMs } : {}),
      ...(upstreamLatencyMs !== undefined ? { upstreamLatencyMs } : {}),
    })
  }
  const newId = (): string => 'r' + (++sequence).toString(36)

  function selectLine(reason?: string): void {
    const now = Date.now()
    const previous = line
    if (line === 'direct') {
      if (
        !ready ||
        (directSlow >= 3 && upstreamLatency * 2 < directLatency) ||
        (preference === 'public' &&
          upstreamHealthySince > 0 &&
          (preferenceSwitchPending || now - upstreamHealthySince >= 30_000))
      )
        line = 'upstream'
    } else if (
      ready &&
      (upstreamFailures >= 2 ||
        (upstreamSlow >= 3 && directLatency * 2 < upstreamLatency) ||
        (preference === 'lan' &&
          (!hasConnected ||
            (directHealthySince > 0 && (preferenceSwitchPending || now - directHealthySince >= 30_000)))))
    ) {
      line = 'direct'
    }
    if (
      preferenceSwitchPending &&
      ((preference === 'public' && line === 'upstream') || (preference === 'lan' && line === 'direct'))
    ) {
      preferenceSwitchPending = false
    }
    if (line !== previous || reason) report(reason)
  }

  function invalidateUpstream(): void {
    probeGeneration++
    healthyUntil = 0
    upstreamHealthySince = 0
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
    const timer = options.setTimeout(() => abort.abort(), 2_000)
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
        const preferred = response.headers.get('x-dsh-line-preference')
        if ((preferred === 'lan' || preferred === 'public') && preferred !== preference) {
          preference = preferred
          preferenceSwitchPending = true
        }
        const now = Date.now()
        upstreamLatency = now - started
        upstreamFailures = 0
        upstreamSlow = upstreamLatency >= 1_500 ? upstreamSlow + 1 : 0
        upstreamHealthySince = upstreamSlow ? 0 : upstreamHealthySince || started
        healthyUntil = upstreamSlow ? 0 : now + 5_000
      })
      .catch(() => {
        if (generation !== probeGeneration) return
        healthyUntil = 0
        upstreamFailures++
        upstreamHealthySince = 0
        upstreamLatency = Infinity
      })
      .finally(() => {
        options.clearTimeout(timer)
        if (generation !== probeGeneration) return
        upstreamAbort = undefined
        publicProbe = undefined
        const previousLine = line
        selectLine()
        if (line === previousLine) report()
      })
    return publicProbe
  }

  function send(t: DirectFrameType, id: string, payload: Uint8Array): void {
    if (!channel || channel.readyState !== 'open') throw new Error('直连通道不可用。')
    if (channel.bufferedAmount > 16 * 1024 * 1024) throw new Error('直连发送队列已满。')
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
      call.controller?.error(error)
      call.reject(error)
    }
  }

  function openChannel(): void {
    if (opened || closed) return
    opened = true
    send('hello', 'hello', controlPayload({ protocol: DIRECT_PROTOCOL, sessionId }))
    probe()
    ticker = options.setInterval(probe, 5_000)
  }

  function probe(): void {
    if (closed || options.visible?.() === false || !channel || channel.readyState !== 'open') return
    void probeUpstream()
    if (probing) return
    const id = newId()
    probeId = id
    probeStarted = Date.now()
    probing = options.setTimeout(() => {
      probing = undefined
      probeId = undefined
      if (options.visible?.() === false) return
      failures++
      if (failures >= 2) reset('直连线路超时。')
    }, 2_000)
    try {
      send('ping', id, new Uint8Array())
    } catch {
      reset('直连通道已断开。')
    }
  }

  function notePong(id: string): void {
    if (id !== probeId) return
    options.clearTimeout(probing)
    probing = undefined
    probeId = undefined
    directLatency = Date.now() - probeStarted
    directSlow = directLatency >= 1_500 ? directSlow + 1 : 0
    failures = 0
    if (!directHealthySince && !directSlow) directHealthySince = probeStarted
    if (directSlow) directHealthySince = 0
    const initial = !ready
    ready = true
    attempt = 0
    const previousLine = line
    selectLine()
    hasConnected = true
    if (initial || line === previousLine) report()
  }

  function onFrame(bytes: Uint8Array): void {
    let frame: DirectFrame
    try {
      frame = decodeDirectFrame(bytes)
    } catch {
      return
    }
    if (frame.t === 'ping') {
      try {
        send('pong', frame.id, frame.payload)
      } catch {
        /* gone */
      }
      return
    }
    if (frame.t === 'pong') {
      notePong(frame.id)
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
        : new ReadableStream<Uint8Array>({
            start(next) {
              controller = next
            },
            cancel() {
              cancelCall(frame.id)
            },
          })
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
      call.resolve(new Response(stream, { status, headers }))
      return
    }
    if (frame.t === 'chunk') {
      const call = calls.get(frame.id)
      if (call?.controller && frame.payload.length) {
        try {
          call.controller.enqueue(frame.payload.slice())
          call.progressed = Date.now()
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
    if (!calls.has(id)) return
    try {
      send('cancel', id, new Uint8Array())
    } catch {
      /* the channel already closed */
    }
    settle(id, error)
  }

  function reset(reason: string): void {
    const previous = peer
    const previousChannel = channel
    invalidateUpstream()
    peer = undefined
    channel = undefined
    opened = false
    ready = false
    sessionId = ''
    directHealthySince = 0
    directLatency = Infinity
    directSlow = 0
    if (ticker !== undefined) options.clearInterval(ticker)
    if (probing !== undefined) options.clearTimeout(probing)
    if (connectTimer !== undefined) options.clearTimeout(connectTimer)
    ticker = probing = probeId = connectTimer = undefined
    selectLine(reason)
    for (const id of calls.keys()) settle(id, new Error(reason))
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
    schedule()
  }

  function schedule(): void {
    if (closed || retry !== undefined) return
    const wait = Math.min(30_000, 1_000 * Math.pow(2, attempt++))
    retry = options.setTimeout(() => {
      retry = undefined
      void start()
    }, wait)
  }

  function stop(): void {
    if (closed) return
    closed = true
    if (retry !== undefined) options.clearTimeout(retry)
    reset('直连已关闭。')
  }

  let connectTimer: ReturnType<typeof options.setTimeout> | undefined
  async function start(): Promise<void> {
    try {
      await connect()
    } catch (error) {
      options.log?.('直连建立失败：' + (error instanceof Error ? error.message : String(error)))
      reset('直连线路建立失败。')
    }
  }

  async function connect(): Promise<void> {
    if (closed || peer || options.visible?.() === false) return
    const Connection = globalThis.RTCPeerConnection
    if (!Connection) return
    const local = new Connection({ iceServers: [] })
    peer = local
    const handleConnectionState = () => {
      if (peer !== local) return
      const state = local.connectionState
      const ice = local.iceConnectionState
      if (state === 'failed' || state === 'closed' || ice === 'failed' || ice === 'closed') {
        reset('直连连接已断开。')
        return
      }
      if (state === 'disconnected' || ice === 'disconnected') {
        probe()
      }
    }
    local.onconnectionstatechange = handleConnectionState
    local.oniceconnectionstatechange = handleConnectionState
    const dataChannel = local.createDataChannel('rc-direct', { ordered: true })
    dataChannel.binaryType = 'arraybuffer'
    dataChannel.bufferedAmountLowThreshold = UPLOAD_LOW_WATER
    channel = dataChannel
    failures = 0
    connectTimer = options.setTimeout(() => {
      if (peer === local) reset('直连协商超时。')
    }, 15_000)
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
      try {
        openChannel()
      } catch {
        reset('直连协商失败。')
      }
    }
    dataChannel.onclose = () => {
      if (peer === local) reset('直连通道已断开。')
    }
    await local.setLocalDescription(await local.createOffer())
    await new Promise<void>((resolve) => {
      if (local.iceGatheringState === 'complete') {
        resolve()
        return
      }
      const finish = () => {
        options.clearTimeout(timeout)
        local.removeEventListener('icegatheringstatechange', check)
        resolve()
      }
      const check = () => {
        if (local.iceGatheringState === 'complete') finish()
      }
      const timeout = options.setTimeout(finish, 3_000)
      local.addEventListener('icegatheringstatechange', check)
    })
    if (peer !== local) return
    const abort = new AbortController()
    const timeout = options.setTimeout(() => abort.abort(), 8_000)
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
      sessionId = answer.sessionId
      await local.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
      if (dataChannel.readyState === 'open') dataChannel.onopen?.(new Event('open'))
    } catch (error) {
      if (peer === local) throw error
    } finally {
      options.clearTimeout(timeout)
    }
  }

  return {
    get ready(): boolean {
      return ready
    },
    get line(): 'direct' | 'upstream' {
      return line
    },
    state() {
      return { ready, line, failures, session: sessionId }
    },
    probe: probeUpstream,
    invalidateUpstream,
    async preferDirectForWrite() {
      while (ready && Date.now() >= healthyUntil) {
        const generation = probeGeneration
        await probeUpstream()
        if (generation === probeGeneration) break
      }
      return ready && (line === 'direct' || upstreamFailures > 0)
    },
    checkLines() {
      if (peer && channel?.readyState === 'open') {
        probe()
        return
      }
      void probeUpstream()
      if (!peer) void start()
    },
    reconnectSockets() {
      for (const { socket } of sockets.values()) socket.close()
    },
    start,
    stop,
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const base = options.baseUrl()
      const request =
        input instanceof Request ? new Request(input, init) : new Request(new URL(String(input), base), init)
      if (!ready || !channel) throw new Error('直连线路不可用。')
      const url = new URL(request.url)
      if (url.origin !== new URL(base).origin) return options.fetch(request)
      const headers: Record<string, string> = {}
      request.headers.forEach((value, name) => {
        headers[name] = value
      })
      const method = request.method.toUpperCase()
      const stream = request.body
      if (method !== 'GET' && method !== 'HEAD' && typeof stream?.getReader !== 'function') {
        // Some browsers report null even for a nonempty Request. A known body distinguishes
        // that case from a genuinely empty write when the caller supplied a Request object.
        const hidesBodies =
          input instanceof Request && !new Request(base, { method: 'POST', body: 'x' }).body?.getReader
        if (stream || init?.body != null || hidesBodies) throw new Error('当前浏览器不支持直连流式上传。')
      }
      request.signal.throwIfAborted()
      const reader = stream?.getReader()
      const dc = channel
      const requestId = newId()
      return new Promise<Response>((resolve, reject) => {
        const call: Call = { resolve, reject, head: method === 'HEAD', progressed: Date.now() }
        calls.set(requestId, call)
        const abort = () =>
          cancelCall(requestId, request.signal.reason ?? new DOMException('Request aborted', 'AbortError'))
        request.signal.addEventListener('abort', abort, { once: true })
        call.cleanup = () => request.signal.removeEventListener('abort', abort)
        // Per-call idle deadline covers upload progress, the response head, and non-SSE downloads.
        const timeout = () => {
          const remaining = 120_000 - (Date.now() - call.progressed)
          if (remaining > 0) call.timer = options.setTimeout(timeout, remaining)
          else cancelCall(requestId, new Error('直连请求超时。'))
        }
        call.timer = options.setTimeout(timeout, 120_000)
        const upload = new AbortController()
        if (reader)
          call.stopUpload = () => {
            if (upload.signal.aborted) return
            upload.abort()
            void reader.cancel().catch(() => {})
          }
        void (async () => {
          try {
            send('open', requestId, controlPayload({ method, path: url.pathname + url.search, headers }))
            if (reader) {
              while (!upload.signal.aborted) {
                // Readers can hand us a large chunk. Consume it in wire-sized frames and never prefetch
                // the next chunk while the current channel is full. Other requests can still send control frames.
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

  function sendSocketMessage(id: string, data: Uint8Array, binary: boolean): void {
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
}
