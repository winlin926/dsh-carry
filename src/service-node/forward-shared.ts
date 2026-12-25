import type { RawData } from 'ws'
import { RELAY_MARK } from '../direct/protocol.js'
import type { TunnelFrame, TunnelHeaders, TunnelRelayDevice } from '../remote/tunnel-protocol.js'
import { upstreamRequestHeaders, loopbackOrigin } from '../upstream-http.js'

/** Bridge from HTTP/WS forwarders back to the active ServiceNode tunnel socket. */
export interface ServiceTunnelIo {
  /** False means the frame could not be queued (for example it exceeded the tunnel header limit). */
  send: (frame: TunnelFrame, payload?: Uint8Array) => boolean
  resolveTarget: (
    headers: TunnelHeaders,
    device?: TunnelRelayDevice,
  ) => { origin: URL; headers: TunnelHeaders } | undefined
  outboundBuffered: () => number
  armDrain: () => void
}

export function resolveForwardTarget(
  options: {
    upstreamOrigin: URL
    upstreamCookie: () => string
    relayTarget?: (device: TunnelRelayDevice) => { port: number; mark: string } | undefined
  },
  headers: TunnelHeaders,
  device?: TunnelRelayDevice,
): { origin: URL; headers: TunnelHeaders } | undefined {
  if (device !== undefined && options.relayTarget) {
    const target = options.relayTarget(device)
    if (!target) return undefined
    const origin = loopbackOrigin(target.port)
    const outgoing = upstreamRequestHeaders({ headers }, { upstreamOrigin: origin, cookie: '' })
    delete outgoing.cookie
    const rawAcceptEncoding = headers['accept-encoding']
    const acceptEncoding = Array.isArray(rawAcceptEncoding) ? rawAcceptEncoding.join(',') : (rawAcceptEncoding ?? '')
    if (/\bgzip\b/i.test(acceptEncoding)) outgoing['accept-encoding'] = 'gzip'
    return { origin, headers: { ...outgoing, [RELAY_MARK]: target.mark } }
  }
  return {
    origin: options.upstreamOrigin,
    headers: upstreamRequestHeaders(
      { headers },
      { upstreamOrigin: options.upstreamOrigin, cookie: options.upstreamCookie() },
    ),
  }
}

export function bytesOf(data: RawData): Uint8Array {
  if (typeof data === 'string') return Buffer.from(data)
  if (Array.isArray(data)) return Buffer.concat(data)
  return data instanceof ArrayBuffer ? new Uint8Array(data) : data
}
