import { createOutboundProxy } from '../outbound-proxy.js'
import { detectPublicNode, matchesPublicNode, nodeIdentityOf, type PublicNodeIdentityFields } from '../public-node.js'
import type { PublicNodeRecord } from '../public-node-config.js'
import { PUBLIC_IDENTITY_MESSAGE, type PublicUrlCheck } from '../public-access.js'
import type { PublicChannelId, RouteProbeResult, RouteProbesSnapshot } from '../shared/manage-contract.js'
import { detectQuickPublicTools, readTailscaleStatus, type QuickPublicProvider } from './quick-public.js'

const PROBE_TIMEOUT_MS = 4_500
const CLOUDFLARE_EDGE_PROBE_URL = 'https://1.1.1.1/cdn-cgi/trace'

type RouteProbeFetcher = (url: string, init?: RequestInit) => Promise<Response>
interface RouteTargets {
  identity: PublicNodeIdentityFields
  quickProvider: QuickPublicProvider | null
  quickReadyUrl?: string
  savedDomain?: string | null
  savedDomains: string[]
  relay?: PublicNodeRecord
}

type ProbePublicRoutesInput = RouteTargets & { proxyUrl?: string; fetch?: RouteProbeFetcher }

function realResult(started: number, error?: string): RouteProbeResult {
  return error
    ? { ok: false, error, kind: 'real' }
    : { ok: true, ms: Math.max(1, Math.round(performance.now() - started)), kind: 'real' }
}

async function measureNode(
  origin: string,
  fetch: RouteProbeFetcher,
  identity: PublicNodeIdentityFields,
  relay?: PublicNodeRecord,
): Promise<RouteProbeResult> {
  const started = performance.now()
  const found = await detectPublicNode(origin, { fetch, timeoutMs: PROBE_TIMEOUT_MS })
  if (!found.ok) return realResult(started, found.message)
  if (relay) {
    const valid =
      !relay.identityChange &&
      (!relay.node || found.node.protocol === 2) &&
      matchesPublicNode(found.node, 'service', nodeIdentityOf(relay))
    return realResult(started, valid ? undefined : '自建服务器身份与已保存的记录不一致。')
  }
  return realResult(started, matchesPublicNode(found.node, 'gateway', identity) ? undefined : PUBLIC_IDENTITY_MESSAGE)
}

async function measureEdge(fetch: RouteProbeFetcher): Promise<RouteProbeResult> {
  const started = performance.now()
  try {
    const response = await fetch(CLOUDFLARE_EDGE_PROBE_URL, {
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    const ms = Math.max(1, Math.round(performance.now() - started))
    await response.body?.cancel()
    return response.ok ? { ok: true, ms, kind: 'edge' } : { ok: false, error: `HTTP ${response.status}`, kind: 'edge' }
  } catch (failure) {
    return { ok: false, error: failure instanceof Error ? failure.message : 'unreachable', kind: 'edge' }
  }
}

function configuredTailscale(input: RouteTargets): string | null {
  if (input.quickProvider === 'tailscale' && input.quickReadyUrl) return input.quickReadyUrl
  if (input.savedDomain && /\.ts\.net$/i.test(new URL(input.savedDomain).hostname)) return input.savedDomain
  return null
}

async function resolveTailscaleProbeOrigin(input: RouteTargets): Promise<string | null> {
  const configured = configuredTailscale(input)
  if (configured) return configured
  try {
    const tools = await detectQuickPublicTools({ port: 0 })
    if (!tools.tailscale) return null
    const status = await readTailscaleStatus({ port: 0 }, tools.tailscale)
    return status.running && status.domain ? status.domain : null
  } catch {
    return null
  }
}

function fastest(entries: Record<string, RouteProbeResult>): string | null {
  let best: string | null = null
  let ms = Infinity
  for (const [id, result] of Object.entries(entries)) {
    if (result.ok && result.kind === 'real' && result.ms !== undefined && result.ms >= 0 && result.ms < ms) {
      ms = result.ms
      best = id
    }
  }
  return best
}

function rank(
  results: RouteProbesSnapshot['results'],
  domainResults: Record<string, RouteProbeResult>,
  testedAt = Date.now(),
): RouteProbesSnapshot {
  const bestDomain = fastest(domainResults)
  const domain = bestDomain ? domainResults[bestDomain] : Object.values(domainResults)[0]
  if (domain) results.domain = domain
  else delete results.domain
  return { testedAt, results, bestId: fastest(results) as PublicChannelId | null, bestDomain, domainResults }
}

export async function probePublicRoutes(input: ProbePublicRoutesInput): Promise<RouteProbesSnapshot> {
  const proxy = !input.fetch && input.proxyUrl ? createOutboundProxy(input.proxyUrl) : undefined
  const fetcher: RouteProbeFetcher =
    input.fetch ?? (proxy ? (url, init) => proxy.fetch(url, init) : (url, init) => fetch(url, init))
  const gateways = new Map<string, Promise<RouteProbeResult>>()
  const gateway = (origin: string) => {
    const result = gateways.get(origin) ?? measureNode(origin, fetcher, input.identity)
    gateways.set(origin, result)
    return result
  }
  try {
    const [tailscale, cloudflared, relay, domains] = await Promise.all([
      resolveTailscaleProbeOrigin(input).then((origin) => (origin ? gateway(origin) : undefined)),
      input.quickProvider === 'cloudflared' && input.quickReadyUrl
        ? gateway(input.quickReadyUrl)
        : measureEdge(fetcher),
      input.relay && measureNode(input.relay.url, fetcher, input.identity, input.relay),
      Promise.all(input.savedDomains.map(async (origin) => [origin, await gateway(origin)] as const)),
    ])
    return rank({ ...(tailscale && { tailscale }), cloudflared, ...(relay && { relay }) }, Object.fromEntries(domains))
  } finally {
    await proxy?.close().catch(() => undefined)
  }
}

/** Keep measurements only while their configured endpoints still match. */
export class RouteProbes {
  private snapshot?: RouteProbesSnapshot
  private targets?: RouteTargets
  /** Incremented only when sync() observes an actual target change. */
  private targetRevision = 0
  /** Incremented only when a new full probe starts; the newest full probe wins. */
  private probeRevision = 0
  /** Monotonic completion order of applied single-domain checks. */
  private checkSequence = 0
  private readonly checkApplied = new Map<string, number>()
  private readonly checks = new Map<string, symbol>()

  constructor(private readonly current: () => RouteTargets) {}

  get value(): RouteProbesSnapshot | undefined {
    if (this.targets) this.sync()
    return this.snapshot
  }

  private sync(): RouteTargets {
    const next = this.current()
    const prev = this.targets
    this.targets = next
    if (!prev) return next
    const quickChanged = prev.quickProvider !== next.quickProvider || prev.quickReadyUrl !== next.quickReadyUrl
    const relayChanged =
      prev.relay?.id !== next.relay?.id ||
      prev.relay?.lastCheckAt !== next.relay?.lastCheckAt ||
      prev.relay?.node?.id !== next.relay?.node?.id
    const savedChanged =
      prev.savedDomain !== next.savedDomain ||
      prev.savedDomains.length !== next.savedDomains.length ||
      prev.savedDomains.some((url, i) => url !== next.savedDomains[i])
    if (!quickChanged && !relayChanged && !savedChanged) return next
    ++this.targetRevision
    this.checks.clear()
    this.checkApplied.clear()
    if (this.snapshot) {
      const results = { ...this.snapshot.results }
      if (quickChanged && (prev.quickProvider === 'cloudflared' || next.quickProvider === 'cloudflared'))
        delete results.cloudflared
      if (configuredTailscale(prev) !== configuredTailscale(next)) delete results.tailscale
      if (relayChanged) delete results.relay
      const domains = Object.entries(this.snapshot.domainResults ?? {}).filter(([url]) =>
        next.savedDomains.includes(url),
      )
      this.snapshot = rank(results, Object.fromEntries(domains), this.snapshot.testedAt)
    }
    return next
  }

  async probe(proxy: () => Promise<string | undefined>): Promise<void> {
    const targets = this.sync()
    const targetRevision = this.targetRevision
    const ticket = ++this.probeRevision
    const checkFloor = this.checkSequence
    this.checks.clear()
    const result = await probePublicRoutes({ ...targets, proxyUrl: await proxy() })
    const current = this.sync()
    if (ticket !== this.probeRevision || targetRevision !== this.targetRevision) return
    const merged = {
      ...result,
      results: { ...result.results },
      domainResults: { ...result.domainResults },
    }
    const checkedAfterStart = (url: string | null | undefined): boolean =>
      Boolean(url && (this.checkApplied.get(url) ?? 0) > checkFloor)
    for (const [url, existing] of Object.entries(this.snapshot?.domainResults ?? {})) {
      if (current.savedDomains.includes(url) && checkedAfterStart(url)) merged.domainResults[url] = existing
    }
    const cloudflaredUrl = current.quickProvider === 'cloudflared' ? current.quickReadyUrl : undefined
    if (checkedAfterStart(cloudflaredUrl) && this.snapshot?.results.cloudflared) {
      merged.results.cloudflared = this.snapshot.results.cloudflared
    }
    const tailscaleUrl = configuredTailscale(current)
    if (checkedAfterStart(tailscaleUrl) && this.snapshot?.results.tailscale) {
      merged.results.tailscale = this.snapshot.results.tailscale
    }
    this.snapshot = rank(merged.results, merged.domainResults, merged.testedAt)
  }

  async check(url: string, run: () => Promise<PublicUrlCheck>): Promise<PublicUrlCheck> {
    const targets = this.sync()
    // Checks on different domains are independent. A newer check of the same URL wins.
    const ticket = Symbol()
    this.checks.set(url, ticket)
    const started = performance.now()
    let check: PublicUrlCheck
    try {
      check = await run()
      this.sync()
      if (this.checks.get(url) !== ticket) return check
    } finally {
      if (this.checks.get(url) === ticket) this.checks.delete(url)
    }
    const results = { ...this.snapshot?.results }
    const domains = { ...this.snapshot?.domainResults }
    const result = realResult(started, check.reachable ? undefined : check.error || 'unreachable')
    if (targets.savedDomains.includes(url)) domains[url] = result
    if (targets.quickProvider === 'cloudflared' && targets.quickReadyUrl === url) results.cloudflared = result
    if (configuredTailscale(targets) === url) results.tailscale = result
    this.checkSequence += 1
    this.checkApplied.set(url, this.checkSequence)
    this.snapshot = rank(results, domains)
    return check
  }

  /** Record a background domain probe result without clobbering an in-flight manual check for the same URL. */
  record(url: string, check: PublicUrlCheck, started: number): void {
    const targets = this.sync()
    if (this.checks.has(url)) return
    const results = { ...this.snapshot?.results }
    const domains = { ...this.snapshot?.domainResults }
    const result = realResult(started, check.reachable ? undefined : check.error || 'unreachable')
    let matched = false
    if (targets.savedDomains.includes(url)) {
      domains[url] = result
      matched = true
    }
    if (targets.quickProvider === 'cloudflared' && targets.quickReadyUrl === url) {
      results.cloudflared = result
      matched = true
    }
    if (configuredTailscale(targets) === url) {
      results.tailscale = result
      matched = true
    }
    if (!matched) return
    this.checkSequence += 1
    this.checkApplied.set(url, this.checkSequence)
    this.snapshot = rank(results, domains)
  }
}
