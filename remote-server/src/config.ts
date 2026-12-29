import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NODE_CAPABILITIES, NODE_VERSION_PATTERN, type NodeCapability } from '../../src/remote/node-api.js'
import type { LogLevel } from './logger.js'

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

export interface RateLimitRule {
  /** Sustained requests per second. */
  ratePerSecond: number
  /** Maximum burst. */
  burst: number
}

export interface Config {
  port: number
  bindHost: string
  dataDir: string
  databasePath: string
  webDir: string
  assetsDir: string
  publicOrigin: string | null
  /** Derived fallback origin from trusted deployment state when PUBLIC_ORIGIN is unset. */
  fallbackOrigin?: string | null
  allowedOrigins: string[]
  trustProxy: boolean
  nodeName: string
  nodeVersion: string
  capabilities: NodeCapability[]
  pairingTicketTtlMs: number
  sessionTtlMs: number
  logLevel: LogLevel
  limits: {
    http: RateLimitRule
    hostRegistration: RateLimitRule
    pairingCreate: RateLimitRule
    pairingClaim: RateLimitRule
    pairingDecision: RateLimitRule
    upgrade: RateLimitRule
  }
}

function readString(env: NodeJS.ProcessEnv, name: string): string | null {
  const raw = env[name]
  if (raw === undefined) return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

function readInt(env: NodeJS.ProcessEnv, name: string, fallback: number, minimum: number, maximum: number): number {
  const raw = readString(env, name)
  if (raw === null) return fallback
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new ConfigError(`${name} must be an integer between ${minimum} and ${maximum}.`)
  }
  return value
}

function readBoolean(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const raw = readString(env, name)
  if (raw === null) return fallback
  if (['1', 'true', 'yes', 'on'].includes(raw.toLowerCase())) return true
  if (['0', 'false', 'no', 'off'].includes(raw.toLowerCase())) return false
  throw new ConfigError(`${name} must be a boolean (1/0, true/false).`)
}

function readLevel(env: NodeJS.ProcessEnv): LogLevel {
  const raw = readString(env, 'LOG_LEVEL')?.toLowerCase() ?? 'info'
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') return raw
  throw new ConfigError('LOG_LEVEL must be one of debug, info, warn, error.')
}

function readOrigin(env: NodeJS.ProcessEnv): string | null {
  const raw = readString(env, 'PUBLIC_ORIGIN')
  if (raw === null) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new ConfigError('PUBLIC_ORIGIN must be an absolute URL such as https://remote.example.com.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ConfigError('PUBLIC_ORIGIN must use http or https.')
  }
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new ConfigError('PUBLIC_ORIGIN must be an origin only (no path, query or fragment).')
  }
  return url.origin
}

function readAllowedOrigins(env: NodeJS.ProcessEnv): string[] {
  const raw = readString(env, 'ALLOWED_ORIGINS')
  if (raw === null) return []
  const origins: string[] = []
  for (const entry of raw.split(',')) {
    const trimmed = entry.trim()
    if (trimmed.length === 0) continue
    let url: URL
    try {
      url = new URL(trimmed)
    } catch {
      throw new ConfigError(`ALLOWED_ORIGINS entry "${trimmed}" is not an absolute URL.`)
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new ConfigError(`ALLOWED_ORIGINS entry "${trimmed}" must use http or https.`)
    }
    origins.push(url.origin)
  }
  return origins
}

const ADVERTISED_CAPABILITIES: readonly NodeCapability[] = ['pairing', 'official-ui']

function readCapabilities(env: NodeJS.ProcessEnv): NodeCapability[] {
  const raw = readString(env, 'CAPABILITIES')
  if (raw === null) return [...ADVERTISED_CAPABILITIES]
  const values: NodeCapability[] = []
  for (const entry of raw.split(',')) {
    const trimmed = entry.trim()
    if (trimmed.length === 0) continue
    // Legacy .env files may still list the retired asset cache; ignore it instead of refusing to boot.
    if (trimmed === 'cache') continue
    if (!(NODE_CAPABILITIES as readonly string[]).includes(trimmed)) {
      throw new ConfigError(`CAPABILITIES entry "${trimmed}" is not one of ${NODE_CAPABILITIES.join(', ')}.`)
    }
    const capability = trimmed as NodeCapability
    if (!values.includes(capability)) values.push(capability)
  }
  if (!values.includes('pairing')) throw new ConfigError('CAPABILITIES must include "pairing".')
  return values
}

function readName(env: NodeJS.ProcessEnv): string {
  const raw = readString(env, 'NODE_NAME') ?? '我的自建服务器'
  if ([...raw].length > 64) throw new ConfigError('NODE_NAME must be at most 64 characters.')
  return raw
}

/** The versioned package owns the shared assets in both the checkout and the image. */
function serverPackage() {
  let directory = dirname(fileURLToPath(import.meta.url))
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = join(directory, 'package.json')
    if (existsSync(candidate)) {
      const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as { version?: unknown }
      if (typeof parsed.version === 'string' && parsed.version.trim()) {
        return { version: parsed.version.trim(), assetsDir: join(directory, 'assets') }
      }
    }
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  throw new ConfigError('Could not locate a package.json with a version field.')
}

function readVersion(env: NodeJS.ProcessEnv, version: string): string {
  const raw = readString(env, 'NODE_VERSION') ?? version
  if (!NODE_VERSION_PATTERN.test(raw)) {
    throw new ConfigError('NODE_VERSION must match ^[0-9A-Za-z][0-9A-Za-z.+_-]{0,31}$.')
  }
  return raw
}

/** Resolve the bundled web assets from this module, not from whatever directory launched the process. */
function defaultWebDir(): string {
  let directory = dirname(fileURLToPath(import.meta.url))
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = join(directory, 'web')
    if (existsSync(join(candidate, 'index.html'))) return candidate
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  return resolve(process.cwd(), 'web')
}

/**
 * Build the runtime configuration from environment variables. Throws
 * `ConfigError` with an actionable message; the process exits non-zero.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const pkg = serverPackage()
  const dataDir = resolve(readString(env, 'DATA_DIR') ?? './data')
  const configuredWebDir = readString(env, 'WEB_DIR')
  const publicOrigin = readOrigin(env)
  const allowedOrigins = readAllowedOrigins(env)
  const pairingTicketTtlMs = readInt(env, 'PAIRING_TICKET_TTL_SECONDS', 300, 30, 300) * 1_000
  return {
    port: readInt(env, 'PORT', 8787, 0, 65_535),
    bindHost: readString(env, 'BIND_HOST') ?? '0.0.0.0',
    dataDir,
    databasePath: resolve(dataDir, 'remote-server.sqlite'),
    webDir: configuredWebDir ? resolve(process.cwd(), configuredWebDir) : defaultWebDir(),
    assetsDir: pkg.assetsDir,
    publicOrigin,
    allowedOrigins,
    trustProxy: readBoolean(env, 'TRUST_PROXY', false),
    nodeName: readName(env),
    nodeVersion: readVersion(env, pkg.version),
    capabilities: readCapabilities(env),
    pairingTicketTtlMs,
    sessionTtlMs: readInt(env, 'SESSION_TTL_DAYS', 30, 1, 365) * 86_400_000,
    logLevel: readLevel(env),
    limits: {
      http: { ratePerSecond: 20, burst: 200 },
      hostRegistration: { ratePerSecond: 0.2, burst: 10 },
      pairingCreate: { ratePerSecond: 0.5, burst: 30 },
      pairingClaim: { ratePerSecond: 0.5, burst: 30 },
      pairingDecision: { ratePerSecond: 1, burst: 60 },
      upgrade: { ratePerSecond: 0.5, burst: 30 },
    },
  }
}
