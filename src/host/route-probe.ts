import { createOutboundProxy } from '../outbound-proxy.js'
import type { PublicChannelId, RouteProbeResult, RouteProbesSnapshot } from '../shared/manage-contract.js'
import { detectQuickPublicTools, readTailscaleStatus } from './quick-public.js'

const PROBE_TIMEOUT_MS = 4_500
const CLOUDFLARE_EDGE_PROBE_URL = 'https://1.1.1.1/cdn-cgi/trace'

export type RouteProbeFetcher = (url: string, init?: RequestInit) => Promise<Response>

export interface ProbePublicRoutesInput {
  quickProvider: 'tailscale' | 'cloudflared' | null
  quickReadyUrl?: string
  savedDomain?: string | null
  savedDomains?: string[]
  relayOrigin?: string | null
  proxyUrl?: string
  fetch?: RouteProbeFetcher
}

async function measureProbe(url: string, kind: 'real' | 'edge', fetcher: RouteProbeFetcher): Promise<RouteProbeResult> {
  const started = performance.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  timer.unref?.()
  try {
    const response = await fetcher(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    })
    const ms = Math.max(1, Math.round(performance.now() - started))
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}`, kind }
    }
    return { ok: true, ms, kind }
  } catch (failure) {
    const message = failure instanceof Error ? failure.message : 'unreachable'
    return { ok: false, error: message, kind }
  } finally {
    clearTimeout(timer)
  }
}

async function resolveTailscaleProbeOrigin(input: ProbePublicRoutesInput): Promise<string | null> {
  if (input.quickProvider === 'tailscale' && input.quickReadyUrl) return input.quickReadyUrl
  if (input.savedDomain && /\.ts\.net$/i.test(new URL(input.savedDomain).hostname)) return input.savedDomain
  try {
    const tools = await detectQuickPublicTools({ port: 0 })
    if (!tools.tailscale) return null
    const status = await readTailscaleStatus({ port: 0 }, tools.tailscale)
    return status.running && status.domain ? status.domain : null
  } catch {
    return null
  }
}

/**
 * Probes configured/available public channels in parallel using the Host's outbound proxy policy.
 * Only probes saved/known origins and Cloudflare's public edge trace endpoint (never arbitrary user input).
 */
export async function probePublicRoutes(input: ProbePublicRoutesInput): Promise<RouteProbesSnapshot> {
  const proxy = !input.fetch && input.proxyUrl ? createOutboundProxy(input.proxyUrl) : undefined
  const fetcher: RouteProbeFetcher =
    input.fetch ?? (proxy ? (target, init) => proxy.fetch(target, init) : (target, init) => fetch(target, init))

  try {
    const tasks: Array<Promise<[PublicChannelId, RouteProbeResult] | null>> = []

    // 1. Tailscale
    tasks.push(
      resolveTailscaleProbeOrigin(input).then(async (origin) => {
        if (!origin) return null
        const result = await measureProbe(`${origin}/.well-known/dsh-remote`, 'real', fetcher)
        return ['tailscale', result]
      }),
    )

    // 2. Cloudflare (real active tunnel URL or edge estimate)
    const cfTarget =
      input.quickProvider === 'cloudflared' && input.quickReadyUrl
        ? { url: `${input.quickReadyUrl}/.well-known/dsh-remote`, kind: 'real' as const }
        : { url: CLOUDFLARE_EDGE_PROBE_URL, kind: 'edge' as const }
    tasks.push(measureProbe(cfTarget.url, cfTarget.kind, fetcher).then((result) => ['cloudflared', result]))

    // 3. All saved custom domains in parallel
    const customDomains = [
      ...new Set([...(input.savedDomains ?? []), ...(input.savedDomain ? [input.savedDomain] : [])]),
    ]
    const domainTasks = customDomains.map((origin) =>
      measureProbe(`${origin}/.well-known/dsh-remote`, 'real', fetcher).then((result) => [origin, result] as const),
    )

    // 4. Self-hosted relay server
    if (input.relayOrigin) {
      tasks.push(
        measureProbe(`${input.relayOrigin}/.well-known/dsh-remote`, 'real', fetcher).then((result) => [
          'relay',
          result,
        ]),
      )
    }

    const [settled, settledDomains] = await Promise.all([Promise.all(tasks), Promise.all(domainTasks)])
    const results: Partial<Record<PublicChannelId, RouteProbeResult>> = {}
    for (const item of settled) {
      if (!item) continue
      const [id, result] = item
      results[id] = result
    }

    const domainResults: Record<string, RouteProbeResult> = {}
    let bestDomain: string | null = null
    let bestDomainMs = Number.POSITIVE_INFINITY
    for (const [origin, result] of settledDomains) {
      domainResults[origin] = result
      if (result.ok && typeof result.ms === 'number' && result.ms < bestDomainMs) {
        bestDomainMs = result.ms
        bestDomain = origin
      }
    }
    if (bestDomain) {
      results.domain = domainResults[bestDomain]
    } else if (settledDomains.length > 0) {
      results.domain = settledDomains[0]![1]
    }

    const okEntries = (Object.entries(results) as Array<[PublicChannelId, RouteProbeResult]>).filter(
      ([, res]) => res.ok && typeof res.ms === 'number',
    )
    const realEntries = okEntries.filter(([, res]) => res.kind === 'real')
    const pool = realEntries.length ? realEntries : okEntries
    pool.sort((a, b) => (a[1].ms ?? Number.POSITIVE_INFINITY) - (b[1].ms ?? Number.POSITIVE_INFINITY))

    return {
      testedAt: Date.now(),
      bestId: pool[0]?.[0] ?? null,
      results,
      ...(customDomains.length ? { domainResults, bestDomain } : {}),
    }
  } finally {
    await proxy?.close().catch(() => undefined)
  }
}
