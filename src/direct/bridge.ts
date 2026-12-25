import { request as httpRequest } from 'node:http'
import type { ClientRequest, IncomingMessage } from 'node:http'
import { WebSocket } from 'ws'
import { safePath, closeCode } from '../gateway.js'
import {
  DIRECT_MAX_FRAME,
  DIRECT_MAX_SOCKET_MESSAGE,
  DIRECT_REQUEST_TIMEOUT_MS,
  DIRECT_MARK,
  DirectFrameError,
  controlPayload,
  decodeDirectFrame,
  encodeDirectFrame,
  readControl,
  type DirectFrame,
} from './protocol.js'

/** Everything the bridge needs from the connection it rides on. */
export interface DirectTransport {
  send(data: Uint8Array): void
  close(): void
  readonly bufferedAmount: number
  onBufferedAmountLow(threshold: number, listener: () => void): () => void
}

export interface DirectBridgeOptions {
  /** The gateway's own loopback port: direct traffic is authorized exactly like remote traffic. */
  port: () => number
  /** Written on every loopback request; resolves to the paired device this channel was bound to. */
  mark: () => string
  log?: (message: string) => void
  requestTimeoutMs?: number
}

export interface DirectStats {
  requests: number
  sockets: number
  received: number
  sent: number
}
const MAX_EXCHANGES = 32
const RESPONSE_HIGH_WATER = 512 * 1024
const RESPONSE_LOW_WATER = 128 * 1024
export const DIRECT_SEND_QUEUE_LIMIT = 16 * 1024 * 1024
const CONTROL_SEND_RESERVE = 32 * 1024
const SHORT_MESSAGE_SEND_RESERVE = 128 * 1024

/** Headers a frame may not control: they describe this hop, not the phone's request. */
const BLOCKED = new Set([
  'host',
  'cookie',
  'authorization',
  'origin',
  'referer',
  'connection',
  'upgrade',
  'keep-alive',
  'transfer-encoding',
  'content-length',
  'accept-encoding',
  'sec-fetch-site',
  'sec-websocket-key',
  'sec-websocket-version',
  'sec-websocket-extensions',
  'sec-websocket-protocol',
  'te',
  'trailer',
  'proxy-authorization',
  'proxy-connection',
  'upgrade-insecure-requests',
])

interface HttpCall {
  req: ClientRequest
  res?: IncomingMessage
  timer?: ReturnType<typeof setTimeout>
  ended?: boolean
  flowPaused?: boolean
  pump?: () => void
}
interface SocketMessage {
  binary: boolean
  chunks: Buffer[]
  size: number
}

/**
 * One direct connection's traffic, carried as frames and replayed against the computer's own
 * gateway over loopback. Nothing here decides who may connect: the gateway does that, from the
 * mark this class stamps, so a direct request is authorized by exactly the rules a remote one is.
 */
export class DirectBridge {
  private readonly calls = new Map<string, HttpCall>()
  private readonly sockets = new Map<string, WebSocket>()
  private readonly socketMessages = new Map<string, SocketMessage>()
  private disposed = false
  private readonly stats: DirectStats = { requests: 0, sockets: 0, received: 0, sent: 0 }

  constructor(private readonly options: DirectBridgeOptions) {}

  snapshot(): DirectStats {
    return { ...this.stats }
  }

  attach(transport: DirectTransport): { handle: (data: Uint8Array) => void; dispose: () => void } {
    const send = (frame: DirectFrame): void => {
      if (this.disposed) return
      let bytes: Uint8Array
      try {
        bytes = encodeDirectFrame(frame)
      } catch (failure) {
        this.options.log?.('直连帧编码失败：' + describe(failure))
        if (frame.t === 'result') {
          this.cancel(frame.id)
          try {
            const tiny = encodeDirectFrame({
              t: 'fail',
              id: frame.id,
              payload: controlPayload({ code: 'HEADERS_TOO_LARGE', message: '响应头过大，无法通过直连发送。' }),
            })
            this.stats.sent += tiny.length
            transport.send(tiny)
          } catch {
            /* the channel is gone too */
          }
        }
        return
      }
      try {
        this.stats.sent += bytes.length
        transport.send(bytes)
      } catch (failure) {
        this.options.log?.('直连帧发送失败：' + describe(failure))
      }
    }
    const reply = (t: DirectFrame['t'], id: string, value: unknown): void =>
      send({ t, id, payload: controlPayload(value) })
    const fail = (id: string, code: string, message: string): void => reply('fail', id, { code, message })
    let congested = false
    const canSendBody = (): boolean => {
      if (transport.bufferedAmount >= RESPONSE_HIGH_WATER) congested = true
      return !congested
    }
    const unsubscribe = transport.onBufferedAmountLow(RESPONSE_LOW_WATER, () => {
      congested = false
      for (const call of this.calls.values()) call.pump?.()
    })

    return {
      handle: (data: Uint8Array): void => {
        if (this.disposed) return
        this.stats.received += data.length
        let frame: DirectFrame
        try {
          frame = decodeDirectFrame(data)
        } catch (failure) {
          this.options.log?.('直连帧被拒绝：' + describe(failure))
          return
        }
        try {
          switch (frame.t) {
            case 'ping':
              reply('pong', frame.id, readControl(frame))
              return
            case 'pong':
              return
            case 'open':
              this.open(frame.id, readControl(frame), send, fail, canSendBody)
              return
            case 'body':
              this.write(frame.id, frame.payload)
              return
            case 'end':
              this.endCall(frame.id)
              return
            case 'cancel':
              this.cancel(frame.id)
              return
            case 'pause':
              this.pauseResponse(frame.id)
              return
            case 'resume':
              this.resumeResponse(frame.id)
              return
            case 'ws.open':
              this.openSocket(frame.id, readControl(frame), reply, send, transport)
              return
            case 'ws.text':
              this.startSocketMessage(frame.id, false, frame.payload)
              return
            case 'ws.bin':
              this.startSocketMessage(frame.id, true, frame.payload)
              return
            case 'ws.cont':
              this.continueSocketMessage(frame.id, frame.payload)
              return
            case 'ws.close':
              this.closeSocket(frame.id, readControl(frame))
              return
            default:
              return
          }
        } catch {
          fail(frame.id, 'INVALID_REQUEST', '直连请求格式不合法。')
        }
      },
      dispose: (): void => {
        this.disposed = true
        unsubscribe()
        for (const id of [...this.calls.keys()]) this.cancel(id)
        for (const id of [...this.sockets.keys()]) this.sockets.get(id)?.terminate()
        this.sockets.clear()
        this.socketMessages.clear()
      },
    }
  }

  private headers(input: Record<string, unknown>, port: number): Record<string, string> {
    const headers: Record<string, string> = {}
    const source = input.headers
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      for (const [name, value] of Object.entries(source as Record<string, unknown>)) {
        const key = name.toLowerCase()
        if (BLOCKED.has(key) || key.startsWith('x-forwarded') || key.startsWith('x-dsh')) continue
        if (typeof value === 'string') headers[key] = value
        else if (Array.isArray(value)) headers[key] = value.filter((item) => typeof item === 'string').join(', ')
      }
    }
    const host = '127.0.0.1:' + port
    const acceptGzip = input.gzip === true
    return {
      ...headers,
      host,
      origin: 'http://' + host,
      'sec-fetch-site': 'same-origin',
      'accept-encoding': acceptGzip ? 'gzip' : 'identity',
      [DIRECT_MARK]: this.options.mark(),
    }
  }

  private open(
    id: string,
    input: Record<string, unknown>,
    send: (frame: DirectFrame) => void,
    fail: (id: string, code: string, message: string) => void,
    canSendBody: () => boolean,
  ): void {
    if (this.calls.has(id) || this.sockets.has(id) || this.calls.size + this.sockets.size >= MAX_EXCHANGES) {
      fail(id, 'BUSY', '直连请求数量达到上限或请求重复。')
      return
    }
    const method = typeof input.method === 'string' ? input.method.toUpperCase() : 'GET'
    const path = typeof input.path === 'string' && safePath(input.path) ? input.path : undefined
    if (!path) {
      fail(id, 'BAD_PATH', '直连请求路径不合法。')
      return
    }
    const port = this.options.port()
    if (!port) {
      fail(id, 'NO_GATEWAY', '本机网关未开启。')
      return
    }
    this.stats.requests += 1
    // The loopback gateway is trusted; accept large response headers here so a header set that
    // cannot fit in one control frame is answered with HEADERS_TOO_LARGE instead of a parser abort.
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      method,
      path,
      headers: this.headers(input, port),
      maxHeaderSize: 128 * 1024,
    })
    const call: HttpCall = { req }
    this.calls.set(id, call)
    const active = () => this.calls.get(id) === call
    const progress = () => {
      if (call.timer) {
        call.timer.refresh()
        return
      }
      call.timer = setTimeout(() => {
        if (!active()) return
        this.cancel(id)
        fail(id, 'TIMEOUT', '直连请求超时。')
      }, this.options.requestTimeoutMs ?? DIRECT_REQUEST_TIMEOUT_MS).unref()
    }
    progress()
    req.on('response', (res) => {
      if (!active()) {
        res.destroy()
        return
      }
      call.res = res
      const status = res.statusCode ?? 502
      const eventStream = /^text\/event-stream(?:\s*;|\s*$)/i.test(res.headers['content-type'] ?? '')
      const gzipped =
        input.gzip === true &&
        !eventStream &&
        method !== 'HEAD' &&
        status !== 204 &&
        status !== 205 &&
        status !== 304 &&
        /\bgzip\b/i.test(String(res.headers['content-encoding'] ?? ''))
      const headers: Record<string, string | string[]> = {}
      for (const [name, value] of Object.entries(res.headers)) {
        if (
          value === undefined ||
          name === 'connection' ||
          name === 'transfer-encoding' ||
          name === 'keep-alive' ||
          name === 'set-cookie' ||
          (gzipped && (name === 'content-encoding' || name === 'content-length'))
        )
          continue
        headers[name] = value
      }
      send({ t: 'result', id, payload: controlPayload({ status, headers, ...(gzipped ? { gzip: true } : {}) }) })
      progress()
      // Pull at most one frame past the high watermark across all responses. Control frames can
      // still use the channel while Node backpressures the upstream sockets in readable mode.
      const pump = () => {
        if (!active() || call.flowPaused) return
        while (res.readableLength > 0 && canSendBody()) {
          const chunk: Buffer | null = res.read(Math.min(DIRECT_MAX_FRAME, res.readableLength))
          if (!chunk) break
          send({ t: 'chunk', id, payload: chunk })
          if (!active()) return
          progress()
        }
        if (res.readableLength === 0) {
          res.read(0)
          if (eventStream) {
            clearTimeout(call.timer)
            call.timer = undefined
          }
        } else if (!call.timer) progress() // Even an SSE stream can stall on queued data.
      }
      call.pump = pump
      res.on('readable', pump)
      res.on('end', () => {
        if (active()) {
          this.finish(id)
          send({ t: 'done', id, payload: new Uint8Array() })
        }
      })
      res.on('error', (error) => {
        if (active()) {
          this.finish(id)
          fail(id, 'RESPONSE_ERROR', describe(error))
        }
      })
      pump()
    })
    req.on('error', (error) => {
      if (this.calls.get(id) === call) {
        fail(id, 'REQUEST_ERROR', describe(error))
        this.finish(id)
      }
    })
    // A GET or HEAD body never arrives, so waiting for an `end` frame would hold the request open
    // for its whole timeout. Every other method waits for the phone to say the body is complete.
    if (method === 'GET' || method === 'HEAD') this.endCall(id)
  }

  private endCall(id: string): void {
    const call = this.calls.get(id)
    if (!call || call.ended) return
    call.ended = true
    call.timer?.refresh()
    call.req.end()
  }

  private write(id: string, payload: Uint8Array): void {
    const call = this.calls.get(id)
    if (!call || call.res || call.ended || !payload.byteLength) return
    if (call.req.writableLength > 16 * 1024 * 1024) {
      this.cancel(id)
      throw new Error('Upload queue full')
    }
    call.req.write(Buffer.from(payload))
    call.timer?.refresh()
  }

  /** The phone's response stream is full; stop reading the upstream response until it resumes. */
  private pauseResponse(id: string): void {
    const call = this.calls.get(id)
    if (call) call.flowPaused = true
  }

  private resumeResponse(id: string): void {
    const call = this.calls.get(id)
    if (!call?.flowPaused) return
    call.flowPaused = false
    call.pump?.()
  }

  private cancel(id: string): void {
    const call = this.calls.get(id)
    if (call) {
      this.finish(id)
      call.res?.destroy()
      call.req.destroy()
    }
    const socket = this.sockets.get(id)
    if (socket) {
      this.socketMessages.delete(id)
      socket.terminate()
    }
  }

  private finish(id: string): void {
    const call = this.calls.get(id)
    if (!call) return
    if (call.timer) clearTimeout(call.timer)
    this.calls.delete(id)
  }

  private startSocketMessage(id: string, binary: boolean, payload: Uint8Array): void {
    if (this.sockets.get(id)?.readyState !== WebSocket.OPEN) return
    if (!payload.length || (payload[0] !== 0 && payload[0] !== 1) || this.socketMessages.has(id)) {
      this.sockets.get(id)?.close(1002)
      return
    }
    this.appendSocketMessage(id, { binary, chunks: [], size: 0 }, payload)
  }

  private continueSocketMessage(id: string, payload: Uint8Array): void {
    const message = this.socketMessages.get(id)
    if (!message || !payload.length || (payload[0] !== 0 && payload[0] !== 1)) {
      this.sockets.get(id)?.close(1002)
      return
    }
    this.appendSocketMessage(id, message, payload)
  }

  private appendSocketMessage(id: string, message: SocketMessage, payload: Uint8Array): void {
    const end = payload[0] === 1
    const chunk = Buffer.from(payload.subarray(1))
    message.size += chunk.length
    if (message.size > DIRECT_MAX_SOCKET_MESSAGE) {
      this.socketMessages.delete(id)
      this.sockets.get(id)?.close(1009, 'message too large')
      return
    }
    message.chunks.push(chunk)
    if (!end) {
      this.socketMessages.set(id, message)
      return
    }
    this.socketMessages.delete(id)
    const socket = this.sockets.get(id)
    if (socket?.readyState === WebSocket.OPEN) socket.send(Buffer.concat(message.chunks), { binary: message.binary })
  }

  private sendSocketMessage(
    id: string,
    data: Buffer,
    binary: boolean,
    send: (frame: DirectFrame) => void,
    transport: DirectTransport,
  ): void {
    const socket = this.sockets.get(id)
    if (socket?.readyState !== WebSocket.OPEN) return
    const type = binary ? 'ws.bin' : 'ws.text'
    const limit = DIRECT_MAX_FRAME - 1
    const frames = Math.max(1, Math.ceil(data.length / limit))
    const wireBytes = data.length + frames * (4 + id.length)
    // ponytail: reserve space in the shared ordered queue. Use another channel if short
    // messages need to overtake bytes already queued.
    const reserve = frames === 1 ? CONTROL_SEND_RESERVE : SHORT_MESSAGE_SEND_RESERVE
    if (transport.bufferedAmount + wireBytes > DIRECT_SEND_QUEUE_LIMIT - reserve) {
      socket.close(1013, 'WebSocket send queue full')
      return
    }
    let offset = 0
    do {
      const end = Math.min(offset + limit, data.length)
      const payload = new Uint8Array(end - offset + 1)
      payload[0] = end === data.length ? 1 : 0
      payload.set(data.subarray(offset, end), 1)
      send({ t: offset === 0 ? type : 'ws.cont', id, payload })
      offset = end
    } while (offset < data.length)
  }

  private openSocket(
    id: string,
    input: Record<string, unknown>,
    reply: (t: DirectFrame['t'], id: string, value: unknown) => void,
    send: (frame: DirectFrame) => void,
    transport: DirectTransport,
  ): void {
    const path = typeof input.path === 'string' && safePath(input.path) ? input.path : undefined
    if (!path || this.sockets.has(id) || this.calls.has(id) || this.calls.size + this.sockets.size >= MAX_EXCHANGES) {
      reply('ws.ack', id, { ok: false, message: '直连 WebSocket 路径不合法或连接数量达到上限。' })
      return
    }
    const port = this.options.port()
    if (!port) {
      reply('ws.ack', id, { ok: false, message: '本机网关未开启。' })
      return
    }
    const protocols = Array.isArray(input.protocols)
      ? input.protocols.filter((item): item is string => typeof item === 'string')
      : []
    const host = '127.0.0.1:' + port
    const socket = new WebSocket('ws://' + host + path, protocols.length ? protocols : undefined, {
      headers: { host, origin: 'http://' + host, 'sec-fetch-site': 'same-origin', [DIRECT_MARK]: this.options.mark() },
      maxPayload: DIRECT_MAX_SOCKET_MESSAGE,
      perMessageDeflate: false,
      handshakeTimeout: 10_000,
    })
    this.sockets.set(id, socket)
    this.stats.sockets += 1
    let opened = false
    socket.once('open', () => {
      opened = true
      reply('ws.ack', id, { ok: true, protocol: socket.protocol })
    })
    socket.on('message', (data, binary) => this.sendSocketMessage(id, toBuffer(data), binary, send, transport))
    socket.once('close', (code, reason) => {
      this.sockets.delete(id)
      this.socketMessages.delete(id)
      if (opened) reply('ws.close', id, { code, reason: reason.toString('utf8') })
      else reply('ws.ack', id, { ok: false, message: '网关关闭了 WebSocket 连接。' })
    })
    socket.on('error', (failure) => {
      if (opened) return
      reply('ws.ack', id, { ok: false, message: describe(failure) })
    })
  }

  private closeSocket(id: string, input: Record<string, unknown>): void {
    const socket = this.sockets.get(id)
    if (!socket) return
    this.socketMessages.delete(id)
    const code = typeof input.code === 'number' ? input.code : 1000
    const reason = typeof input.reason === 'string' ? input.reason : ''
    try {
      socket.close(closeCode(code), reason)
    } catch {
      socket.terminate()
    }
  }
}

function describe(failure: unknown): string {
  if (failure instanceof DirectFrameError) return failure.message
  const node = failure as NodeJS.ErrnoException | undefined
  return node?.code ? node.code : failure instanceof Error ? failure.message : '未知错误'
}

function toBuffer(data: Buffer | ArrayBuffer | Buffer[]): Buffer {
  if (Buffer.isBuffer(data)) return data
  if (Array.isArray(data)) return Buffer.concat(data)
  return Buffer.from(data)
}
