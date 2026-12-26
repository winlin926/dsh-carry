import type { DiscoveryRouteHint } from '../public-node.js'
import type { LaunchPlan } from './types.js'
import { lanAddresses, lanRouteHints } from './network.js'

/** The address picker lists all interfaces. Discovery advertises only usable hints plus an explicit choice. */
export function lanOrigins(
  port: number | undefined,
  tls: string | undefined,
  preferred: string | undefined,
  discovery = false,
): string[] {
  if (!port) return []
  if (tls) return [tls]
  const origin = (ip: string) => `http://${ip}:${port}`
  const bases = new Set((discovery ? lanRouteHints() : lanAddresses()).map(origin))
  if (preferred && (bases.has(preferred) || (discovery && lanAddresses().map(origin).includes(preferred)))) {
    bases.delete(preferred)
    return [preferred, ...bases]
  }
  return [...bases]
}

export function discoveryRoutes(
  plan: LaunchPlan | undefined,
  tls: string | undefined,
  preferred: string | undefined,
): DiscoveryRouteHint[] {
  if (!plan) return []
  const routes: DiscoveryRouteHint[] = []
  const seen = new Set<string>()
  const add = (type: DiscoveryRouteHint['type'], raw: string) => {
    if (routes.length >= 8) return
    let origin: string
    try {
      const url = new URL(raw)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return
      origin = url.origin
    } catch {
      return
    }
    if (seen.has(origin)) return
    seen.add(origin)
    routes.push({ type, origin })
  }
  if (plan.kind !== 'lan') add(plan.kind === 'service' ? 'selfhost' : 'public', plan.origin)
  for (const base of lanOrigins(plan.port, tls, preferred, true)) add('lan', base)
  return routes
}
