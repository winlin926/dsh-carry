import { z } from 'zod'

import { HOST_ID_PATTERN, PUBLIC_KEY_PATTERN } from '../../src/remote/node-api.js'

const identityKeySchema = z
  .string()
  .regex(PUBLIC_KEY_PATTERN, 'Identity key must be a Base64URL-encoded SPKI DER public key.')

/**
 * Persisted `node-identity.json`. The private key never leaves memory: this
 * file only holds the public half, so losing it changes the node fingerprint.
 */
export const nodeIdentitySchema = z
  .object({
    version: z.literal(1),
    algorithm: z.literal('ed25519'),
    publicKey: identityKeySchema,
    createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u),
  })
  .strict()

export const DEVICE_ID_PATTERN =
  /^(?:[0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/iu

const deviceIdSchema = z.string().regex(DEVICE_ID_PATTERN, 'Device ID must be a ULID or UUID.')
/**
 * A Host registers with `deviceId === hostId`, so its device id is either a
 * regular ULID/UUID (older clients) or the 43-character Base64URL Host id.
 * A host-id-shaped value must equal the id derived from `identityKey`; the
 * route enforces that binding once the proof is verified.
 */
const hostDeviceIdSchema = z
  .string()
  .refine(
    (value) => DEVICE_ID_PATTERN.test(value) || HOST_ID_PATTERN.test(value),
    'Device ID must be a ULID, a UUID, or the 43-character Base64URL Host id.',
  )
const deviceNameSchema = z.string().refine((value) => {
  if (value.trim().length === 0) return false
  return [...value].length <= 64
}, 'Device name must be 1-64 characters of visible text.')
const platformSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9._-]*$/u)
const clientVersionSchema = z.string().refine((value) => {
  const length = Buffer.byteLength(value)
  return length >= 1 && length <= 64
}, 'Client version must be 1-64 UTF-8 bytes.')

/**
 * Body of `POST /v1/hosts`. `identityKey` is Base64URL(SPKI DER) of the Host
 * public key — the same encoding as `host-identity.publicKey` in the Host
 * plugin (Ed25519 SPKI DER, 44 bytes / 59 characters). `proof` is checked
 * immediately in the route handler so a legacy plugin omitting it gets a clear
 * upgrade-required error instead of a generic schema error.
 */
export const hostRegistrationSchema = z
  .object({
    deviceId: hostDeviceIdSchema,
    name: deviceNameSchema,
    identityKey: identityKeySchema,
    clientVersion: clientVersionSchema,
    proof: z.string().max(512).optional(),
  })
  .strict()

/**
 * Body of `POST /v1/pairings`. The Host normally supplies the ticket (32 random
 * bytes, base64url); when omitted the node generates one and returns it.
 */
export const createPairingSchema = z
  .object({
    ticket: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/u)
      .optional(),
    expiresAt: z.number().int().positive().safe().optional(),
  })
  .strict()

/** Client descriptor inside `POST /v1/pairings/claim`. */
export const pairingClientSchema = z
  .object({
    deviceId: deviceIdSchema,
    name: deviceNameSchema,
    platform: platformSchema,
    identityKey: identityKeySchema,
  })
  .strict()

export const claimPairingSchema = z
  .object({
    ticket: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
    proof: z.string().max(512),
    client: pairingClientSchema,
  })
  .strict()
