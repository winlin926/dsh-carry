import { setTimeout as sleep } from 'node:timers/promises'
import type { PublicNodeRecord } from '../public-node-config.js'
import type { ServiceNodeStatus } from '../service-node.js'
import type { PublicChannelId, Status } from '../shared/manage-contract.js'
import type { QuickPublicState } from './quick-public.js'
import type { LaunchPlan, Mode } from './types.js'

type PairingTicket = { token: string; expiresAt: number }
type RelayTicket = { url: string; expiresAt: number }

export type PublicEntry = { base: string; ticket?: RelayTicket }

export function pairingEntryStatus(
  local: boolean,
  qr: PairingTicket | undefined,
  lan: string[],
  publicEntry?: PublicEntry,
  options: { fingerprint?: string; hints?: string[]; holdEntry?: Mode; hasPendingPairing?: boolean } = {},
) {
  // Keep the LAN code visible until the current approval finishes.
  const selected = options.hasPendingPairing && options.holdEntry === 'lan' ? undefined : publicEntry
  const entry: Mode = selected ? 'public' : 'lan'
  if (!local) return { entry, expiresAt: undefined, links: [] }

  // Preserve the original `lan` field for older apps. Keep relay tickets on the relay.
  const hints = [...new Set(options.hints ?? lan)].slice(0, 3)
  const suffix = (base: string, relay = false) => {
    const candidates = hints.filter((origin) => origin !== base)
    if (!candidates.length) return ''
    const fields = candidates.map((origin, index) => {
      const number = index + (selected ? 1 : 2)
      return `&lan${number === 1 ? '' : number}=${encodeURIComponent(origin)}`
    })
    if (!relay && options.fingerprint) fields.push(`&fp=${options.fingerprint}`)
    return fields.join('')
  }
  const pairingUrl = (base: string) => (qr ? `${base}/pair#pair=${qr.token}${suffix(base)}` : undefined)
  if (selected) {
    const { base, ticket } = selected
    const url = ticket ? ticket.url + suffix(base, true) : pairingUrl(base)
    if (url) return { entry, expiresAt: ticket?.expiresAt ?? qr?.expiresAt, links: [{ base, url }] }
  }
  return { entry, expiresAt: qr?.expiresAt, links: lan.map((base) => ({ base, url: pairingUrl(base) })) }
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
  const domainHost = domain ? URL.parse(domain)?.host.toLowerCase() : undefined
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

/** Each revision wakes the visible phone panels, including any that missed the change between reads. */
export class PhonePanelChanges {
  revision = 0
  private changed = new AbortController()

  notify() {
    this.revision++
    this.changed.abort()
    this.changed = new AbortController()
  }

  async wait(since: unknown, signal: AbortSignal) {
    if (since !== this.revision) return
    const wake = AbortSignal.any([signal, this.changed.signal])
    try {
      await sleep(20_000, undefined, { signal: wake, ref: false })
    } catch (error) {
      if (!wake.aborted) throw error
    }
    signal.throwIfAborted()
  }
}
