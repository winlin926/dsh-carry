import type { DiscoveryRouteHint } from '../public-node.js'
import type { LaunchPlan } from './types.js'
import { lanInterfaces } from './network.js'

/** The address picker lists all interfaces. Discovery advertises only usable hints plus an explicit choice. */
export function lanOrigins(
  port: number | undefined,
  tls: string | undefined,
  preferred: string | undefined,
): { urls: string[]; hints: string[] } {
  if (!port) return { urls: [], hints: [] }
  if (tls) return { urls: [tls], hints: [tls] }
  const { addresses, hints } = lanInterfaces()
  const origin = (ip: string) => `http://${ip}:${port}`
  const urls = addresses.map(origin)
  const first = preferred && urls.includes(preferred) ? [preferred] : []
  return { urls: [...new Set([...first, ...urls])], hints: [...new Set([...first, ...hints.map(origin)])] }
}

/** Only discovery may reuse advertised addresses. Explicit NIC selection and grants need a fresh list. */
export class LanDiscovery {
  private snapshot?: {
    plan: LaunchPlan
    tls?: string
    preferred?: string
    at: number
    origins: ReturnType<typeof lanOrigins>
  }

  refresh(plan: LaunchPlan | undefined, tls?: string, preferred?: string) {
    const origins = lanOrigins(plan?.port, tls, preferred)
    this.snapshot = plan ? { plan, tls, preferred, at: performance.now(), origins } : undefined
    return origins
  }

  routes(plan: LaunchPlan | undefined, tls?: string, preferred?: string): DiscoveryRouteHint[] {
    if (!plan) return []
    const cached = this.snapshot
    const origins =
      cached?.plan === plan &&
      cached.tls === tls &&
      cached.preferred === preferred &&
      performance.now() - cached.at < 5000
        ? cached.origins
        : this.refresh(plan, tls, preferred)
    return discoveryRoutes(plan, origins.hints)
  }
}

function discoveryRoutes(plan: LaunchPlan, hints: string[]): DiscoveryRouteHint[] {
  const routes: DiscoveryRouteHint[] = []
  const seen = new Set<string>()
  const add = (type: DiscoveryRouteHint['type'], raw: string) => {
    if (routes.length >= 8) return
    const url = URL.parse(raw)
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return
    const { origin } = url
    if (seen.has(origin)) return
    seen.add(origin)
    routes.push({ type, origin })
  }
  if (plan.kind !== 'lan') add(plan.kind === 'service' ? 'selfhost' : 'public', plan.origin)
  for (const base of hints) add('lan', base)
  return routes
}
