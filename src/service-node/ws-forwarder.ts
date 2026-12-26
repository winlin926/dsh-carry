import { upstreamWebSocket } from '../upstream-http.js'
import type { RawData, WebSocket as TunnelSocket } from 'ws'
import { closeCode, safePath } from '../gateway.js'
import {
  TUNNEL_BACKPRESSURE_HIGH_WATER,
  TUNNEL_IDLE_TIMEOUT_MS,
  TUNNEL_MAX_REQUESTS_PER_HOST,
  TUNNEL_WS_MESSAGE_MAX,
  assembleTunnelWsFrame,
  splitTunnelWsPayload,
  type TunnelHeaders,
  type TunnelRelayDevice,
  type TunnelWsMessageAssembly,
} from '../remote/tunnel-protocol.js'
import { bytesOf, type ServiceTunnelIo } from './forward-shared.js'

const HANDSHAKE_TIMEOUT_MS = 15_000
/** WebSocket close reasons are capped at 123 bytes of UTF-8. */
const CLOSE_REASON_MAX = 123
/** Pause the node when the local socket's send queue grows past this. */
const WS_SEND_HIGH_WATER = 1024 * 1024
/** Resume the node once the send queue drains below this. */
const WS_SEND_LOW_WATER = 256 * 1024
/** Defensive ceiling; a socket whose queue never drains is closed with 1013. */
const WS_SEND_HARD_LIMIT = 32 * 1024 * 1024
const FLOW_POLL_MS = 25

interface WsCall {
  socket: TunnelSocket
  /** Set once the upstream loopback WebSocket emits `open`; distinguishes handshake failures from post-open errors. */
  opened: boolean
  timer?: ReturnType<typeof setTimeout>
  /** Suppresses the close notification when the node itself asked for the close. */
  remoteClosed: boolean
  pendingMessage?: TunnelWsMessageAssembly
  /** Paused because the tunnel socket is congested. */
  pausedByTunnel: boolean
  /** Paused because the node asked the Host to stop reading the local socket. */
  pausedByNode: boolean
  flowPaused: boolean
  flowTimer?: ReturnType<typeof setInterval>
}

export function closeReason(reason: unknown): string | undefined {
  const text =
    typeof reason === 'string'
      ? reason.trim()
      : reason instanceof Uint8Array
        ? Buffer.from(reason).toString('utf8').trim()
        : ''
  if (!text) return undefined
  if (Buffer.byteLength(text, 'utf8') <= CLOSE_REASON_MAX) return text
  let out = ''
  let bytes = 0
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8')
    if (bytes + size > CLOSE_REASON_MAX) break
    out += char
    bytes += size
  }
  return out || undefined
}

/** Forwards tunneled WebSocket upgrades and binary/text messages to loopback DSH. */
export class ServiceWsForwarder {
  private readonly calls = new Map<string, WsCall>()
  private readonly opening = new Set<string>()
  private generation = 0

  constructor(
    private readonly io: ServiceTunnelIo,
    private readonly loadWs: () => Promise<typeof import('ws')>,
  ) {}

  async open(
    id: string,
    path: string,
    headers: TunnelHeaders,
    protocols?: string[],
    device?: TunnelRelayDevice,
  ): Promise<void> {
    if (this.calls.has(id) || this.opening.has(id)) {
      this.io.send({ t: 'ws.ack', id, ok: false, status: 409, message: '连接编号重复。' })
      return
    }
    if (this.calls.size + this.opening.size >= TUNNEL_MAX_REQUESTS_PER_HOST) {
      this.io.send({ t: 'ws.ack', id, ok: false, status: 429, message: '同时进行的远程连接过多，请稍后再试。' })
      return
    }
    const gen = this.generation
    this.opening.add(id)
    const ws = await this.loadWs().catch(() => undefined)
    const stillOpening = this.opening.delete(id)
    if (!stillOpening || gen !== this.generation) return
    if (!ws) {
      this.io.send({ t: 'ws.ack', id, ok: false, status: 502, message: '本机 WebSocket 客户端不可用。' })
      return
    }
    let socket: TunnelSocket
    try {
      const target = safePath(path) ? this.io.resolveTarget(headers, device) : undefined
      if (!target) {
        this.io.send({ t: 'ws.ack', id, ok: false, status: 403, message: '设备未授权。' })
        return
      }
      delete target.headers['sec-websocket-protocol']
      socket = new ws.WebSocket(upstreamWebSocket(target.origin, path), protocols ?? [], {
        headers: target.headers,
        handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
        maxPayload: TUNNEL_WS_MESSAGE_MAX,
        perMessageDeflate: false,
      })
    } catch {
      this.io.send({ t: 'ws.ack', id, ok: false, status: 502, message: '本机 WebSocket 服务没有接受连接。' })
      return
    }
    const call: WsCall = {
      socket,
      opened: false,
      remoteClosed: false,
      pausedByTunnel: false,
      pausedByNode: false,
      flowPaused: false,
    }
    this.calls.set(id, call)
    this.touch(id, call)
    socket.on('open', () => {
      if (this.calls.get(id) !== call) return
      call.opened = true
      const negotiated = socket.protocol
      this.io.send({ t: 'ws.ack', id, ok: true, ...(negotiated ? { protocol: negotiated } : {}) })
    })
    // Protocol ping/pong frames prove the socket is alive even when the application is idle.
    socket.on('ping', () => {
      if (this.calls.get(id) === call) this.touch(id, call)
    })
    socket.on('pong', () => {
      if (this.calls.get(id) === call) this.touch(id, call)
    })
    socket.on('message', (data: RawData, isBinary: boolean) => {
      if (this.calls.get(id) !== call) return
      this.touch(id, call)
      for (const slice of splitTunnelWsPayload(bytesOf(data))) {
        this.io.send({ t: 'ws.frame', id, binary: isBinary, ...(slice.fin ? {} : { fin: false }) }, slice.payload)
      }
      if (!call.pausedByTunnel && this.io.outboundBuffered() > TUNNEL_BACKPRESSURE_HIGH_WATER) {
        call.pausedByTunnel = true
        socket.pause()
        this.io.armDrain()
      }
    })
    socket.on('close', (code: number, reason: Buffer) => {
      if (this.calls.get(id) !== call) return
      this.calls.delete(id)
      clearTimeout(call.timer)
      this.stopFlowTimer(call)
      if (call.remoteClosed) return
      if (!call.opened) {
        this.io.send({ t: 'ws.ack', id, ok: false, status: 502, message: '本机 WebSocket 服务没有接受连接。' })
        return
      }
      const text = closeReason(reason)
      this.io.send({ t: 'ws.close', id, code: code || 1005, ...(text ? { reason: text } : {}) })
    })
    socket.on('error', () => {
      if (this.calls.get(id) !== call) return
      // A failed local handshake gets a ws.ack refusal; once open, ws@8 may transition to CLOSING
      // before emitting 'error', so post-open errors must always close the tunneled socket via ws.close.
      this.calls.delete(id)
      clearTimeout(call.timer)
      this.stopFlowTimer(call)
      if (!call.opened) {
        this.io.send({ t: 'ws.ack', id, ok: false, status: 502, message: '本机 WebSocket 服务没有接受连接。' })
      } else if (!call.remoteClosed) {
        this.io.send({ t: 'ws.close', id, code: 1011, reason: '本机 WebSocket 连接发生错误。' })
      }
      try {
        socket.terminate()
      } catch {
        /* already gone */
      }
    })
  }

  /** Restart one tunneled WebSocket's idle clock; no frame in either direction for 120 s closes it. */
  private touch(id: string, call: WsCall): void {
    clearTimeout(call.timer)
    call.timer = setTimeout(() => {
      if (this.calls.get(id) !== call) return
      this.calls.delete(id)
      this.stopFlowTimer(call)
      this.io.send({ t: 'ws.close', id, code: 1000, reason: '空闲超时。' })
      try {
        call.socket.close(1000, '空闲超时。')
      } catch {
        /* already closed */
      }
    }, TUNNEL_IDLE_TIMEOUT_MS)
    call.timer.unref?.()
  }

  deliver(id: string, binary: boolean, fin: boolean | undefined, payload: Uint8Array): void {
    const call = this.calls.get(id)
    if (!call) return
    this.touch(id, call)
    const assembled = assembleTunnelWsFrame(call.pendingMessage, { binary, fin }, payload)
    if (assembled.status === 'error') {
      this.calls.delete(id)
      clearTimeout(call.timer)
      this.stopFlowTimer(call)
      this.io.send({ t: 'ws.close', id, code: assembled.code, reason: assembled.reason })
      try {
        call.socket.close(assembled.code, assembled.reason)
      } catch {
        /* already closed */
      }
      return
    }
    call.pendingMessage = assembled.pending
    if (assembled.status !== 'message') return
    if (call.socket.readyState !== call.socket.OPEN) return
    call.socket.send(assembled.data, { binary: assembled.binary })
    this.checkSendFlow(id, call)
  }

  close(id: string, code?: number, reason?: string): void {
    this.opening.delete(id)
    const call = this.calls.get(id)
    if (!call) return
    call.remoteClosed = true
    this.calls.delete(id)
    clearTimeout(call.timer)
    this.stopFlowTimer(call)
    try {
      call.socket.close(closeCode(code ?? 1000), closeReason(reason))
    } catch {
      try {
        call.socket.terminate()
      } catch {
        /* already closed */
      }
    }
  }

  /** Node asked the Host to stop reading this local socket while its device link is congested. */
  pause(id: string): void {
    const call = this.calls.get(id)
    if (!call) return
    call.pausedByNode = true
    call.socket.pause()
  }

  resumeFromNode(id: string): void {
    const call = this.calls.get(id)
    if (!call?.pausedByNode) return
    call.pausedByNode = false
    if (!call.pausedByTunnel) call.socket.resume()
  }

  /** Tunnel socket drained: resume local sockets paused by tunnel-side backpressure. */
  resume(): void {
    for (const call of this.calls.values()) {
      if (!call.pausedByTunnel) continue
      call.pausedByTunnel = false
      if (!call.pausedByNode) call.socket.resume()
    }
  }

  failAll(): void {
    this.generation++
    this.opening.clear()
    for (const [id, call] of this.calls) {
      this.calls.delete(id)
      clearTimeout(call.timer)
      this.stopFlowTimer(call)
      try {
        call.socket.terminate()
      } catch {
        /* already gone */
      }
    }
  }

  private stopFlowTimer(call: WsCall): void {
    if (!call.flowTimer) return
    clearInterval(call.flowTimer)
    call.flowTimer = undefined
  }

  private checkSendFlow(id: string, call: WsCall): void {
    if (this.calls.get(id) !== call) return
    const buffered = call.socket.bufferedAmount
    if (buffered > WS_SEND_HARD_LIMIT) {
      call.remoteClosed = true
      this.calls.delete(id)
      clearTimeout(call.timer)
      this.stopFlowTimer(call)
      this.io.send({ t: 'ws.close', id, code: 1013, reason: 'WebSocket 发送队列已满。' })
      try {
        call.socket.close(1013, 'send queue full')
      } catch {
        try {
          call.socket.terminate()
        } catch {
          /* already gone */
        }
      }
      return
    }
    if (!call.flowPaused) {
      if (buffered <= WS_SEND_HIGH_WATER) return
      call.flowPaused = true
      this.io.send({ t: 'ws.pause', id })
      call.flowTimer = setInterval(() => this.checkSendFlow(id, call), FLOW_POLL_MS)
      call.flowTimer.unref?.()
      return
    }
    if (buffered > WS_SEND_LOW_WATER) return
    call.flowPaused = false
    this.stopFlowTimer(call)
    this.io.send({ t: 'ws.resume', id })
  }
}
