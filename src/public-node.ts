/**
 * Public node discovery: a user enters one HTTPS address, and this protocol answers whether the
 * address is a DSH gateway (a domain tunnelled to this computer's gateway) or a self-hosted
 * service (a remote-server). Gateway and service share the same document shape, so the rest of
 * the plugin never has to know which one it is talking to.
 *
 * Two protocol versions are accepted. Protocol 1 names one Host identity with flat `hostId` and
 * `fingerprint` fields. Protocol 2 names the node with a self-certifying `node` object
 * (`id`/`fingerprint`/`publicKey`); a gateway also repeats the flat fields as a compatibility
 * alias for protocol-1 clients, while a protocol-2 service node must not send them.
 */
import { decodeEd25519SpkiBase64Url, deriveIdentityFromSpki } from './remote/identity.js'
import {
  FINGERPRINT_PATTERN,
  HOST_ID_PATTERN,
  NODE_API,
  NODE_CAPABILITIES,
  NODE_VERSION_PATTERN,
  PUBLIC_KEY_PATTERN,
  type NodeCapability,
  type NodeKind,
} from './remote/node-api.js'

/** The only discovery path; the exact path is also the gateway's only unpaired route. */
export const PUBLIC_NODE_PATH = NODE_API.discovery.pattern
/** Protocol 1: one flat Host identity; the original document shape. */
export const PUBLIC_NODE_PROTOCOL_V1 = 1
/** Protocol 2: a self-certifying node identity. Clients that do not know it refuse the node. */
export const PUBLIC_NODE_PROTOCOL_V2 = 2
export type PublicNodeProtocol = 1 | 2
/** How a reachable entry is reached: direct LAN, a public domain/tunnel, or a self-hosted server. */
export type DiscoveryRouteType = 'lan' | 'public' | 'selfhost'
/** Optional reachability hint for one origin; clients still probe it themselves before trusting it. */
export interface DiscoveryRouteHint {
  type: DiscoveryRouteType
  origin: string
}
/** Optional Android App compatibility policy advertised by a gateway host; older clients ignore it. */
export interface AppCompatibilityPolicy {
  /** Minimum Android App semver required by this host; bumped only on breaking bridge/shell changes. */
  minAppVersion: string
  /** Recommended Android App semver that pairs cleanly with this host plugin. */
  recommendedAppVersion: string
}
/** Discovery doubles as a reachability check; a node slower than this is unusable for the check. */
export const PUBLIC_NODE_TIMEOUT = 5000
/** `name` as a person reads it, counted in Unicode code points. */
export const NODE_NAME_MAX = 64

export type PublicNodeKind = NodeKind
export type PublicNodeCapability = NodeCapability
/**
 * Exact lowercase spellings; an unknown capability fails detection so a new one needs a protocol bump.
 * Includes the retired `cache` token only so upgraded clients can still recognize older relays.
 */
export const PUBLIC_NODE_CAPABILITIES: readonly PublicNodeCapability[] = NODE_CAPABILITIES
/** Capabilities this release actually implements; `cache` is legacy input only and is never advertised. */
export const PUBLIC_NODE_ADVERTISED_CAPABILITIES: readonly PublicNodeCapability[] = ['pairing', 'official-ui']

/** Host identity encodings; see `host-identity.ts` for how a node derives them. */
export { FINGERPRINT_PATTERN, HOST_ID_PATTERN, NODE_VERSION_PATTERN, PUBLIC_KEY_PATTERN }
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/

export function isPublicNodeKind(value: unknown): value is PublicNodeKind {
  return value === 'gateway' || value === 'service'
}

export function isPublicNodeCapability(value: unknown): value is PublicNodeCapability {
  return typeof value === 'string' && (PUBLIC_NODE_CAPABILITIES as readonly string[]).includes(value)
}

export function isPublicNodeProtocol(value: unknown): value is PublicNodeProtocol {
  return value === PUBLIC_NODE_PROTOCOL_V1 || value === PUBLIC_NODE_PROTOCOL_V2
}

/** 1–64 Unicode code points, no C0/C1 control characters. */
export function isPublicNodeName(value: unknown): value is string {
  if (typeof value !== 'string' || CONTROL_CHARACTERS.test(value)) return false
  const length = [...value].length
  return length >= 1 && length <= NODE_NAME_MAX
}

/** The public half of one node: two encodings of sha256(SPKI DER) plus the key itself. */
export interface PublicNodeIdentity {
  /** base64url(sha256(SPKI DER)), exactly 43 characters. */
  id: string
  /** The first 16 digest bytes as lowercase hex, exactly 32 characters. */
  fingerprint: string
  /** SPKI DER, base64url; public and safe to publish. */
  publicKey: string
}

/** What two discovery documents can be compared by: a protocol-2 node or protocol-1 flat fields. */
export interface PublicNodeIdentityFields {
  id: string
  fingerprint: string
}

/** The document at {@link PUBLIC_NODE_PATH}. Field order is not significant to clients. */
export interface PublicNodeDiscovery {
  protocol: PublicNodeProtocol
  kind: PublicNodeKind
  name: string
  version: string
  capabilities: PublicNodeCapability[]
  /** Protocol 2 only; null on a protocol-1 document. */
  node: PublicNodeIdentity | null
  /** Protocol 1 only; null on a protocol-2 document (a gateway also sends aliases, which are dropped). */
  hostId: string | null
  /** Protocol 1 only; see `hostId`. */
  fingerprint: string | null
  /** Optional candidate origins for this same host; older clients ignore this extension. */
  routes?: DiscoveryRouteHint[]
  /** Optional Android App version compatibility hints; older clients ignore this extension. */
  appCompatibility?: AppCompatibilityPolicy
}

/** A discovery document whose address was validated; `url` is the normalized origin. */
export interface DetectedPublicNode extends PublicNodeDiscovery {
  url: string
}

export type PublicNodeErrorCode =
  | 'not-https'
  | 'bad-url'
  | 'unreachable'
  | 'redirect'
  | 'bad-tls'
  | 'bad-protocol'
  | 'bad-kind'
  | 'bad-capability'
  | 'bad-identity'
  | 'bad-response'

export interface PublicNodeFailure {
  ok: false
  code: PublicNodeErrorCode
  message: string
}
export interface PublicNodeSuccess {
  ok: true
  node: DetectedPublicNode
}
export type PublicNodeDetection = PublicNodeSuccess | PublicNodeFailure

/** Injected in tests only; production always uses the process-wide fetch. */
export type PublicNodeFetch = (url: string, init: RequestInit) => Promise<Response>
export interface DetectPublicNodeOptions {
  fetch?: PublicNodeFetch
  timeoutMs?: number
  signal?: AbortSignal
}

function failure(code: PublicNodeErrorCode, message: string): PublicNodeFailure {
  return { ok: false, code, message }
}

/** Structural pattern check only: it says the fields look like one identity, not that the key derives them. */
export function isPublicNodeIdentity(value: unknown): value is PublicNodeIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return (
    typeof row.id === 'string' &&
    HOST_ID_PATTERN.test(row.id) &&
    typeof row.fingerprint === 'string' &&
    FINGERPRINT_PATTERN.test(row.fingerprint) &&
    typeof row.publicKey === 'string' &&
    PUBLIC_KEY_PATTERN.test(row.publicKey)
  )
}

/**
 * Decode a node identity and prove it: the Ed25519 SPKI DER must parse, and sha256 over that DER
 * must reproduce both `id` and `fingerprint`. A document that merely copies plausible strings is
 * not a node identity. Returns null on any mismatch.
 */
export function parsePublicNodeIdentity(value: unknown): PublicNodeIdentity | null {
  if (!isPublicNodeIdentity(value)) return null
  const der = decodeEd25519SpkiBase64Url(value.publicKey)
  if (!der) return null
  const derived = deriveIdentityFromSpki(der)
  if (derived.hostId !== value.id || derived.fingerprint !== value.fingerprint) return null
  return { id: derived.hostId, fingerprint: derived.fingerprint, publicKey: value.publicKey }
}

/**
 * The identity a discovery document names: a protocol-2 `node` first, protocol-1 flat fields as
 * the fallback. Works on raw JSON as well as a parsed document, so callers comparing a live node
 * against an expected identity do not have to trust either shape.
 */
export function nodeIdentityOf(document: unknown): PublicNodeIdentityFields | null {
  if (!document || typeof document !== 'object' || Array.isArray(document)) return null
  const row = document as Record<string, unknown>
  const node = row.node
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    const fields = node as Record<string, unknown>
    if (
      typeof fields.id === 'string' &&
      HOST_ID_PATTERN.test(fields.id) &&
      typeof fields.fingerprint === 'string' &&
      FINGERPRINT_PATTERN.test(fields.fingerprint)
    )
      return { id: fields.id, fingerprint: fields.fingerprint }
  }
  if (
    typeof row.hostId === 'string' &&
    HOST_ID_PATTERN.test(row.hostId) &&
    typeof row.fingerprint === 'string' &&
    FINGERPRINT_PATTERN.test(row.fingerprint)
  )
    return { id: row.hostId, fingerprint: row.fingerprint }
  return null
}

export function matchesPublicNode(
  node: DetectedPublicNode,
  kind: PublicNodeKind,
  expected: PublicNodeIdentityFields | null,
): boolean {
  const identity = nodeIdentityOf(node)
  return (
    node.kind === kind &&
    identity !== null &&
    identity.id === expected?.id &&
    identity.fingerprint === expected.fingerprint
  )
}

type AddressResult = { ok: true; origin: string } | PublicNodeFailure
/** The address is an origin and nothing else: a path, query, fragment or userinfo would name a different resource. */
function parseAddress(input: string | URL): AddressResult {
  let url: URL
  if (input instanceof URL) url = new URL(input.href)
  else {
    const text = String(input ?? '').trim()
    if (!text) return failure('bad-url', '自建服务器地址不能为空。')
    try {
      url = new URL(text)
    } catch {
      return failure('bad-url', '自建服务器地址格式无效，请填写完整的 https:// 地址。')
    }
  }
  if (url.protocol !== 'https:') return failure('not-https', '自建服务器必须使用 https:// 地址。')
  if (url.username || url.password) return failure('bad-url', '自建服务器地址不能包含账号或密码。')
  if (url.pathname !== '/' || url.search || url.hash)
    return failure('bad-url', '自建服务器地址只能是域名，不能带路径、查询参数或锚点。')
  return { ok: true, origin: url.origin }
}

/** The normalized origin of a node address, or null when it is not a bare HTTPS origin. */
export function normalizeNodeOrigin(input: string | URL): string | null {
  const parsed = parseAddress(input)
  return parsed.ok ? parsed.origin : null
}

/**
 * A transport failure is a certificate failure only when the cause chain names a certificate
 * problem. A handshake that an intermediary or a dropped route aborted also reads as `SSL`/`TLS`
 * in the message, and calling that a bad certificate sends the user to the wrong place.
 */
const CERTIFICATE_FAILURE =
  /CERT|SELF_SIGNED|SELF-SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|DEPTH_ZERO|ALTNAME|HOSTNAME_MISMATCH/i
function transportFailure(error: unknown): PublicNodeFailure {
  const parts: string[] = []
  let current: unknown = error
  for (let depth = 0; current instanceof Error && depth < 4; depth += 1) {
    parts.push(current.name, current.message, String((current as NodeJS.ErrnoException).code ?? ''))
    current = (current as { cause?: unknown }).cause
  }
  return CERTIFICATE_FAILURE.test(parts.join(' '))
    ? failure('bad-tls', '自建服务器的 TLS 证书无效或不受信任。')
    : failure('unreachable', '无法连接自建服务器：网络不可达，或域名没有指向正在运行的服务器。')
}

function parseAppCompatibility(value: unknown): AppCompatibilityPolicy | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  if (
    typeof row.minAppVersion !== 'string' ||
    !NODE_VERSION_PATTERN.test(row.minAppVersion) ||
    typeof row.recommendedAppVersion !== 'string' ||
    !NODE_VERSION_PATTERN.test(row.recommendedAppVersion)
  )
    return undefined
  return {
    minAppVersion: row.minAppVersion,
    recommendedAppVersion: row.recommendedAppVersion,
  }
}

function validateDiscovery(origin: string, input: unknown): PublicNodeDetection {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return failure('bad-response', '节点发现接口的响应不是 JSON 对象。')
  const body = input as Record<string, unknown>
  if (!isPublicNodeProtocol(body.protocol)) return failure('bad-protocol', '节点协议版本无效：只支持 1 和 2。')
  if (!isPublicNodeKind(body.kind)) return failure('bad-kind', '节点类型无效：只能是 gateway 或 service。')
  if (!isPublicNodeName(body.name)) return failure('bad-response', '节点名称无效：需要 1–64 个字符。')
  if (typeof body.version !== 'string' || !NODE_VERSION_PATTERN.test(body.version))
    return failure('bad-response', '节点版本号无效：需要 1–32 位字母、数字或 . + _ - 组成的字符串。')
  if (!Array.isArray(body.capabilities) || body.capabilities.length === 0)
    return failure('bad-capability', '节点能力列表无效。')
  const capabilities: PublicNodeCapability[] = []
  for (const item of body.capabilities) {
    if (!isPublicNodeCapability(item)) return failure('bad-capability', `节点能力列表包含未知能力：${String(item)}。`)
    capabilities.push(item)
  }
  if (!capabilities.includes('pairing')) return failure('bad-capability', '节点能力列表缺少必需的 pairing。')
  const appCompatibility = parseAppCompatibility(body.appCompatibility)
  const shared = {
    protocol: body.protocol,
    kind: body.kind,
    name: body.name,
    version: body.version,
    capabilities: [...new Set(capabilities)],
    ...(appCompatibility ? { appCompatibility } : {}),
  }
  if (body.protocol === PUBLIC_NODE_PROTOCOL_V1) {
    if (typeof body.hostId !== 'string' || !HOST_ID_PATTERN.test(body.hostId))
      return failure('bad-identity', '节点身份无效：hostId 必须是 43 位 base64url。')
    if (typeof body.fingerprint !== 'string' || !FINGERPRINT_PATTERN.test(body.fingerprint))
      return failure('bad-identity', '节点身份无效：fingerprint 必须是 32 位小写十六进制。')
    return {
      ok: true,
      node: { ...shared, node: null, hostId: body.hostId, fingerprint: body.fingerprint, url: origin },
    }
  }
  // Protocol 2: the flat fields are compatibility aliases for old clients and are deliberately
  // neither validated nor returned here; `node` is the one identity this plugin records.
  if (!body.node || typeof body.node !== 'object' || Array.isArray(body.node))
    return failure('bad-identity', '节点身份无效：协议 2 的发现文档缺少 node 身份对象。')
  const node = parsePublicNodeIdentity(body.node)
  if (!node)
    return failure(
      'bad-identity',
      '节点身份无效：publicKey 必须是有效的 Ed25519 公钥，且其 sha256 必须同时等于 id 与 fingerprint。',
    )
  return { ok: true, node: { ...shared, node, hostId: null, fingerprint: null, url: origin } }
}

/**
 * Probe one address and classify what is behind it. Every failure is returned as data with a
 * Chinese reason; a caller never has to guard against a throw from here.
 */
export async function detectPublicNode(
  input: string | URL,
  options: DetectPublicNodeOptions = {},
): Promise<PublicNodeDetection> {
  const parsed = parseAddress(input)
  if (!parsed.ok) return parsed
  const fetcher = options.fetch ?? ((url: string, init: RequestInit) => globalThis.fetch(url, init))
  const timeoutMs = options.timeoutMs ?? PUBLIC_NODE_TIMEOUT
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const timeoutFailure = () => failure('unreachable', '探测超时：自建服务器没有及时响应。')
  try {
    let response: Response
    try {
      response = await fetcher(parsed.origin + PUBLIC_NODE_PATH, {
        method: 'GET',
        redirect: 'manual',
        signal: options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal,
        credentials: 'omit',
        cache: 'no-store',
        // No cookie and no referer: a discovery request must not carry a pairing session or reveal where it came from.
        headers: { accept: 'application/json' },
        referrerPolicy: 'no-referrer',
      })
    } catch (error) {
      return timedOut ? timeoutFailure() : transportFailure(error)
    }
    // Undici reports the 3xx itself, browsers may hand back an opaque redirect; both mean "refused".
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel().catch(() => undefined)
      return failure('redirect', '自建服务器不允许重定向：发现请求不跟随任何 3xx。')
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined)
      return failure('bad-response', `节点发现接口返回 HTTP ${response.status}。`)
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      await response.body?.cancel().catch(() => undefined)
      return timedOut ? timeoutFailure() : failure('bad-response', '节点发现接口没有返回有效的 JSON。')
    }
    if (timedOut) return timeoutFailure()
    return validateDiscovery(parsed.origin, body)
  } finally {
    clearTimeout(timer)
  }
}
