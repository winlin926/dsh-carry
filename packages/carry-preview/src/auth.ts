import { randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

export const COOKIE_NAME = 'carry'
export const TOKEN_HEADER = 'x-carry-token'

export function createToken(): string {
  return randomBytes(18).toString('base64url')
}

export function isLoopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

export function hostnameOf(req: IncomingMessage): string {
  const host = String(req.headers.host ?? '')
  const at = host.lastIndexOf(':')
  return (at > 0 ? host.slice(0, at) : host).replace(/^\[|\]$/g, '').toLowerCase()
}

/**
 * A request that came in directly from this computer, not through a tunnel.
 *
 * A cloudflared quick tunnel connects from 127.0.0.1 too, so the Host header has to agree before the
 * token can be skipped; otherwise a public tunnel URL would be wide open.
 */
export function isDirect(req: IncomingMessage, localHosts: Set<string>): boolean {
  return isLoopback(req.socket.remoteAddress) && localHosts.has(hostnameOf(req))
}

export function presentedToken(req: IncomingMessage, query?: URLSearchParams): string | undefined {
  const header = req.headers[TOKEN_HEADER]
  if (typeof header === 'string' && header) return header
  const cookie = String(req.headers.cookie ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(COOKIE_NAME + '='))
  if (cookie) return cookie.slice(COOKIE_NAME.length + 1)
  return query?.get('k') ?? undefined
}

export function cookieHeader(token: string, secure: boolean): string {
  return COOKIE_NAME + '=' + token + '; Path=/; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '')
}
