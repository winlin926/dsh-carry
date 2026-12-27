import {
  TUNNEL_MAX_REQUESTS_PER_DEVICE,
  TUNNEL_MAX_REQUESTS_PER_HOST,
  type TunnelFrame,
} from '../../../src/remote/tunnel-protocol.js'
import type { AuthService } from '../auth.js'
import type { Config } from '../config.js'
import type { Logger } from '../logger.js'
import type { RateLimiter } from '../rate-limit.js'
import type { TunnelFrameHandler, TunnelHub } from './hub.js'
import { HttpTunnelProxy } from './http-proxy.js'
import { type TunnelCapacity, tooManyTunnelRequestsError } from './shared.js'
import { WsTunnelProxy } from './ws-proxy.js'

export interface TunnelProxyDeps {
  config: Config
  logger: Logger
  auth: AuthService
  limiter: RateLimiter
  hub: TunnelHub
}

/**
 * Reverse proxy for paired devices: HTTP requests and WebSocket upgrades are
 * forwarded over the Host tunnel instead of being served by this node.
 *
 * It is a {@link TunnelFrameHandler}: every Host → node frame for a request or
 * socket this class created is consumed here.
 */
export class TunnelProxy implements TunnelFrameHandler, TunnelCapacity {
  private readonly deviceRequests = new Map<string, number>()
  private readonly hostRequests = new Map<string, number>()
  readonly http: HttpTunnelProxy
  readonly ws: WsTunnelProxy
  private closed = false

  constructor(deps: TunnelProxyDeps) {
    this.http = new HttpTunnelProxy({ logger: deps.logger, hub: deps.hub, capacity: this })
    this.ws = new WsTunnelProxy({ ...deps, capacity: this })
  }

  closeDeviceOnHost(hostId: string, deviceId: string): void {
    this.http.closeDeviceOnHost(hostId, deviceId)
    this.ws.closeDeviceOnHost(hostId, deviceId)
  }

  onFrame(hostId: string, frame: TunnelFrame, payload: Uint8Array): boolean {
    switch (frame.t) {
      case 'http.response':
        this.http.onResponse(hostId, frame)
        return true
      case 'http.chunk':
        this.http.onChunk(hostId, frame.id, payload)
        return true
      case 'http.end':
        this.http.onEnd(hostId, frame.id)
        return true
      case 'http.error':
        this.http.onError(hostId, frame)
        return true
      case 'http.cancel':
        this.http.onCancel(hostId, frame)
        return true
      case 'http.request.pause':
        this.http.onRequestPause(hostId, frame.id)
        return true
      case 'http.request.resume':
        this.http.onRequestResume(hostId, frame.id)
        return true
      case 'ws.ack':
        this.ws.onAck(hostId, frame)
        return true
      case 'ws.frame':
        this.ws.onHostFrame(hostId, frame, payload)
        return true
      case 'ws.close':
        this.ws.onHostClose(hostId, frame)
        return true
      case 'ws.pause':
        this.ws.onHostPause(hostId, frame.id)
        return true
      case 'ws.resume':
        this.ws.onHostResume(hostId, frame.id)
        return true
      default:
        return false
    }
  }

  /** Called by the hub when the Host tunnel goes away: fail everything in flight. */
  onClose(hostId: string): void {
    this.http.failHost(hostId)
    this.ws.failHost(hostId)
  }

  /** Called by the hub when a Host revokes a paired device: close active exchanges for that pair only. */
  onDeviceRevoked(hostId: string, deviceId: string): void {
    this.closeDeviceOnHost(hostId, deviceId)
  }

  shutdown(): void {
    if (this.closed) return
    this.closed = true
    this.http.shutdown()
    this.ws.shutdown()
  }

  acquire(deviceId: string, hostId: string): void {
    const devices = this.deviceRequests.get(deviceId) ?? 0
    const hosts = this.hostRequests.get(hostId) ?? 0
    if (devices >= TUNNEL_MAX_REQUESTS_PER_DEVICE || hosts >= TUNNEL_MAX_REQUESTS_PER_HOST)
      throw tooManyTunnelRequestsError()
    this.deviceRequests.set(deviceId, devices + 1)
    this.hostRequests.set(hostId, hosts + 1)
  }

  release(deviceId: string, hostId: string): void {
    const devices = (this.deviceRequests.get(deviceId) ?? 1) - 1
    if (devices <= 0) this.deviceRequests.delete(deviceId)
    else this.deviceRequests.set(deviceId, devices)
    const hosts = (this.hostRequests.get(hostId) ?? 1) - 1
    if (hosts <= 0) this.hostRequests.delete(hostId)
    else this.hostRequests.set(hostId, hosts)
  }
}
