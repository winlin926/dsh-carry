import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  type KeyObject,
  randomBytes,
  sign,
  verify,
} from 'node:crypto'
import { lookup as lookupHost } from 'node:dns/promises'
import { chmodSync, readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { Agent, fetch as undiciFetch } from 'undici'
import { createOutboundProxy } from '../outbound-proxy.js'
import { writeFileAtomicSync } from '../shared/atomic-file.js'

const VAPID_FILE_VERSION = 1
const VAPID_CURVE = 'prime256v1'
const VAPID_DEFAULT_TTL_SECONDS = 12 * 3600
const DEFAULT_VAPID_SUBJECT = 'https://github.com/winlin926/dsh-carry'
const AES128GCM_RECORD_SIZE = 4096
const AES128GCM_HEADER_BYTES = 16 + 4 + 1 + 65 // salt(16) + rs(4) + idlen(1) + asPublic(65) = 86
const AES128GCM_TAG_BYTES = 16
const DEFAULT_SEND_TIMEOUT_MS = 15_000

/** Maximum plaintext payload size accepted for RFC 8291 single-record aes128gcm encryption. */
export const MAX_PUSH_PAYLOAD_BYTES = 3072

export interface PushResolvedAddress {
  address: string
  family: number
}
/** Transport for direct sends. The validated addresses are the only ones the connection may use. */
export type PushFetch = (
  input: string | URL,
  init?: RequestInit,
  pinnedAddresses?: readonly PushResolvedAddress[],
) => Promise<Response>
/** Transport for sends through an explicitly configured outbound proxy. */
export type PushProxyFetch = (input: string | URL, init: RequestInit | undefined, proxyUrl: string) => Promise<Response>
/** Resolve a push endpoint hostname to every address it may connect to. */
export type PushLookup = (hostname: string) => Promise<PushResolvedAddress[]>

export interface VapidKeys {
  /** 65-byte uncompressed P-256 public key encoded as base64url (`applicationServerKey`). */
  publicKey: string
  /** P-256 private key used for ES256 VAPID JWT signing. */
  privateKey: KeyObject
  /** Matching P-256 public key object. */
  publicKeyObject: KeyObject
}

interface StoredVapidKeys {
  version: 1
  publicKey: string
  privateKey: string
  createdAt: string
}

export interface WebPushTarget {
  endpoint: string
  keys: {
    p256dh: string
    auth: string
  }
}

export interface WebPushSendOptions {
  ttl?: number
  urgency?: 'very-low' | 'low' | 'normal' | 'high'
  topic?: string
  timeoutMs?: number
}

export interface WebPushSendResult {
  ok: boolean
  gone: boolean
  status?: number
  error?: string
}

export interface WebPushEngineOptions {
  vapid: VapidKeys
  subject?: string
  fetchImpl?: PushFetch
  /** Overridable DNS resolver; defaults to `node:dns` lookup. */
  lookup?: PushLookup
  /** Resolves the Host's current outbound proxy. When set, proxy sends use the restricted provider allowlist. */
  resolveProxy?: () => Promise<string | undefined>
  /** Optional transport used only when a proxy is active; defaults to a one-shot ProxyAgent. */
  proxyFetchImpl?: PushProxyFetch
}

export interface DeterministicEncryptionParams {
  salt: Uint8Array
  asPrivateKey: Uint8Array
}

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+={0,2}$/
const TOPIC_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
const BLOCKED_HOSTNAMES = new Set(['localhost', 'ip6-localhost', 'ip6-loopback'])
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.lan', '.intranet']

function ipv4Octets(address: string): number[] | undefined {
  if (isIP(address) !== 4) return undefined
  const parts = address.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return undefined
  return parts
}

function isBlockedIpv4(octets: number[]): boolean {
  const [a, b, c] = octets as [number, number, number, number]
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true
  if (a === 192 && b === 168) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  if (a === 198 && b === 51 && c === 100) return true
  if (a === 203 && b === 0 && c === 113) return true
  return a >= 224
}

function ipv6Bytes(address: string): number[] | undefined {
  let text = address.toLowerCase()
  const zone = text.indexOf('%')
  if (zone >= 0) text = text.slice(0, zone)
  if (!text.includes(':')) return undefined
  const lastColon = text.lastIndexOf(':')
  const tail = text.slice(lastColon + 1)
  if (tail.includes('.')) {
    const v4 = ipv4Octets(tail)
    if (!v4) return undefined
    const hi = ((v4[0]! << 8) | v4[1]!).toString(16)
    const lo = ((v4[2]! << 8) | v4[3]!).toString(16)
    text = `${text.slice(0, lastColon + 1)}${hi}:${lo}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return undefined
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = 8 - left.length - right.length
  if (halves.length === 1 ? missing !== 0 : missing < 0) return undefined
  const groups = [...left, ...Array<string>(Math.max(0, missing)).fill('0'), ...right]
  if (groups.length !== 8) return undefined
  const bytes: number[] = []
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return undefined
    const value = Number.parseInt(group, 16)
    bytes.push(value >> 8, value & 0xff)
  }
  return bytes
}

function isBlockedIpv6(bytes: number[]): boolean {
  if (bytes.every((value) => value === 0)) return true
  if (bytes.slice(0, 15).every((value) => value === 0) && bytes[15] === 1) return true
  const embedded = (start: number): number[] => bytes.slice(start, start + 4)
  if (bytes.slice(0, 10).every((value) => value === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return isBlockedIpv4(embedded(12))
  }
  if (bytes.slice(0, 12).every((value) => value === 0)) return isBlockedIpv4(embedded(12))
  if (
    bytes[0] === 0x00 &&
    bytes[1] === 0x64 &&
    bytes[2] === 0xff &&
    bytes[3] === 0x9b &&
    bytes.slice(4, 12).every((value) => value === 0)
  ) {
    return isBlockedIpv4(embedded(12))
  }
  if ((bytes[0]! & 0xfe) === 0xfc) return true
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return true
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0xc0) return true
  if (bytes[0] === 0xff) return true
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return true
  if (bytes[0] === 0x01 && bytes[1] === 0x00 && bytes.slice(2, 8).every((value) => value === 0)) return true
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return isBlockedIpv4(embedded(2))
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) return true
  return false
}

function isBlockedPushAddress(address: string): boolean {
  const v4 = ipv4Octets(address)
  if (v4) return isBlockedIpv4(v4)
  const v6 = ipv6Bytes(address)
  if (v6) return isBlockedIpv6(v6)
  return true
}

function decodeBase64UrlStrict(value: string, label: string): Buffer {
  if (typeof value !== 'string' || !value || !BASE64URL_PATTERN.test(value)) {
    throw new Error(`Invalid base64url encoding for ${label}.`)
  }
  return Buffer.from(value, 'base64url')
}

/** Extract the 65-byte uncompressed P-256 public key (`0x04 || x || y`) from an EC KeyObject. */
export function exportUncompressedP256PublicKey(publicKey: KeyObject): Buffer {
  if (publicKey.asymmetricKeyType !== 'ec' || publicKey.asymmetricKeyDetails?.namedCurve !== VAPID_CURVE) {
    throw new Error('VAPID public key must use P-256 (prime256v1).')
  }
  const jwk = publicKey.export({ format: 'jwk' }) as { kty?: string; crv?: string; x?: string; y?: string }
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.x || !jwk.y) {
    throw new Error('Failed to export P-256 JWK coordinates.')
  }
  const x = Buffer.from(jwk.x, 'base64url')
  const y = Buffer.from(jwk.y, 'base64url')
  if (x.length !== 32 || y.length !== 32) {
    throw new Error('Unexpected P-256 coordinate length.')
  }
  return Buffer.concat([Buffer.from([0x04]), x, y])
}

/** Convert a 65-byte uncompressed P-256 public key (`base64url` or `Uint8Array`) into a `KeyObject`. */
export function importUncompressedP256PublicKey(publicKey: string | Uint8Array): KeyObject {
  const bytes =
    typeof publicKey === 'string' ? decodeBase64UrlStrict(publicKey, 'p256 public key') : Buffer.from(publicKey)
  if (bytes.length !== 65 || bytes[0] !== 0x04) {
    throw new Error('P-256 public key must be a 65-byte uncompressed point starting with 0x04.')
  }
  const x = bytes.subarray(1, 33).toString('base64url')
  const y = bytes.subarray(33, 65).toString('base64url')
  const key = createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x, y },
    format: 'jwk',
  })
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== VAPID_CURVE) {
    throw new Error('Imported key is not a valid P-256 public key.')
  }
  return key
}

/** Validate client `p256dh` (65-byte uncompressed P-256 point) and `auth` (16-byte secret). */
export function validateSubscriptionKeys(
  p256dhBase64Url: string,
  authBase64Url: string,
): {
  uaPublic: Buffer
  authSecret: Buffer
} {
  const uaPublic = decodeBase64UrlStrict(p256dhBase64Url, 'p256dh')
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error('Push subscription p256dh must be a 65-byte uncompressed P-256 public key.')
  }
  // Verify the point is actually on the P-256 curve.
  importUncompressedP256PublicKey(uaPublic)

  const authSecret = decodeBase64UrlStrict(authBase64Url, 'auth')
  if (authSecret.length !== 16) {
    throw new Error('Push subscription auth secret must be 16 bytes.')
  }
  return { uaPublic, authSecret }
}

/**
 * Validate a Web Push subscription endpoint against SSRF and insecure transports.
 * Requires `https:`, rejects embedded credentials, rejects all IP literals (IPv4/IPv6),
 * and rejects localhost/private/single-label hostnames.
 */
export function validatePushEndpoint(endpoint: string): URL {
  if (typeof endpoint !== 'string' || !endpoint.trim()) {
    throw new Error('Push endpoint must be a non-empty HTTPS URL.')
  }
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    throw new Error('Push endpoint is not a valid URL.')
  }
  if (url.protocol !== 'https:') {
    throw new Error('Push endpoint must use https:.')
  }
  if (url.port !== '') {
    throw new Error('Push endpoint must use port 443.')
  }
  if (url.username || url.password) {
    throw new Error('Push endpoint must not include credentials.')
  }
  const rawHost = url.hostname.toLowerCase()
  const host = rawHost.replace(/\.$/, '')
  const unbracketed = host.replace(/^\[|\]$/g, '')
  if (!unbracketed || /[\s\u0000-\u001f]/.test(unbracketed)) {
    throw new Error('Push endpoint has an invalid hostname.')
  }
  if (isIP(unbracketed) !== 0) {
    throw new Error('Push endpoint must use a public hostname, not an IP address.')
  }
  if (BLOCKED_HOSTNAMES.has(unbracketed)) {
    throw new Error('Push endpoint hostname is not allowed.')
  }
  if (BLOCKED_SUFFIXES.some((suffix) => unbracketed.endsWith(suffix))) {
    throw new Error('Push endpoint hostname is not allowed.')
  }
  if (!unbracketed.includes('.')) {
    throw new Error('Push endpoint must use a fully qualified public hostname.')
  }
  return url
}

const PROXY_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
])
const PROXY_PUSH_SUFFIXES = ['.push.apple.com', '.notify.windows.com']

/**
 * A forward proxy resolves the endpoint hostname itself, so it cannot be pinned to the locally
 * validated addresses. Through a proxy only well-known browser push providers are allowed.
 */
export function isProxyAllowedPushHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (!host || host.startsWith('.') || isIP(host.replace(/^\[|\]$/g, '')) !== 0) return false
  return (
    PROXY_PUSH_HOSTS.has(host) ||
    PROXY_PUSH_SUFFIXES.some((suffix) => host.length > suffix.length && host.endsWith(suffix))
  )
}

/**
 * Build a dns.lookup-compatible resolver that can only return the addresses validated by the
 * engine. Passing this to the connection agent pins the socket while the URL hostname still
 * supplies the HTTP Host header and TLS SNI/certificate verification.
 */
export function createPinnedLookup(addresses: readonly PushResolvedAddress[]) {
  let cursor = 0
  return (
    _hostname: string,
    options: { family?: number | string; all?: boolean } | number | undefined,
    callback: (...args: unknown[]) => void,
  ): void => {
    const opts = typeof options === 'number' ? { family: options } : (options ?? {})
    const requested =
      typeof opts.family === 'number'
        ? opts.family
        : typeof opts.family === 'string' && /^\d+$/.test(opts.family)
          ? Number(opts.family)
          : undefined
    const eligible = requested === undefined ? addresses : addresses.filter((entry) => entry.family === requested)
    const candidates = eligible.length > 0 ? eligible : addresses
    if (candidates.length === 0) {
      callback(Object.assign(new Error('No pinned push address is available.'), { code: 'ENOTFOUND' }))
      return
    }
    if (opts.all) {
      const rotated = candidates.map((_, index) => candidates[(cursor + index) % candidates.length]!)
      cursor = (cursor + 1) % candidates.length
      callback(
        null,
        rotated.map((entry) => ({ address: entry.address, family: entry.family })),
      )
      return
    }
    const chosen = candidates[cursor % candidates.length]!
    cursor = (cursor + 1) % candidates.length
    callback(null, chosen.address, chosen.family)
  }
}

async function readBoundedBodyText(response: Response, limit = 4096): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Buffer[] = []
  let total = 0
  try {
    while (total < limit) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      const take = Math.min(value.byteLength, limit - total)
      chunks.push(Buffer.from(value.subarray(0, take)))
      total += take
      if (take < value.byteLength) {
        await reader.cancel().catch(() => undefined)
        break
      }
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      /* already released */
    }
  }
  return Buffer.concat(chunks, total).toString('utf8')
}

async function fetchPinnedDirect(
  input: string | URL,
  init: RequestInit | undefined,
  addresses: readonly PushResolvedAddress[] | undefined,
): Promise<Response> {
  if (!addresses?.length) throw new Error('Push endpoint has no validated address to connect to.')
  const agent = new Agent({
    connect: {
      lookup: createPinnedLookup(addresses) as unknown as import('node:net').LookupFunction,
    },
  })
  try {
    const response = (await undiciFetch(input, {
      ...init,
      dispatcher: agent,
    } as unknown as import('undici').RequestInit)) as unknown as Response
    const status = response.status
    const noBodyNeeded = (status >= 200 && status < 300) || status === 404 || status === 410
    const nullBody = status === 204 || status === 205 || status === 304
    const body = noBodyNeeded ? null : nullBody ? null : await readBoundedBodyText(response)
    if (noBodyNeeded) await response.body?.cancel().catch(() => undefined)
    return new Response(body, {
      status,
      statusText: response.statusText,
      headers: response.headers as unknown as HeadersInit,
    })
  } finally {
    await agent.close().catch(() => undefined)
  }
}

function parseStoredVapidKeys(file: string, raw: string): VapidKeys {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`Invalid VAPID key file (malformed JSON): ${file}`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid VAPID key file (expected object): ${file}`)
  }
  const record = parsed as Record<string, unknown>
  if (
    record.version !== VAPID_FILE_VERSION ||
    typeof record.publicKey !== 'string' ||
    typeof record.privateKey !== 'string'
  ) {
    throw new Error(`Invalid VAPID key file (missing required fields): ${file}`)
  }
  let privateKey: KeyObject
  let publicKeyObject: KeyObject
  let derivedPublicKey: string
  try {
    privateKey = createPrivateKey({
      key: decodeBase64UrlStrict(record.privateKey, 'vapid privateKey'),
      format: 'der',
      type: 'pkcs8',
    })
    if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails?.namedCurve !== VAPID_CURVE) {
      throw new Error('Unsupported curve')
    }
    publicKeyObject = createPublicKey(privateKey)
    derivedPublicKey = exportUncompressedP256PublicKey(publicKeyObject).toString('base64url')
  } catch {
    throw new Error(`Invalid VAPID key file (corrupt P-256 key material): ${file}`)
  }
  if (derivedPublicKey !== record.publicKey) {
    throw new Error(`Invalid VAPID key file (public key mismatch): ${file}`)
  }
  return { publicKey: derivedPublicKey, privateKey, publicKeyObject }
}

/**
 * Load persistent P-256 VAPID keys from `file`, or generate and atomically save
 * a new keypair (`0o600`) if the file does not yet exist.
 */
export function loadOrCreateVapidKeys(file: string): VapidKeys {
  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
      throw new Error(`Failed to read VAPID key file: ${file}`)
    }
    const { publicKey: publicKeyObject, privateKey } = generateKeyPairSync('ec', { namedCurve: VAPID_CURVE })
    const publicKey = exportUncompressedP256PublicKey(publicKeyObject).toString('base64url')
    const privateKeyDer = privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer
    const stored: StoredVapidKeys = {
      version: VAPID_FILE_VERSION,
      publicKey,
      privateKey: privateKeyDer.toString('base64url'),
      createdAt: new Date().toISOString(),
    }
    writeFileAtomicSync(file, `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 })
    return { publicKey, privateKey, publicKeyObject }
  }
  try {
    chmodSync(file, 0o600)
  } catch {
    /* ignore chmod failures on unsupported filesystems */
  }
  return parseStoredVapidKeys(file, raw)
}

/**
 * Build an RFC 8292 `Authorization` header (`vapid t=<jwt>, k=<publicKey>`) signed with ES256.
 */
export function createVapidAuthHeader(
  endpoint: string,
  subject: string,
  vapid: VapidKeys,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const url = validatePushEndpoint(endpoint)
  const header = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' }), 'utf8').toString('base64url')
  const payload = Buffer.from(
    JSON.stringify({
      aud: url.origin,
      exp: nowSec + VAPID_DEFAULT_TTL_SECONDS,
      sub: subject,
    }),
    'utf8',
  ).toString('base64url')
  const signingInput = `${header}.${payload}`
  const signature = sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: vapid.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')
  return `vapid t=${signingInput}.${signature}, k=${vapid.publicKey}`
}

/** Verify an RFC 8292 VAPID ES256 JWT against a 65-byte uncompressed P-256 public key. */
export function verifyVapidJwt(
  jwt: string,
  publicKeyBase64Url: string,
): {
  header: Record<string, unknown>
  payload: Record<string, unknown>
} {
  const parts = jwt.split('.')
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('Malformed JWT.')
  }
  const [headerB64, payloadB64, sigB64] = parts
  const key = importUncompressedP256PublicKey(publicKeyBase64Url)
  const valid = verify(
    'sha256',
    Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
    { key, dsaEncoding: 'ieee-p1363' },
    decodeBase64UrlStrict(sigB64, 'jwt signature'),
  )
  if (!valid) {
    throw new Error('Invalid VAPID JWT signature.')
  }
  return {
    header: JSON.parse(decodeBase64UrlStrict(headerB64, 'jwt header').toString('utf8')) as Record<string, unknown>,
    payload: JSON.parse(decodeBase64UrlStrict(payloadB64, 'jwt payload').toString('utf8')) as Record<string, unknown>,
  }
}

/**
 * Encrypt a Web Push payload according to RFC 8291 + RFC 8188 (`Content-Encoding: aes128gcm`).
 */
export function encryptWebPushPayload(
  payload: string | Uint8Array,
  p256dhBase64Url: string,
  authBase64Url: string,
  deterministic?: DeterministicEncryptionParams,
): Buffer {
  const payloadBytes = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload)
  if (payloadBytes.length > MAX_PUSH_PAYLOAD_BYTES) {
    throw new Error(`Push payload exceeds maximum size of ${MAX_PUSH_PAYLOAD_BYTES} bytes.`)
  }
  const { uaPublic, authSecret } = validateSubscriptionKeys(p256dhBase64Url, authBase64Url)

  const salt = deterministic ? Buffer.from(deterministic.salt) : randomBytes(16)
  if (salt.length !== 16) {
    throw new Error('RFC 8291 salt must be 16 bytes.')
  }

  const asEcdh = createECDH(VAPID_CURVE)
  if (deterministic) {
    asEcdh.setPrivateKey(Buffer.from(deterministic.asPrivateKey))
  } else {
    asEcdh.generateKeys()
  }
  const asPublic = asEcdh.getPublicKey(undefined, 'uncompressed')
  if (asPublic.length !== 65 || asPublic[0] !== 0x04) {
    throw new Error('Unexpected ephemeral P-256 public key format.')
  }

  const ecdhSecret = asEcdh.computeSecret(uaPublic)
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'ascii'), uaPublic, asPublic])
  const ikm = Buffer.from(hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'ascii'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'ascii'), 12))

  // RFC 8188 Section 2: final record uses delimiter octet 0x02 (with zero padding bytes).
  const paddedPlaintext = Buffer.concat([payloadBytes, Buffer.from([0x02])])
  const cipher = createCipheriv('aes-128-gcm', cek, nonce)
  const ciphertext = Buffer.concat([cipher.update(paddedPlaintext), cipher.final()])
  const authTag = cipher.getAuthTag()

  const header = Buffer.allocUnsafe(AES128GCM_HEADER_BYTES)
  salt.copy(header, 0)
  header.writeUInt32BE(AES128GCM_RECORD_SIZE, 16)
  header[20] = asPublic.length
  asPublic.copy(header, 21)

  return Buffer.concat([header, ciphertext, authTag])
}

/**
 * Decrypt a single-record RFC 8291 / RFC 8188 `aes128gcm` payload using the recipient's
 * P-256 private key (raw 32-byte scalar) and 16-byte `auth` secret.
 */
export function decryptWebPushPayload(encrypted: Uint8Array, uaPrivateKey: Uint8Array, authBase64Url: string): Buffer {
  const input = Buffer.from(encrypted)
  if (input.length < AES128GCM_HEADER_BYTES + 1 + AES128GCM_TAG_BYTES) {
    throw new Error('Encrypted Web Push payload is too short.')
  }
  const authSecret = decodeBase64UrlStrict(authBase64Url, 'auth')
  if (authSecret.length !== 16) {
    throw new Error('Push subscription auth secret must be 16 bytes.')
  }

  const salt = input.subarray(0, 16)
  const recordSize = input.readUInt32BE(16)
  if (recordSize < 18) {
    throw new Error('Invalid aes128gcm record size.')
  }
  const idLen = input[20]!
  if (idLen !== 65) {
    throw new Error(`Expected 65-byte uncompressed P-256 keyid, got ${idLen}.`)
  }
  const asPublic = input.subarray(21, 21 + idLen)
  const body = input.subarray(21 + idLen)
  if (body.length < 1 + AES128GCM_TAG_BYTES) {
    throw new Error('Encrypted Web Push ciphertext record is truncated.')
  }
  const ciphertext = body.subarray(0, body.length - AES128GCM_TAG_BYTES)
  const authTag = body.subarray(body.length - AES128GCM_TAG_BYTES)

  const uaEcdh = createECDH(VAPID_CURVE)
  uaEcdh.setPrivateKey(Buffer.from(uaPrivateKey))
  const uaPublic = uaEcdh.getPublicKey(undefined, 'uncompressed')
  const ecdhSecret = uaEcdh.computeSecret(asPublic)

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'ascii'), uaPublic, asPublic])
  const ikm = Buffer.from(hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'ascii'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'ascii'), 12))

  const decipher = createDecipheriv('aes-128-gcm', cek, nonce)
  decipher.setAuthTag(authTag)
  const padded = Buffer.concat([decipher.update(ciphertext), decipher.final()])

  // Strip trailing 0x00 padding octets and verify the RFC 8188 final-record delimiter 0x02.
  let end = padded.length - 1
  while (end >= 0 && padded[end] === 0x00) {
    end -= 1
  }
  if (end < 0 || padded[end] !== 0x02) {
    throw new Error('Invalid RFC 8188 padding delimiter in decrypted Web Push record.')
  }
  return padded.subarray(0, end)
}

/**
 * Proxy-aware Web Push delivery engine using pure `node:crypto` VAPID + `aes128gcm`.
 */
export class WebPushEngine {
  readonly vapid: VapidKeys
  private readonly subject: string
  private readonly fetchImpl: PushFetch
  private readonly proxyFetchImpl?: PushProxyFetch
  private readonly resolveProxy?: () => Promise<string | undefined>
  private readonly lookup: PushLookup

  constructor(options: WebPushEngineOptions) {
    this.vapid = options.vapid
    this.subject = options.subject ?? DEFAULT_VAPID_SUBJECT
    this.fetchImpl = options.fetchImpl ?? ((input, init, pinned) => fetchPinnedDirect(input, init, pinned))
    this.proxyFetchImpl = options.proxyFetchImpl
    this.resolveProxy = options.resolveProxy
    this.lookup = options.lookup ?? ((hostname) => lookupHost(hostname, { all: true }))
  }

  async send(target: WebPushTarget, payload: unknown, options: WebPushSendOptions = {}): Promise<WebPushSendResult> {
    let endpointUrl: URL
    let pinnedAddresses: PushResolvedAddress[] | undefined
    let proxyUrl: string | undefined
    let encrypted: Buffer
    let authorization: string
    try {
      endpointUrl = validatePushEndpoint(target.endpoint)
      proxyUrl = await this.resolveProxy?.()
      if (proxyUrl) {
        if (!isProxyAllowedPushHost(endpointUrl.hostname)) {
          throw new Error('Push endpoint hostname is not allowed through the configured outbound proxy.')
        }
      } else {
        pinnedAddresses = await this.assertPublicHost(endpointUrl)
      }
      const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload)
      encrypted = encryptWebPushPayload(serialized, target.keys.p256dh, target.keys.auth)
      authorization = createVapidAuthHeader(endpointUrl.href, this.subject, this.vapid)
    } catch (error) {
      return {
        ok: false,
        gone: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }

    const ttl = Math.max(0, Math.floor(options.ttl ?? 3600))
    const headers: Record<string, string> = {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(encrypted.length),
      TTL: String(ttl),
      Urgency: options.urgency ?? 'high',
    }
    if (options.topic && TOPIC_PATTERN.test(options.topic)) {
      headers.Topic = options.topic
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_SEND_TIMEOUT_MS
    const requestInit: RequestInit = {
      method: 'POST',
      headers,
      body: Uint8Array.from(encrypted),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    }
    try {
      let response: Response
      if (proxyUrl) {
        if (this.proxyFetchImpl) {
          response = await this.proxyFetchImpl(endpointUrl.href, requestInit, proxyUrl)
        } else {
          const client = createOutboundProxy(proxyUrl)
          try {
            response = await client.fetch(endpointUrl.href, requestInit)
          } finally {
            await client.close().catch(() => undefined)
          }
        }
      } else {
        // The validated addresses are passed to the direct transport and pinned in the socket
        // lookup; URL hostname remains intact for HTTP Host and TLS SNI/certificate verification.
        response = await this.fetchImpl(endpointUrl.href, requestInit, pinnedAddresses)
      }
      if (response.status >= 200 && response.status < 300) {
        return { ok: true, gone: false, status: response.status }
      }
      if (response.status === 404 || response.status === 410) {
        return { ok: false, gone: true, status: response.status }
      }
      let detail = ''
      try {
        detail = (await response.text()).trim().slice(0, 200)
      } catch {
        /* ignore body read errors */
      }
      return {
        ok: false,
        gone: false,
        status: response.status,
        error: detail || `Push gateway responded with HTTP ${response.status}.`,
      }
    } catch (error) {
      return {
        ok: false,
        gone: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  private async assertPublicHost(url: URL): Promise<PushResolvedAddress[]> {
    const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
    let addresses: PushResolvedAddress[]
    try {
      addresses = await this.lookup(host)
    } catch {
      throw new Error('Push endpoint hostname could not be resolved.')
    }
    if (!addresses.length) throw new Error('Push endpoint hostname did not resolve to any address.')
    for (const entry of addresses) {
      if (typeof entry.address !== 'string' || isBlockedPushAddress(entry.address)) {
        throw new Error('Push endpoint resolves to a non-public address.')
      }
    }
    return addresses.map((entry) => ({ address: entry.address, family: entry.family }))
  }
}
