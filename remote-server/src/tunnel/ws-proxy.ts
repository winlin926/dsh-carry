import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer } from 'ws'
import type WebSocket from 'ws'
import { muxAlive } from '../../../src/remote/mux-probe.js'
import {
  TUNNEL_BACKPRESSURE_HIGH_WATER,
  TUNNEL_BACKPRESSURE_LOW_WATER,
  TUNNEL_DEFLATE_OPTIONS,
  TUNNEL_IDLE_TIMEOUT_MS,
  TUNNEL_WS_COMPRESS_THRESHOLD,
  TUNNEL_WS_MESSAGE_MAX,
  assembleTunnelWsFrame,
  bytesOf,
  closeCode,
  closeReason,
  splitTunnelWsPayload,
  toTunnelHeaders,
  type TunnelWsAckFrame,
  type TunnelWsCloseFrame,
  type TunnelWsFrameFrame,
  type TunnelWsMessageAssembly,
  type TunnelWsOpenFrame,
} from '../../../src/remote/tunnel-protocol.js'
import type { AuthService } from '../auth.js'
import type { Config } from '../config.js'
import { ApiError, errorBody } from '../errors.js'
import type { Logger } from '../logger.js'
import type { RateLimiter } from '../rate-limit.js'
import { clientIp, originAllowed } from '../security.js'
import type { TunnelHub } from './hub.js'
import {
  HOST_OFFLINE_MESSAGE,
  SESSION_REQUIRED_MESSAGE,
  hostOfflineError,
  rejectUpgrade,
  stripSessionCookie,
  type TunnelCapacity,
} from './shared.js'

const INBOUND_QUEUE_LIMIT = TUNNEL_WS_MESSAGE_MAX + TUNNEL_BACKPRESSURE_HIGH_WATER
/** Hard cap on unsent bytes queued toward a browser client before closing the stalled socket. */
export const CLIENT_SEND_HARD_LIMIT = 32 * 1024 * 1024
const MIN_QUEUED_MESSAGE_BYTES = 1024
const CLIENT_PING_INTERVAL_MS = 30_000
const CLIENT_FLOW_POLL_MS = 20

export interface WsProxyDeps {
  config: Config
  logger: Logger
  auth: AuthService
  limiter: RateLimiter
  hub: TunnelHub
  capacity: TunnelCapacity
}

interface WsExchange {
  id: string
  hostId: string
  deviceId: string
  req: IncomingMessage
  socket: Duplex
  head: Buffer
  client: WebSocket | null
  done: boolean
  acked: boolean
  timer: NodeJS.Timeout | null
  pingTimer: NodeJS.Timeout | null
  flowTimer: NodeJS.Timeout | null
  pendingMessage?: TunnelWsMessageAssembly
  sendQueue: Promise<void>
  queuedBytes: number
  hostPaused: boolean
  clientPausedByHost: boolean
  detachSocketListeners?: () => void
  abort: AbortController
}

function readProtocols(raw: string | string[] | undefined): string[] {
  const value = Array.isArray(raw) ? raw.join(',') : (raw ?? '')
  return value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
}

function closeEndpoint(client: WebSocket | null, socket: Duplex, code: number, reason?: string): void {
  if (client) {
    try {
      client.close(code, reason)
      if (client.isPaused) client.resume()
    } catch {
      client.terminate()
    }
    return
  }
  socket.destroy()
}

/** Proxies paired-device WebSocket upgrades and binary/text frames over the Host reverse tunnel. */
export class WsTunnelProxy {
  private readonly wss: WebSocketServer
  private readonly preferredProtocols = new WeakMap<IncomingMessage, string>()
  private readonly exchanges = new Map<string, WsExchange>()

  constructor(private readonly deps: WsProxyDeps) {
    this.wss = new WebSocketServer({
      noServer: true,
      perMessageDeflate: TUNNEL_DEFLATE_OPTIONS,
      maxPayload: TUNNEL_WS_MESSAGE_MAX,
      handleProtocols: (protocols, request) => {
        const preferred = this.preferredProtocols.get(request)
        this.preferredProtocols.delete(request)
        if (preferred !== undefined && protocols.has(preferred)) return preferred
        return false
      },
    })
  }

  closeDeviceOnHost(hostId: string, deviceId: string): void {
    for (const exchange of this.exchanges.values()) {
      if (exchange.hostId !== hostId || exchange.deviceId !== deviceId) continue
      this.closeExchange(exchange, 4004, 'relationship revoked')
    }
  }

  async checkMux(hostId: string, deviceId: string): Promise<boolean | undefined> {
    let current: WebSocket | null = null
    for (const exchange of this.exchanges.values()) {
      if (
        exchange.hostId !== hostId ||
        exchange.deviceId !== deviceId ||
        exchange.done ||
        exchange.req.url?.split('?')[0] !== '/api/remote.mux'
      )
        continue
      if (current || !exchange.client) return undefined
      current = exchange.client
    }
    return current ? muxAlive(current) : false
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    let exchange: WsExchange | null = null
    const detach = (): void => {
      socket.off('error', onSocketError)
      socket.off('close', onSocketClose)
    }
    const onSocketError = (): void => {
      socket.destroy()
      if (exchange && !exchange.client && !exchange.done) {
        this.closeExchange(exchange, 1000, 'client disconnected')
      }
    }
    const onSocketClose = (): void => {
      detach()
      if (exchange && !exchange.client && !exchange.done) {
        this.closeExchange(exchange, 1000, 'client disconnected')
      }
    }
    socket.on('error', onSocketError)
    socket.on('close', onSocketClose)
    try {
      if (req.method !== 'GET') {
        rejectUpgrade(socket, 405, errorBody('METHOD_NOT_ALLOWED', 'Method not allowed.'))
        return
      }
      // Count every upgrade attempt before authentication so invalid cookies cannot bypass the limiter.
      const decision = this.deps.limiter.take(
        'upgrade',
        clientIp(req, this.deps.config),
        this.deps.config.limits.upgrade,
      )
      if (!decision.allowed) {
        rejectUpgrade(socket, 429, errorBody('RATE_LIMITED', 'Too many upgrade attempts; retry later.', true))
        return
      }
      if (!originAllowed(req, this.deps.config)) {
        rejectUpgrade(socket, 403, errorBody('CROSS_ORIGIN_REJECTED', 'Cross-origin upgrades are not allowed.'))
        return
      }
      const session = this.deps.auth.pairedDevice(req)
      if (!session) {
        rejectUpgrade(socket, 401, errorBody('AUTH_REQUIRED', SESSION_REQUIRED_MESSAGE))
        return
      }
      const deviceId = session.device.device_id
      const { hostId } = session
      if (!hostId || !this.deps.hub.isHostOnline(hostId)) throw hostOfflineError()
      const id = randomUUID()
      this.deps.capacity.acquire(deviceId, hostId)
      exchange = {
        id,
        hostId,
        deviceId,
        req,
        socket,
        head,
        client: null,
        done: false,
        acked: false,
        timer: null,
        pingTimer: null,
        flowTimer: null,
        sendQueue: Promise.resolve(),
        queuedBytes: 0,
        hostPaused: false,
        clientPausedByHost: false,
        detachSocketListeners: detach,
        abort: new AbortController(),
      }
      const current = exchange
      this.exchanges.set(id, current)
      current.timer = setTimeout(() => this.onTimeout(current), TUNNEL_IDLE_TIMEOUT_MS)
      current.timer.unref()

      const protocols = readProtocols(req.headers['sec-websocket-protocol'])
      const frame: TunnelWsOpenFrame = {
        t: 'ws.open',
        id,
        path: req.url ?? '/',
        headers: stripSessionCookie(toTunnelHeaders(req.headers)),
        ...(this.deps.hub.supportsDirect(hostId) ? { relayDevice: { id: deviceId, name: session.device.name } } : {}),
      }
      if (protocols.length > 0) frame.protocols = protocols
      if (!this.deps.hub.sendHostFrame(hostId, frame)) {
        this.settle(current)
        rejectUpgrade(socket, 503, errorBody('HOST_OFFLINE', HOST_OFFLINE_MESSAGE))
      }
    } catch (error) {
      if (exchange && !exchange.done) this.settle(exchange)
      if (error instanceof ApiError) {
        rejectUpgrade(
          socket,
          error.status,
          errorBody(error.code, error.message, error.retryAfterMs !== undefined ? true : undefined),
        )
      } else {
        this.deps.logger.warn({ event: 'tunnel.ws.upgrade.failed', error })
        socket.destroy()
      }
    }
  }

  onAck(hostId: string, frame: TunnelWsAckFrame): void {
    const exchange = this.exchanges.get(frame.id)
    if (!exchange || exchange.hostId !== hostId) {
      this.deps.logger.debug({ event: 'tunnel.frame.unknown', hostId, type: 'ws.ack', id: frame.id })
      return
    }
    if (exchange.done) return
    if (exchange.acked) {
      this.deps.logger.debug({ event: 'tunnel.ws.ack.duplicate', hostId, id: frame.id })
      if (!frame.ok) {
        this.closeExchange(exchange, 1011, frame.message?.trim() || 'upstream websocket failed')
      }
      return
    }
    exchange.acked = true
    this.touch(exchange)
    if (!frame.ok) {
      const status =
        typeof frame.status === 'number' && Number.isInteger(frame.status) && frame.status >= 400 && frame.status <= 599
          ? frame.status
          : 502
      this.settle(exchange)
      rejectUpgrade(exchange.socket, status, errorBody('TUNNEL_UPGRADE_FAILED', '上游 WebSocket 拒绝连接。'))
      return
    }
    if (typeof frame.protocol === 'string' && frame.protocol.length > 0) {
      this.preferredProtocols.set(exchange.req, frame.protocol)
    }
    try {
      this.wss.handleUpgrade(exchange.req, exchange.socket, exchange.head, (client) => {
        this.onClientOpen(exchange, client)
      })
    } catch (error) {
      this.deps.logger.warn({ event: 'tunnel.ws.accept.failed', hostId, id: exchange.id, error })
      this.settle(exchange)
      try {
        exchange.socket.destroy()
      } catch {
        // The socket is already gone.
      }
    }
  }

  onHostFrame(hostId: string, frame: TunnelWsFrameFrame, payload: Uint8Array): void {
    const exchange = this.exchanges.get(frame.id)
    if (!exchange || exchange.hostId !== hostId) {
      this.deps.logger.debug({ event: 'tunnel.frame.unknown', hostId, type: 'ws.frame', id: frame.id })
      return
    }
    const client = exchange.client
    if (!client || client.readyState !== client.OPEN || exchange.done) return
    if (client.bufferedAmount > CLIENT_SEND_HARD_LIMIT) {
      this.deps.logger.warn({ event: 'tunnel.ws.backpressure', hostId: exchange.hostId, id: exchange.id })
      this.closeExchange(exchange, 1013, 'client send queue full')
      return
    }
    // Do not refresh the idle timeout while the client socket is backpressured/stalled.
    if (!exchange.hostPaused && client.bufferedAmount <= TUNNEL_BACKPRESSURE_HIGH_WATER) {
      this.touch(exchange)
    }
    const assembled = assembleTunnelWsFrame(exchange.pendingMessage, frame, payload)
    if (assembled.status === 'error') {
      this.closeExchange(exchange, assembled.code, assembled.reason)
      return
    }
    exchange.pendingMessage = assembled.pending
    if (assembled.status !== 'message') return
    const data = assembled.data === payload ? Buffer.from(payload) : assembled.data
    if (client.bufferedAmount + data.byteLength > CLIENT_SEND_HARD_LIMIT) {
      this.deps.logger.warn({ event: 'tunnel.ws.backpressure', hostId: exchange.hostId, id: exchange.id })
      this.closeExchange(exchange, 1013, 'client send queue full')
      return
    }
    try {
      client.send(
        data,
        { binary: assembled.binary, compress: data.byteLength >= TUNNEL_WS_COMPRESS_THRESHOLD },
        (error) => {
          if (error) this.closeExchange(exchange, 1011, 'client send failed')
        },
      )
      this.maybePauseHost(exchange, client)
    } catch (error) {
      this.deps.logger.warn({ event: 'tunnel.ws.send.failed', hostId, id: exchange.id, error })
      this.closeExchange(exchange, 1011, 'client send failed')
    }
  }

  onHostClose(hostId: string, frame: TunnelWsCloseFrame): void {
    const exchange = this.exchanges.get(frame.id)
    if (!exchange || exchange.hostId !== hostId || exchange.done) return
    const client = exchange.client
    this.settle(exchange)
    closeEndpoint(client, exchange.socket, closeCode(frame.code ?? 1000, 1000), closeReason(frame.reason))
  }

  /** Host paused reading the browser's messages (its upload buffer is full). */
  onHostPause(hostId: string, id: string): void {
    const exchange = this.exchanges.get(id)
    if (!exchange || exchange.hostId !== hostId || exchange.done) return
    const client = exchange.client
    if (!client || client.readyState !== client.OPEN) return
    this.touch(exchange)
    exchange.clientPausedByHost = true
    client.pause()
  }

  onHostResume(hostId: string, id: string): void {
    const exchange = this.exchanges.get(id)
    if (!exchange || exchange.hostId !== hostId || exchange.done) return
    this.touch(exchange)
    exchange.clientPausedByHost = false
    const client = exchange.client
    if (client && client.readyState === client.OPEN && exchange.queuedBytes === 0) client.resume()
  }

  failHost(hostId: string): void {
    for (const exchange of [...this.exchanges.values()]) {
      if (exchange.hostId !== hostId) continue
      const client = exchange.client
      this.settle(exchange)
      closeEndpoint(client, exchange.socket, 1011, 'tunnel closed')
    }
  }

  shutdown(): void {
    for (const exchange of [...this.exchanges.values()]) {
      const client = exchange.client
      this.settle(exchange)
      closeEndpoint(client, exchange.socket, 1001, 'server shutting down')
    }
    try {
      this.wss.close()
    } catch {
      // The ws server may already be closed.
    }
  }

  private onClientOpen(exchange: WsExchange, client: WebSocket): void {
    if (exchange.done) {
      closeEndpoint(client, exchange.socket, 1001, 'tunnel closed')
      return
    }
    exchange.detachSocketListeners?.()
    exchange.detachSocketListeners = undefined
    exchange.client = client
    this.touch(exchange)
    exchange.pingTimer = setInterval(() => {
      if (exchange.done || client.readyState !== client.OPEN) return
      try {
        client.ping()
      } catch {
        // Socket is already closing.
      }
    }, CLIENT_PING_INTERVAL_MS)
    exchange.pingTimer.unref()
    client.on('message', (data, isBinary) => this.queueClientMessage(exchange, client, bytesOf(data), isBinary))
    client.on('close', (code, reason) => {
      const close = () => this.closeExchange(exchange, code, reason)
      if (code !== 1006 && exchange.queuedBytes) void exchange.sendQueue.then(close)
      else close()
    })
    client.on('error', () => {
      // Tear down post-open socket errors cleanly rather than leaving the exchange open.
      if (!exchange.done) this.closeExchange(exchange, 1011, 'client socket error')
    })
    const onHeartbeat = () => {
      if (!exchange.hostPaused && client.bufferedAmount <= TUNNEL_BACKPRESSURE_HIGH_WATER) this.touch(exchange)
    }
    client.on('ping', onHeartbeat)
    client.on('pong', onHeartbeat)
  }

  private queueClientMessage(exchange: WsExchange, client: WebSocket, data: Buffer, binary: boolean): void {
    if (exchange.done) return
    this.touch(exchange)
    const bytes = Math.max(data.byteLength, MIN_QUEUED_MESSAGE_BYTES)
    if (exchange.queuedBytes + bytes > INBOUND_QUEUE_LIMIT) {
      this.closeExchange(exchange, 1013, 'host send queue full')
      return
    }
    // Pausing TCP does not stop messages that ws already buffered from being emitted.
    if (exchange.queuedBytes === 0) client.pause()
    exchange.queuedBytes += bytes
    exchange.sendQueue = exchange.sendQueue
      .then(async () => {
        if (exchange.done) return
        for (const { payload, fin } of splitTunnelWsPayload(data)) {
          const sent = await this.deps.hub.sendHostFrameAsync(
            exchange.hostId,
            { t: 'ws.frame', id: exchange.id, binary, ...(fin ? {} : { fin: false }) },
            payload,
            exchange.abort.signal,
          )
          if (sent) continue
          this.closeExchange(exchange, 1013, 'host send stalled')
          return
        }
      })
      .finally(() => {
        exchange.queuedBytes -= bytes
        if (!exchange.done && exchange.queuedBytes === 0 && !exchange.clientPausedByHost) client.resume()
      })
  }

  private maybePauseHost(exchange: WsExchange, client: WebSocket): void {
    if (exchange.done) return
    if (client.bufferedAmount > CLIENT_SEND_HARD_LIMIT) {
      this.deps.logger.warn({ event: 'tunnel.ws.backpressure', hostId: exchange.hostId, id: exchange.id })
      this.closeExchange(exchange, 1013, 'client send queue full')
      return
    }
    if (exchange.hostPaused) return
    if (client.bufferedAmount <= TUNNEL_BACKPRESSURE_HIGH_WATER) return
    exchange.hostPaused = true
    this.deps.hub.sendHostFrame(exchange.hostId, { t: 'ws.pause', id: exchange.id })
    if (exchange.flowTimer) return
    exchange.flowTimer = setInterval(() => {
      if (exchange.done || client.readyState !== client.OPEN) {
        this.clearFlowTimer(exchange)
        return
      }
      if (client.bufferedAmount > CLIENT_SEND_HARD_LIMIT) {
        this.deps.logger.warn({ event: 'tunnel.ws.backpressure', hostId: exchange.hostId, id: exchange.id })
        this.closeExchange(exchange, 1013, 'client send queue full')
        return
      }
      if (client.bufferedAmount > TUNNEL_BACKPRESSURE_LOW_WATER) return
      exchange.hostPaused = false
      this.clearFlowTimer(exchange)
      this.touch(exchange)
      this.deps.hub.sendHostFrame(exchange.hostId, { t: 'ws.resume', id: exchange.id })
    }, CLIENT_FLOW_POLL_MS)
    exchange.flowTimer.unref()
  }

  private clearFlowTimer(exchange: WsExchange): void {
    if (!exchange.flowTimer) return
    clearInterval(exchange.flowTimer)
    exchange.flowTimer = null
  }

  private touch(exchange: WsExchange): void {
    if (exchange.done) return
    if (exchange.timer) clearTimeout(exchange.timer)
    exchange.timer = setTimeout(() => this.onTimeout(exchange), TUNNEL_IDLE_TIMEOUT_MS)
    exchange.timer.unref()
  }

  private onTimeout(exchange: WsExchange): void {
    if (exchange.done) return
    this.deps.logger.warn({ event: 'tunnel.ws.timeout', hostId: exchange.hostId, id: exchange.id })
    this.closeExchange(exchange, 1001, 'idle timeout')
  }

  private closeExchange(exchange: WsExchange, code: number, reason: string | Buffer): void {
    if (exchange.done) return
    const safeCode = closeCode(code, 1000)
    const safeReason = closeReason(reason) ?? ''
    this.settle(exchange)
    this.deps.hub.sendHostFrame(exchange.hostId, { t: 'ws.close', id: exchange.id, code: safeCode, reason: safeReason })
    closeEndpoint(exchange.client, exchange.socket, safeCode, safeReason || undefined)
  }

  private settle(exchange: WsExchange): void {
    if (exchange.done) return
    exchange.done = true
    exchange.abort.abort()
    exchange.pendingMessage = undefined
    exchange.hostPaused = false
    exchange.clientPausedByHost = false
    if (exchange.timer) {
      clearTimeout(exchange.timer)
      exchange.timer = null
    }
    if (exchange.pingTimer) {
      clearInterval(exchange.pingTimer)
      exchange.pingTimer = null
    }
    this.clearFlowTimer(exchange)
    this.exchanges.delete(exchange.id)
    this.deps.capacity.release(exchange.deviceId, exchange.hostId)
  }
}
