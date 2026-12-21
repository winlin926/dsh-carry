import type { PublicNodeRecord } from '../public-node-config.js'
import type { ServiceNodeStatus } from '../service-node.js'
import type { PublicChannelId, Status } from '../shared/manage-contract.js'
import type { QuickPublicState } from './quick-public.js'
import type { LaunchPlan, Mode } from './types.js'

type PairingTicket = { token: string; expiresAt: number }
type RelayTicket = { url: string; expiresAt: number }

export type PublicEntry =
  | { kind: 'gateway' | 'quick'; base: string; reachable: boolean }
  | { kind: 'service'; base: string; connected?: boolean; ticket?: RelayTicket }

export function pairingEntryStatus(
  local: boolean,
  qr: PairingTicket | undefined,
  lanUrls: () => string[],
  publicEntry?: PublicEntry,
) {
  const service = publicEntry?.kind === 'service' ? publicEntry : undefined
  const ticket =
    service?.connected && service.ticket && service.ticket.expiresAt > Date.now() ? service.ticket : undefined
  // A fixed public gateway is the entry the user configured and the QR code was issued for. A slow or
  // failed outbound probe is a warning, not a reason to silently replace its address with a LAN URL that
  // a phone on another network cannot reach. Quick tunnels are different: their temporary URL only
  // exists while their provider reports it ready and reachable.
  const gateway =
    publicEntry && publicEntry.kind !== 'service' && (publicEntry.kind === 'gateway' || publicEntry.reachable)
      ? publicEntry
      : undefined
  const entry: Mode = ticket || gateway ? 'public' : 'lan'
  if (!local) return { entry, expiresAt: undefined, links: [] }

  const pairingUrl = (base: string) => (qr ? `${base}/pair#pair=${qr.token}` : undefined)
  const publicUrl = ticket?.url ?? (gateway && pairingUrl(gateway.base))
  const links =
    publicEntry && publicUrl
      ? [{ base: publicEntry.base, url: publicUrl }]
      : lanUrls().map((base) => ({ base, url: pairingUrl(base) }))
  return { entry, expiresAt: ticket?.expiresAt ?? qr?.expiresAt, links }
}

export function serviceNodeStatus(
  record: PublicNodeRecord | undefined,
  tunnel: ServiceNodeStatus | undefined,
  notice: { origin: string; message: string } | undefined,
) {
  if (record?.kind === 'service') {
    const lastError = tunnel?.lastError ?? (notice?.origin === record.url ? notice.message : undefined)
    return {
      origin: record.url,
      connected: tunnel?.connected ?? false,
      ...(lastError ? { lastError } : {}),
      pendingPairings: tunnel?.pendingPairings ?? [],
    }
  }
  return !record && notice
    ? { origin: notice.origin, connected: false, lastError: notice.message, pendingPairings: [] }
    : null
}

export function resolvePublicEntry(params: {
  identityBlocked: boolean
  plan: LaunchPlan | undefined
  activeNode: PublicNodeRecord | undefined
  tunnel: ServiceNodeStatus | undefined
  ticket: RelayTicket | undefined
  gatewayPlan: Extract<LaunchPlan, { kind: 'gateway' | 'quick' }> | undefined
  quick: QuickPublicState
  lastCheckReachable: boolean
  toleratedMiss: boolean
}): PublicEntry | undefined {
  const {
    identityBlocked,
    plan,
    activeNode,
    tunnel,
    ticket,
    gatewayPlan,
    quick,
    lastCheckReachable,
    toleratedMiss,
  } = params
  if (identityBlocked) return undefined
  if (plan?.kind === 'service' && activeNode) {
    return {
      kind: 'service',
      base: plan.origin,
      connected: tunnel?.connected,
      ticket,
    }
  }
  if (gatewayPlan) {
    return {
      kind: gatewayPlan.kind,
      base: gatewayPlan.origin,
      reachable: (gatewayPlan.kind === 'gateway' || quick.phase === 'ready') && (lastCheckReachable || toleratedMiss),
    }
  }
  return undefined
}

export function resolveStatusPhase(params: {
  identityBlocked: boolean
  quickPhase: QuickPublicState['phase']
  plan: LaunchPlan | undefined
  activeNode: PublicNodeRecord | undefined
  tunnelConnected?: boolean
  enabled: boolean
  error: string | undefined
}): Status['phase'] {
  if (params.identityBlocked) return 'error'
  if (params.quickPhase === 'probing' || params.quickPhase === 'starting' || params.quickPhase === 'verifying') {
    return 'connecting'
  }
  if (params.plan?.kind === 'service' && params.activeNode) {
    return params.tunnelConnected ? 'ready' : 'connecting'
  }
  if (params.enabled) return 'ready'
  return params.error ? 'error' : 'off'
}

export function resolveActivePublicChannel(
  plan: LaunchPlan | undefined,
  quick: QuickPublicState,
): PublicChannelId | null {
  if (plan?.kind === 'quick' && quick.phase === 'ready' && quick.provider) return quick.provider
  if (plan?.kind === 'service') return 'relay'
  if (plan?.kind === 'gateway') return 'domain'
  return null
}

export interface RawStatusDevice {
  id: string
  name: string
  createdAt: number
  lastSeenAt: number
  requiresRepair?: boolean
  host?: string
  via?: 'lan' | 'public'
}

export function projectStatusDevices(
  devices: RawStatusDevice[],
  activeIds: Set<string>,
  domain: string | null | undefined,
  routeOf: (id: string) => Status['devices'][number]['route'],
  latencyOf: (id: string) => number | undefined,
): Status['devices'] {
  let domainHost: string | undefined
  if (domain) {
    try {
      domainHost = new URL(domain).host.toLowerCase()
    } catch {
      domainHost = undefined
    }
  }
  return devices
    .map(({ host, via: pairedVia, ...device }) => {
      const online = activeIds.has(device.id)
      const latencyMs = online ? latencyOf(device.id) : undefined
      return {
        ...device,
        via: pairedVia ?? (host && domainHost && host.toLowerCase() === domainHost ? 'public' : 'lan'),
        online,
        route: online ? routeOf(device.id) : undefined,
        ...(latencyMs !== undefined ? { latencyMs } : {}),
      }
    })
    .sort((a, b) => Number(b.online) - Number(a.online) || b.lastSeenAt - a.lastSeenAt || b.createdAt - a.createdAt)
}
