import type { IncomingMessage } from 'node:http'
import { DIRECT_MARK, RELAY_MARK } from '../direct/protocol.js'
import { cookie, isLoopback } from '../http.js'
import type { GatewayOptions } from '../gateway.js'
import type { Device } from '../pairing.js'

const COOKIE_MAX_AGE = 2592000
const EPHEMERAL_COOKIE_MAX_AGE = 86400

type DeviceAuthorization =
  | { device: Device; source: 'direct' | 'relay' }
  | { device: Device; source: 'cookie'; credential: string; scope: 'primary' | 'lan' }

export function deviceCookieMaxAge(ephemeral = false): number {
  return ephemeral ? EPHEMERAL_COOKIE_MAX_AGE : COOKIE_MAX_AGE
}

export function deviceCookieHeader(credential: string, secure: boolean, ephemeral = false, lanScoped = false): string {
  // A paired browser can arrive from a QR scanner or chat. Requests from other origins are checked separately.
  const maxAge = deviceCookieMaxAge(ephemeral)
  // A temporary gateway's primary cookie stays Secure even if claimed through HTTP.
  // Only the independent, LAN-only credential can be used over plain local HTTP.
  return `dsh_rc=${credential}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure || (ephemeral && !lanScoped) ? '; Secure' : ''}`
}

export class GatewayAuth {
  constructor(
    private readonly options: Pick<GatewayOptions, 'pairing' | 'direct' | 'relayDevice'> & {
      isLanDirect?: (req: IncomingMessage) => boolean
    },
  ) {}

  private markedDevice(
    req: IncomingMessage,
    header: string,
    resolve?: (mark: string) => string | undefined,
  ): Device | undefined {
    const mark = req.headers[header]
    if (typeof mark !== 'string' || !isLoopback(req.socket.remoteAddress)) return undefined
    const id = resolve?.(mark)
    return id ? this.options.pairing.authenticateDevice(id) : undefined
  }
  directDevice(req: IncomingMessage): Device | undefined {
    return this.markedDevice(req, DIRECT_MARK, this.options.direct?.resolve)
  }
  relayDevice(req: IncomingMessage): Device | undefined {
    return this.markedDevice(req, RELAY_MARK, this.options.relayDevice)
  }

  authenticate(
    req: IncomingMessage,
    checkBothMarks = false,
    options?: { allowLanScoped?: boolean },
  ): DeviceAuthorization | undefined {
    const direct = this.directDevice(req)
    // HTTP records activity for both authenticated loopback marks before picking the device.
    const relay = !direct || checkBothMarks ? this.relayDevice(req) : undefined
    if (direct) return { device: direct, source: 'direct' }
    if (relay) return { device: relay, source: 'relay' }
    const credential = cookie(req)
    // Heartbeat checks inside the WebSocket proxy call this without options: a connection admitted on
    // the LAN must stay authorized there, while public/forwarded hosts can never accept a lanHash.
    const scoped = this.options.pairing.authenticateScoped(credential, {
      allowLanScoped: options?.allowLanScoped ?? this.options.isLanDirect?.(req),
    })
    return scoped
      ? { device: scoped.device, source: 'cookie', credential: credential!, scope: scoped.scope }
      : undefined
  }
}
