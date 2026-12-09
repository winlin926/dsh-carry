import type { Config } from './config.js'
import { createToken, hashToken } from './identity.js'
import type { DeviceRow, DeviceSessionRow, Repositories } from './repositories.js'
import { serializeCookie } from './security.js'

/** Slide session expiry forward once remaining lifetime drops below 20 days. */
export const SESSION_RENEWAL_THRESHOLD_MS = 20 * 86_400_000

export function formatSessionCookie(token: string, expiresAt: number, now = Date.now()): string {
  return serializeCookie('dsh_session', token, {
    maxAgeSeconds: Math.max(1, Math.floor((expiresAt - now) / 1_000)),
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
  })
}

export interface SessionContext {
  session: DeviceSessionRow
  device: DeviceRow
  /** Present when sliding renewal extended the session and the response should emit `Set-Cookie`. */
  refreshedCookie?: string
}

export interface IssuedSession {
  token: string
  expiresAt: number
}

/**
 * Browser sessions. The plaintext token lives only in the caller's cookie; the
 * database stores a SHA-256 hash plus the HTTPS origin it was issued for.
 */
export class SessionService {
  constructor(
    private readonly repos: Repositories,
    private readonly config: Config,
  ) {}

  issue(deviceId: string, boundOrigin: string, hostId: string, now = Date.now()): IssuedSession {
    const { token, hash } = createToken(32)
    const expiresAt = now + this.config.sessionTtlMs
    this.repos.insertSession({ credentialHash: hash, deviceId, boundOrigin, hostId, now, expiresAt })
    this.repos.touchSession(hash, now)
    return { token, expiresAt }
  }

  /** Resolve a session token for a request originating from `boundOrigin`. */
  resolve(token: string | null, boundOrigin: string, now = Date.now()): SessionContext | null {
    if (!token) return null
    const hash = hashToken(token)
    const session = this.repos.findSession(hash)
    if (!session) return null
    if (session.expires_at <= now) {
      this.repos.deleteSession(hash)
      return null
    }
    if (session.bound_origin !== boundOrigin) return null
    const device = this.repos.findDevice(session.device_id)
    if (!device) return null

    let refreshedCookie: string | undefined
    let resolvedSession = session
    if (session.expires_at - now < SESSION_RENEWAL_THRESHOLD_MS) {
      const extended = now + this.config.sessionTtlMs
      if (extended > session.expires_at) {
        this.repos.extendSession(hash, extended, now)
        resolvedSession = { ...session, expires_at: extended, last_seen_at: now }
        refreshedCookie = formatSessionCookie(token, extended, now)
      } else {
        this.repos.touchSession(hash, now)
      }
    } else {
      this.repos.touchSession(hash, now)
    }
    this.repos.touchDevice(device.device_id, now)
    return refreshedCookie
      ? { session: resolvedSession, device, refreshedCookie }
      : { session: resolvedSession, device }
  }

  /** Remove a single session (logout/revocation of one browser credential). */
  revokeToken(token: string): void {
    this.repos.deleteSession(hashToken(token))
  }

  revokeHostDevice(hostId: string, deviceId: string): void {
    this.repos.deleteSessionsForHostDevice(hostId, deviceId)
  }

  selectHost(credentialHash: string, hostId: string): void {
    this.repos.updateSessionHost(credentialHash, hostId)
  }
}
