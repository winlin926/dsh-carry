import type { PublicUrlFailure } from '../public-access.js'
import type { PublicNodeRecord } from '../public-node-config.js'
import type { ServiceNodeStatus } from '../service-node.js'
import type { PublicChannelId, Status } from '../shared/manage-contract.js'
import type { QuickPublicState } from './quick-public.js'
import type { LaunchPlan, Mode } from './types.js'

type PairingTicket = { token: string; expiresAt: number }
type RelayTicket = { url: string; expiresAt: number }

export function isConfirmedPublicFailure(failure: PublicUrlFailure | null | undefined): boolean {
  return failure === 'identity' || failure === 'tls' || failure === 'incompatible'
}

export type PublicEntry =
  | { kind: 'gateway' | 'quick'; base: string; reachable: boolean; confirmedFailure?: boolean }
  | { kind: 'service'; base: string; connected?: boolean; ticket?: RelayTicket }

export function pairingEntryStatus(
  local: boolean,
  qr: PairingTicket | undefined,
  lanUrls: () => string[],
  publicEntry?: PublicEntry,
  options: { preferLan?: boolean; holdEntry?: Mode; hasPendingPairing?: boolean } = {},
) {
  const service = publicEntry?.kind === 'service' ? publicEntry : undefined
  const ticket =
    service?.connected && service.ticket && service.ticket.expiresAt > Date.now() ? service.ticket : undefined
  // A fixed public gateway keeps its QR through temporary unreachable/timeout probes, but a confirmed
  // failure (identity mismatch, TLS verification failure, incompatible node) withdraws it immediately.
  // Quick tunnels only stay public while their provider reports ready and reachable (or tolerated).
  const gateway =
    publicEntry &&
    publicEntry.kind !== 'service' &&
    !publicEntry.confirmedFailure &&
    (publicEntry.kind === 'gateway' || publicEntry.reachable)
      ? publicEntry
      : undefined
  const naturalPublic = Boolean(ticket || gateway)
  // Never overwrite a user's manually chosen LAN QR, and never swap a still-valid LAN QR mid-pairing
  // when a public entry recovers in the background.
  const usePublic = naturalPublic && !options.preferLan && !(options.hasPendingPairing && options.holdEntry === 'lan')
  const entry: Mode = usePublic ? 'public' : 'lan'
  if (!local) return { entry, expiresAt: undefined, links: [] }

  const lan = lanUrls()
  const lanHint = lan[0] ? `&lan=${encodeURIComponent(lan[0])}` : ''
  const pairingUrl = (base: string, hint = false) =>
    qr ? `${base}/pair#pair=${qr.token}${hint ? lanHint : ''}` : undefined
  const publicUrl = usePublic
    ? ticket?.url
      ? `${ticket.url}${lanHint}`
      : gateway && pairingUrl(gateway.base, true)
    : undefined
  const links =
    usePublic && publicEntry && publicUrl
      ? [{ base: publicEntry.base, url: publicUrl }]
      : lan.map((base) => ({ base, url: pairingUrl(base) }))
  return { entry, expiresAt: usePublic ? (ticket?.expiresAt ?? qr?.expiresAt) : qr?.expiresAt, links }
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
      ...(tunnel?.lastErrorLocalized && { lastErrorLocalized: tunnel.lastErrorLocalized }),
      ...(notice ? { unregisterNotice: notice } : {}),
      pendingPairings: tunnel?.pendingPairings ?? [],
    }
  }
  return notice
    ? {
        origin: notice.origin,
        connected: false,
        lastError: notice.message,
        unregisterNotice: notice,
        pendingPairings: [],
      }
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
  lastCheckFailure?: PublicUrlFailure | null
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
    lastCheckFailure,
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
    const confirmedFailure = isConfirmedPublicFailure(lastCheckFailure)
    return {
      kind: gatewayPlan.kind,
      base: gatewayPlan.origin,
      confirmedFailure,
      reachable:
        !confirmedFailure &&
        (gatewayPlan.kind === 'gateway' || quick.phase === 'ready') &&
        (lastCheckReachable || toleratedMiss),
    }
  }
  return undefined
}

export function resolveStatusPhase(params: {
  identityBlocked: boolean
  quickPhase: QuickPublicState['phase']
  plan: LaunchPlan | undefined
  activeNode: Pick<PublicNodeRecord, 'kind'> | undefined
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
