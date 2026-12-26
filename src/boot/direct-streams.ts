import { ChannelSocket, assertSocketSendCapacity } from './channel-socket.js'
import {
  DIRECT_MAX_FRAME,
  DIRECT_MAX_SOCKET_MESSAGE,
  controlPayload,
  readControl,
  type DirectFrame,
  type DirectFrameType,
} from '../direct/protocol.js'

export interface DirectStreamOptions {
  baseUrl: () => string
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  setTimeout: (fn: () => void, ms: number) => any
  clearTimeout: (handle: any) => void
}

/** Thrown when a direct-channel fetch fails before the `open` frame was written to SCTP, so rerouting is safe. */
export class DirectUnsentError extends Error {
  readonly directUnsent = true
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'DirectUnsentError'
  }
}
export const UPLOAD_HIGH_WATER = 128 * 1024
export const UPLOAD_LOW_WATER = 32 * 1024
const DOWNLOAD_HIGH_WATER = 256 * 1024

/** One ordered channel multiplexes HTTP calls and sockets. Route decisions live outside this module. */
export function createDirectStreams(
  options: DirectStreamOptions,
  activeChannel: () => RTCDataChannel | undefined,
  newId: () => string,
  send: (type: DirectFrameType, id: string, data: Uint8Array) => void,
) {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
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

  function sendSocketMessage(id: string, data: Uint8Array, binary: boolean): void {
    assertSocketSendCapacity(activeChannel(), id, data.length)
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

  function onFrame(frame: DirectFrame): void {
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

  return {
    onFrame,
    reset(reason: string) {
      for (const [id, call] of [...calls.entries()]) {
        settle(id, call.openSent ? new Error(reason) : new DirectUnsentError(reason))
      }
      const previousSockets = [...sockets.values()]
      sockets.clear()
      for (const { socket } of previousSockets) socket.emitClose(1006, reason, false)
    },
    reconnectSockets() {
      for (const { socket } of sockets.values()) socket.close()
    },
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const base = options.baseUrl()
      // Fail before touching Request/body when the direct channel is already unavailable so writes can safely reroute.
      const channel = activeChannel()
      if (channel?.readyState !== 'open') {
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
            const writeBody = async (value: Uint8Array) => {
              for (let offset = 0; offset < value.byteLength; offset += DIRECT_MAX_FRAME) {
                const part = value.subarray(offset, offset + DIRECT_MAX_FRAME)
                while (dc.bufferedAmount + 3 + requestId.length + part.byteLength > UPLOAD_HIGH_WATER)
                  await waitForDrain(dc, upload.signal)
                upload.signal.throwIfAborted()
                send('body', requestId, part)
                call.progressed = Date.now()
              }
            }
            if (reader) {
              while (!upload.signal.aborted) {
                while (dc.bufferedAmount >= UPLOAD_HIGH_WATER) await waitForDrain(dc, upload.signal)
                const { done, value } = await reader.read()
                if (done) break
                await writeBody(value)
              }
            } else if (buffered) await writeBody(buffered)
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
