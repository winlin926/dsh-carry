import { sign, type KeyObject } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { createOutboundProxy } from '../outbound-proxy.js'
import { NODE_API, hostRegistrationTranscript, type HostRegistration } from '../remote/node-api.js'
import { writeFileAtomic } from '../shared/atomic-file.js'

/** The durable per-node credential file inside the plugin storage directory. */
export const SERVICE_NODES_FILE = 'service-nodes.json'
/** Durable per-node queued device revocations (`pair.revoked`) inside the plugin storage directory. */
export const SERVICE_NODE_REVOCATIONS_FILE = 'service-node-revocations.json'
const SERVICE_NODES_VERSION = 1
const SERVICE_NODE_REVOCATIONS_VERSION = 1
/** Fallback name when neither hostAlias nor OS hostname is available. */
const REGISTER_NAME = 'DeepSeek Harness'
const REGISTER_TIMEOUT_MS = 20_000

export type ResolveOutboundProxy = () => Promise<string | undefined>

async function proxyFetch(
  input: string | URL,
  init: RequestInit,
  resolveProxy?: ResolveOutboundProxy,
): Promise<Response> {
  const address = await resolveProxy?.()
  if (!address) return fetch(input, init)
  const proxy = createOutboundProxy(address)
  try {
    const response = await proxy.fetch(input, init)
    // The proxy is closed as soon as this returns, so the body must be drained while it is alive.
    const body = await response.arrayBuffer()
    const nullBody =
      response.status === 101 || response.status === 204 || response.status === 205 || response.status === 304
    return new Response(nullBody ? null : body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  } finally {
    await proxy.close().catch(() => undefined)
  }
}

export interface StoredNode {
  credential: string
  hostId: string
  registeredAt: number
  lastConnectedAt: number | null
}

/** Which Host identity a saved credential must belong to before it may delete that registration. */
export interface ServiceNodeIdentity {
  hostId: string
}

export class ServiceNodeError extends Error {
  constructor(
    message: string,
    readonly english?: string,
  ) {
    super(message)
  }
}

function storedNodeOf(value: unknown): StoredNode | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  // An entry that cannot be used is ignored, never allowed to abort the whole credentials file.
  if (typeof row.credential !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(row.credential)) return null
  if (typeof row.hostId !== 'string' || !row.hostId) return null
  if (typeof row.registeredAt !== 'number' || !Number.isFinite(row.registeredAt)) return null
  const lastConnectedAt =
    row.lastConnectedAt === null || row.lastConnectedAt === undefined
      ? null
      : typeof row.lastConnectedAt === 'number' && Number.isFinite(row.lastConnectedAt)
        ? row.lastConnectedAt
        : undefined
  if (lastConnectedAt === undefined) return null
  return { credential: row.credential, hostId: row.hostId, registeredAt: row.registeredAt, lastConnectedAt }
}

/** Credentials are opaque tokens: printable, unbroken, and short enough for an HTTP header. */
function validCredential(value: string): string {
  if (!/^[\x21-\x7e]{1,512}$/.test(value)) throw new ServiceNodeError('节点返回的凭据格式不正确。')
  return value
}

export async function readNodes(file: string): Promise<Record<string, StoredNode>> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw new ServiceNodeError(`服务节点凭据文件无法读取：${file}。`)
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new ServiceNodeError(`服务节点凭据文件已损坏，请修复或恢复该文件：${file}。`)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ServiceNodeError(`服务节点凭据文件已损坏，请修复或恢复该文件：${file}。`)
  }
  const row = value as Record<string, unknown>
  if (row.version !== SERVICE_NODES_VERSION) {
    throw new ServiceNodeError(`服务节点凭据文件版本不受支持，未改写该文件：${file}。`)
  }
  if (!row.nodes || typeof row.nodes !== 'object' || Array.isArray(row.nodes)) {
    throw new ServiceNodeError(`服务节点凭据文件已损坏，请修复或恢复该文件：${file}。`)
  }
  const nodes: Record<string, StoredNode> = {}
  for (const [origin, record] of Object.entries(row.nodes as Record<string, unknown>)) {
    const node = storedNodeOf(record)
    if (node) nodes[origin] = node
  }
  return nodes
}

export async function writeNodes(file: string, nodes: Record<string, StoredNode>): Promise<void> {
  await writeFileAtomic(file, JSON.stringify({ version: SERVICE_NODES_VERSION, nodes }), { mode: 0o600 })
}

interface StoredRevocationEntry {
  hostId: string
  devices: string[]
}

const revocationFileQueues = new Map<string, Promise<void>>()

async function readRevocationMap(file: string): Promise<Record<string, StoredRevocationEntry>> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code === 'ENOENT') return {}
    return {}
  }
  try {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const row = parsed as Record<string, unknown>
    if (row.version !== SERVICE_NODE_REVOCATIONS_VERSION) return {}
    if (!row.revocations || typeof row.revocations !== 'object' || Array.isArray(row.revocations)) return {}
    const out: Record<string, StoredRevocationEntry> = {}
    for (const [origin, entry] of Object.entries(row.revocations as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const record = entry as Record<string, unknown>
      if (typeof record.hostId !== 'string' || !record.hostId) continue
      if (!Array.isArray(record.devices)) continue
      const devices = [
        ...new Set(record.devices.filter((item): item is string => typeof item === 'string' && item.length > 0)),
      ]
      if (devices.length > 0) out[origin] = { hostId: record.hostId, devices }
    }
    return out
  } catch {
    return {}
  }
}

/** Load persisted queued device revocations for one `(origin, hostId)` pair (serialized after pending writes). */
export async function readPendingRevocations(file: string, origin: string, hostId: string): Promise<string[]> {
  const pending = revocationFileQueues.get(file)
  if (pending) await pending.catch(() => undefined)
  const map = await readRevocationMap(file)
  const entry = map[origin]
  if (!entry || entry.hostId !== hostId) return []
  return entry.devices
}

/**
 * Atomically read-modify-write persisted queued revocations for one `(origin, hostId)` pair.
 * Using merge updates (add/delete) ensures calls before `start()` never overwrite previously persisted entries.
 */
export function updatePendingRevocations(
  file: string,
  origin: string,
  hostId: string,
  update: (devices: Set<string>) => boolean,
): Promise<void> {
  const previous = revocationFileQueues.get(file) ?? Promise.resolve()
  const apply = async (): Promise<void> => {
    const map = await readRevocationMap(file)
    const current = map[origin]?.hostId === hostId ? map[origin]!.devices : []
    const next = new Set(current)
    if (!update(next)) return
    const unique = [...next].filter((item) => item.length > 0)
    if (unique.length === 0) {
      if (!(origin in map)) return
      delete map[origin]
    } else {
      map[origin] = { hostId, devices: unique }
    }
    await writeFileAtomic(file, JSON.stringify({ version: SERVICE_NODE_REVOCATIONS_VERSION, revocations: map }), {
      mode: 0o600,
    })
  }
  const run = previous.then(apply, apply)
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  revocationFileQueues.set(file, tail)
  void tail.then(() => {
    if (revocationFileQueues.get(file) === tail) revocationFileQueues.delete(file)
  })
  return run
}

/** Remove any persisted pending revocations for one origin (e.g. when the user forgets that node). */
export function clearPendingRevocations(file: string, origin: string): Promise<void> {
  const previous = revocationFileQueues.get(file) ?? Promise.resolve()
  const apply = async (): Promise<void> => {
    const map = await readRevocationMap(file)
    if (!(origin in map)) return
    delete map[origin]
    await writeFileAtomic(file, JSON.stringify({ version: SERVICE_NODE_REVOCATIONS_VERSION, revocations: map }), {
      mode: 0o600,
    })
  }
  const run = previous.then(apply, apply)
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  revocationFileQueues.set(file, tail)
  void tail.then(() => {
    if (revocationFileQueues.get(file) === tail) revocationFileQueues.delete(file)
  })
  return run
}

/** Parse `{ error: { code, message } }` or flat `{ code, message }` from a relay JSON error body. */
export function parseRelayErrorBody(bodyText: string): { code?: string; message?: string } {
  if (!bodyText) return {}
  try {
    const parsed: unknown = JSON.parse(bodyText)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const row = parsed as Record<string, unknown>
    const nested =
      row.error && typeof row.error === 'object' && !Array.isArray(row.error)
        ? (row.error as Record<string, unknown>)
        : undefined
    const code = typeof nested?.code === 'string' ? nested.code : typeof row.code === 'string' ? row.code : undefined
    const message =
      typeof nested?.message === 'string' ? nested.message : typeof row.message === 'string' ? row.message : undefined
    return { ...(code ? { code } : {}), ...(message ? { message } : {}) }
  } catch {
    return {}
  }
}

/**
 * True only when the relay itself confirmed the Host credential is invalid/missing (`401` with
 * `AUTH_INVALID` or `AUTH_REQUIRED`). Transient proxy/WAF `403`, `404`, or opaque `401` responses
 * must never wipe local Host credentials.
 */
export function isConfirmedNodeAuthRejection(status: number, bodyText: string): boolean {
  if (status !== 401) return false
  const { code } = parseRelayErrorBody(bodyText)
  return code === 'AUTH_INVALID' || code === 'AUTH_REQUIRED'
}

const nodeFileQueues = new Map<string, Promise<void>>()

/** Per-file serialized read-modify-write, so independent writers never overwrite each other's entries. */
export function updateNodes(
  file: string,
  update: (nodes: Record<string, StoredNode>) => boolean,
): Promise<Record<string, StoredNode>> {
  const previous = nodeFileQueues.get(file) ?? Promise.resolve()
  const run = previous.then(
    async () => {
      const nodes = await readNodes(file)
      if (update(nodes)) await writeNodes(file, nodes)
      return nodes
    },
    async () => {
      const nodes = await readNodes(file)
      if (update(nodes)) await writeNodes(file, nodes)
      return nodes
    },
  )
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  nodeFileQueues.set(file, tail)
  void tail.then(() => {
    if (nodeFileQueues.get(file) === tail) nodeFileQueues.delete(file)
  })
  return run
}

/**
 * Delete one node's saved credential without a running tunnel, e.g. after the user removes that
 * node from the list. A missing file or entry is a no-op.
 */
export async function forgetServiceNode(storage: string, origin: string): Promise<void> {
  const file = join(storage, SERVICE_NODES_FILE)
  await updateNodes(file, (nodes) => {
    if (!(origin in nodes)) return false
    delete nodes[origin]
    return true
  })
  await clearPendingRevocations(join(storage, SERVICE_NODE_REVOCATIONS_FILE), origin).catch(() => undefined)
}

/**
 * Delete this Host's registration on the node. 204 means the node removed it and 404 means it was
 * already gone; every other answer (or a network failure) leaves the registration behind and is
 * reported to the caller so the panel can explain what is still there.
 */
export async function deleteHostRegistration(
  origin: string,
  hostId: string,
  credential: string,
  resolveProxy?: ResolveOutboundProxy,
): Promise<void> {
  let response: Response
  try {
    response = await proxyFetch(
      `${origin}${NODE_API.host.url({ hostId })}`,
      {
        method: 'DELETE',
        headers: { authorization: `Bearer ${credential}` },
        signal: AbortSignal.timeout(REGISTER_TIMEOUT_MS),
      },
      resolveProxy,
    )
  } catch (failure) {
    const code = (failure as NodeJS.ErrnoException).code
    throw new ServiceNodeError(
      code ? `无法连接服务节点以撤销主机注册（${code}）。` : '无法连接服务节点以撤销主机注册。',
    )
  }
  response.body?.cancel().catch(() => undefined)
  if (response.status === 204 || response.status === 404) return
  const message =
    response.status === 401 || response.status === 403
      ? `节点拒绝了撤销主机注册（HTTP ${response.status}），节点上的注册可能仍在。`
      : `节点没有撤销主机注册（HTTP ${response.status}），节点上的注册可能仍在。`
  throw new ServiceNodeError(message)
}

/**
 * Delete one node's Host registration without a running tunnel, e.g. when the user removes a node
 * that is not currently connected. A missing entry (or one saved for another identity) is a no-op;
 * the local credential is dropped once the node confirms the deletion.
 */
export async function unregisterServiceNode(
  storage: string,
  origin: string,
  identity?: ServiceNodeIdentity,
  resolveProxy?: ResolveOutboundProxy,
): Promise<void> {
  const file = join(storage, SERVICE_NODES_FILE)
  const nodes = await readNodes(file)
  const stored = nodes[origin]
  if (!stored) return
  if (identity && stored.hostId !== identity.hostId) return
  await deleteHostRegistration(origin, stored.hostId, stored.credential, resolveProxy)
  await updateNodes(file, (current) => {
    const latest = current[origin]
    if (!latest) return false
    if (identity && latest.hostId !== identity.hostId) return false
    delete current[origin]
    return true
  })
}

export async function registerHostOnNode(options: {
  origin: string
  hostId: string
  identityKey: string
  privateKey?: KeyObject
  clientVersion: string
  hostName?: string
  resolveProxy?: ResolveOutboundProxy
}): Promise<string> {
  const name = options.hostName?.trim() || hostname().trim() || REGISTER_NAME
  const registration: HostRegistration = {
    deviceId: options.hostId,
    name,
    identityKey: options.identityKey,
    clientVersion: options.clientVersion,
  }
  if (options.privateKey) {
    const transcript = Buffer.from(hostRegistrationTranscript(registration), 'utf8')
    registration.proof = sign(null, transcript, options.privateKey).toString('base64url')
  }
  let response: Response
  try {
    response = await proxyFetch(
      `${options.origin}${NODE_API.hosts.url()}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(registration),
        signal: AbortSignal.timeout(REGISTER_TIMEOUT_MS),
      },
      options.resolveProxy,
    )
  } catch (failure) {
    const code = (failure as NodeJS.ErrnoException).code
    throw new ServiceNodeError(code ? `无法连接服务节点注册接口（${code}）。` : '无法连接服务节点注册接口。')
  }
  if (response.status === 409) {
    const body = await response.text().catch(() => '')
    const { code } = parseRelayErrorBody(body)
    if (code === 'IDENTITY_IN_USE')
      throw new ServiceNodeError(
        '该主机身份已被其他注册占用，请检查节点配置。',
        'This identity is already registered. Check your relay configuration.',
      )
    if (code === 'HOST_ALREADY_REGISTERED')
      throw new ServiceNodeError(
        '节点上已存在该主机的注册记录，但本机没有保存凭据。请在节点上重置该主机，或恢复本机的服务节点凭据文件。',
        'Restore the credentials file or reset the existing computer registration on the server.',
      )
    throw new ServiceNodeError('节点拒绝了本机注册（HTTP 409）。')
  }
  if (response.status === 426) {
    response.body?.cancel().catch(() => undefined)
    throw new ServiceNodeError(
      '该自建中继需要新版主机签名注册，请更新电脑端插件后重试。',
      'Update the desktop plugin to register this computer.',
    )
  }
  if (response.status === 400 || response.status === 401) {
    const body = await response.text().catch(() => '')
    const { code, message } = parseRelayErrorBody(body)
    if (code === 'CLIENT_UPGRADE_REQUIRED') {
      throw new ServiceNodeError(
        '该自建中继需要新版主机签名注册，请更新电脑端插件后重试。',
        'Update the desktop plugin to register this computer.',
      )
    }
    if (code === 'HOST_PROOF_INVALID') {
      throw new ServiceNodeError(
        '本机注册签名校验失败，请检查主机身份文件后重试。',
        'Registration failed. Check the computer identity file.',
      )
    }
    // Legacy relay nodes use strict schema validation and reject the new `proof` field with 400 INVALID_REQUEST.
    if (
      response.status === 400 &&
      registration.proof !== undefined &&
      code === 'INVALID_REQUEST' &&
      typeof message === 'string' &&
      /unrecognized key/iu.test(message) &&
      /\bproof\b/iu.test(message)
    ) {
      throw new ServiceNodeError(
        '该自建中继版本过旧，不支持新版主机签名注册，请更新自建中继后重试。',
        'Update your self-hosted relay to register this computer.',
      )
    }
    throw new ServiceNodeError(
      `节点注册失败（HTTP ${response.status}）。`,
      `Registration failed (HTTP ${response.status}).`,
    )
  }
  if (response.status !== 201) {
    response.body?.cancel().catch(() => undefined)
    throw new ServiceNodeError(
      `节点注册失败（HTTP ${response.status}）。`,
      `Registration failed (HTTP ${response.status}).`,
    )
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new ServiceNodeError('节点返回的注册结果不是有效的 JSON。')
  }
  if (!body || typeof body !== 'object') throw new ServiceNodeError('节点返回的注册结果格式不正确。')
  const row = body as Record<string, unknown>
  // The node's answer must name this Host: a credential for somebody else's fingerprint is never used.
  const host = row.host && typeof row.host === 'object' ? (row.host as Record<string, unknown>) : undefined
  const returnedHostId = host && typeof host.hostId === 'string' ? host.hostId : undefined
  if (returnedHostId !== options.hostId)
    throw new ServiceNodeError('节点返回的主机指纹与本机不一致，已拒绝使用该节点。')
  if (typeof row.credential !== 'string') throw new ServiceNodeError('节点没有返回可用的凭据。')
  return validCredential(row.credential)
}

export async function issueNodePairingTicket(options: {
  origin: string
  credential: string
  identityKey: string
  onUnauthorized: () => void
  resolveProxy?: ResolveOutboundProxy
}): Promise<{ url: string; expiresAt: number }> {
  let response: Response
  try {
    response = await proxyFetch(
      `${options.origin}${NODE_API.pairings.url()}`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${options.credential}`, 'content-type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(REGISTER_TIMEOUT_MS),
      },
      options.resolveProxy,
    )
  } catch (failure) {
    const code = (failure as NodeJS.ErrnoException).code
    throw new ServiceNodeError(code ? `无法连接服务节点的配对接口（${code}）。` : '无法连接服务节点的配对接口。')
  }
  if (response.status !== 201) {
    if (response.status === 401) {
      const body = await response.text().catch(() => '')
      if (isConfirmedNodeAuthRejection(response.status, body)) options.onUnauthorized()
    } else {
      response.body?.cancel().catch(() => undefined)
    }
    throw new ServiceNodeError(`节点没有签发配对票据（HTTP ${response.status}）。`)
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new ServiceNodeError('节点返回的配对票据不是有效的 JSON。')
  }
  const row = body && typeof body === 'object' ? (body as Record<string, unknown>) : undefined
  const ticket =
    row && typeof row.ticket === 'string' && /^[A-Za-z0-9_-]{43}$/u.test(row.ticket) ? row.ticket : undefined
  const expiresAt =
    row && typeof row.expiresAt === 'number' && Number.isSafeInteger(row.expiresAt) && row.expiresAt > 0
      ? row.expiresAt
      : undefined
  if (!ticket || expiresAt === undefined) throw new ServiceNodeError('节点返回的配对票据格式不正确。')
  const hash = new URLSearchParams({ v: '1', ticket, key: options.identityKey })
  return { url: `${options.origin}/pair#${hash.toString()}`, expiresAt }
}
