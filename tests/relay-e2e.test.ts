import { loopbackOrigin } from '../src/upstream-http.js'
import { createHmac, createPublicKey, diffieHellman, generateKeyPairSync } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { createApp, type RemoteServerApp } from '../remote-server/src/app.js'
import { loadHostIdentity } from '../src/host-identity.js'
import { HostController } from '../src/host/controller.js'
import { createManageHandler } from '../src/host/manage.js'
import { PUBLIC_NODE_CAPABILITIES, PUBLIC_NODE_PROTOCOL_V2, type PublicNodeDiscovery } from '../src/public-node.js'
import { WebPushService } from '../src/push/index.js'
import { unifiedWorkerScript } from '../src/pwa-paths.js'
import { TEST_DISCOVERY } from './fixtures/gateway.js'

const CERT = readFileSync(resolve(import.meta.dirname, 'fixtures/lan-tls/server.pem'))
const KEY = readFileSync(resolve(import.meta.dirname, 'fixtures/lan-tls/key-1.pem'))

interface RelayFixture {
  relayApp: RemoteServerApp
  origin: string
  controller: HostController
  manage: (input: Record<string, unknown>, local?: boolean, callerDeviceId?: string) => Promise<any>
  close(): Promise<void>
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!
    await fn().catch(() => undefined)
  }
})

async function createRelayFixture(options: { sseDelayMs?: number } = {}): Promise<RelayFixture> {
  const prevTls = process.env.NODE_TLS_REJECT_UNAUTHORIZED
  const restoreTls = () => {
    if (prevTls === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prevTls
  }
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
  // Restore even if setup throws before the fixture's own close handler is registered.
  cleanups.push(async () => restoreTls())

  const root = mkdtempSync(join(tmpdir(), 'dsh-rc-relay-e2e-'))
  const hostStorage = join(root, 'host')
  const relayData = join(root, 'relay')
  mkdirSync(hostStorage, { recursive: true })
  mkdirSync(relayData, { recursive: true })

  // Real upstream HTTP server simulating DSH web UI, /assets/*, and long-thinking SSE streams.
  const upstream = createHttpServer((req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? '/'
    if (url === '/assets/main.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
      res.end('console.log("dsh-host-asset-ok");'.repeat(20))
      return
    }
    if (url === '/assets/style.css') {
      res.writeHead(200, { 'content-type': 'text/css; charset=utf-8' })
      res.end('body { color: #d97757; }')
      return
    }
    if (url === '/api/stream') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
      })
      res.write('event: open\ndata: connected\n\n')
      setTimeout(() => {
        if (!res.writableEnded) {
          res.write('event: token\ndata: reasoning-done\n\n')
          res.end()
        }
      }, options.sseDelayMs ?? 250)
      return
    }
    if (url === '/api/ping') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><html><head><title>DSH</title></head><body><h1>Host Home</h1></body></html>')
  })
  const upstreamWss = new WebSocketServer({ server: upstream, perMessageDeflate: false })
  upstreamWss.on('connection', (ws) => {
    ws.on('message', (data, binary) => ws.send(data, { binary }))
  })
  await new Promise<void>((resolveListen) => upstream.listen(0, '127.0.0.1', resolveListen))
  const upstreamPort = (upstream.address() as { port: number }).port

  // Real remote-server app wrapped with a local HTTPS server sharing its exact request/upgrade handlers.
  const relayApp = await createApp({
    env: {
      ...process.env,
      PORT: '0',
      BIND_HOST: '127.0.0.1',
      DATA_DIR: relayData,
      LOG_LEVEL: 'error',
      NODE_NAME: 'E2E Relay Node',
    },
  })
  const httpsServer = createHttpsServer({ cert: CERT, key: KEY })
  for (const listener of relayApp.server.listeners('request')) {
    httpsServer.on('request', listener as (...args: unknown[]) => void)
  }
  for (const listener of relayApp.server.listeners('upgrade')) {
    httpsServer.on('upgrade', listener as (...args: unknown[]) => void)
  }
  await new Promise<void>((resolveListen) => httpsServer.listen(0, '127.0.0.1', resolveListen))
  const relayPort = (httpsServer.address() as { port: number }).port
  const origin = `https://127.0.0.1:${relayPort}`
  // Pin public origin to the live TLS endpoint so origin checks and cookie domains align.
  ;(relayApp.config as { publicOrigin: string | null }).publicOrigin = origin

  const ctx = new Context()
  let credRecord: unknown
  const removeCreds = ctx.provide('credentials', {
    modifyRecord: async (_key: unknown, update: (value: unknown) => Promise<unknown>) => {
      const next = await update(credRecord)
      if (next !== undefined) credRecord = next
      return credRecord
    },
  })
  await ctx.plugin(Connection, {})

  const hostIdentity = await loadHostIdentity(join(hostStorage, 'host-identity.json'))
  const discovery: PublicNodeDiscovery = {
    protocol: PUBLIC_NODE_PROTOCOL_V2,
    kind: 'gateway',
    name: 'DeepSeek Harness',
    version: TEST_DISCOVERY.version,
    appCompatibility: TEST_DISCOVERY.appCompatibility,
    capabilities: [...PUBLIC_NODE_CAPABILITIES],
    node: { id: hostIdentity.hostId, fingerprint: hostIdentity.fingerprint, publicKey: hostIdentity.publicKey },
    hostId: hostIdentity.hostId,
    fingerprint: hostIdentity.fingerprint,
  }
  const pushService = new WebPushService({ storageDir: hostStorage })

  let controller!: HostController
  const manageHandler = createManageHandler(() => controller)
  controller = new HostController({
    storage: hostStorage,
    legacyStorage: join(root, 'legacy'),
    config: { gatewayPort: 0, certificateDir: join(root, 'certs') },
    hostIdentity,
    discovery,
    nodeVersion: discovery.version,
    connection: ctx.connection,
    authentication: ctx.get('connection:authentication'),
    upstreamOrigin: loopbackOrigin(upstreamPort),
    onManage: manageHandler,
    pushBridge: pushService,
  })
  await controller.init()

  const close = async () => {
    controller.markDisposed()
    await controller.stop()
    controller.disposeResources()
    pushService.dispose()
    ctx.registry.delete(Connection)
    await removeCreds()
    await new Promise<void>((resolveClose) => {
      httpsServer.close(() => resolveClose())
      httpsServer.closeAllConnections()
    })
    await relayApp.close()
    for (const client of upstreamWss.clients) client.terminate()
    upstreamWss.close()
    await new Promise<void>((resolveClose) => {
      upstream.close(() => resolveClose())
      upstream.closeAllConnections()
    })
    restoreTls()
    rmSync(root, { recursive: true, force: true })
  }
  cleanups.push(close)

  return {
    relayApp,
    origin,
    controller,
    manage: (input, local = true, callerDeviceId) => manageHandler(input, local, callerDeviceId),
    close,
  }
}

async function pairPhoneOverRelay(fixture: RelayFixture, deviceName = 'iPhone 16 · Safari') {
  const added = await fixture.manage({ action: 'addPublicNode', url: fixture.origin })
  expect(added.ok).toBe(true)
  const nodeId = added.node.id as string

  await fixture.manage({ action: 'preferences', mode: 'public', hostAlias: 'Studio Mac' })
  await fixture.manage({ action: 'setCurrentPublicNode', id: nodeId })
  await fixture.manage({ action: 'start' })

  // Wait for ServiceNode tunnel to connect and publish a live relay pairing QR link.
  let pairingUrl = ''
  await vi.waitFor(
    async () => {
      const status = await fixture.manage({ action: 'status' })
      expect(status.serviceNode?.connected).toBe(true)
      const link = status.links?.[0]?.url as string | undefined
      expect(link).toBeTruthy()
      expect(link).toContain(`${fixture.origin}/pair#`)
      pairingUrl = link!
    },
    { timeout: 10_000 },
  )

  const hash = new URL(pairingUrl).hash.slice(1)
  const ticket = new URLSearchParams(hash).get('ticket')!
  expect(ticket).toBeTruthy()

  // Simulate a phone browser using WebCrypto X25519 identity key.
  const phoneKeyPair = generateKeyPairSync('x25519')
  const clientIdentityKey = phoneKeyPair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
  const clientDeviceId = '01J7A2E3E4H5N6E70000000001'

  const configRes = await fetch(`${fixture.origin}/v1/config`, { headers: { origin: fixture.origin } })
  expect(configRes.status).toBe(200)
  const relayConfig = (await configRes.json()) as { pairingKey: string }
  const relayPublicKey = createPublicKey({
    key: Buffer.from(relayConfig.pairingKey, 'base64url'),
    format: 'der',
    type: 'spki',
  })
  const shared = diffieHellman({ privateKey: phoneKeyPair.privateKey, publicKey: relayPublicKey })
  const transcript = `DSH-RELAY-PAIR-PROOF\0v=1\0${ticket}\0${clientDeviceId}\0${clientIdentityKey}`
  const proof = createHmac('sha256', shared).update(transcript, 'utf8').digest('base64url')

  const claimRes = await fetch(`${fixture.origin}/v1/pairings/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: fixture.origin },
    body: JSON.stringify({
      ticket,
      proof,
      client: { deviceId: clientDeviceId, name: deviceName, platform: 'web', identityKey: clientIdentityKey },
    }),
  })
  expect(claimRes.status).toBe(201)
  const claimed = (await claimRes.json()) as { requestId: string; pairingToken: string }

  // Wait for the Host to receive the pending pairing request via the tunnel, then approve on desktop.
  await vi.waitFor(
    async () => {
      const status = await fixture.manage({ action: 'status' })
      expect(
        status.serviceNode?.pendingPairings?.some((p: { requestId: string }) => p.requestId === claimed.requestId),
      ).toBe(true)
    },
    { timeout: 5_000 },
  )
  await fixture.manage({ action: 'approveServicePairing', id: claimed.requestId })

  // Phone confirms on its side and receives the dsh_session cookie.
  const confirmRes = await fetch(`${fixture.origin}/v1/pairings/${claimed.requestId}/confirm`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: fixture.origin,
      'x-pairing-token': claimed.pairingToken,
    },
    body: JSON.stringify({}),
  })
  expect(confirmRes.status).toBe(200)
  const setCookies = confirmRes.headers.getSetCookie()
  const sessionSetCookie = setCookies.find((c) => c.startsWith('dsh_session='))
  expect(sessionSetCookie).toBeTruthy()
  const cookieHeader = sessionSetCookie!.split(';')[0]!

  return { cookieHeader, sessionSetCookie: sessionSetCookie!, clientDeviceId, nodeId }
}

describe('Host <-> remote-server end-to-end integration', () => {
  it('enforces the selected computer’s Android minimum over the relay and accepts the same pairing after update', async () => {
    const fixture = await createRelayFixture()
    const { cookieHeader: cookie } = await pairPhoneOverRelay(fixture, 'Android')
    const get = (path: string, version: string) =>
      fetch(fixture.origin + path, { headers: { cookie, 'user-agent': `DshCarry/${version}` } })
    expect((await get('/api/ping', '1.4.0')).status).toBe(426)
    const root = await get('/', '1.4.0')
    expect(root.headers.get('x-dsh-shell')).toBe('1')
    const page = await get('/index.html', '1.4.0')
    expect(page.status).toBe(200)
    expect(page.headers.get('x-dsh-shell')).toBeNull()
    expect(await page.text()).toContain('v1.5.0')
    expect(await (await get('/api/ping', '1.5.0')).json()).toEqual({ ok: true })
  })

  it('verifies SameSite=Lax cookie, /assets/* pass-through, SSE streaming, single-host offline /hosts redirect, and pair.revoked sync', async () => {
    const fixture = await createRelayFixture({ sseDelayMs: 180 })
    const { cookieHeader, sessionSetCookie } = await pairPhoneOverRelay(fixture)

    // 1. Session cookie uses SameSite=Lax (preserving login across external links / camera scans).
    expect(sessionSetCookie).toContain('SameSite=Lax')
    expect(sessionSetCookie).not.toContain('SameSite=Strict')
    expect(sessionSetCookie).toContain('HttpOnly')
    expect(sessionSetCookie).toContain('Secure')

    // 2. Host static assets under /assets/* proxy transparently through remote-server.
    const jsRes = await fetch(`${fixture.origin}/assets/main.js`, { headers: { cookie: cookieHeader } })
    expect(jsRes.status).toBe(200)
    expect(await jsRes.text()).toContain('dsh-host-asset-ok')

    const cssRes = await fetch(`${fixture.origin}/assets/style.css`, { headers: { cookie: cookieHeader } })
    expect(cssRes.status).toBe(200)
    expect(await cssRes.text()).toContain('#d97757')

    // 3. SSE streams pass through live without premature timeout.
    const sseRes = await fetch(`${fixture.origin}/api/stream`, { headers: { cookie: cookieHeader } })
    expect(sseRes.status).toBe(200)
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream')
    const sseBody = await sseRes.text()
    expect(sseBody).toContain('event: open')
    expect(sseBody).toContain('event: token')
    expect(sseBody).toContain('reasoning-done')

    // Verify Host registered with hostAlias and recorded the paired relay device.
    const hostsRes = await fetch(`${fixture.origin}/v1/hosts`, { headers: { cookie: cookieHeader } })
    expect(hostsRes.status).toBe(200)
    const hostsData = (await hostsRes.json()) as { hosts: Array<{ hostId: string; name: string; online: boolean }> }
    expect(hostsData.hosts).toHaveLength(1)
    expect(hostsData.hosts[0]!.online).toBe(true)
    expect(hostsData.hosts[0]!.name).toBe('Studio Mac')

    // Verify /rc/pwa-sw.js proxies the Host's unified Web Push + Workspace Preview Service Worker when online.
    const swRes = await fetch(`${fixture.origin}/rc/pwa-sw.js`, { headers: { cookie: cookieHeader } })
    expect(swRes.status).toBe(200)
    expect(await swRes.text()).toBe(unifiedWorkerScript())

    // 4. Desktop revokes the relay device -> Host sends pair.revoked over tunnel -> remote-server clears the relationship
    // and deletes the orphaned device session (B-4) because no paired hosts remain.
    const statusBeforeRevoke = await fixture.manage({ action: 'status' })
    const relayDevice = statusBeforeRevoke.devices.find((d: { id: string }) => d.id.startsWith('relay-'))
    expect(relayDevice).toBeTruthy()
    await fixture.manage({ action: 'revoke', id: relayDevice.id })

    await vi.waitFor(
      async () => {
        const res = await fetch(`${fixture.origin}/v1/hosts`, { headers: { cookie: cookieHeader } })
        expect(res.status).toBe(401)
      },
      { timeout: 5_000 },
    )
  }, 30_000)

  it('redirects single-host offline HTML GET / to /hosts while keeping 503 for API calls', async () => {
    const fixture = await createRelayFixture()
    const { cookieHeader } = await pairPhoneOverRelay(fixture)

    // Verify home page loads while Host is online.
    const onlineHome = await fetch(`${fixture.origin}/`, {
      headers: { cookie: cookieHeader, accept: 'text/html' },
      redirect: 'manual',
    })
    expect(onlineHome.status).toBe(200)

    // Stop the Host (simulating computer sleeping or DSH closed).
    await fixture.manage({ action: 'stop' })
    await vi.waitFor(
      async () => {
        const res = await fetch(`${fixture.origin}/v1/hosts`, { headers: { cookie: cookieHeader } })
        const data = (await res.json()) as { hosts: Array<{ online: boolean }> }
        expect(data.hosts).toHaveLength(1)
        expect(data.hosts[0]!.online).toBe(false)
      },
      { timeout: 5_000 },
    )

    // Browser opening HTML home page gets a friendly 302 redirect to /hosts (never raw 503 JSON).
    const offlineHtml = await fetch(`${fixture.origin}/`, {
      headers: { cookie: cookieHeader, accept: 'text/html,application/xhtml+xml' },
      redirect: 'manual',
    })
    expect(offlineHtml.status).toBe(302)
    expect(offlineHtml.headers.get('location')).toBe('/hosts')

    // Non-HTML API calls still receive 503 HOST_OFFLINE.
    const offlineApi = await fetch(`${fixture.origin}/api/ping`, {
      headers: { cookie: cookieHeader, accept: 'application/json' },
      redirect: 'manual',
    })
    expect(offlineApi.status).toBe(503)
  }, 30_000)

  it('delivers gzip-compressed HTTP responses and permessage-deflate large WebSocket frames end-to-end over relay', async () => {
    const fixture = await createRelayFixture()
    const { cookieHeader } = await pairPhoneOverRelay(fixture)

    // 1. Raw HTTPS request with accept-encoding: gzip receives gzip-encoded wire payload and decodes cleanly.
    const url = new URL('/assets/main.js', fixture.origin)
    const rawHttp = await new Promise<{ status: number; encoding: string | undefined; body: Buffer }>(
      (resolveReq, rejectReq) => {
        const req = httpsRequest(
          {
            hostname: url.hostname,
            port: Number(url.port),
            path: url.pathname,
            method: 'GET',
            headers: {
              host: url.host,
              cookie: cookieHeader,
              'accept-encoding': 'gzip',
            },
          },
          (res) => {
            const chunks: Buffer[] = []
            res.on('data', (c) => chunks.push(Buffer.from(c)))
            res.on('end', () =>
              resolveReq({
                status: res.statusCode ?? 0,
                encoding: res.headers['content-encoding'],
                body: Buffer.concat(chunks),
              }),
            )
            res.on('error', rejectReq)
          },
        )
        req.on('error', rejectReq)
        req.end()
      },
    )
    expect(rawHttp.status).toBe(200)
    expect(rawHttp.encoding).toBe('gzip')
    expect(gunzipSync(rawHttp.body).toString('utf8')).toContain('dsh-host-asset-ok')

    // 2. Client WebSocket negotiates permessage-deflate and round-trips >= 1024-byte payloads through TunnelHub.
    const ws = new WebSocket(`${fixture.origin.replace('https:', 'wss:')}/api/remote.mux`, {
      headers: { cookie: cookieHeader, origin: fixture.origin },
      perMessageDeflate: true,
    })
    cleanups.push(async () => ws.terminate())
    await once(ws, 'open')
    expect(ws.extensions).toContain('permessage-deflate')

    const largeMessage = 'relay-ws-deflate-payload:'.repeat(80)
    expect(Buffer.byteLength(largeMessage)).toBeGreaterThanOrEqual(1024)
    ws.send(largeMessage)
    const [reply] = await once(ws, 'message')
    expect(String(reply)).toBe(largeMessage)
    ws.close()
  }, 30_000)
})
