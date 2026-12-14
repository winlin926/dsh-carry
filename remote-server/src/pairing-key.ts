import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { decodeCanonicalBase64Url, toBase64Url } from './identity.js'

/** File that carries the relay's X25519 pairing keypair inside `DATA_DIR`. */
export const PAIRING_KEY_FILE = 'pairing-key.json'

/** Relay-side X25519 keypair used to verify pairing proofs. */
export interface PairingKey {
  /** X25519 private key; never leaves this process. */
  readonly privateKey: KeyObject
  /** Base64URL(SPKI DER) of the X25519 public key. */
  readonly publicKey: string
  /** Absolute path of the persisted key document. */
  readonly file: string
}

const PAIRING_KEY_DAMAGED = '配对密钥文件已损坏'

const pairingKeySchema = z
  .object({
    version: z.literal(1),
    privateKey: z.string(),
    publicKey: z.string(),
  })
  .strict()

interface PairingKeyRecord {
  version: 1
  privateKey: string
  publicKey: string
}

export function pairingKeyPath(dataDir: string): string {
  return join(dataDir, PAIRING_KEY_FILE)
}

function damaged(file: string, reason: string): Error {
  return new Error(`${PAIRING_KEY_DAMAGED}：${file}（${reason}）`)
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function spkiPublicKey(value: string): KeyObject | null {
  const der = decodeCanonicalBase64Url(value)
  if (der === null) return null
  try {
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' })
    return key.asymmetricKeyType === 'x25519' ? key : null
  } catch {
    return null
  }
}

function loadPairingKey(file: string): PairingKey {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    throw damaged(file, `无法读取（${describe(error)}）`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw damaged(file, `JSON 无法解析（${describe(error)}）`)
  }
  const parsed = pairingKeySchema.safeParse(raw)
  if (!parsed.success) throw damaged(file, parsed.error.issues[0]?.message ?? '字段不合法')

  const privateDer = decodeCanonicalBase64Url(parsed.data.privateKey)
  if (privateDer === null) throw damaged(file, 'privateKey 不是规范的 Base64URL')
  let privateKey: KeyObject
  try {
    privateKey = createPrivateKey({ key: privateDer, format: 'der', type: 'pkcs8' })
  } catch (error) {
    throw damaged(file, `privateKey 无法解析（${describe(error)}）`)
  }
  if (privateKey.asymmetricKeyType !== 'x25519') throw damaged(file, 'privateKey 不是 X25519 私钥')

  const publicKey = spkiPublicKey(parsed.data.publicKey)
  if (publicKey === null) throw damaged(file, 'publicKey 不是合法的 X25519 SPKI DER 公钥')
  const derived = toBase64Url(createPublicKey(privateKey).export({ format: 'der', type: 'spki' }))
  if (derived !== parsed.data.publicKey) throw damaged(file, 'publicKey 与 privateKey 不匹配')

  return { privateKey, publicKey: parsed.data.publicKey, file }
}

/**
 * Load the relay pairing keypair from `DATA_DIR`, generating and persisting a
 * fresh X25519 pair when the file does not exist yet. Damage is never repaired
 * silently: a new key would make every previously issued pairing unrecoverable.
 */
export function loadOrCreatePairingKey(dataDir: string): PairingKey {
  const file = pairingKeyPath(dataDir)
  mkdirSync(dataDir, { recursive: true })
  if (existsSync(file)) return loadPairingKey(file)

  const pair = generateKeyPairSync('x25519')
  const record: PairingKeyRecord = {
    version: 1,
    privateKey: toBase64Url(pair.privateKey.export({ format: 'der', type: 'pkcs8' })),
    publicKey: toBase64Url(pair.publicKey.export({ format: 'der', type: 'spki' })),
  }
  const validated = pairingKeySchema.safeParse(record)
  if (!validated.success) {
    throw new Error(`配对密钥无法生成：${validated.error.issues[0]?.message ?? '字段不合法'}`)
  }
  const temporary = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
    writeFileSync(temporary, `${JSON.stringify(validated.data, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameSync(temporary, file)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw new Error(`配对密钥文件写入失败：${file}（${describe(error)}）`)
  }
  return { privateKey: pair.privateKey, publicKey: record.publicKey, file }
}
