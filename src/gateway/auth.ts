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

// Host has already passed gateway admission. Use the external port, not the tunnel's listener.
function deviceCookieName(req: IncomingMessage, secure: boolean): string {
  const port = /:(\d+)$/.exec(req.headers.host!)?.[1]
  return secure ? `dsh_rc_https_${port ?? 443}` : `dsh_rc_http_${port ?? 80}`
}

export function deviceCookieHeader(
  req: IncomingMessage,
  credential: string,
  secure: boolean,
  ephemeral = false,
  lanScoped = false,
): string | string[] {
  // A paired browser can arrive from a QR scanner or chat. Requests from other origins are checked separately.
  const expiry = credential
    ? `Max-Age=${deviceCookieMaxAge(ephemeral)}`
    : 'Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'
  // A temporary gateway's primary cookie stays Secure even if claimed through HTTP.
  // Only the independent, LAN-only credential can be used over plain local HTTP.
  const name = deviceCookieName(req, secure)
  const flags = `Path=/; HttpOnly; SameSite=Lax${secure || (ephemeral && !lanScoped) ? '; Secure' : ''}`
  const header = `${name}=${credential}; ${flags}; ${expiry}`
  // Retire a browser's old name only after it returns the migrated cookie. A
  // different value can belong to a second gateway on this hostname.
  if (req.headers.cookie?.includes('dsh_rc=') && req.headers.cookie.includes(name)) {
    const legacy = cookie(req, 'dsh_rc')
    if (legacy && cookie(req, name) === legacy) return [header, `dsh_rc=; ${flags}; Max-Age=0`]
  }
  return header
}

export class GatewayAuth {
  constructor(
    private readonly options: Pick<GatewayOptions, 'pairing' | 'direct' | 'relayDevice'> & {
      isLanDirect: (req: IncomingMessage) => boolean
      secure: (req: IncomingMessage) => boolean
    },
  ) {}

  credential(req: IncomingMessage): string | undefined {
    // Older browsers and the single-origin Android transport use the original wire name.
    // An invalid or revoked scoped cookie must never fall through to another credential.
    if (!req.headers.cookie?.includes('dsh_rc_')) return cookie(req, 'dsh_rc')
    return cookie(req, deviceCookieName(req, this.options.secure(req))) ?? cookie(req, 'dsh_rc')
  }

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
    const credential = this.credential(req)
    // Heartbeat checks inside the WebSocket proxy call this without options: a connection admitted on
    // the LAN must stay authorized there, while public/forwarded hosts can never accept a lanHash.
    const scoped = this.options.pairing.authenticateScoped(credential, {
      allowLanScoped: options?.allowLanScoped ?? this.options.isLanDirect(req),
    })
    return scoped
      ? { device: scoped.device, source: 'cookie', credential: credential!, scope: scoped.scope }
      : undefined
  }
}
