import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  FINGERPRINT_PATTERN,
  HOST_ID_PATTERN,
  NODE_VERSION_PATTERN,
  isPublicNodeCapability,
  type DetectedPublicNode,
  type PublicNodeDetection,
  isPublicNodeKind,
  isPublicNodeName,
  isPublicNodeProtocol,
  normalizeNodeOrigin,
  nodeIdentityOf,
  parsePublicNodeIdentity,
  type PublicNodeCapability,
  type PublicNodeIdentity,
  type PublicNodeIdentityFields,
  type PublicNodeKind,
  type PublicNodeProtocol,
} from './public-node.js'
import { DOWNGRADE_CHECK, IDENTITY_CHANGE_CHECK } from './host/types.js'
import { readPublicUrl } from './public-url-settings.js'
import { writeFileAtomicSync } from './shared/atomic-file.js'

export const PUBLIC_NODES_FILE = 'public-nodes.json'
/** The one on-disk shape this release writes. */
export const PUBLIC_NODES_VERSION = 2
/** The earlier on-disk shape: it is read once per record and rewritten as version 2 on the next save. */
const PUBLIC_NODES_VERSION_V1 = 1

/**
 * A node that started presenting another identity. The recorded identity is not overwritten: the
 * panel must show both and the user must confirm before the node can be used again.
 */
export interface PublicNodeIdentityChange {
  from: PublicNodeIdentity | PublicNodeIdentityFields
  to: PublicNodeIdentity | PublicNodeIdentityFields
  detectedAt: number
}

/** One node the user can switch between. Unprobed candidates carry null in every field a probe would fill. */
export interface PublicNodeRecord {
  id: string
  /** Normalized HTTPS origin; the one address the user typed. */
  url: string
  kind: PublicNodeKind | null
  name: string | null
  version: string | null
  protocol: PublicNodeProtocol | null
  capabilities: PublicNodeCapability[] | null
  /** Protocol 2 only: the identity the stored document proved with its public key. */
  node: PublicNodeIdentity | null
  /**
   * Protocol 1 only: the flat Host identity fields. Protocol-2 records keep both null instead of
   * copying `node`, so one file never carries two versions of the same truth.
   */
  hostId: string | null
  fingerprint: string | null
  addedAt: number
  lastCheckAt: number | null
  lastCheckOk: boolean
  lastCheckError: string | null
  /** True until a discovery probe has filled the fields above; a migrated legacy address stays pending. */
  pending: boolean
  /** Null unless a later probe found a different node identity. */
  identityChange: PublicNodeIdentityChange | null
}

export interface PublicNodesFile {
  version: 2
  current: string | null
  nodes: PublicNodeRecord[]
}

export interface PublicNodeConfigOptions {
  /** `public-nodes.json` in the plugin storage directory. */
  file: string
  /** `public-url.json` from earlier releases; only read when the node list file does not exist yet. */
  legacyFile?: string
  now?: () => number
}

/** What the caller must purge from its cache index after a removal; `hostId` is unknown for a never-probed node. */
export interface RemovedPublicNode {
  origin: string
  hostId: string | null
}

function identityChangeOf(value: unknown): PublicNodeIdentityChange | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  const from = storedIdentityOf(row.from),
    to = storedIdentityOf(row.to)
  if (!from || !to) return undefined
  if (typeof row.detectedAt !== 'number' || !Number.isFinite(row.detectedAt)) return undefined
  return { from, to, detectedAt: row.detectedAt }
}

/** A protocol-2 identity must prove itself; a protocol-1 one is the two flat fields. */
function storedIdentityOf(value: unknown): PublicNodeIdentity | PublicNodeIdentityFields | null | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  if ('publicKey' in row) return parsePublicNodeIdentity(value)
  if (typeof row.id !== 'string' || !HOST_ID_PATTERN.test(row.id)) return undefined
  if (typeof row.fingerprint !== 'string' || !FINGERPRINT_PATTERN.test(row.fingerprint)) return undefined
  return { id: row.id, fingerprint: row.fingerprint }
}

/** Validates and normalizes one record; null means the shape is not a node record at all. */
function recordOf(value: unknown): PublicNodeRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (typeof row.id !== 'string' || row.id.length === 0 || row.id.length > 64) return null
  const url = typeof row.url === 'string' ? normalizeNodeOrigin(row.url) : null
  if (!url) return null
  const kind = row.kind ?? null,
    name = row.name ?? null,
    protocol = row.protocol ?? null
  const version = row.version ?? null,
    capabilities = row.capabilities ?? null
  const hostId = row.hostId ?? null,
    fingerprint = row.fingerprint ?? null
  if (kind !== null && !isPublicNodeKind(kind)) return null
  if (name !== null && !isPublicNodeName(name)) return null
  if (version !== null && (typeof version !== 'string' || !NODE_VERSION_PATTERN.test(version))) return null
  if (protocol !== null && !isPublicNodeProtocol(protocol)) return null
  if (
    capabilities !== null &&
    (!Array.isArray(capabilities) || !capabilities.every(isPublicNodeCapability) || !capabilities.includes('pairing'))
  )
    return null
  if (hostId !== null && (typeof hostId !== 'string' || !HOST_ID_PATTERN.test(hostId))) return null
  if (fingerprint !== null && (typeof fingerprint !== 'string' || !FINGERPRINT_PATTERN.test(fingerprint))) return null
  const node = parsePublicNodeIdentity(row.node)
  if (row.node != null && !node) return null
  const identityChange = identityChangeOf(row.identityChange)
  if (identityChange === undefined) return null
  // Exactly one identity encoding per record, decided by its protocol: this is what keeps a file
  // from holding two disagreeing copies of one node.
  if (protocol === null) {
    if (node !== null || hostId !== null || fingerprint !== null || identityChange !== null) return null
  } else if (protocol === 1) {
    if (node !== null || hostId === null || fingerprint === null) return null
    if (identityChange !== null) {
      const { from, to } = identityChange
      if ('publicKey' in from) return null
      if (from.id !== hostId || from.fingerprint !== fingerprint) return null
      if (to.id === from.id && to.fingerprint === from.fingerprint) return null
    }
  } else {
    if (node === null || hostId !== null || fingerprint !== null) return null
    if (identityChange !== null) {
      const { from, to } = identityChange
      if (!('publicKey' in from) || !('publicKey' in to)) return null
      if (from.id !== node.id || to.id === from.id) return null
    }
  }
  if (typeof row.addedAt !== 'number' || !Number.isFinite(row.addedAt)) return null
  const lastCheckAt = row.lastCheckAt ?? null,
    lastCheckError = row.lastCheckError ?? null
  const { lastCheckOk, pending } = row
  if (lastCheckAt !== null && (typeof lastCheckAt !== 'number' || !Number.isFinite(lastCheckAt))) return null
  if (lastCheckError !== null && typeof lastCheckError !== 'string') return null
  if (typeof lastCheckOk !== 'boolean' || typeof pending !== 'boolean') return null
  return {
    id: row.id,
    url,
    kind,
    name,
    version,
    protocol,
    capabilities,
    node,
    hostId,
    fingerprint,
    addedAt: row.addedAt,
    lastCheckAt,
    lastCheckOk,
    lastCheckError,
    pending,
    identityChange,
  }
}

function fileOf(value: unknown): PublicNodesFile | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  // Version 1 is read (its records have no `node`/`identityChange`, which recordOf fills with null);
  // the returned file is always version 2, and the next save writes that version.
  if (row.version !== PUBLIC_NODES_VERSION && row.version !== PUBLIC_NODES_VERSION_V1) return null
  if (!Array.isArray(row.nodes)) return null
  const nodes: PublicNodeRecord[] = []
  const ids = new Set<string>()
  for (const item of row.nodes) {
    const record = recordOf(item)
    // Duplicate ids would make "which node is current" ambiguous; that is damage, not a preference.
    if (!record || ids.has(record.id)) return null
    ids.add(record.id)
    nodes.push(record)
  }
  if (row.current !== null && row.current !== undefined && typeof row.current !== 'string') return null
  const current = typeof row.current === 'string' && ids.has(row.current) ? row.current : null
  return { version: PUBLIC_NODES_VERSION, current, nodes }
}

function probeFields({
  url,
  kind,
  name,
  version,
  capabilities,
  protocol,
  node,
  hostId,
  fingerprint,
}: DetectedPublicNode) {
  return { url, kind, name, version, capabilities, protocol, node, hostId, fingerprint }
}

/** The durable multi-node list. Every mutation rewrites the whole file atomically; nothing is patched in place. */
export class PublicNodeConfig {
  private readonly file: string
  private readonly legacyFile?: string
  private readonly now: () => number
  private state: PublicNodesFile
  constructor(options: PublicNodeConfigOptions) {
    this.file = options.file
    this.legacyFile = options.legacyFile
    this.now = options.now ?? Date.now
    this.state = this.load()
  }
  private corrupt(): Error {
    return new Error(`自建服务器配置文件已损坏：${this.file}。请备份后修复或删除；不会静默丢弃已保存的配置。`)
  }
  private load(): PublicNodesFile {
    let text: string
    try {
      text = readFileSync(this.file, 'utf8')
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new Error(`自建服务器配置文件无法读取：${this.file}。`)
      const migrated = this.migrate()
      if (!migrated) return { version: PUBLIC_NODES_VERSION, current: null, nodes: [] }
      const state: PublicNodesFile = { version: PUBLIC_NODES_VERSION, current: null, nodes: [migrated] }
      this.save(state)
      return state
    }
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      throw this.corrupt()
    }
    const state = fileOf(value)
    if (!state) throw this.corrupt()
    return state
  }
  /**
   * The old release stored one public address in `public-url.json`. That address becomes a pending
   * candidate, never the current node: it has not been probed, and the user must confirm it.
   * Migration runs only when the node list file does not exist, so deleting the last node is not
   * undone by the legacy address on the next load.
   */
  private migrate(): PublicNodeRecord | null {
    if (!this.legacyFile) return null
    const legacy = readPublicUrl(this.legacyFile)
    if (!legacy) return null
    const url = normalizeNodeOrigin(legacy)
    if (!url) return null
    return {
      id: randomUUID(),
      url,
      kind: null,
      name: null,
      version: null,
      protocol: null,
      capabilities: null,
      node: null,
      hostId: null,
      fingerprint: null,
      addedAt: this.now(),
      lastCheckAt: null,
      lastCheckOk: false,
      lastCheckError: null,
      pending: true,
      identityChange: null,
    }
  }
  private save(state: PublicNodesFile): void {
    writeFileAtomicSync(this.file, JSON.stringify(state), { mode: 0o600 })
  }
  private commit(state: PublicNodesFile): void {
    this.save(state)
    this.state = state
  }
  get current(): string | null {
    return this.state.current
  }
  list(): PublicNodeRecord[] {
    return structuredClone(this.state.nodes)
  }
  get(id: string | null): PublicNodeRecord | undefined {
    return this.state.nodes.find((node) => node.id === id)
  }
  add(input: DetectedPublicNode): PublicNodeRecord {
    const now = this.now()
    const record = {
      ...probeFields(input),
      id: randomUUID(),
      addedAt: now,
      identityChange: null,
      lastCheckAt: now,
      lastCheckOk: true,
      lastCheckError: null,
      pending: false,
    }
    this.commit({ ...this.state, nodes: [...this.state.nodes, record] })
    return record
  }
  private replace(record: PublicNodeRecord): PublicNodeRecord {
    const nodes = this.state.nodes.map((node) => (node.id === record.id ? record : node))
    this.commit({ ...this.state, nodes })
    return record
  }
  // Persist the probe and any identity change together. Only confirmation can replace a known identity.
  recordProbe(id: string, result: PublicNodeDetection): PublicNodeRecord {
    const record = this.get(id)
    if (!record) throw new Error('自建服务器不存在。')
    const checked = { ...record, lastCheckAt: this.now(), lastCheckOk: false }
    if (!result.ok) return this.replace({ ...checked, lastCheckError: result.message })
    const found = result.node
    if (record.node && found.protocol === 1) return this.replace({ ...checked, lastCheckError: DOWNGRADE_CHECK })
    if (record.identityChange) return this.replace({ ...checked, lastCheckError: IDENTITY_CHANGE_CHECK })
    const from = nodeIdentityOf(record)
    const to = found.node ?? { id: found.hostId, fingerprint: found.fingerprint }
    if (from && (from.id !== to.id || from.fingerprint !== to.fingerprint)) {
      return this.replace({
        ...checked,
        lastCheckError: IDENTITY_CHANGE_CHECK,
        identityChange: { from, to, detectedAt: checked.lastCheckAt },
      })
    }
    return this.replace({ ...checked, ...probeFields(found), lastCheckOk: true, lastCheckError: null, pending: false })
  }
  confirmIdentity(id: string): PublicNodeRecord {
    const record = this.get(id)
    if (!record) throw new Error('自建服务器不存在。')
    if (!record.identityChange) throw new Error('该节点没有待确认的身份变化。')
    const { to } = record.identityChange
    return this.replace(
      'publicKey' in to
        ? { ...record, protocol: 2, node: to, hostId: null, fingerprint: null, identityChange: null }
        : { ...record, hostId: to.id, fingerprint: to.fingerprint, identityChange: null },
    )
  }
  /** Returns the cache identity to purge; removing the current node leaves the list with no current node. */
  remove(id: string): RemovedPublicNode | null {
    const node = this.get(id)
    if (!node) return null
    this.commit({
      version: PUBLIC_NODES_VERSION,
      current: this.state.current === id ? null : this.state.current,
      nodes: this.state.nodes.filter((row) => row.id !== id),
    })
    return { origin: node.url, hostId: node.hostId }
  }
  setCurrent(id: string | null): void {
    if (id !== null && !this.get(id)) throw new Error('自建服务器不存在。')
    this.commit({ ...this.state, current: id })
  }
}
