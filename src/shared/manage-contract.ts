/**
 * Shared typed contract between Host manage API and Browser client panel.
 * Must stay browser-safe (no Node built-in imports).
 */
import type { NodeKind, NodePublicIdentity } from '../remote/node-api.js'

export const MANAGE_PATH = '/api/dsh-remote-connect/manage'
export const HOST_ALIAS_MAX_LENGTH = 64
export const DEVICE_NAME_MAX_LENGTH = 40
export const MIN_PUBLIC_PORT = 1024
export const MAX_PUBLIC_PORT = 65535
import type { AndroidReleaseManifest } from './android-manifest.js'
export { ANDROID_APP_PACKAGE_ID, ANDROID_APK_MAX_BYTES, type AndroidReleaseManifest } from './android-manifest.js'
export const ANDROID_APP_RELEASES_URL = 'https://github.com/winlin926/dsh-carry/releases'

export function isValidCustomPublicPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_PUBLIC_PORT && value <= MAX_PUBLIC_PORT
}

export interface LocalizedText {
  zh: string
  en: string
}

export type QuickPublicProviderName = 'tailscale' | 'cloudflared'

export type PublicChannelId = 'tailscale' | 'cloudflared' | 'domain' | 'relay'

export interface RouteProbeResult {
  ok: boolean
  ms?: number
  kind?: 'real' | 'edge'
  error?: string
}

export interface RouteProbesSnapshot {
  testedAt: number
  bestId: PublicChannelId | null
  results: Partial<Record<PublicChannelId, RouteProbeResult>>
  /** Per-origin latency results across all saved custom domains. */
  domainResults?: Record<string, RouteProbeResult>
  /** Fastest reachable saved custom domain origin, if any. */
  bestDomain?: string | null
}

export interface QuickPublicInstallHint {
  provider: QuickPublicProviderName
  label: LocalizedText
  downloadUrl: string
  command: string
}

export interface PushSubscriptionPreferences {
  enabled: boolean
  approvals: boolean
  taskComplete: boolean
}

export interface PushSubscriptionKeys {
  p256dh: string
  auth: string
}

export interface PushSubscriptionPayload {
  endpoint: string
  keys: PushSubscriptionKeys
  approvals?: boolean
  taskComplete?: boolean
}

export interface PushPendingAttention {
  approvals: number
  questions: number
  lastTurnEndedAt?: number
  lastTurnEndKind?: 'completed' | 'error' | 'blocked'
}

export interface PushStatus {
  supported: boolean
  secureContextRequired: boolean
  vapidPublicKey?: string
  subscription?: PushSubscriptionPreferences
  pendingAttention?: PushPendingAttention
}

export type AndroidAppErrorCode =
  | 'NOT_PUBLISHED'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'INVALID_MANIFEST'
  | 'URL_NOT_ALLOWED'
  | 'DOWNLOAD_FAILED'
  | 'TOO_LARGE'
  | 'SIZE_MISMATCH'
  | 'CHECKSUM_MISMATCH'
  | 'LAN_UNAVAILABLE'
  | 'STORAGE'

export interface AndroidLanAvailability {
  available: boolean
  reason?: LocalizedText
}

export type AndroidAppInfoResult =
  | {
      ok: true
      status: 'available'
      manifest: AndroidReleaseManifest
      releasesUrl: string
      lan: AndroidLanAvailability
      checkedAt: number
      cached?: boolean
    }
  | { ok: true; status: 'not-published'; releasesUrl: string; lan: AndroidLanAvailability; checkedAt: number }
  | {
      ok: false
      status: 'error'
      code: AndroidAppErrorCode
      error: string
      localized: LocalizedText
      releasesUrl: string
      lan: AndroidLanAvailability
    }

export interface AndroidLanDownloadInfo {
  ok: true
  url: string
  versionName: string
  versionCode: number
  size: number
  sha256: string
  expiresAt: number
}

/** Trusted transport facts attached by the Gateway; never accepted from a request body. */
export interface ManageRequestContext {
  /** Ends a pending long-poll read (phone status, pairing requests, or push heartbeat) when the request closes. */
  signal?: AbortSignal
  /** True only for an authenticated paired browser request arriving directly over the LAN. */
  lanDirect?: boolean
  /** Canonical origin of that LAN-direct request, used to keep relay links same-origin. */
  origin?: string
}

export interface KeepAwakeStatus {
  supported: boolean
  active: boolean
  error?: string
  /** Bilingual form of `error`; the English UI prefers it over the legacy Chinese string. */
  errorLocalized?: LocalizedText
}

export type Way = 'public' | 'lan'
export type PublicNodeKind = NodeKind
/** One node identity: protocol 2 carries it, protocol 1 records only keep the flat host pair. */
export type PublicNodeIdentity = NodePublicIdentity
/** A protocol 2 node that came back with a different identity; nothing connects until the Host confirms it. */
export interface PublicNodeIdentityChange {
  from: { id: string; fingerprint: string }
  to: { id: string; fingerprint: string }
  detectedAt: number
}
/** One Host entry the panel can add, probe, choose or remove. */
export interface PublicNode {
  id: string
  url: string
  kind: PublicNodeKind | null
  name: string | null
  version: string | null
  protocol: number | null
  capabilities: string[] | null
  node: PublicNodeIdentity | null
  hostId: string | null
  fingerprint: string | null
  addedAt: number
  lastCheckAt: number | null
  lastCheckOk: boolean
  lastCheckError: string | null
  pending: boolean
  identityChange: PublicNodeIdentityChange | null
}
export interface ServicePairing {
  requestId: string
  deviceName: string
  expiresAt: number
}
export interface ServiceNodeUnregisterNotice {
  origin: string
  message: string
}
export interface ServiceNodeState {
  origin: string
  connected: boolean
  lastError?: string
  lastErrorLocalized?: LocalizedText
  pendingPairings: ServicePairing[]
  /** Present when removing a relay node failed to unregister this Host remotely. */
  unregisterNotice?: ServiceNodeUnregisterNotice
}
export type QuickPublicPhase = 'idle' | 'probing' | 'starting' | 'verifying' | 'ready' | 'error'
export type QuickPublicProvider = QuickPublicProviderName
/** The one-click public entry: which provider was chosen, its address and the step it reached. */
export interface QuickPublicState {
  phase: QuickPublicPhase
  provider: QuickPublicProvider | null
  url?: string
  reason?: string
  /** Bilingual form of `reason`; the English UI prefers it over the legacy Chinese string. */
  reasonLocalized?: LocalizedText
  installHints?: QuickPublicInstallHint[]
}

/**
 * The Host status document shared by the desktop panel, the phone panel and the manage API.
 * Fields only present for the local panel are optional: the Host omits them for remote callers.
 */
export interface Status {
  enabled: boolean
  busy: boolean
  mode: 'public' | 'lan'
  activeMode?: 'public' | 'lan'
  activePublicChannel?: PublicChannelId | null
  line?: 'public' | 'lan'
  entry?: 'public' | 'lan'
  proxyConfigured: boolean
  proxyMode?: 'system' | 'manual' | 'off'
  manualProxy?: string
  systemProxy?: { url: string; source: string } | null
  publicUrl?: string | null
  /** Saved fixed-domain entry, kept separate from any active temporary tunnel URL. */
  savedPublicUrl?: string | null
  /** All saved fixed custom domains (e.g. FRP / ZeroNews / cpolar / Caddy / DDNS). */
  savedPublicDomains?: string[]
  publicPort: number
  /** Per-profile user-customized forwarding port (null when using default 43128). */
  customPublicPort?: number | null
  /** Result of an explicit single-domain checkPublicUrl call. */
  checkedPublicUrl?: Status['publicUrlCheck']
  /** What the public pairing page shows and what the panel confirms: the same name and fingerprint. */
  node: { name: string; kind: 'gateway' | 'service'; protocol: number; fingerprint: string; fingerprintGroups: string }
  /** Why the last pairing attempt was rejected; the panel is the place that has to explain it. */
  pairingFailure?: { at: number; name: string; reason: string; reasonLocalized?: LocalizedText }
  /** Authorizations from a public entry recorded before the double-confirmation flow. */
  repairRequired: number
  publicUrlCheck?: {
    at: number
    reachable: boolean
    status: number | null
    failure: 'unreachable' | 'identity' | 'tls' | 'incompatible' | null
    error: string | null
  }
  certificate?: {
    domain?: string
    expiresAt?: number
    renewAt?: number
    selfSigned: boolean
    pending: boolean
    restartRequired: boolean
    error?: string
  }
  lanTls?: { origin?: string; expiresAt?: number; error?: string }
  phase: string
  error?: string
  errorLocalized?: LocalizedText
  /** Mirror of the current error for older panels; the Host sends both fields. */
  lastError?: string
  gatewayPort: number
  local: boolean
  /** True on the local panel when at least one LAN address is currently usable for QR pairing. */
  lanAvailable?: boolean
  expiresAt?: number
  qr?: string
  links: Array<{ base: string; url?: string }>
  requests: Array<{ id: string; name: string; via: 'lan' | 'public'; nodeConfirmed: boolean; expiresAt: number }>
  devices: Array<{
    id: string
    name: string
    createdAt: number
    lastSeenAt: number
    online: boolean
    via?: Way
    route?: 'lan' | 'direct' | 'public'
    latencyMs?: number
    requiresRepair?: boolean
    /** Paired through a temporary public entry: kept in memory, gone when the computer restarts. */
    ephemeral?: boolean
  }>
  lanHint: string
  /** Present only on the computer panel; the phone reads its own entry instead. */
  quickPublic?: QuickPublicState
  /** OS-appropriate install guidance for Tailscale and cloudflared. */
  installHints?: QuickPublicInstallHint[]
  /** Cached latency probe results across available public routes. */
  routeProbes?: RouteProbesSnapshot
  /** Public entries recorded on this Host; the panel adds, probes and chooses among them. */
  publicNodes?: { current: string | null; list: PublicNode[]; pendingReview: boolean }
  /** Present only while this Host is connected through a self-hosted public node. */
  serviceNode?: ServiceNodeState | null
  /** The running plugin version, shown before the plugin manager has answered. */
  version?: string
  /** Current caller device id when viewed from a paired phone (!local). */
  currentDeviceId?: string
  /** User-friendly computer display name (defaults to system hostname). */
  hostAlias?: string
  usage?: { origin: string; choice?: boolean; prompt?: boolean; browser: boolean; app: boolean }
  /** Whether desktop idle sleep prevention is enabled (active while connected, armed when off). */
  keepAwake?: boolean
  /** Runtime support and active lock status of the host keep-awake inhibitor. */
  keepAwakeState?: KeepAwakeStatus
  /** Web Push away-notification capability and current device subscription state. */
  push?: PushStatus
}

/** Legacy hosts return a full Status. New hosts send only the current phone and its controls. */
export type MobileStatus = Pick<
  Status,
  | 'enabled'
  | 'busy'
  | 'local'
  | 'hostAlias'
  | 'currentDeviceId'
  | 'devices'
  | 'entry'
  | 'keepAwake'
  | 'keepAwakeState'
  | 'push'
  | 'version'
> & {
  node: Pick<Status['node'], 'name' | 'kind' | 'fingerprint'>
  serviceNode?: { origin: string } | null
  panelRevision?: number
}

export interface HostDirectoryEntry {
  name: string
  path: string
  hidden: boolean
}

export interface HostDirectoryQuickLink {
  kind: 'home' | 'desktop' | 'documents' | 'root'
  path: string
}

export interface HostDirectoryDrive {
  label: string
  path: string
}

export interface HostDirectoryListing {
  path: string
  parentPath: string | null
  home: string
  separator: '\\' | '/'
  crumbs: HostDirectoryEntry[]
  quickLinks: HostDirectoryQuickLink[]
  drives: HostDirectoryDrive[]
  entries: HostDirectoryEntry[]
  truncated: boolean
}

export interface HostDirectoryCreateResult {
  path: string
  name: string
}

export type ManageErrorCode =
  | 'UNKNOWN_ACTION'
  | 'LOCAL_ONLY'
  | 'CALLER_DEVICE_REQUIRED'
  | 'FORBIDDEN_PREFERENCE'
  | 'INVALID_INPUT'
  | 'PUSH_UNAVAILABLE'
  | 'ANDROID_LAN_UNAVAILABLE'
  | 'LAN_ONLY'
  | 'ANDROID_NOT_PUBLISHED'
  | 'ANDROID_UPDATE_UNAVAILABLE'
  | 'ANDROID_INTEGRITY_FAILED'
  | 'ANDROID_DOWNLOAD_FAILED'
  | 'DIRECTORY_NOT_FOUND'
  | 'DIRECTORY_UNREADABLE'
  | 'DIRECTORY_EXISTS'
  | 'DIRECTORY_CREATE_FAILED'
  | 'INTERNAL_ERROR'

/**
 * Bilingual structured error thrown by Host manage handlers and serialized across HTTP.
 * `message` preserves the Chinese default for backward compatibility with existing callers/tests.
 */
export class LocalizedManageError extends Error {
  readonly code: ManageErrorCode
  readonly status: number
  readonly localized: LocalizedText

  constructor(code: ManageErrorCode, zh: string, en: string, status = 400) {
    super(zh)
    this.name = 'LocalizedManageError'
    this.code = code
    this.status = status
    this.localized = { zh, en }
  }

  toPayload(): { error: string; code: ManageErrorCode; localized: LocalizedText } {
    return { error: this.localized.zh, code: this.code, localized: this.localized }
  }
}

export type ManageActionInput =
  | { action: 'status'; mobile?: boolean; since?: number }
  | { action: 'requests'; since?: number }
  | { action: 'start' }
  | { action: 'stop' }
  | { action: 'switch' }
  | { action: 'refresh' }
  | { action: 'reloadLanCertificate' }
  | { action: 'selectLanAddress'; base?: string | null }
  | { action: 'approve'; id: string; name?: string; fingerprint?: string }
  | { action: 'reject'; id: string }
  | { action: 'revoke'; id: string }
  | { action: 'rename'; id: string; name: string }
  | { action: 'revokeAll' }
  | {
      action: 'preferences'
      mode?: 'public' | 'lan'
      line?: 'public' | 'lan'
      proxy?: string
      proxyMode?: 'system' | 'manual' | 'off'
      publicUrl?: string
      publicPort?: number | null
      hostAlias?: string
      enablePublic?: boolean
    }
  | { action: 'checkPublicUrl'; publicUrl?: string }
  | { action: 'quickPublicStart'; provider?: QuickPublicProviderName }
  | { action: 'quickPublicStop'; cancel?: boolean }
  | { action: 'addCustomDomain'; publicUrl: string }
  | { action: 'removeCustomDomain'; publicUrl: string }
  | { action: 'activatePublicDomain'; publicUrl: string }
  | { action: 'disablePublicAccess' }
  | { action: 'probeRoutes' }
  | { action: 'certificate' }
  | { action: 'addPublicNode'; url: string }
  | { action: 'checkPublicNode'; id: string }
  | { action: 'confirmPublicNodeIdentity'; id: string }
  | { action: 'setCurrentPublicNode'; id: string | null; activate?: boolean }
  | { action: 'removePublicNode'; id: string }
  | { action: 'approveServicePairing'; id: string }
  | { action: 'rejectServicePairing'; id: string }
  | { action: 'unpairSelf' }
  | { action: 'renameSelf'; name: string }
  | { action: 'pushSubscribe'; subscription: PushSubscriptionPayload }
  | { action: 'pushUnsubscribe' }
  | { action: 'pushPreferences'; enabled?: boolean; approvals?: boolean; taskComplete?: boolean }
  | { action: 'pushHeartbeat'; visible?: boolean; since?: number }
  | { action: 'usage'; enabled: boolean }
  | { action: 'keepAwake'; enabled: boolean }
  | { action: 'androidAppInfo' }
  | { action: 'androidAppPrepareLan' }
  | { action: 'listHostDirectories'; path?: string }
  | { action: 'createHostDirectory'; path: string; name: string }

export type ManageActionName = ManageActionInput['action']
