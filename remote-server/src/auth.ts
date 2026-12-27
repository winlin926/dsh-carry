import type { ServerResponse } from 'node:http'
import type { Config } from './config.js'
import { ApiError } from './errors.js'
import { hashToken } from './identity.js'
import type { HostRow, Repositories } from './repositories.js'
import { bearerToken, canonicalOrigin, parseCookies } from './security.js'
import type { SessionContext, SessionService } from './sessions.js'

/**
 * Request authentication. Host CLI calls carry a bearer credential; browsers
 * carry the `dsh_session` cookie, which is bound to the canonical HTTPS origin.
 */
export class AuthService {
  constructor(
    private readonly repos: Repositories,
    private readonly config: Config,
    readonly sessions: SessionService,
  ) {}

  authenticateHostRequest(req: Parameters<typeof bearerToken>[0]): HostRow {
    const token = bearerToken(req)
    if (!token) throw ApiError.unauthorized('AUTH_REQUIRED', 'A Host credential is required.')
    const host = this.repos.findHostByCredentialHash(hashToken(token))
    if (!host) throw ApiError.unauthorized('AUTH_INVALID', 'The Host credential is not valid.')
    this.repos.touchHost(host.host_id, Date.now())
    return host
  }

  sessionFromRequest(req: Parameters<typeof bearerToken>[0], res?: ServerResponse): SessionContext | null {
    const cookies = parseCookies(req)
    // Only slide session expiry when an HTTP response is available to emit the renewed Set-Cookie.
    const allowRenew = Boolean(res && !res.headersSent)
    const context = this.sessions.resolve(
      cookies['dsh_session'] ?? null,
      canonicalOrigin(req, this.config),
      Date.now(),
      {
        allowRenew,
      },
    )
    if (context?.refreshedCookie && res) {
      res.setHeader('set-cookie', context.refreshedCookie)
    }
    return context
  }

  pairedDevice(req: Parameters<typeof bearerToken>[0], res?: ServerResponse) {
    const context = this.sessionFromRequest(req, res)
    if (!context) return null
    const { device, session } = context
    const hosts = this.repos.listRelationshipsForDevice(device.device_id)
    if (!hosts.length) return null
    let hostId = hosts.find((row) => row.host_id === session.bound_host_id)?.host_id
    if (!hostId && hosts.length === 1 && (res || !session.bound_host_id)) {
      hostId = hosts[0]!.host_id
      if (res) this.repos.updateSessionHost(session.credential_hash, hostId)
    }
    return { device, hostId }
  }

  requireSession(req: Parameters<typeof bearerToken>[0], res?: ServerResponse): SessionContext {
    const context = this.sessionFromRequest(req, res)
    if (!context) throw ApiError.unauthorized('AUTH_REQUIRED', 'A device session cookie is required.')
    return context
  }
}
