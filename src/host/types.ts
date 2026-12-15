import type { LanTlsConfig } from '../lan-tls.js'
import type { PushPendingAttention, PushStatus, PushSubscriptionPayload } from '../shared/manage-contract.js'

export type Mode = 'public' | 'lan'
/** Where outbound domain checks and certificate requests get their proxy. */
export type ProxyMode = 'system' | 'manual' | 'off'
/** The line a phone prefers when both are reachable; it decides nothing on this computer. */
export type Line = 'lan' | 'public'

export interface HostPluginConfig {
  gatewayPort?: number
  lanTls?: LanTlsConfig
  certificateDir?: string
  websocketCompression?: boolean
}

export interface Preferences {
  /** Whether Remote Control was left enabled so the next DSH launch restores it automatically. */
  enabled: boolean
  /** Prevent system idle sleep while Remote Control is active (default false). */
  keepAwake: boolean
  mode: Mode
  line: Line
  /** Preserves one-click Tailscale selection so a restart restores Tailscale Funnel too. */
  quickProvider?: 'tailscale'
  proxy?: string
  proxyMode: ProxyMode
  /** The port last used, tried again so the address a phone knows keeps working after a restart. */
  port?: number
  /** Per-profile custom local forwarding port for public tunnels (1024-65535); unset uses default 43128. */
  publicPort?: number
  /** User-chosen display name for this computer; defaults to OS hostname when unset. */
  hostAlias?: string
}

export interface PushBridge {
  status(deviceId: string | undefined, isSecureContext: boolean): PushStatus
  subscribe(deviceId: string, payload: PushSubscriptionPayload): void
  unsubscribe(deviceId: string): void
  updatePreferences(deviceId: string, patch: { enabled?: boolean; approvals?: boolean; taskComplete?: boolean }): void
  heartbeat(deviceId: string, visible: boolean): PushPendingAttention | unknown
  onDeviceRevoked(deviceId: string): void
  onEphemeralCleared(deviceIds: string[]): void
}

export type LaunchPlan = Readonly<
  { port: number } & (
    | { kind: 'lan' }
    | { kind: 'gateway'; origin: string; nodeId?: string }
    | { kind: 'quick'; origin: string; temporary: boolean }
    | { kind: 'service'; origin: string; nodeId: string }
  )
>

/** A node that presents a new identity stays blocked until the user confirms it in the panel. */
export const IDENTITY_CHANGE_ERROR = '公网节点的身份已变化，请先在面板确认。'
/** The same reason persisted on the record so it survives a panel reload. */
export const IDENTITY_CHANGE_CHECK = '节点身份已变化，需要重新确认。'
/** A confirmed protocol-2 node may not silently fall back to the flat protocol-1 shape. */
export const DOWNGRADE_CHECK = '节点已降级为旧版协议，需要重新检测。'
