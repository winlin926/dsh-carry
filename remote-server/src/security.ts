import type { IncomingMessage } from 'node:http'
import type { Config } from './config.js'

/** Best-effort client address; forwarded headers are only trusted with TRUST_PROXY=1. */
export function clientIp(req: IncomingMessage, config: Config): string {
  if (config.trustProxy) {
    const forwarded = lastForwardedFor(req.headers['x-forwarded-for'])
    if (forwarded) {
      const candidate = forwarded
      if (/^[0-9a-fA-F:.]{3,45}$/u.test(candidate)) return candidate
    }
  }
  return req.socket.remoteAddress ?? 'unknown'
}

/** Rightmost X-Forwarded-* entry: the value appended by the trusted proxy nearest to us. */
function lastForwardedValue(value: string | string[] | undefined): string | null {
  if (value === undefined) return null
  const raw = Array.isArray(value) ? value.join(',') : value
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
  return parts.length > 0 ? parts[parts.length - 1]! : null
}

/** Rightmost X-Forwarded-For entry: the address appended by the trusted proxy nearest to us. */
function lastForwardedFor(value: string | string[] | undefined): string | null {
  return lastForwardedValue(value)
}

function firstHeaderValue(value: string | string[] | undefined): string | null {
  if (value === undefined) return null
  const raw = Array.isArray(value) ? value[0] : value
  return raw !== undefined && raw.length > 0 ? raw : null
}

function normalizeHttpOrigin(candidate: string): string | null {
  try {
    const url = new URL(candidate)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.pathname !== '/' || url.search !== '' || url.hash !== '') return null
    return url.origin
  } catch {
    return null
  }
}

function parseValidHost(host: string | null): string | null {
  if (!host) return null
  const trimmed = host.trim()
  if (trimmed.length === 0 || /[\s/@\\]/u.test(trimmed)) return null
  try {
    const url = new URL(`http://${trimmed}`)
    return url.host.length > 0 ? url.host : null
  } catch {
    return null
  }
}

export interface DeploymentOriginResolution {
  origin: string | null
  source: 'public-origin' | 'allowed-origin' | 'persisted-session' | 'none'
  /** Set only when behind a trusted proxy and no reliable origin can be determined from config or persisted state. */
  guidance?: string
}

/**
 * Determine a stable deployment origin without blocking legacy deployments that omit `PUBLIC_ORIGIN`.
 * Explicit `PUBLIC_ORIGIN` always wins; otherwise a single `ALLOWED_ORIGINS` entry or a single persisted
 * session `bound_origin` is reused reliably when behind a trusted proxy.
 */
export function resolveDeploymentOrigin(config: Config, persistedOrigins: string[] = []): DeploymentOriginResolution {
  if (config.publicOrigin) {
    return { origin: config.publicOrigin, source: 'public-origin' }
  }
  if (config.trustProxy) {
    if (config.allowedOrigins.length === 1) {
      return { origin: config.allowedOrigins[0]!, source: 'allowed-origin' }
    }
    const validPersisted = [
      ...new Set(persistedOrigins.map(normalizeHttpOrigin).filter((v): v is string => v !== null)),
    ]
    if (validPersisted.length === 1) {
      return { origin: validPersisted[0]!, source: 'persisted-session' }
    }
    return {
      origin: null,
      source: 'none',
      guidance:
        'PUBLIC_ORIGIN is not set and could not be determined reliably from trusted config or existing sessions. Set PUBLIC_ORIGIN=https://relay.example.com in your deployment configuration.',
    }
  }
  return { origin: null, source: 'none' }
}

/** Canonical origin clients use to reach this node. */
export function canonicalOrigin(req: IncomingMessage, config: Config): string {
  if (config.publicOrigin) return config.publicOrigin
  if (config.fallbackOrigin) return config.fallbackOrigin
  const forwardedProto = config.trustProxy
    ? lastForwardedValue(req.headers['x-forwarded-proto'])?.toLowerCase()
    : undefined
  const proto = forwardedProto === 'https' ? 'https' : 'http'
  const forwardedHost = config.trustProxy ? parseValidHost(lastForwardedValue(req.headers['x-forwarded-host'])) : null
  const host = forwardedHost ?? parseValidHost(firstHeaderValue(req.headers.host)) ?? 'localhost'
  return `${proto}://${host}`
}

function singleHeaderValue(value: string | string[] | undefined): string | null | 'invalid' {
  if (value === undefined) return null
  if (Array.isArray(value)) {
    if (value.length !== 1) return 'invalid'
    return value[0] ?? ''
  }
  return value
}

/**
 * Browser writes and WebSocket upgrades must come from the configured origin (or
 * the request's own origin in development). Empty `Origin:` headers are rejected,
 * and `Sec-Fetch-Site` is enforced when present on browser requests. Non-browser
 * clients (Host plugin, curl, health checks) send neither header and are allowed.
 */
export function originAllowed(req: IncomingMessage, config: Config): boolean {
  const rawOrigin = singleHeaderValue(req.headers.origin)
  if (rawOrigin === 'invalid') return false

  const rawFetchSite = singleHeaderValue(req.headers['sec-fetch-site'])
  if (rawFetchSite === 'invalid') return false
  const fetchSite = rawFetchSite !== null ? rawFetchSite.trim().toLowerCase() : null

  if (rawOrigin !== null) {
    const origin = rawOrigin.trim()
    if (origin.length === 0) return false
    if (config.allowedOrigins.includes(origin)) return true
    if (fetchSite !== null && fetchSite !== 'same-origin' && fetchSite !== 'none') return false
    return origin === canonicalOrigin(req, config)
  }

  if (fetchSite !== null) {
    return fetchSite === 'same-origin' || fetchSite === 'none'
  }
  return true
}

export function isWriteMethod(method: string | undefined): boolean {
  return method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE'
}

export function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = firstHeaderValue(req.headers.cookie)
  const cookies: Record<string, string> = {}
  if (!header) return cookies
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    const name = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (name.length === 0) continue
    try {
      cookies[name] = decodeURIComponent(value)
    } catch {
      cookies[name] = value
    }
  }
  return cookies
}

export interface CookieOptions {
  maxAgeSeconds?: number
  secure: boolean
  httpOnly: boolean
  sameSite: 'Strict' | 'Lax' | 'None'
  path: string
}

export function serializeCookie(name: string, value: string, options: CookieOptions): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${options.path}`]
  if (options.maxAgeSeconds !== undefined) parts.push(`Max-Age=${options.maxAgeSeconds}`)
  if (options.secure) parts.push('Secure')
  if (options.httpOnly) parts.push('HttpOnly')
  parts.push(`SameSite=${options.sameSite}`)
  return parts.join('; ')
}

/** Bearer token from the Authorization header, or null when absent/malformed. */
export function bearerToken(req: IncomingMessage): string | null {
  const header = firstHeaderValue(req.headers.authorization)
  if (!header) return null
  const match = /^Bearer ([A-Za-z0-9_-]{16,8192})$/u.exec(header)
  return match ? match[1]! : null
}
