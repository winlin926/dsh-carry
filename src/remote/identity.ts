import { createHash, createPublicKey } from 'node:crypto'

const BASE64URL = /^[A-Za-z0-9_-]+$/u

export interface DerivedSpkiIdentity {
  /** base64url(sha256(SPKI DER)), 43 characters. */
  hostId: string
  /** First 16 digest bytes as lowercase hex, 32 characters. */
  fingerprint: string
  /** Upper-case 4-character hex groups (`A1B2-C3D4-...`). */
  fingerprintGroups: string
}

/** Decode and verify a canonical Base64URL-encoded Ed25519 SPKI DER public key. Returns null on any mismatch. */
export function decodeEd25519SpkiBase64Url(spkiBase64Url: string): Buffer | null {
  if (spkiBase64Url.length === 0 || !BASE64URL.test(spkiBase64Url)) return null
  const der = Buffer.from(spkiBase64Url, 'base64url')
  if (der.toString('base64url') !== spkiBase64Url) return null
  try {
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' })
    if (key.asymmetricKeyType !== 'ed25519') return null
    return key.export({ format: 'der', type: 'spki' }) as Buffer
  } catch {
    return null
  }
}

/** Verify a Base64URL (or standard Base64) Ed25519 SPKI DER public key and return its canonical DER bytes. */
export function verifyEd25519PublicKeyDer(spki: string): Buffer {
  const fromUrl = decodeEd25519SpkiBase64Url(spki)
  if (fromUrl) return fromUrl
  if (/[+/=]/u.test(spki)) {
    const der = Buffer.from(spki, 'base64')
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' })
    if (key.asymmetricKeyType !== 'ed25519') {
      throw new Error('Identity public key must be Ed25519.')
    }
    return key.export({ format: 'der', type: 'spki' }) as Buffer
  }
  throw new Error('Identity public key must be a valid Ed25519 SPKI DER key.')
}

/** First 16 bytes of SHA-256(SPKI DER) as 32 lowercase hex characters. */
export function fingerprintFromSpki(der: Buffer): string {
  return createHash('sha256').update(der).digest().subarray(0, 16).toString('hex')
}

/** Derive hostId, 32-char lowercase hex fingerprint, and grouped uppercase fingerprint from SPKI DER. */
export function deriveIdentityFromSpki(der: Buffer): DerivedSpkiIdentity {
  const digest = createHash('sha256').update(der).digest()
  const fingerprint = digest.subarray(0, 16).toString('hex')
  return {
    hostId: digest.toString('base64url'),
    fingerprint,
    fingerprintGroups: fingerprintGroupsOf(fingerprint),
  }
}

/** Format a 32-char hex fingerprint into eight uppercase 4-character groups (`A1B2-C3D4-...`). */
export function fingerprintGroupsOf(fp: string): string {
  const clean = fp.replace(/[^A-Fa-f0-9]/gu, '').toUpperCase()
  return clean.match(/.{1,4}/gu)?.join('-') ?? clean
}

/** Compact display form showing the leading and trailing two groups (`A1B2-C3D4…E5F6-7890`). */
export function shortFingerprintOf(fp: string): string {
  const groups = fingerprintGroupsOf(fp).split('-')
  return groups.length >= 4 ? `${groups[0]}-${groups[1]}…${groups.at(-2)}-${groups.at(-1)}` : fingerprintGroupsOf(fp)
}
