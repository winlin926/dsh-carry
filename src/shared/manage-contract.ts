/**
 * Shared typed contract between Host manage API and Browser client panel.
 * Must stay browser-safe (no Node built-in imports).
 */

export const HOST_ALIAS_MAX_LENGTH = 64
export const DEVICE_NAME_MAX_LENGTH = 40
export const MIN_PUBLIC_PORT = 1024
export const MAX_PUBLIC_PORT = 65535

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

export interface KeepAwakeStatus {
  supported: boolean
  active: boolean
  error?: string
}

export type ManageErrorCode =
  | 'UNKNOWN_ACTION'
  | 'LOCAL_ONLY'
  | 'CALLER_DEVICE_REQUIRED'
  | 'FORBIDDEN_PREFERENCE'
  | 'INVALID_INPUT'
  | 'PUSH_UNAVAILABLE'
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

export function resolveLocalizedText(value: string | LocalizedText, lang: 'zh' | 'en' = 'zh'): string {
  if (typeof value === 'string') return value
  return lang === 'en' ? value.en : value.zh
}

export type ManageActionInput =
  | { action: 'status' }
  | { action: 'requests' }
  | { action: 'start' }
  | { action: 'stop' }
  | { action: 'switch' }
  | { action: 'refresh' }
  | { action: 'reloadLanCertificate' }
  | { action: 'selectLanAddress'; base?: string }
  | { action: 'approve'; id: string; fingerprint?: string }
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
  | { action: 'pushHeartbeat'; visible?: boolean }
  | { action: 'keepAwake'; enabled: boolean }

export type ManageActionName = ManageActionInput['action']
