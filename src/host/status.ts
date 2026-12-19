import type { PublicNodeRecord } from '../public-node-config.js'
import type { ServiceNodeStatus } from '../service-node.js'
import type { Mode } from './types.js'

type PairingTicket = { token: string; expiresAt: number }
type RelayTicket = { url: string; expiresAt: number }

type PublicEntry =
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
