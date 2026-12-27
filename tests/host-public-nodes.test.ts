import { expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import * as Plugin from '../src/index.js'
import { Gateway, MANAGE_PATH } from '../src/gateway.js'
import { IDLE_MS, PairingService } from '../src/pairing.js'
import { PUBLIC_PORT } from '../src/public-access.js'
import { ServiceNode } from '../src/service-node.js'
import { TUNNEL_PATH, decodeTunnelFrame, encodeTunnelFrame, type TunnelFrame } from '../src/remote/tunnel-protocol.js'
import { identityOfPublicKey } from '../src/host-identity.js'
import { lanOrigins } from '../src/host/discovery.js'
import { pairingEntryStatus } from '../src/host/status.js'
import type { PublicNodeIdentity } from '../src/public-node.js'
import { randomBytes, generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttpsServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type WebSocket, WebSocketServer } from 'ws'
import type { QuickPublicOpening } from '../src/host/quick-public.js'

/** One-click tunnels are stubbed at the provider boundary; everything else is the real Host. */
const tunnel = vi.hoisted(() => ({
  opening: undefined as { provider: 'tailscale' | 'cloudflared'; url: string } | undefined,
  stopped: 0,
}))
vi.mock('../src/host/quick-public.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/host/quick-public.js')>()
  return {
    ...actual,
    detectQuickPublicTools: async () => ({}),
    openQuickPublic: async (): Promise<QuickPublicOpening> => {
      const opening = tunnel.opening
      if (!opening) throw new actual.QuickPublicError('没有可用的隧道。')
      return {
        provider: opening.provider,
        tunnel: {
          url: opening.url,
          stop: async () => {
            tunnel.stopped += 1
          },
        },
      }
    },
    waitForPublicEntry: async () => true,
  }
})

const OWNER = { principal: { kind: 'owner' } } as Connection.PeerScope

interface Harness {
  command: (action: string, fields?: Record<string, unknown>) => Promise<any>
  ctx: Context
  storage: string
  folder: string
}

/** The Host names its profile; store the fixture under the same directory the plugin will use. */
function storageOf(folder: string): string {
  return join(folder, 'dsh-remote-connect', String(process.env.DSH_PROFILE || 'default'))
}

async function withHost(run: (harness: Harness) => Promise<void>, prepare?: (storage: string) => void): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'dsh-rc-nodes-')),
    previous = process.env.DSH_HOME
  process.env.DSH_HOME = folder
  const storage = storageOf(folder)
  mkdirSync(storage, { recursive: true })
  prepare?.(storage)
  const ctx = new Context()
  let record: unknown
  const removeCredentials = ctx.provide('credentials', {
    modifyRecord: async (_key: unknown, update: (value: unknown) => Promise<unknown>) => {
      const next = await update(record)
      if (next !== undefined) record = next
      return record
    },
  })
  try {
    await ctx.plugin(Connection, {})
    await ctx.plugin(Plugin, { certificateDir: join(folder, 'certificates') })
    const command = async (action: string, fields: Record<string, unknown> = {}): Promise<any> => {
      const response = await ctx.connection.createSharedFetchHandler('/api').fetch(
        new Request('http://desktop.internal' + MANAGE_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action, ...fields }),
        }),
        OWNER,
      )
      const data = await response.json()
      return { ...data, status: response.status }
    }
    await vi.waitFor(async () => expect((await command('status')).status).toBe(200), {
      timeout: 5000,
    })
    await run({ command, ctx, storage, folder })
  } finally {
    ctx.registry.delete(Plugin)
    ctx.registry.delete(Connection)
    await new Promise((resolve) => setTimeout(resolve, 100))
    await removeCredentials()
    vi.restoreAllMocks()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(folder, { recursive: true, force: true })
  }
}

/** A real Ed25519 key is the only way to build a protocol-2 node identity the plugin will trust. */
function nodeIdentity(): PublicNodeIdentity {
  const der = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' })
  const derived = identityOfPublicKey(der)
  return { id: derived.hostId, fingerprint: derived.fingerprint, publicKey: der.toString('base64url') }
}
const NODE_A = nodeIdentity()
const NODE_B = nodeIdentity()

interface DiscoveryOptions {
  kind?: 'gateway' | 'service'
  name?: string
  version?: string
  identity?: PublicNodeIdentity
}
/** The protocol-2 document a node serves: the node identity plus the flat aliases ≤0.5.0 clients read. */
function discovery(options: DiscoveryOptions = {}): Response {
  const node = options.identity ?? NODE_A
  return Response.json({
    protocol: 2,
    kind: options.kind ?? 'service',
    name: options.name ?? '测试自建服务器',
    version: options.version ?? '1.2.3',
    capabilities: ['pairing', 'cache'],
    node,
    hostId: node.id,
    fingerprint: node.fingerprint,
  })
}
/** A node that never upgraded still answers protocol 1 with the flat identity only. */
function legacyDiscovery(
  options: {
    kind?: 'gateway' | 'service'
    name?: string
    version?: string
    hostId?: string
    fingerprint?: string
  } = {},
): Response {
  return Response.json({
    protocol: 1,
    kind: options.kind ?? 'gateway',
    name: options.name ?? '旧版自建服务器',
    version: options.version ?? '0.5.1',
    capabilities: ['pairing', 'cache'],
    hostId: options.hostId ?? 'A'.repeat(43),
    fingerprint: options.fingerprint ?? 'a'.repeat(32),
  })
}
/** detectPublicNode uses the process-wide fetch; the suite stubs it instead of starting an HTTPS node. */
function stubDiscovery(handler: (url: string) => Response): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
    handler(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url),
  )
}

interface FakeServiceNode {
  origin: string
  pairings: Array<{ authorization: string | undefined; body: Record<string, unknown> }>
  tickets: string[]
  revocations: string[]
  unregistrations: Array<{ authorization: string | undefined; method: string; path: string }>
  sendFrame: (frame: TunnelFrame) => void
  close: () => Promise<void>
}

/** A real HTTPS node: the Host registers there, opens the tunnel and asks it for pairing tickets. */
async function startFakeServiceNode(
  options: {
    pairing?: (attempt: number) => { status: number; json?: unknown }
    unregister?: (attempt: number) => { status: number; json?: unknown }
  } = {},
): Promise<FakeServiceNode> {
  const key = readFileSync(new URL('./fixtures/lan-tls/key-1.pem', import.meta.url))
  const cert = readFileSync(new URL('./fixtures/lan-tls/server.pem', import.meta.url))
  const pairings: FakeServiceNode['pairings'] = []
  const tickets: string[] = []
  const revocations: string[] = []
  const unregistrations: FakeServiceNode['unregistrations'] = []
  let registrations = 0
  const server = createHttpsServer({ key, cert }, (req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      let body: Record<string, unknown> = {}
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>
      } catch {
        /* an empty body is valid */
      }
      if (req.method === 'POST' && req.url === '/v1/hosts') {
        registrations += 1
        res.writeHead(201, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            credential: `node-credential-${registrations}`,
            host: { hostId: String(body.deviceId ?? '') },
          }),
        )
        return
      }
      if (req.method === 'POST' && req.url === '/v1/pairings') {
        pairings.push({ authorization: req.headers.authorization, body })
        const ticket = randomBytes(32).toString('base64url')
        tickets.push(ticket)
        const answer = options.pairing?.(pairings.length) ?? {
          status: 201,
          json: { ticket, expiresAt: Date.now() + 300_000 },
        }
        res.writeHead(answer.status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(answer.json ?? {}))
        return
      }
      if (req.method === 'DELETE' && req.url && req.url.startsWith('/v1/hosts/')) {
        unregistrations.push({ authorization: req.headers.authorization, method: 'DELETE', path: req.url })
        const answer = options.unregister?.(unregistrations.length) ?? { status: 204 }
        if (answer.json === undefined) {
          res.writeHead(answer.status)
          res.end()
        } else {
          res.writeHead(answer.status, { 'content-type': 'application/json' })
          res.end(JSON.stringify(answer.json))
        }
        return
      }
      res.writeHead(404)
      res.end()
    })
  })
  const wss = new WebSocketServer({ noServer: true })
  const sockets = new Set<WebSocket>()
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {})
    if (req.url !== TUNNEL_PATH) {
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      sockets.add(ws)
      ws.on('error', () => {})
      ws.on('close', () => sockets.delete(ws))
      // Like the real relay: answer Host pings with pong once the tunnel is accepted.
      ws.on('message', (data, isBinary) => {
        if (!isBinary) return
        try {
          const buffer = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data)
          const { frame } = decodeTunnelFrame(buffer)
          if (frame.t === 'ping') ws.send(encodeTunnelFrame({ t: 'pong', at: frame.at }))
          if (frame.t === 'pair.revoked') {
            revocations.push(frame.clientDeviceId)
            ws.send(encodeTunnelFrame(frame))
          }
        } catch {
          /* tests send only valid frames */
        }
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('假节点没有监听端口。')
  return {
    origin: `https://127.0.0.1:${address.port}`,
    pairings,
    tickets,
    revocations,
    unregistrations,
    sendFrame: (frame) => {
      const encoded = encodeTunnelFrame(frame)
      for (const ws of sockets) ws.send(encoded, { binary: true })
    },
    close: async () => {
      for (const ws of sockets) {
        try {
          ws.terminate()
        } catch {
          /* already gone */
        }
      }
      wss.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

/**
 * This suite runs a self-signed loopback node; the TLS check is relaxed for that test only. A real
 * service node is reached over its own valid HTTPS certificate.
 */
function allowSelfSignedTls(): () => void {
  const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
  return () => {
    if (previous === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous
  }
}

/** Discovery probes stay stubbed; every other request reaches the loopback node. */
function stubDiscoveryAndNetwork(): void {
  const realFetch = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith('/.well-known/dsh-remote')) return discovery()
    return realFetch(input, init)
  })
}

it('migrates the old public URL into a pending candidate, never into the current node', () =>
  withHost(
    async ({ command }) => {
      const state = await command('status')
      expect(state.publicUrl).toBe('https://old.example.com')
      expect(state.publicNodes).toMatchObject({ current: null, pendingReview: true })
      expect(state.publicNodes.list).toHaveLength(1)
      expect(state.publicNodes.list[0]).toMatchObject({ url: 'https://old.example.com', kind: null, pending: true })
    },
    (storage) =>
      writeFileSync(join(storage, 'public-url.json'), JSON.stringify({ publicUrl: 'https://old.example.com' })),
  ))

it('refuses to store a node that cannot be detected or is not HTTPS', () =>
  withHost(async ({ command, storage }) => {
    stubDiscovery(() => new Response('busy', { status: 503 }))
    const failed = await command('addPublicNode', { url: 'https://down.example.com' })
    expect(failed).toMatchObject({ status: 200, ok: false })
    expect(failed.message).toBe('节点发现接口返回 HTTP 503。')
    // Nothing was persisted, so a later retry is judged only by the probe.
    expect((await command('status')).publicNodes).toEqual({ current: null, list: [], pendingReview: false })
    expect(existsSync(join(storage, 'public-nodes.json'))).toBe(false)
    const insecure = await command('addPublicNode', { url: 'http://plain.example.com' })
    expect(insecure).toMatchObject({ status: 200, ok: false })
    expect(insecure.message).toBe('自建服务器必须使用 https:// 地址。')
    const empty = await command('addPublicNode', {})
    expect(empty).toMatchObject({ status: 400, error: '请填写自建服务器地址。' })
  }))

it('adds a detected service node, refuses duplicates, and shows it as the connecting current node', () =>
  withHost(async ({ command, storage }) => {
    stubDiscovery(() => discovery())
    const added = await command('addPublicNode', { url: 'https://service.example.com' })
    expect(added).toMatchObject({ status: 200, ok: true })
    expect(added.node).toMatchObject({
      url: 'https://service.example.com',
      kind: 'service',
      name: '测试自建服务器',
      version: '1.2.3',
      protocol: 2,
      node: NODE_A,
      hostId: null,
      fingerprint: null,
      pending: false,
      lastCheckOk: true,
      identityChange: null,
    })
    const stored = JSON.parse(readFileSync(join(storage, 'public-nodes.json'), 'utf8'))
    expect(stored).toMatchObject({ version: 2, current: null })
    expect(stored.nodes).toHaveLength(1)
    expect(stored.nodes[0]).toMatchObject({ protocol: 2, node: NODE_A, hostId: null, fingerprint: null })
    const duplicate = await command('addPublicNode', { url: 'https://service.example.com' })
    expect(duplicate).toMatchObject({
      status: 200,
      ok: false,
      code: 'duplicate',
      message: '该自建服务器已存在。',
      localized: { en: 'This server has already been added.' },
    })
    const state = await command('status')
    expect(state.publicNodes).toMatchObject({ current: null, pendingReview: false })
    expect(state.publicNodes.list).toHaveLength(1)
    // A service node is not connected before the public entry is opened; the panel still names it.
    expect(state.serviceNode).toBeNull()
    expect(state.phase).toBe('off')
  }))

it('re-checks a node and records both the successful and the failed probe', () =>
  withHost(async ({ command }) => {
    stubDiscovery(() => discovery({ kind: 'gateway', version: '1.0.0' }))
    const added = await command('addPublicNode', { url: 'https://gateway.example.com' })
    stubDiscovery(() => discovery({ kind: 'gateway', version: '2.0.0' }))
    const checked = await command('checkPublicNode', { id: added.node.id })
    expect(checked).toMatchObject({ status: 200, ok: true })
    expect(checked.node).toMatchObject({ version: '2.0.0', lastCheckOk: true, lastCheckError: null, pending: false })
    expect(checked.node.lastCheckAt).toEqual(expect.any(Number))
    stubDiscovery(() => new Response('down', { status: 502 }))
    const failed = await command('checkPublicNode', { id: added.node.id })
    expect(failed).toMatchObject({ status: 200, ok: false, message: '节点发现接口返回 HTTP 502。' })
    const listed = (await command('status')).publicNodes.list
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({
      lastCheckOk: false,
      lastCheckError: '节点发现接口返回 HTTP 502。',
      version: '2.0.0',
    })
    expect(await command('checkPublicNode', { id: 'missing' })).toMatchObject({
      status: 400,
      error: '自建服务器不存在。',
    })
  }))

it('still adds a protocol-1 node and records its flat identity', () =>
  withHost(async ({ command, storage }) => {
    stubDiscovery(() => legacyDiscovery({ kind: 'gateway' }))
    const added = await command('addPublicNode', { url: 'https://old.example.com' })
    expect(added).toMatchObject({ status: 200, ok: true })
    expect(added.node).toMatchObject({
      protocol: 1,
      node: null,
      hostId: 'A'.repeat(43),
      fingerprint: 'a'.repeat(32),
      kind: 'gateway',
      pending: false,
    })
    const stored = JSON.parse(readFileSync(join(storage, 'public-nodes.json'), 'utf8'))
    expect(stored).toMatchObject({ version: 2, current: null })
    expect(stored.nodes[0]).toMatchObject({ node: null, hostId: 'A'.repeat(43), fingerprint: 'a'.repeat(32) })
  }))

it('adopts the first node identity silently and records a later change as a blocked state', () =>
  withHost(async ({ command }) => {
    stubDiscovery(() => discovery())
    const added = await command('addPublicNode', { url: 'https://service.example.com' })
    expect(added.node).toMatchObject({
      protocol: 2,
      node: NODE_A,
      hostId: null,
      fingerprint: null,
      identityChange: null,
    })
    // Re-checking against the same identity is a plain successful probe, not a review request.
    const checked = await command('checkPublicNode', { id: added.node.id })
    expect(checked).toMatchObject({ status: 200, ok: true })
    expect(checked.node).toMatchObject({ protocol: 2, node: NODE_A, lastCheckOk: true })
    stubDiscovery(() => discovery({ identity: NODE_B }))
    const changed = await command('checkPublicNode', { id: added.node.id })
    expect(changed).toMatchObject({ status: 200, ok: false, message: '节点身份已变化，需要重新确认。' })
    const listed = (await command('status')).publicNodes.list[0]
    expect(listed).toMatchObject({
      node: NODE_A,
      protocol: 2,
      hostId: null,
      fingerprint: null,
      lastCheckOk: false,
      lastCheckError: '节点身份已变化，需要重新确认。',
      identityChange: { from: NODE_A, to: NODE_B },
    })
    expect(listed.identityChange.detectedAt).toEqual(expect.any(Number))
    // A second probe must not rotate the stored identity: the user decides from the panel.
    expect((await command('checkPublicNode', { id: added.node.id })).message).toBe(
      '自建服务器的身份已变化，请先在面板确认。',
    )
    expect((await command('status')).publicNodes.list[0].node).toEqual(NODE_A)
  }))

it('blocks a current node whose identity changed until the panel confirms it', () =>
  withHost(async ({ command }) => {
    stubDiscovery(() => discovery())
    const added = await command('addPublicNode', { url: 'https://service.example.com' })
    await command('setCurrentPublicNode', { id: added.node.id })
    await command('preferences', { mode: 'public' })
    stubDiscovery(() => discovery({ identity: NODE_B }))
    await command('checkPublicNode', { id: added.node.id })
    const blocked = await command('status')
    expect(blocked).toMatchObject({
      phase: 'error',
      links: [],
      error: '自建服务器的身份已变化，请先在面板确认。',
      lastError: '自建服务器的身份已变化，请先在面板确认。',
    })
    expect(blocked.qr).toBeUndefined()
    expect(blocked.serviceNode).toMatchObject({ connected: false })
    expect(blocked.expiresAt).toBeUndefined()
    expect(await command('refresh')).toMatchObject({ status: 400, error: '自建服务器的身份已变化，请先在面板确认。' })
    expect(await command('start')).toMatchObject({ status: 400, error: '自建服务器的身份已变化，请先在面板确认。' })
    expect(await command('setCurrentPublicNode', { id: added.node.id })).toMatchObject({
      status: 400,
      error: '自建服务器的身份已变化，请先在面板确认。',
    })
    // Confirming adopts the identity the node presents now; the next probe agrees and the block clears.
    stubDiscovery(() => discovery({ identity: NODE_B }))
    const confirmed = await command('confirmPublicNodeIdentity', { id: added.node.id })
    expect(confirmed).toMatchObject({ status: 200, ok: true })
    expect(confirmed.node).toMatchObject({ protocol: 2, node: NODE_B, identityChange: null, lastCheckOk: true })
    const recovered = await command('status')
    expect(recovered.publicNodes.list[0]).toMatchObject({ node: NODE_B, identityChange: null, lastCheckOk: true })
    expect(recovered.error).toBeUndefined()
    expect(recovered.phase).toBe('off')
  }))

it('keeps a confirmed identity when the follow-up probe fails', () =>
  withHost(async ({ command }) => {
    stubDiscovery(() => discovery())
    const added = await command('addPublicNode', { url: 'https://service.example.com' })
    stubDiscovery(() => discovery({ identity: NODE_B }))
    await command('checkPublicNode', { id: added.node.id })
    stubDiscovery(() => new Response('down', { status: 503 }))
    const confirmed = await command('confirmPublicNodeIdentity', { id: added.node.id })
    expect(confirmed).toMatchObject({ status: 200, ok: true })
    expect(confirmed.node).toMatchObject({
      node: NODE_B,
      identityChange: null,
      lastCheckOk: false,
      lastCheckError: '节点发现接口返回 HTTP 503。',
    })
    expect((await command('status')).publicNodes.list[0].node).toEqual(NODE_B)
  }))

it('requires a fresh confirmation before a protocol-1 confirmation can switch to a different protocol-2 key', () =>
  withHost(async ({ command }) => {
    stubDiscovery(() => legacyDiscovery({ kind: 'gateway' }))
    const added = await command('addPublicNode', { url: 'https://upgraded.example.com' })
    expect(added).toMatchObject({ status: 200, ok: true })
    stubDiscovery(() => legacyDiscovery({ hostId: 'B'.repeat(43), fingerprint: 'b'.repeat(32) }))
    const changed = await command('checkPublicNode', { id: added.node.id })
    expect(changed).toMatchObject({ status: 200, ok: false, message: '节点身份已变化，需要重新确认。' })

    // The node upgraded while the identity change was waiting for confirmation.
    stubDiscovery(() => discovery({ kind: 'gateway', identity: NODE_B }))
    const confirmed = await command('confirmPublicNodeIdentity', { id: added.node.id })
    expect(confirmed).toMatchObject({ status: 200, ok: true })
    expect(confirmed.node).toMatchObject({
      protocol: 1,
      node: null,
      hostId: 'B'.repeat(43),
      fingerprint: 'b'.repeat(32),
      identityChange: { from: { id: 'B'.repeat(43), fingerprint: 'b'.repeat(32) }, to: NODE_B },
      lastCheckOk: false,
      lastCheckError: '节点身份已变化，需要重新确认。',
    })
    expect((await command('status')).publicNodes.list[0]).toMatchObject({
      protocol: 1,
      node: null,
      hostId: 'B'.repeat(43),
      fingerprint: 'b'.repeat(32),
      identityChange: { to: NODE_B },
    })

    const reconfirmed = await command('confirmPublicNodeIdentity', { id: added.node.id })
    expect(reconfirmed).toMatchObject({ status: 200, ok: true })
    expect(reconfirmed.node).toMatchObject({
      protocol: 2,
      node: NODE_B,
      hostId: null,
      fingerprint: null,
      identityChange: null,
      lastCheckOk: true,
      lastCheckError: null,
    })
    expect((await command('status')).publicNodes.list[0]).toMatchObject({
      protocol: 2,
      node: NODE_B,
      hostId: null,
      fingerprint: null,
      identityChange: null,
    })
  }))

it('blocks a protocol-1 node that presents a different protocol-2 identity until it is confirmed', () =>
  withHost(async ({ command }) => {
    stubDiscovery(() => legacyDiscovery({ kind: 'gateway' }))
    const added = await command('addPublicNode', { url: 'https://changed.example.com' })
    expect(added.node).toMatchObject({ protocol: 1, hostId: 'A'.repeat(43), fingerprint: 'a'.repeat(32) })
    stubDiscovery(() => discovery({ kind: 'gateway', identity: NODE_B }))
    const changed = await command('checkPublicNode', { id: added.node.id })
    expect(changed).toMatchObject({ status: 200, ok: false, message: '节点身份已变化，需要重新确认。' })
    expect((await command('status')).publicNodes.list[0]).toMatchObject({
      protocol: 1,
      node: null,
      hostId: 'A'.repeat(43),
      fingerprint: 'a'.repeat(32),
      identityChange: { to: NODE_B },
    })
    expect((await command('setCurrentPublicNode', { id: added.node.id })).status).toBe(400)
  }))

it('upgrades a protocol-1 node to protocol-2 without another confirmation when the identity values match', () =>
  withHost(async ({ command }) => {
    stubDiscovery(() => legacyDiscovery({ kind: 'gateway', hostId: NODE_B.id, fingerprint: NODE_B.fingerprint }))
    const added = await command('addPublicNode', { url: 'https://same.example.com' })
    expect(added.node).toMatchObject({ protocol: 1, hostId: NODE_B.id, fingerprint: NODE_B.fingerprint })
    stubDiscovery(() => discovery({ kind: 'gateway', identity: NODE_B }))
    const checked = await command('checkPublicNode', { id: added.node.id })
    expect(checked).toMatchObject({ status: 200, ok: true })
    expect(checked.node).toMatchObject({ protocol: 2, node: NODE_B, hostId: null, fingerprint: null })
  }))

it('reconciles the service tunnel after confirming a changed identity even when the follow-up probe fails', async () => {
  const restoreTls = allowSelfSignedTls()
  const fake = await startFakeServiceNode()
  const realFetch = globalThis.fetch
  let discoveryResponse: () => Response = () => discovery({ kind: 'service', identity: NODE_A })
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith('/.well-known/dsh-remote')) return discoveryResponse()
    return realFetch(input, init)
  })
  try {
    await withHost(async ({ command }) => {
      const added = await command('addPublicNode', { url: fake.origin })
      expect(added).toMatchObject({ status: 200, ok: true })
      await command('setCurrentPublicNode', { id: added.node.id })
      await command('preferences', { mode: 'public' })
      const listen = vi.spyOn(Gateway.prototype, 'listen').mockImplementation(async function (
        this: Gateway,
      ): Promise<number> {
        this.port = 45871
        return 45871
      })
      try {
        await command('start')
        await vi.waitFor(async () => expect((await command('status')).serviceNode?.connected).toBe(true), {
          timeout: 8000,
        })

        discoveryResponse = () => discovery({ kind: 'service', identity: NODE_B })
        const changed = await command('checkPublicNode', { id: added.node.id })
        expect(changed).toMatchObject({ status: 200, ok: false, message: '节点身份已变化，需要重新确认。' })
        await vi.waitFor(async () => {
          const blocked = await command('status')
          expect(blocked.publicNodes.list[0]).toMatchObject({ identityChange: { to: NODE_B } })
          expect(blocked.serviceNode).toMatchObject({ connected: false })
        })

        // The confirmation's own follow-up probe fails; reconcile must still rebuild the tunnel.
        discoveryResponse = () => new Response('down', { status: 503 })
        const confirmed = await command('confirmPublicNodeIdentity', { id: added.node.id })
        expect(confirmed).toMatchObject({ status: 200, ok: true })
        expect(confirmed.node).toMatchObject({
          node: NODE_B,
          identityChange: null,
          lastCheckOk: false,
          lastCheckError: '节点发现接口返回 HTTP 503。',
        })
        await vi.waitFor(async () => expect((await command('status')).serviceNode?.connected).toBe(true), {
          timeout: 8000,
        })

        // A later successful probe agrees with the confirmed record and leaves the tunnel connected.
        discoveryResponse = () => discovery({ kind: 'service', identity: NODE_B })
        const checked = await command('checkPublicNode', { id: added.node.id })
        expect(checked).toMatchObject({ status: 200, ok: true })
        expect(checked.node).toMatchObject({ node: NODE_B, lastCheckOk: true, identityChange: null })
        expect(await command('status')).toMatchObject({
          serviceNode: { connected: true },
          publicNodes: { current: added.node.id },
        })
      } finally {
        await command('stop').catch(() => undefined)
        listen.mockRestore()
      }
    })
  } finally {
    restoreTls()
    await fake.close()
  }
})

it('clears the running service tunnel when a successful check reports the node is now a gateway', async () => {
  const restoreTls = allowSelfSignedTls()
  const fake = await startFakeServiceNode()
  const realFetch = globalThis.fetch
  let discoveryResponse: () => Response = () => discovery({ kind: 'service', identity: NODE_A })
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith('/.well-known/dsh-remote')) return discoveryResponse()
    return realFetch(input, init)
  })
  try {
    await withHost(async ({ command }) => {
      const added = await command('addPublicNode', { url: fake.origin })
      expect(added).toMatchObject({ status: 200, ok: true })
      await command('setCurrentPublicNode', { id: added.node.id })
      await command('preferences', { mode: 'public' })
      const listen = vi.spyOn(Gateway.prototype, 'listen').mockImplementation(async function (
        this: Gateway,
      ): Promise<number> {
        this.port = 45871
        return 45871
      })
      try {
        await command('start')
        await vi.waitFor(async () => expect((await command('status')).serviceNode?.connected).toBe(true), {
          timeout: 8000,
        })
        const stopService = vi.spyOn(ServiceNode.prototype, 'stop')
        try {
          discoveryResponse = () => discovery({ kind: 'gateway', identity: NODE_A })
          const checked = await command('checkPublicNode', { id: added.node.id })
          expect(checked).toMatchObject({ status: 200, ok: true })
          expect(checked.node).toMatchObject({
            kind: 'gateway',
            node: NODE_A,
            identityChange: null,
            lastCheckOk: true,
          })
          await vi.waitFor(() => expect(stopService).toHaveBeenCalled())
          expect((await command('status')).serviceNode).toBeNull()
        } finally {
          stopService.mockRestore()
        }
      } finally {
        await command('stop').catch(() => undefined)
        listen.mockRestore()
      }
    })
  } finally {
    restoreTls()
    await fake.close()
  }
})

it('does not accept a protocol-1 answer for a node that already proved protocol 2', () =>
  withHost(async ({ command }) => {
    stubDiscovery(() => discovery())
    const added = await command('addPublicNode', { url: 'https://service.example.com' })
    stubDiscovery(() => legacyDiscovery({ kind: 'service' }))
    const downgraded = await command('checkPublicNode', { id: added.node.id })
    expect(downgraded).toMatchObject({ status: 200, ok: false, message: '节点已降级为旧版协议，需要重新检测。' })
    const listed = (await command('status')).publicNodes.list[0]
    expect(listed).toMatchObject({
      protocol: 2,
      node: NODE_A,
      hostId: null,
      fingerprint: null,
      lastCheckOk: false,
      lastCheckError: '节点已降级为旧版协议，需要重新检测。',
      identityChange: null,
    })
  }))

it('blocks a protocol-1 node whose flat identity changed and keeps the old identity until confirmed', () =>
  withHost(async ({ command }) => {
    stubDiscovery(() => legacyDiscovery({ version: '0.5.1' }))
    const added = await command('addPublicNode', { url: 'https://old.example.com' })
    expect(added).toMatchObject({ status: 200, ok: true })
    stubDiscovery(() => legacyDiscovery({ version: '0.5.2' }))
    const same = await command('checkPublicNode', { id: added.node.id })
    expect(same).toMatchObject({ status: 200, ok: true })
    expect(same.node).toMatchObject({
      protocol: 1,
      hostId: 'A'.repeat(43),
      fingerprint: 'a'.repeat(32),
      version: '0.5.2',
      lastCheckOk: true,
      identityChange: null,
    })
    stubDiscovery(() => legacyDiscovery({ hostId: 'B'.repeat(43), fingerprint: 'b'.repeat(32) }))
    const changed = await command('checkPublicNode', { id: added.node.id })
    expect(changed).toMatchObject({ status: 200, ok: false, message: '节点身份已变化，需要重新确认。' })
    const listed = (await command('status')).publicNodes.list[0]
    expect(listed).toMatchObject({
      protocol: 1,
      hostId: 'A'.repeat(43),
      fingerprint: 'a'.repeat(32),
      lastCheckOk: false,
      lastCheckError: '节点身份已变化，需要重新确认。',
      identityChange: {
        from: { id: 'A'.repeat(43), fingerprint: 'a'.repeat(32) },
        to: { id: 'B'.repeat(43), fingerprint: 'b'.repeat(32) },
      },
    })
    expect((await command('checkPublicNode', { id: added.node.id })).message).toBe(
      '自建服务器的身份已变化，请先在面板确认。',
    )
    expect((await command('setCurrentPublicNode', { id: added.node.id })).status).toBe(400)
    expect((await command('confirmPublicNodeIdentity', { id: added.node.id })).node).toMatchObject({
      protocol: 1,
      node: null,
      hostId: 'B'.repeat(43),
      fingerprint: 'b'.repeat(32),
      identityChange: null,
      lastCheckOk: true,
      lastCheckError: null,
    })
    expect((await command('status')).publicNodes.list[0]).toMatchObject({
      hostId: 'B'.repeat(43),
      fingerprint: 'b'.repeat(32),
      identityChange: null,
    })
  }))

it('switches the current gateway node and keeps PublicAccess on the same domain', () =>
  withHost(async ({ command, storage }) => {
    stubDiscovery(() => discovery({ kind: 'gateway' }))
    const first = await command('addPublicNode', { url: 'https://first.example.com' })
    const second = await command('addPublicNode', { url: 'https://second.example.com' })
    const selected = await command('setCurrentPublicNode', { id: first.node.id })
    expect(selected.publicNodes.current).toBe(first.node.id)
    expect(selected.publicUrl).toBe('https://first.example.com')
    expect(JSON.parse(readFileSync(join(storage, 'public-url.json'), 'utf8'))).toMatchObject({
      publicUrl: 'https://first.example.com',
    })
    const changed = await command('setCurrentPublicNode', { id: second.node.id })
    expect(changed.publicNodes.current).toBe(second.node.id)
    expect(changed.publicUrl).toBe('https://second.example.com')
    expect(changed.phase).toBe('off')
    expect(await command('setCurrentPublicNode', { id: 'missing' })).toMatchObject({
      status: 400,
      error: '自建服务器不存在。',
    })
  }))

it('restarts a running public connection when a gateway node replaces the current one', () =>
  withHost(async ({ command }) => {
    stubDiscovery(() => discovery({ kind: 'gateway' }))
    await command('preferences', { mode: 'public', publicUrl: 'https://initial.example.com' })
    // The public port is a fixed production port; the test only exercises the reconciliation path.
    const listen = vi.spyOn(Gateway.prototype, 'listen').mockImplementation(async function (
      this: Gateway,
      _host: '127.0.0.1' | '0.0.0.0',
      _port = 0,
    ): Promise<number> {
      this.port = 45871
      return 45871
    })
    const started = await command('start')
    expect(started).toMatchObject({ enabled: true, phase: 'ready', publicUrl: 'https://initial.example.com' })
    const added = await command('addPublicNode', { url: 'https://second.example.com' })
    const switched = await command('setCurrentPublicNode', { id: added.node.id })
    expect(switched).toMatchObject({
      enabled: true,
      activeMode: 'public',
      phase: 'ready',
      publicUrl: 'https://second.example.com',
      gatewayPort: 45871,
    })
    expect(switched.publicNodes.current).toBe(added.node.id)
    expect(listen).toHaveBeenCalledTimes(2)
    await command('stop')
    expect((await command('status')).phase).toBe('off')
  }))

it('removes a node, its Host credentials, and only the device authorizations scoped to its host', () =>
  withHost(
    async ({ command, storage }) => {
      stubDiscovery(() => discovery())
      const added = await command('addPublicNode', { url: 'https://node.example.com' })
      writeFileSync(
        join(storage, 'service-nodes.json'),
        JSON.stringify({
          version: 1,
          nodes: {
            'https://node.example.com': {
              credential: 'node-credential-secret',
              hostId: 'A'.repeat(43),
              registeredAt: 1,
              lastConnectedAt: null,
            },
          },
        }),
        { mode: 0o600 },
      )
      const removed = await command('removePublicNode', { id: added.node.id })
      expect(removed).toMatchObject({ status: 200, publicNodes: { current: null, list: [], pendingReview: false } })
      expect(removed.devices.map((entry: { id: string }) => entry.id).sort()).toEqual(['lan-device', 'lan-same-host'])
      const stored = JSON.parse(readFileSync(join(storage, 'service-nodes.json'), 'utf8'))
      expect(stored.nodes['https://node.example.com']).toBeUndefined()
      expect(await command('removePublicNode', { id: 'missing' })).toMatchObject({
        status: 400,
        error: '自建服务器不存在。',
      })
    },
    (storage) => {
      const device = (id: string, host: string, via: 'lan' | 'public') => ({
        id,
        name: `设备 ${id}`,
        createdAt: 1,
        lastSeenAt: Date.now(),
        hash: 'a'.repeat(64),
        host,
        via,
      })
      writeFileSync(
        join(storage, 'devices.json'),
        JSON.stringify({
          version: 1,
          devices: [
            device('public-device', 'node.example.com', 'public'),
            device('lan-device', '192.168.1.5:45871', 'lan'),
            device('lan-same-host', 'node.example.com', 'lan'),
          ],
        }),
      )
    },
  ))

it('keeps the panel usable when the node list file is damaged', () =>
  withHost(
    async ({ command }) => {
      const state = await command('status')
      expect(state.publicNodes).toEqual({ current: null, list: [], pendingReview: false })
      expect(state.error).toContain('自建服务器配置文件已损坏')
      const action = await command('addPublicNode', { url: 'https://service.example.com' })
      expect(action.status).toBe(400)
      expect(action.error).toBe(state.error)
      expect(await command('approveServicePairing', { id: 'pair-1' })).toMatchObject({
        status: 400,
        error: '当前没有连接自建服务器。',
      })
      expect(await command('rejectServicePairing', {})).toMatchObject({
        status: 400,
        error: '当前没有连接自建服务器。',
      })
    },
    (storage) => writeFileSync(join(storage, 'public-nodes.json'), '{not json'),
  ))

it('shows a service-node pairing QR from the ticket the node signs', async () => {
  const restoreTls = allowSelfSignedTls()
  const fake = await startFakeServiceNode()
  try {
    await withHost(async ({ command, storage }) => {
      stubDiscoveryAndNetwork()
      const added = await command('addPublicNode', { url: fake.origin })
      expect(added).toMatchObject({ status: 200, ok: true })
      await command('setCurrentPublicNode', { id: added.node.id })
      await command('preferences', { mode: 'public' })
      const listen = vi.spyOn(Gateway.prototype, 'listen').mockImplementation(async function (
        this: Gateway,
      ): Promise<number> {
        this.port = 45871
        return 45871
      })
      try {
        await command('start')
        let state = await command('status')
        await vi.waitFor(
          async () => {
            state = await command('status')
            expect(state.serviceNode?.connected).toBe(true)
            expect(state.links).toHaveLength(1)
            expect(state.links[0].base).toBe(fake.origin)
          },
          { timeout: 8000 },
        )
        expect(state.phase).toBe('ready')
        const url = new URL(state.links[0].url)
        expect(url.origin).toBe(fake.origin)
        expect(url.pathname).toBe('/pair')
        const hash = new URLSearchParams(url.hash.slice(1))
        // The node's pairing page reads `v`, `ticket` and this Host's identity key from the hash.
        expect(hash.get('v')).toBe('1')
        expect(hash.get('ticket')).toBe(fake.tickets[0])
        const identity = JSON.parse(readFileSync(join(storage, 'host-identity.json'), 'utf8')) as { publicKey: string }
        expect(hash.get('key')).toBe(identity.publicKey)
        expect(hash.get('lan')).toBe(lanOrigins(45871, undefined, undefined).urls[0])
        expect(state.expiresAt).toEqual(expect.any(Number))
        expect(state.qr).toMatch(/^data:image\/png;base64,/)
        expect(fake.pairings).toHaveLength(1)
        expect(fake.pairings[0]?.authorization).toBe('Bearer node-credential-1')
        expect(fake.pairings[0]?.body).toEqual({})
        // Refresh is the panel's way to get a fresh ticket without touching the tunnel.
        const refreshed = await command('refresh')
        expect(refreshed.status).toBe(200)
        expect(fake.pairings).toHaveLength(2)
        expect(new URLSearchParams(new URL(refreshed.links[0].url).hash.slice(1)).get('ticket')).toBe(fake.tickets[1])
        expect(new URLSearchParams(new URL(refreshed.links[0].url).hash.slice(1)).get('lan')).toBe(
          lanOrigins(45871, undefined, undefined).urls[0],
        )
        await command('stop')
      } finally {
        await command('stop').catch(() => undefined)
        listen.mockRestore()
      }
    })
  } finally {
    restoreTls()
    await fake.close()
  }
})

it('keeps the tunnel ready when the node refuses to sign a pairing QR', async () => {
  const restoreTls = allowSelfSignedTls()
  const fake = await startFakeServiceNode({ pairing: () => ({ status: 500 }) })
  try {
    await withHost(async ({ command }) => {
      stubDiscoveryAndNetwork()
      const added = await command('addPublicNode', { url: fake.origin })
      await command('setCurrentPublicNode', { id: added.node.id })
      await command('preferences', { mode: 'public' })
      const listen = vi.spyOn(Gateway.prototype, 'listen').mockImplementation(async function (
        this: Gateway,
      ): Promise<number> {
        this.port = 45871
        return 45871
      })
      try {
        await command('start')
        await vi.waitFor(
          async () =>
            expect((await command('status')).serviceNode?.lastError).toBe('节点没有签发配对票据（HTTP 500）。'),
          { timeout: 8000 },
        )
        const state = await command('status')
        // A healthy tunnel may fail to issue tickets. The LAN entry still has a usable QR.
        expect(state.phase).toBe('ready')
        expect(state.serviceNode.connected).toBe(true)
        expect(state).toMatchObject({
          entry: 'lan',
          qr: expect.stringMatching(/^data:image\/png;base64,/),
          expiresAt: expect.any(Number),
        })
        expect(state.links[0]?.url).toMatch(/^http:\/\/.+\/pair#pair=/)
        await command('stop')
      } finally {
        await command('stop').catch(() => undefined)
        listen.mockRestore()
      }
    })
  } finally {
    restoreTls()
    await fake.close()
  }
})

it('unregisters the Host on the service node before forgetting it locally', async () => {
  const restoreTls = allowSelfSignedTls()
  const fake = await startFakeServiceNode()
  try {
    await withHost(async ({ command, storage }) => {
      stubDiscoveryAndNetwork()
      const added = await command('addPublicNode', { url: fake.origin })
      await command('setCurrentPublicNode', { id: added.node.id })
      await command('preferences', { mode: 'public' })
      const listen = vi.spyOn(Gateway.prototype, 'listen').mockImplementation(async function (
        this: Gateway,
      ): Promise<number> {
        this.port = 45871
        return 45871
      })
      try {
        await command('start')
        await vi.waitFor(async () => expect((await command('status')).serviceNode?.connected).toBe(true), {
          timeout: 8000,
        })
        const removed = await command('removePublicNode', { id: added.node.id })
        expect(removed.status).toBe(200)
        expect(removed.publicNodes).toEqual({ current: null, list: [], pendingReview: false })
        expect(removed.serviceNode).toBeNull()
        expect(fake.unregistrations).toHaveLength(1)
        expect(fake.unregistrations[0]?.authorization).toBe('Bearer node-credential-1')
        expect(fake.unregistrations[0]?.path).toMatch(/^\/v1\/hosts\/[A-Za-z0-9_-]{43}$/u)
        const stored = JSON.parse(readFileSync(join(storage, 'service-nodes.json'), 'utf8'))
        expect(stored.nodes[fake.origin]).toBeUndefined()
        expect((await command('status')).serviceNode).toBeNull()
      } finally {
        await command('stop').catch(() => undefined)
        listen.mockRestore()
      }
    })
  } finally {
    restoreTls()
    await fake.close()
  }
})

it('reports a node registration that could not be revoked when removing the node', async () => {
  const restoreTls = allowSelfSignedTls()
  const fake = await startFakeServiceNode({ unregister: () => ({ status: 500, json: { error: 'busy' } }) })
  try {
    await withHost(async ({ command, storage }) => {
      stubDiscoveryAndNetwork()
      const added = await command('addPublicNode', { url: fake.origin })
      await command('setCurrentPublicNode', { id: added.node.id })
      await command('preferences', { mode: 'public' })
      const listen = vi.spyOn(Gateway.prototype, 'listen').mockImplementation(async function (
        this: Gateway,
      ): Promise<number> {
        this.port = 45871
        return 45871
      })
      try {
        await command('start')
        await vi.waitFor(async () => expect((await command('status')).serviceNode?.connected).toBe(true), {
          timeout: 8000,
        })
        const removed = await command('removePublicNode', { id: added.node.id })
        // The local record must go even when the node refuses to delete its Host row.
        expect(removed.status).toBe(200)
        expect(removed.publicNodes.list).toEqual([])
        expect(fake.unregistrations).toHaveLength(1)
        expect(removed.serviceNode?.lastError).toMatch(/节点上的主机注册可能仍在/u)
        expect(removed.serviceNode?.lastError).toContain('重新添加前需要在该节点上重置')
        const stored = JSON.parse(readFileSync(join(storage, 'service-nodes.json'), 'utf8'))
        expect(stored.nodes[fake.origin]).toBeUndefined()
        expect((await command('status')).serviceNode?.lastError).toContain('重新添加前需要在该节点上重置')
      } finally {
        await command('stop').catch(() => undefined)
        listen.mockRestore()
      }
    })
  } finally {
    restoreTls()
    await fake.close()
  }
})

it('rejects public node management actions from remote clients', () =>
  withHost(async ({ command }) => {
    await command('preferences', { mode: 'lan' })
    const state = await command('start')
    const base = `http://127.0.0.1:${state.gatewayPort}`
    const post = (path: string, data: unknown, cookie = '') =>
      fetch(base + path, {
        method: 'POST',
        headers: { origin: base, cookie, 'content-type': 'application/json' },
        body: JSON.stringify(data),
      })
    const request = await (
      await post('/rc/pair/request', {
        token: new URLSearchParams(new URL(state.links[0].url).hash.slice(1)).get('pair')!,
      })
    ).json()
    const current = await command('status')
    const pending = current.requests.find((row: { id: string }) => row.id === request.id)
    expect(
      (await command('approve', { id: request.id, name: pending.name, fingerprint: current.node.fingerprint })).status,
    ).toBe(200)
    const claim = await post('/rc/pair/claim', { id: request.id, key: request.key })
    const cookie = claim.headers.get('set-cookie')!.split(';')[0]!
    const remoteManage = async (action: string, fields: Record<string, unknown> = {}) => {
      const response = await post(MANAGE_PATH, { action, ...fields }, cookie)
      return { status: response.status, ...(await response.json()) }
    }
    for (const action of [
      remoteManage('addPublicNode', { url: 'https://service.example.com' }),
      remoteManage('checkPublicNode', { id: 'any' }),
      remoteManage('setCurrentPublicNode', { id: 'any' }),
      remoteManage('removePublicNode', { id: 'any' }),
    ]) {
      expect(await action).toMatchObject({
        status: 403,
        code: 'LOCAL_ONLY',
        error: expect.stringContaining('本机面板'),
      })
    }
    await command('stop')
  }))

it('starts a service node without requiring PUBLIC_PORT to be free', async () => {
  const restoreTls = allowSelfSignedTls()
  const fake = await startFakeServiceNode()
  const realListen = Gateway.prototype.listen
  const seenPorts: number[] = []
  const listen = vi.spyOn(Gateway.prototype, 'listen').mockImplementation(async function (
    this: Gateway,
    host,
    port = 0,
  ) {
    seenPorts.push(port)
    if (port === PUBLIC_PORT) throw Object.assign(new Error('in use'), { code: 'EADDRINUSE' })
    return realListen.call(this, host, port)
  })
  try {
    await withHost(async ({ command }) => {
      stubDiscoveryAndNetwork()
      const added = await command('addPublicNode', { url: fake.origin })
      await command('setCurrentPublicNode', { id: added.node.id })
      await command('preferences', { mode: 'public' })
      const started = await command('start')
      expect(started).toMatchObject({ status: 200, enabled: true, activeMode: 'public' })
      expect(seenPorts).toEqual([0])
      expect(started.gatewayPort).toBeGreaterThan(0)
      expect(started.gatewayPort).not.toBe(PUBLIC_PORT)
      await command('stop')
    })
  } finally {
    listen.mockRestore()
    restoreTls()
    await fake.close()
  }
})

it('starts on the first try with an expired relay and keeps valid pairings', () =>
  withHost(
    async ({ command, storage }) => {
      const status = await command('status')
      expect(status.devices.map((d: { name: string }) => d.name)).toEqual(['Current'])
      const file = join(storage, 'devices.json')
      const service = new PairingService({ file })
      expect(service.expiredClients('other')).toEqual([])
      expect(service.expiredClients('original')).toEqual(['relay_client_expired'])
      expect(service.admitRelay('original', { id: 'relay_client_expired', name: 'Old' })).toBeUndefined()
      service.revokeRelay('original', 'relay_client_expired')
      expect(new PairingService({ file }).expiredClients('original')).toEqual([])
    },
    (storage) => {
      let now = Date.now() - IDLE_MS - 1000
      const service = new PairingService({ file: join(storage, 'devices.json'), now: () => now })
      service.admitRelay('original', { id: 'relay_client_expired', name: 'Old' })
      now = Date.now()
      service.admitRelay('other', { id: 'relay_client_current', name: 'Current' })
    },
  ))

it('delivers startup expiry only to the owning relay and persists its acknowledgement', async () => {
  const restoreTls = allowSelfSignedTls()
  const fake = await startFakeServiceNode()
  try {
    await withHost(
      async ({ command, storage }) => {
        stubDiscoveryAndNetwork()
        const added = await command('addPublicNode', { url: fake.origin })
        const file = join(storage, 'devices.json')
        await command('setCurrentPublicNode', { id: added.node.id })
        await command('preferences', { mode: 'public' })
        await command('start')
        await vi.waitFor(
          () => {
            expect(fake.revocations).toContain('relay_client_expired')
            expect(new PairingService({ file }).expiredClients(NODE_A.id)).toEqual([])
          },
          { timeout: 6000 },
        )
        expect(fake.revocations).not.toContain('other_client_expired')
        expect(new PairingService({ file }).expiredClients(NODE_B.id)).toEqual(['other_client_expired'])
        await command('stop')
        const previous = fake.revocations.length
        await command('start')
        expect(fake.revocations).toHaveLength(previous)
        await command('stop')
      },
      (storage) => {
        const service = new PairingService({
          file: join(storage, 'devices.json'),
          now: () => Date.now() - IDLE_MS - 1000,
        })
        service.admitRelay(NODE_A.id, { id: 'relay_client_expired', name: 'Expired' }, fake.origin)
        service.admitRelay(NODE_B.id, { id: 'other_client_expired', name: 'Other' })
      },
    )
  } finally {
    restoreTls()
    await fake.close()
  }
})

it('keeps a disabled connection off when removing the selected node or last custom domain', () =>
  withHost(async ({ command }) => {
    stubDiscovery(() => discovery({ kind: 'gateway' }))
    const gw = await command('addPublicNode', { url: 'https://gw.example.com' })
    await command('setCurrentPublicNode', { id: gw.node.id })
    await command('preferences', { mode: 'public' })
    expect(await command('removePublicNode', { id: gw.node.id })).toMatchObject({ enabled: false, mode: 'lan' })
    await command('addCustomDomain', { publicUrl: 'https://test.example.com' })
    await command('preferences', { mode: 'public' })
    expect(await command('removeCustomDomain', { publicUrl: 'https://test.example.com' })).toMatchObject({
      status: 200,
      enabled: false,
      mode: 'lan',
    })
  }))

it('clears gateway domain when switching to a service node or removing the active gateway node', () =>
  withHost(async ({ command }) => {
    stubDiscovery((url) =>
      url.startsWith('https://gw.example.com')
        ? discovery({ kind: 'gateway', identity: NODE_A })
        : discovery({ kind: 'service', identity: NODE_B }),
    )
    const gw = await command('addPublicNode', { url: 'https://gw.example.com' })
    const svc = await command('addPublicNode', { url: 'https://svc.example.com' })
    await command('setCurrentPublicNode', { id: gw.node.id })
    expect((await command('status')).publicUrl).toBe('https://gw.example.com')

    const switched = await command('setCurrentPublicNode', { id: svc.node.id })
    expect(switched.status).toBe(200)
    expect(switched.publicNodes.current).toBe(svc.node.id)
    expect(switched.publicUrl).toBeNull()

    await command('setCurrentPublicNode', { id: gw.node.id })
    await command('preferences', { mode: 'public' })
    const listen = vi.spyOn(Gateway.prototype, 'listen').mockImplementation(async function (
      this: Gateway,
    ): Promise<number> {
      this.port = PUBLIC_PORT
      return PUBLIC_PORT
    })
    try {
      expect((await command('start')).enabled).toBe(true)
      const backup = await command('addPublicNode', { url: 'https://backup.example.com' })
      expect(await command('removePublicNode', { id: backup.node.id })).toMatchObject({
        enabled: true,
        activeMode: 'public',
        publicUrl: 'https://gw.example.com',
      })
      expect(listen).toHaveBeenCalledOnce()
      const removed = await command('removePublicNode', { id: gw.node.id })
      expect(removed).toMatchObject({ status: 200, enabled: true, mode: 'lan', activeMode: 'lan', publicUrl: null })
      expect(removed.publicNodes).toEqual({
        current: null,
        list: [expect.objectContaining({ id: svc.node.id })],
        pendingReview: false,
      })
    } finally {
      await command('stop').catch(() => undefined)
      listen.mockRestore()
    }
  }))

it('surfaces pending service-node pairings in the requests polling endpoint', async () => {
  const restoreTls = allowSelfSignedTls()
  const fake = await startFakeServiceNode()
  try {
    await withHost(async ({ command }) => {
      stubDiscoveryAndNetwork()
      const added = await command('addPublicNode', { url: fake.origin })
      await command('setCurrentPublicNode', { id: added.node.id })
      await command('preferences', { mode: 'public' })
      const listen = vi.spyOn(Gateway.prototype, 'listen').mockImplementation(async function (
        this: Gateway,
      ): Promise<number> {
        this.port = 45871
        return 45871
      })
      try {
        await command('start')
        await vi.waitFor(async () => expect((await command('status')).serviceNode?.connected).toBe(true), {
          timeout: 8000,
        })
        fake.sendFrame({
          t: 'pair.request',
          requestId: 'svc-req-1',
          clientDeviceId: 'svc-client-1',
          clientName: 'Pixel Phone',
          clientIdentityKey: 'svc-identity-key-1',
          verificationCode: '123456',
          expiresAt: Date.now() + 60_000,
        })
        await vi.waitFor(async () => {
          const requests = await command('requests')
          expect(requests.servicePairings).toEqual([
            { requestId: 'svc-req-1', deviceName: 'Pixel Phone', expiresAt: expect.any(Number) },
          ])
        })
        const approved = await command('approveServicePairing', { id: 'svc-req-1' })
        expect(approved.status).toBe(200)
        expect((await command('requests')).servicePairings).toEqual([])
      } finally {
        await command('stop').catch(() => undefined)
        listen.mockRestore()
      }
    })
  } finally {
    restoreTls()
    await fake.close()
  }
})

it('starts ServiceNode non-blockingly with privateKey, reconnects on proxy change, and sends wildcard revocation on revokeAll', async () => {
  await withHost(async ({ command }) => {
    stubDiscovery(() => discovery())
    const added = await command('addPublicNode', { url: 'https://relay-wire.example.com' })
    await command('setCurrentPublicNode', { id: added.node.id })
    await command('preferences', { mode: 'public', proxyMode: 'off' })

    const startArgs: Array<unknown> = []
    let capturedPrivateKey: unknown
    const hang = Promise.withResolvers<void>()
    const startSpy = vi.spyOn(ServiceNode.prototype, 'start').mockImplementation(async function (
      this: ServiceNode,
      opts,
    ) {
      startArgs.push(opts)
      capturedPrivateKey = (this as unknown as { options?: { privateKey?: unknown } }).options?.privateKey
      await hang.promise
    })
    const reconnectSpy = vi.spyOn(ServiceNode.prototype, 'reconnect').mockImplementation(() => {})
    const revokedIds: string[] = []
    const revokeSpy = vi.spyOn(ServiceNode.prototype, 'notifyDeviceRevoked').mockImplementation((id) => {
      revokedIds.push(id)
    })

    const startedAt = Date.now()
    const started = await command('start')
    expect(started.status).toBe(200)
    expect(started.enabled).toBe(true)
    // Non-blocking start must not wait for a hanging network connect.
    expect(Date.now() - startedAt).toBeLessThan(2000)
    expect(startSpy).toHaveBeenCalledTimes(1)
    expect(startArgs).toEqual([{ wait: false }])
    expect(capturedPrivateKey).toBeDefined()

    // Changing proxy / proxyMode triggers reconnect() on the active service node.
    expect((await command('preferences', { proxyMode: 'manual', proxy: 'http://127.0.0.1:7897' })).status).toBe(200)
    expect(reconnectSpy).toHaveBeenCalledTimes(1)
    expect((await command('preferences', { proxyMode: 'off' })).status).toBe(200)
    expect(reconnectSpy).toHaveBeenCalledTimes(2)

    // revokeAll sends wildcard '*' even when no relay device has ever made an HTTP request.
    expect((await command('revokeAll')).status).toBe(200)
    expect(revokedIds).toContain('*')

    // stop() is never blocked by the still-pending initial start().
    const stoppedAt = Date.now()
    expect((await command('stop')).status).toBe(200)
    expect(Date.now() - stoppedAt).toBeLessThan(2000)
    hang.resolve()
    revokeSpy.mockRestore()
  })
})

const QUICK_CF = 'https://calm-river-1234.trycloudflare.com'
const QUICK_TS = 'https://machine.tail1234.ts.net'

function stubGatewayPort(): ReturnType<typeof vi.spyOn> {
  return vi.spyOn(Gateway.prototype, 'listen').mockImplementation(async function (this: Gateway): Promise<number> {
    this.port = PUBLIC_PORT
    return PUBLIC_PORT
  })
}

it('keeps a running temporary quick tunnel when the last fixed domain is removed, then returns to LAN', async () => {
  tunnel.opening = { provider: 'cloudflared', url: QUICK_CF }
  tunnel.stopped = 0
  const listen = stubGatewayPort()
  try {
    await withHost(async ({ command, storage }) => {
      stubDiscovery(() => discovery({ kind: 'gateway' }))
      const prefsFile = join(storage, 'preferences.json')
      const prefs = () => JSON.parse(readFileSync(prefsFile, 'utf8'))
      expect(await command('addCustomDomain', { publicUrl: 'https://home.example.com' })).toMatchObject({ status: 200 })
      expect(await command('preferences', { mode: 'public' })).toMatchObject({
        status: 200,
        mode: 'public',
        enabled: false,
      })
      expect(prefs()).toMatchObject({ enabled: false, mode: 'public' })

      await command('quickPublicStart', { provider: 'cloudflared' })
      await vi.waitFor(async () => expect((await command('status')).activePublicChannel).toBe('cloudflared'))
      expect(await command('status')).toMatchObject({
        enabled: true,
        mode: 'public',
        activeMode: 'public',
        activePublicChannel: 'cloudflared',
        publicUrl: QUICK_CF,
        savedPublicUrl: 'https://home.example.com',
        quickPublic: { phase: 'ready', provider: 'cloudflared', url: QUICK_CF },
      })
      // A temporary tunnel never flips the persisted on/off switch by itself.
      expect(prefs()).toMatchObject({ enabled: false, mode: 'public' })

      // Deleting the last fixed domain must not stop the tunnel, but the saved mode falls back to LAN.
      const removed = await command('removeCustomDomain', { publicUrl: 'https://home.example.com' })
      expect(removed).toMatchObject({
        status: 200,
        enabled: true,
        mode: 'lan',
        activeMode: 'public',
        activePublicChannel: 'cloudflared',
        publicUrl: QUICK_CF,
        savedPublicUrl: null,
        savedPublicDomains: [],
        quickPublic: { phase: 'ready', provider: 'cloudflared', url: QUICK_CF },
      })
      expect(tunnel.stopped).toBe(0)
      expect(listen).toHaveBeenCalledOnce()
      expect(prefs()).toMatchObject({ enabled: false, mode: 'lan' })
      expect(prefs().quickProvider).toBeUndefined()

      // Ending the tunnel leaves LAN saved; turning the connection on again starts LAN without any public config.
      expect(await command('quickPublicStop')).toMatchObject({
        status: 200,
        enabled: false,
        mode: 'lan',
        phase: 'off',
        publicUrl: null,
        activePublicChannel: null,
      })
      expect(tunnel.stopped).toBe(1)
      expect(await command('start')).toMatchObject({
        status: 200,
        enabled: true,
        mode: 'lan',
        activeMode: 'lan',
        activePublicChannel: null,
        publicUrl: null,
      })
      await command('stop')
    })
  } finally {
    listen.mockRestore()
    tunnel.opening = undefined
    tunnel.stopped = 0
  }
})

it('keeps the tailscale quick tunnel and its persisted switch state when the last custom domain is removed', async () => {
  tunnel.opening = { provider: 'tailscale', url: QUICK_TS }
  tunnel.stopped = 0
  const listen = stubGatewayPort()
  try {
    await withHost(async ({ command, storage }) => {
      stubDiscovery(() => discovery({ kind: 'gateway' }))
      const prefsFile = join(storage, 'preferences.json')
      const prefs = () => JSON.parse(readFileSync(prefsFile, 'utf8'))
      await command('addCustomDomain', { publicUrl: 'https://home.example.com' })
      await command('preferences', { mode: 'public' })
      await command('quickPublicStart', { provider: 'tailscale' })
      await vi.waitFor(async () => expect((await command('status')).activePublicChannel).toBe('tailscale'))
      expect(await command('status')).toMatchObject({
        enabled: true,
        mode: 'public',
        activeMode: 'public',
        activePublicChannel: 'tailscale',
        quickPublic: { phase: 'ready', provider: 'tailscale', url: QUICK_TS },
      })
      expect(prefs()).toMatchObject({ enabled: true, mode: 'public', quickProvider: 'tailscale' })

      // The tunnel's own saved address is not a fixed fallback: deleting the only custom domain goes to LAN.
      const removed = await command('removeCustomDomain', { publicUrl: 'https://home.example.com' })
      expect(removed).toMatchObject({
        status: 200,
        enabled: true,
        mode: 'lan',
        activeMode: 'public',
        activePublicChannel: 'tailscale',
        quickPublic: { phase: 'ready', provider: 'tailscale', url: QUICK_TS },
      })
      expect(tunnel.stopped).toBe(0)
      expect(listen).toHaveBeenCalledOnce()
      // The persisted on/off switch and quick provider survive; only the saved mode changes.
      expect(prefs()).toMatchObject({ enabled: true, mode: 'lan', quickProvider: 'tailscale' })

      expect(await command('quickPublicStop')).toMatchObject({ status: 200, enabled: false, mode: 'lan', phase: 'off' })
      expect(tunnel.stopped).toBe(1)
      expect(prefs()).toMatchObject({ enabled: false, mode: 'lan' })
      expect(prefs().quickProvider).toBeUndefined()
      expect(await command('start')).toMatchObject({
        status: 200,
        enabled: true,
        mode: 'lan',
        activeMode: 'lan',
        activePublicChannel: null,
      })
      await command('stop')
    })
  } finally {
    listen.mockRestore()
    tunnel.opening = undefined
    tunnel.stopped = 0
  }
})

it('keeps the saved public mode when removing a backup domain leaves another fixed domain for later', async () => {
  tunnel.opening = { provider: 'cloudflared', url: QUICK_CF }
  tunnel.stopped = 0
  const listen = stubGatewayPort()
  try {
    await withHost(async ({ command }) => {
      stubDiscovery(() => discovery({ kind: 'gateway' }))
      await command('addCustomDomain', { publicUrl: 'https://home.example.com' })
      await command('addCustomDomain', { publicUrl: 'https://backup.example.com' })
      await command('preferences', { mode: 'public' })
      await command('quickPublicStart', { provider: 'cloudflared' })
      await vi.waitFor(async () => expect((await command('status')).activePublicChannel).toBe('cloudflared'))

      const removed = await command('removeCustomDomain', { publicUrl: 'https://backup.example.com' })
      expect(removed).toMatchObject({
        status: 200,
        enabled: true,
        mode: 'public',
        activeMode: 'public',
        activePublicChannel: 'cloudflared',
        savedPublicUrl: 'https://home.example.com',
        savedPublicDomains: ['https://home.example.com'],
        quickPublic: { phase: 'ready', provider: 'cloudflared' },
      })
      expect(tunnel.stopped).toBe(0)
      expect(listen).toHaveBeenCalledOnce()

      await command('quickPublicStop')
      // The remaining fixed domain is restored on the next start instead of failing in public mode.
      expect(await command('start')).toMatchObject({
        status: 200,
        enabled: true,
        mode: 'public',
        activeMode: 'public',
        activePublicChannel: 'domain',
        publicUrl: 'https://home.example.com',
      })
      await command('stop')
    })
  } finally {
    listen.mockRestore()
    tunnel.opening = undefined
    tunnel.stopped = 0
  }
})

it('keeps a running quick tunnel when the current self-hosted node is removed and returns to LAN afterwards', async () => {
  tunnel.opening = { provider: 'cloudflared', url: QUICK_CF }
  tunnel.stopped = 0
  const listen = stubGatewayPort()
  try {
    await withHost(async ({ command, storage }) => {
      stubDiscovery(() => discovery())
      const prefsFile = join(storage, 'preferences.json')
      const prefs = () => JSON.parse(readFileSync(prefsFile, 'utf8'))
      const added = await command('addPublicNode', { url: 'https://svc.example.com' })
      expect(added).toMatchObject({ status: 200, ok: true, node: { kind: 'service' } })
      await command('setCurrentPublicNode', { id: added.node.id })
      await command('preferences', { mode: 'public' })
      await command('quickPublicStart', { provider: 'cloudflared' })
      await vi.waitFor(async () => expect((await command('status')).activePublicChannel).toBe('cloudflared'))

      const removed = await command('removePublicNode', { id: added.node.id })
      expect(removed).toMatchObject({
        status: 200,
        enabled: true,
        mode: 'lan',
        activeMode: 'public',
        activePublicChannel: 'cloudflared',
        publicUrl: QUICK_CF,
        quickPublic: { phase: 'ready', provider: 'cloudflared', url: QUICK_CF },
        publicNodes: { current: null, list: [], pendingReview: false },
      })
      expect(tunnel.stopped).toBe(0)
      expect(listen).toHaveBeenCalledOnce()
      expect(prefs()).toMatchObject({ enabled: false, mode: 'lan' })

      expect(await command('quickPublicStop')).toMatchObject({ status: 200, enabled: false, mode: 'lan', phase: 'off' })
      expect(tunnel.stopped).toBe(1)
      expect(await command('start')).toMatchObject({ status: 200, enabled: true, mode: 'lan', activeMode: 'lan' })
      await command('stop')
    })
  } finally {
    listen.mockRestore()
    tunnel.opening = undefined
    tunnel.stopped = 0
  }
})

it('carries multiple LAN candidates in a single QR anchor', () => {
  const qr = { token: 'qr-token-1', expiresAt: Date.now() + 60_000 },
    lan = ['http://192.168.8.176:43128', 'http://10.0.0.2:43128']
  const gateway = pairingEntryStatus(true, qr, lan, {
    base: 'https://dsh.example.com',
  })
  expect(gateway.entry).toBe('public')
  expect(gateway.links).toEqual([
    {
      base: 'https://dsh.example.com',
      url: `https://dsh.example.com/pair#pair=qr-token-1&lan=${encodeURIComponent(lan[0]!)}&lan2=${encodeURIComponent(lan[1]!)}`,
    },
  ])
  const service = pairingEntryStatus(true, qr, lan, {
    base: 'https://relay.example.com',
    ticket: { url: 'https://relay.example.com/pair#v=1&ticket=t1&key=k1', expiresAt: Date.now() + 60_000 },
  })
  expect(service.links[0]?.url).toBe(
    `https://relay.example.com/pair#v=1&ticket=t1&key=k1&lan=${encodeURIComponent(lan[0]!)}&lan2=${encodeURIComponent(lan[1]!)}`,
  )
  expect(pairingEntryStatus(true, qr, [], { base: 'https://dsh.example.com' }).links[0]?.url).toBe(
    'https://dsh.example.com/pair#pair=qr-token-1',
  )
  expect(pairingEntryStatus(true, qr, lan).links[0]?.url).toBe(
    `http://192.168.8.176:43128/pair#pair=qr-token-1&lan2=${encodeURIComponent(lan[1]!)}`,
  )
})
