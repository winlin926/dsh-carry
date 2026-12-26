import { createHash, createPublicKey, timingSafeEqual, verify as verifySignature } from 'node:crypto'
import { decodeEd25519SpkiBase64Url, deriveIdentityFromSpki } from '../../src/remote/identity.js'
import { hostRegistrationTranscript } from '../../src/remote/node-api.js'
import { ApiError } from './errors.js'

/** Version prefix of the desktop<->server pairing transcript; bump only with a format change. */
const PAIRING_TRANSCRIPT_VERSION = 1

/** Canonical unpadded Base64URL alphabet. */
const BASE64URL = /^[A-Za-z0-9_-]+$/u

export function sha256(input: string | Uint8Array): Buffer {
  return createHash('sha256').update(input).digest()
}

export function sha256Hex(input: string | Uint8Array): string {
  return sha256(input).toString('hex')
}

export function toBase64Url(input: Uint8Array): string {
  return Buffer.from(input).toString('base64url')
}

/** True only for canonical (unpadded, right-alphabet, re-encodable) Base64URL. */
export function isCanonicalBase64Url(value: string): boolean {
  if (value.length === 0 || !BASE64URL.test(value)) return false
  return Buffer.from(value, 'base64url').toString('base64url') === value
}

/** Decode canonical Base64URL, enforcing an exact byte length; null on any mismatch. */
export function decodeCanonicalBase64Url(value: string, expectedBytes?: number): Buffer | null {
  if (!isCanonicalBase64Url(value)) return null
  const decoded = Buffer.from(value, 'base64url')
  if (expectedBytes !== undefined && decoded.byteLength !== expectedBytes) return null
  return decoded
}

/** Generate an opaque bearer token (32 random bytes, Base64URL) plus its storage hash. */
export function createToken(bytes = 32): { token: string; hash: string } {
  const token = toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)))
  return { token, hash: hashToken(token) }
}

export function hashToken(token: string): string {
  return sha256Hex(token)
}

/** Constant-time comparison of two opaque strings by their SHA-256 digests. */
export function constantTimeStringEqual(left: string, right: string): boolean {
  return timingSafeEqual(sha256(left), sha256(right))
}

export interface HostIdentity {
  /** Base64URL(SHA-256(SPKI DER)), always 43 characters. */
  hostId: string
  /** First 16 bytes of the same digest, lowercase hex, always 32 characters. */
  fingerprint: string
}

/**
 * Decode and validate a client identity key: Base64URL(SPKI DER) of an Ed25519 or X25519
 * public key. Browser pairing clients generate X25519 SPKI keys via WebCrypto while CLI/test
 * clients may use Ed25519. Returns the DER bytes, or null when the value is not a valid key.
 */
export function decodeIdentityKey(identityKey: string): Buffer | null {
  const der = decodeCanonicalBase64Url(identityKey)
  if (der === null) return null
  try {
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' })
    if (key.asymmetricKeyType !== 'ed25519' && key.asymmetricKeyType !== 'x25519') return null
  } catch {
    return null
  }
  return der
}

/**
 * Derive the node-visible identity of a Host (or Node) from its Ed25519 SPKI DER public key,
 * sharing the exact verification and digest logic in `src/remote/identity.ts`.
 */
export function deriveHostIdentity(identityKey: string): HostIdentity {
  const der = decodeEd25519SpkiBase64Url(identityKey)
  if (der === null) {
    throw ApiError.badRequest(
      'INVALID_IDENTITY_KEY',
      'identityKey must be a Base64URL-encoded Ed25519 SPKI DER public key.',
    )
  }
  const derived = deriveIdentityFromSpki(der)
  return {
    hostId: derived.hostId,
    fingerprint: derived.fingerprint,
  }
}

/** Verify the Host's Ed25519 Proof-of-Possession signature for `POST /v1/hosts`. */
export function verifyHostRegistrationProof(input: {
  deviceId: string
  name: string
  identityKey: string
  clientVersion: string
  proof: string
}): boolean {
  const signature = decodeCanonicalBase64Url(input.proof, 64)
  const der = decodeEd25519SpkiBase64Url(input.identityKey)
  if (signature === null || der === null) return false
  try {
    const publicKey = createPublicKey({ key: der, format: 'der', type: 'spki' })
    const transcript = Buffer.from(hostRegistrationTranscript(input), 'utf8')
    return verifySignature(null, transcript, publicKey, signature)
  } catch {
    return false
  }
}

/**
 * Retained on the v1 wire for existing peers; current pairing confirms the Host
 * fingerprint instead. The code is neither a credential nor persisted.
 */
export function pairingVerificationCode(ticket: string, hostIdentityKey: string, clientIdentityKey: string): string {
  const transcript = new TextEncoder().encode(
    `DSH-REMOTE-PAIR\0v=${PAIRING_TRANSCRIPT_VERSION}\0${ticket}\0${hostIdentityKey}\0${clientIdentityKey}`,
  )
  const digest = sha256(transcript)
  const value = digest.readUInt32BE(0)
  return String(value % 100_000_000).padStart(8, '0')
}

/** Correlation id for a request/connection; never derived from user input. */
export function newRequestId(): string {
  return crypto.randomUUID()
}
