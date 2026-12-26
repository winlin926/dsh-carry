import { afterEach, expect, it, vi } from 'vitest'
import { probePublicRoutes, RouteProbes } from '../src/host/route-probe.js'
import type { PublicNodeRecord } from '../src/public-node-config.js'
import type { PublicUrlCheck } from '../src/public-access.js'

vi.mock('../src/host/quick-public.js', () => ({ detectQuickPublicTools: async () => ({}) }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const identity = { id: 'A'.repeat(43), fingerprint: 'a'.repeat(32) }
const gateway = {
  protocol: 1 as const,
  kind: 'gateway',
  hostId: identity.id,
  fingerprint: identity.fingerprint,
  name: 'QA',
  version: '1.0.1',
  capabilities: ['pairing'],
}
const saved = {
  ...gateway,
  kind: 'service',
  hostId: 'B'.repeat(43),
  fingerprint: 'b'.repeat(32),
  url: 'https://relay.example',
  id: 'relay',
  node: null,
  identityChange: null,
  lastCheckAt: null,
  addedAt: 0,
  lastCheckOk: true,
  lastCheckError: null,
  pending: false,
} as const
const relay: PublicNodeRecord = { ...saved, capabilities: ['pairing'] }
const a = 'https://a.example'
const b = 'https://b.example'
const success: PublicUrlCheck = { reachable: true, at: 1, status: 200, error: null, failure: null }
const failed: PublicUrlCheck = { reachable: false, at: 2, status: 200, error: 'wrong host', failure: 'identity' }

it('rejects maintenance pages, redirects, unrelated gateways and wrong relay identities even if the edge is fast', async () => {
  const result = await probePublicRoutes({
    identity,
    quickProvider: null,
    savedDomains: [a, b, 'https://redirect.example'],
    relay,
    fetch: async (url, init) => {
      expect(init?.redirect).toBe('manual')
      if (url.startsWith(a)) return new Response('<html>Maintenance</html>')
      if (url.startsWith(b)) return Response.json({ ...gateway, hostId: relay.hostId })
      if (url.startsWith(relay.url)) return Response.json({ ...gateway, kind: 'service' })
      if (url.includes('redirect.example')) return Response.redirect(a)
      return new Response('ok')
    },
  })
  expect(Object.values(result.domainResults!).every((result) => !result.ok)).toBe(true)
  expect(result.results.relay?.ok).toBe(false)
  expect(result.results.cloudflared).toMatchObject({ kind: 'edge', ok: true })
  expect(result.bestDomain).toBeNull()
  expect(result.bestId).toBeNull()
})

it('invalidates switched relay and temporary tunnel results without ranking the edge', async () => {
  let current: PublicNodeRecord | undefined = relay
  let active = true
  const routes = new RouteProbes(() => ({
    identity,
    quickProvider: active ? 'cloudflared' : null,
    quickReadyUrl: active ? a : undefined,
    savedDomains: [],
    relay: current,
  }))
  vi.stubGlobal('fetch', async (url: string) => Response.json(url.startsWith(a) ? gateway : relay))
  await routes.probe(async () => undefined)
  expect(routes.value?.results).toMatchObject({ cloudflared: { ok: true, kind: 'real' }, relay: { ok: true } })
  active = false
  expect(routes.value?.bestId).toBe('relay')
  current = { ...relay, id: 'other', url: b }
  expect(routes.value?.results.relay).toBeUndefined()
  expect(routes.value?.bestId).toBeNull()
})

it('reranks after domain deletion and ignores a late result from a previous check', async () => {
  let savedDomains = [a, b]
  const routes = new RouteProbes(() => ({ identity, quickProvider: null, savedDomains }))
  const clock = vi.spyOn(performance, 'now')
  clock.mockReturnValueOnce(0).mockReturnValueOnce(15).mockReturnValueOnce(20).mockReturnValueOnce(23)
  await routes.check(a, async () => success)
  await routes.check(b, async () => success)
  expect(routes.value?.bestDomain).toBe(b)
  savedDomains = [a]
  expect(routes.value).toMatchObject({ bestId: 'domain', bestDomain: a, results: { domain: { ms: 15 } } })
  const stale = Promise.withResolvers<PublicUrlCheck>()
  const pending = routes.check(a, () => stale.promise)
  await routes.check(a, async () => failed)
  stale.resolve(success)
  await pending
  expect(routes.value?.bestId).toBeNull()
  expect(routes.value?.results.domain?.ok).toBe(false)
  savedDomains = []
  expect(routes.value?.results.domain).toBeUndefined()
})

it('keeps independent concurrent checks and drops late results for a removed URL', async () => {
  let savedDomains = [a, b]
  const routes = new RouteProbes(() => ({ identity, quickProvider: null, savedDomains }))
  const first = Promise.withResolvers<PublicUrlCheck>()
  const pending = routes.check(a, () => first.promise)
  await routes.check(b, async () => failed)
  first.resolve(success)
  await pending
  expect(routes.value?.domainResults).toMatchObject({ [a]: { ok: true }, [b]: { ok: false } })
  const late = Promise.withResolvers<PublicUrlCheck>()
  const removed = routes.check(a, () => late.promise)
  savedDomains = [b]
  late.resolve(success)
  await removed
  expect(routes.value?.domainResults?.[a]).toBeUndefined()
  expect(routes.value?.bestId).toBeNull()
})

it('keeps concurrent full probe results when a single-domain check finishes during the probe', async () => {
  const probeA = Promise.withResolvers<Response>()
  let requestedA = false
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('1.1.1.1')) return new Response('ok')
    if (url.startsWith(a)) {
      requestedA = true
      return probeA.promise
    }
    if (url.startsWith(b)) return Response.json(gateway)
    throw new Error(`unexpected fetch ${url}`)
  })
  const routes = new RouteProbes(() => ({ identity, quickProvider: null, savedDomains: [a, b] }))
  const fullProbe = routes.probe(async () => undefined)
  await vi.waitFor(() => expect(requestedA).toBe(true))

  // The single-domain check completes while the full probe is still waiting on A's fetch.
  await routes.check(a, async () => failed)
  probeA.resolve(Response.json(gateway))
  await fullProbe

  expect(routes.value?.domainResults?.[a]).toMatchObject({ ok: false, error: 'wrong host' })
  expect(routes.value?.domainResults?.[b]).toMatchObject({ ok: true, kind: 'real' })
  expect(routes.value?.results.cloudflared).toMatchObject({ ok: true, kind: 'edge' })
  expect(routes.value?.bestDomain).toBe(b)
  expect(routes.value?.bestId).toBe('domain')
})
