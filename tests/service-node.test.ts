import { loopbackOrigin } from '../src/upstream-http.js'
import { resolveForwardTarget } from '../src/service-node/forward-shared.js'
import { ServiceHttpForwarder } from '../src/service-node/http-forwarder.js'
import { closeReason } from '../src/remote/tunnel-protocol.js'
import { ServiceWsForwarder } from '../src/service-node/ws-forwarder.js'
import { handleRemovePublicNode } from '../src/host/public-node-actions.js'
import { HostController } from '../src/host/controller.js'
import { ServiceNodeCoordinator } from '../src/host/service-node-coordinator.js'
import type { LaunchPlan } from '../src/host/types.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateKeyPairSync, randomBytes, verify as verifySignature } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { EventEmitter } from 'node:events'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { WebSocket, WebSocketServer } from 'ws'
import { Gateway } from '../src/gateway.js'
import { PairingService } from '../src/pairing.js'
import { RELAY_MARK } from '../src/direct/protocol.js'
import { identityOfPublicKey } from '../src/host-identity.js'
import { hostRegistrationTranscript } from '../src/remote/node-api.js'
import { SERVICE_NODE_REVOCATIONS_FILE } from '../src/service-node/credentials.js'
import {
  SERVICE_NODES_FILE,
  ServiceNode,
  forgetServiceNode,
  unregisterServiceNode,
  type ServiceNodeOptions,
} from '../src/service-node.js'
import {
  TUNNEL_FRAME_PAYLOAD_MAX,
  TUNNEL_PATH,
  TUNNEL_PROTOCOL_VERSION,
  TunnelFrameError,
  decodeTunnelFrame,
  encodeTunnelFrame,
  splitTunnelWsPayload,
  type TunnelFrame,
} from '../src/remote/tunnel-protocol.js'

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

async function folder(): Promise<string> {
  const value = await mkdtemp(join(tmpdir(), 'dsh-rc-service-'))
  cleanups.push(() => rm(value, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  return value
}

// The suite runs alongside every other file; a loaded machine must not turn a correct tunnel into a
// failure, so the helper waits longer than a lone run ever needs (the test timeout stays the cap).
async function waitFor<T>(read: () => T | undefined | false | null, what: string, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = read()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`等待超时：${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function toBuffer(data: unknown): Buffer {
  if (typeof data === 'string') return Buffer.from(data)
  if (Buffer.isBuffer(data)) return Buffer.from(data)
  if (data instanceof ArrayBuffer) return Buffer.from(data)
  if (Array.isArray(data))
    return Buffer.concat(data.map((item) => (Buffer.isBuffer(item) ? item : Buffer.from(String(item)))))
  return Buffer.from([])
}

/** The node end of one tunnel: decodes every binary frame the Host sends. */
class TunnelPeer {
  private readonly received: Array<{ frame: TunnelFrame; payload: Buffer; index: number }> = []
  private cursor = 0

  constructor(
    readonly socket: WebSocket,
    readonly authorization?: string,
  ) {
    socket.on('message', (data: unknown, isBinary: boolean) => {
      if (!isBinary) return
      try {
        const { frame, payload } = decodeTunnelFrame(toBuffer(data))
        this.received.push({ frame, payload: Buffer.from(payload), index: this.received.length })
      } catch {
        /* the Host only sends this module's frames; a decode failure fails the assertion below */
      }
    })
  }

  send(frame: TunnelFrame, payload?: Uint8Array): void {
    this.socket.send(encodeTunnelFrame(frame, payload))
  }

  async waitFrame<T extends TunnelFrame['t']>(
    type: T,
    timeoutMs = 4000,
  ): Promise<{ frame: Extract<TunnelFrame, { t: T }>; payload: Buffer; index: number }> {
    return waitFor(
      () => {
        const found = this.received.slice(this.cursor).find((entry) => entry.frame.t === type)
        if (!found) return undefined
        this.cursor = found.index + 1
        return { frame: found.frame as Extract<TunnelFrame, { t: T }>, payload: found.payload, index: found.index }
      },
      `隧道帧 ${type}`,
      timeoutMs,
    )
  }

  framesOf<T extends TunnelFrame['t']>(
    type: T,
  ): Array<{ frame: Extract<TunnelFrame, { t: T }>; payload: Buffer; index: number }> {
    return this.received
      .filter((entry) => entry.frame.t === type)
      .map((entry) => ({
        frame: entry.frame as Extract<TunnelFrame, { t: T }>,
        payload: entry.payload,
        index: entry.index,
      }))
  }

  close(): void {
    try {
      this.socket.terminate()
    } catch {
      /* already closed */
    }
  }
}

interface Registration {
  authorization: string | undefined
  body: Record<string, unknown>
}
interface RegistrationAnswer {
  status: number
  json?: unknown
}
interface Pairing {
  authorization: string | undefined
  body: Record<string, unknown>
}
interface Unregistration {
  authorization: string | undefined
  method: string
  path: string
}

interface FakeNodeOptions {
  /** Answer for `POST /v1/hosts`; the default echoes the requested deviceId back as the host id. */
  register?: (body: Record<string, unknown>, attempt: number) => RegistrationAnswer
  /** Answer for `POST /v1/pairings`; the default issues a fresh ticket for this Host. */
  pairing?: (body: Record<string, unknown>, attempt: number) => RegistrationAnswer
  /** Answer for `DELETE /v1/hosts/:hostId`; the default forgets the Host with HTTP 204. */
  unregister?: (attempt: number) => RegistrationAnswer
  /** Answer for `GET /v1/tunnel`; false refuses the credential with HTTP 401. */
  authorize?: (req: IncomingMessage) => boolean
  /** Reply to Host pings like a real relay after hello is accepted. */
  autoPong?: boolean
  tunnel?: (peer: TunnelPeer, index: number) => void
}

async function startFakeNode(options: FakeNodeOptions = {}) {
  const registrations: Registration[] = []
  const pairings: Pairing[] = []
  const unregistrations: Unregistration[] = []
  const tunnels: TunnelPeer[] = []
  let refusals = 0
  const sockets = new Set<WebSocket>()
  const server = createServer((req, res) => {
    if (req.method === 'DELETE' && req.url?.startsWith('/v1/hosts/')) {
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
    if (req.method === 'POST' && req.url === '/v1/hosts') {
      const chunks: Buffer[] = []
      req.on('data', (chunk) => chunks.push(toBuffer(chunk)))
      req.on('end', () => {
        let body: Record<string, unknown> = {}
        try {
          const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>
        } catch {
          /* asserted by the test */
        }
        registrations.push({ authorization: req.headers.authorization, body })
        const answer = options.register?.(body, registrations.length) ?? {
          status: 201,
          json: { credential: `credential-${registrations.length}`, host: { hostId: String(body.deviceId ?? '') } },
        }
        res.writeHead(answer.status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(answer.json ?? {}))
      })
      return
    }
    if (req.method === 'POST' && req.url === '/v1/pairings') {
      const chunks: Buffer[] = []
      req.on('data', (chunk) => chunks.push(toBuffer(chunk)))
      req.on('end', () => {
        let body: Record<string, unknown> = {}
        try {
          const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>
        } catch {
          /* asserted by the test */
        }
        pairings.push({ authorization: req.headers.authorization, body })
        const answer = options.pairing?.(body, pairings.length) ?? {
          status: 201,
          json: { ticket: randomBytes(32).toString('base64url'), expiresAt: Date.now() + 300_000 },
        }
        res.writeHead(answer.status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(answer.json ?? {}))
      })
      return
    }
    res.writeHead(404)
    res.end()
  })
  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, socket, head) => {
    // A refused or torn-down upgrade leaves a raw socket behind; its reset must not become an unhandled error.
    socket.on('error', () => {})
    if (req.url !== TUNNEL_PATH) {
      socket.destroy()
      return
    }
    if (options.authorize && !options.authorize(req)) {
      refusals += 1
      const body = JSON.stringify({ error: { code: 'AUTH_INVALID', message: 'The Host credential is not valid.' } })
      socket.end(
        `HTTP/1.1 401 Unauthorized\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`,
      )
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      sockets.add(ws)
      ws.on('error', () => {})
      ws.on('close', () => sockets.delete(ws))
      const peer = new TunnelPeer(ws, req.headers.authorization)
      tunnels.push(peer)
      if (options.autoPong !== false) {
        ws.on('message', (data: unknown, isBinary: boolean) => {
          if (!isBinary) return
          try {
            const decoded = decodeTunnelFrame(toBuffer(data))
            if (decoded.frame.t === 'ping') peer.send({ t: 'pong', at: decoded.frame.at })
          } catch {
            /* malformed frames are asserted by the tests that send them */
          }
        })
      }
      options.tunnel?.(peer, tunnels.length)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('假节点没有监听端口。')
  cleanups.push(async () => {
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
  })
  return {
    origin: `http://127.0.0.1:${address.port}`,
    registrations,
    pairings,
    unregistrations,
    tunnels,
    refusals: () => refusals,
    waitTunnel: (count = 1, timeoutMs = 4000) => waitFor(() => tunnels[count - 1], `第 ${count} 条隧道`, timeoutMs),
  }
}

interface UpstreamHandled {
  method?: string
  url: string
  headers: IncomingMessage['headers']
  body: Buffer
}
interface UpstreamOptions {
  /** Inspect one completed request (body already read); return true when it wrote the response. */
  handle?: (req: IncomingMessage, res: ServerResponse, body: Buffer) => boolean | undefined
  onWs?: (ws: WebSocket, req: IncomingMessage) => void
}

async function startUpstream(options: UpstreamOptions = {}) {
  const requests: UpstreamHandled[] = []
  const wsSockets: WebSocket[] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(toBuffer(chunk)))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      requests.push({ method: req.method, url: req.url ?? '', headers: req.headers, body })
      if (options.handle?.(req, res, body)) return
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
    })
  })
  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {})
    wss.handleUpgrade(req, socket, head, (ws) => {
      wsSockets.push(ws)
      ws.on('error', () => {})
      ws.on('close', () => {
        const index = wsSockets.indexOf(ws)
        if (index >= 0) wsSockets.splice(index, 1)
      })
      if (options.onWs) options.onWs(ws, req)
      else ws.on('message', (data: unknown, isBinary: boolean) => ws.send(toBuffer(data), { binary: isBinary }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  cleanups.push(async () => {
    for (const ws of wsSockets.splice(0)) {
      try {
        ws.terminate()
      } catch {
        /* already gone */
      }
    }
    wss.close()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  return { port: address.port, requests, wsSockets, last: () => requests[requests.length - 1] }
}

function hostIdentity() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const der = publicKey.export({ format: 'der', type: 'spki' })
  const parsed = identityOfPublicKey(Buffer.from(der))
  return { identityKey: Buffer.from(der).toString('base64url'), hostId: parsed.hostId, publicKey, privateKey }
}

interface ServiceFixture {
  node: ServiceNode
  storage: string
  identity: ReturnType<typeof hostIdentity>
  start: () => Promise<ServiceNode>
}

function serviceNode(
  origin: string,
  storage: string,
  upstreamPort: number,
  overrides: Partial<ServiceNodeOptions> = {},
): ServiceFixture {
  const identity = hostIdentity()
  const node = new ServiceNode({
    origin,
    storage,
    upstreamOrigin: loopbackOrigin(upstreamPort),
    hostId: identity.hostId,
    identityKey: identity.identityKey,
    privateKey: identity.privateKey,
    clientVersion: '9.9.9',
    upstreamCookie: () => 'session=host-cookie-secret',
    reconnect: { baseDelayMs: 20, maxDelayMs: 60, jitter: () => 0 },
    ...overrides,
  })
  cleanups.push(() => node.stop())
  return {
    node,
    storage,
    identity,
    start: async () => {
      await node.start()
      return node
    },
  }
}

describe('service node tunnel', () => {
  it('registers this Host, opens the tunnel and persists the credential', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()

    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    expect(fake.registrations).toHaveLength(1)
    const regBody = fake.registrations[0]?.body ?? {}
    expect(regBody).toMatchObject({
      deviceId: fixture.identity.hostId,
      name: hostname().trim() || 'DeepSeek Harness',
      identityKey: fixture.identity.identityKey,
      clientVersion: '9.9.9',
    })
    expect(typeof regBody.proof).toBe('string')
    const transcript = Buffer.from(
      hostRegistrationTranscript({
        deviceId: String(regBody.deviceId),
        name: String(regBody.name),
        identityKey: String(regBody.identityKey),
        clientVersion: String(regBody.clientVersion),
      }),
      'utf8',
    )
    expect(
      verifySignature(null, transcript, fixture.identity.publicKey, Buffer.from(String(regBody.proof), 'base64url')),
    ).toBe(true)
    expect(fake.registrations[0]?.authorization).toBeUndefined()

    const tunnel = await fake.waitTunnel()
    const hello = await tunnel.waitFrame('hello')
    expect(hello.frame).toMatchObject({
      t: 'hello',
      hostId: fixture.identity.hostId,
      version: '9.9.9',
      tunnelProtocol: TUNNEL_PROTOCOL_VERSION,
      capabilities: ['http', 'ws', 'assets'],
    })

    const file = join(storage, SERVICE_NODES_FILE)
    type SavedNodes = {
      version: number
      nodes: Record<
        string,
        { credential: string; hostId: string; registeredAt: number; lastConnectedAt: number | null }
      >
    }
    // The bookkeeping save runs right after the tunnel opens. Read the file after a quiet window:
    // a reader racing the atomic rename makes Windows reject it with EPERM, and that one failure is
    // swallowed, so there is no later write to wait for.
    await new Promise((resolve) => setTimeout(resolve, 500))
    const saved = JSON.parse(await readFile(file, 'utf8')) as SavedNodes
    expect(saved.version).toBe(1)
    expect(saved.nodes[fake.origin]?.credential).toBe('credential-1')
    expect(saved.nodes[fake.origin]?.hostId).toBe(fixture.identity.hostId)
    expect(typeof saved.nodes[fake.origin]?.lastConnectedAt).toBe('number')
    // Node on Windows cannot express POSIX modes; the mode is only meaningful elsewhere.
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(fixture.node.status().lastError).toBeUndefined()
  })

  it('does not resurrect another node deleted from service-nodes.json when touching lastConnectedAt', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    const file = join(storage, SERVICE_NODES_FILE)
    const other = 'https://other.example.com'
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        nodes: {
          [fake.origin]: {
            credential: 'credential-existing',
            hostId: fixture.identity.hostId,
            registeredAt: 1,
            lastConnectedAt: null,
          },
          [other]: { credential: 'other-credential', hostId: 'B'.repeat(43), registeredAt: 1, lastConnectedAt: null },
        },
      }),
    )
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    // Wait for the connect-time bookkeeping write itself to land instead of guessing how long a
    // loaded Windows runner needs; otherwise editing the file below races that stale write.
    await waitFor(() => {
      try {
        const snapshot = JSON.parse(readFileSync(file, 'utf8')) as {
          nodes?: Record<string, { lastConnectedAt?: number | null }>
        }
        return typeof snapshot.nodes?.[fake.origin]?.lastConnectedAt === 'number'
      } catch {
        return false
      }
    }, '连接后的 lastConnectedAt 写入')
    // Another writer removes the other node while this instance still caches both in memory.
    const snapshot = JSON.parse(await readFile(file, 'utf8')) as { nodes: Record<string, unknown> }
    delete snapshot.nodes[other]
    writeFileSync(file, JSON.stringify(snapshot))
    await (fixture.node as any).touchConnectedAt()
    const saved = JSON.parse(await readFile(file, 'utf8')) as {
      nodes: Record<string, { lastConnectedAt?: number | null }>
    }
    expect(saved.nodes[other]).toBeUndefined()
    expect(saved.nodes[fake.origin]?.lastConnectedAt).toEqual(expect.any(Number))
  })

  it('refuses a credential whose fingerprint is not this Host', async () => {
    const storage = await folder()
    const fake = await startFakeNode({
      register: () => ({
        status: 201,
        json: { credential: 'somebody-elses-credential', host: { hostId: 'A'.repeat(43) } },
      }),
    })
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()

    const status = fixture.node.status()
    expect(status.connected).toBe(false)
    expect(status.lastError).toContain('节点返回的主机指纹与本机不一致')
    expect(fake.tunnels).toHaveLength(0)
    const file = join(storage, SERVICE_NODES_FILE)
    let saved: { nodes: Record<string, unknown> } = { nodes: {} }
    try {
      saved = JSON.parse(await readFile(file, 'utf8')) as { nodes: Record<string, unknown> }
    } catch {
      /* no file is the expected state */
    }
    expect(saved.nodes[fake.origin]).toBeUndefined()
  })

  it('reuses the saved credential after a restart instead of registering twice', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const first = serviceNode(fake.origin, storage, upstream.port)
    await first.start()
    await waitFor(() => first.node.status().connected, '第一次连接')
    await first.node.stop()

    const second = serviceNode(fake.origin, storage, upstream.port, {
      hostId: first.identity.hostId,
      identityKey: first.identity.identityKey,
    })
    await second.start()
    await waitFor(() => second.node.status().connected, '第二次连接')
    expect(fake.registrations).toHaveLength(1)
    const tunnel = await fake.waitTunnel(2)
    expect(tunnel.authorization).toBe('Bearer credential-1')
  })

  it('rolls back a late first registration instead of leaving an orphan Host row', async () => {
    const storage = await folder()
    const identity = hostIdentity()
    const hosts = new Set<string>()
    const deletes: string[] = []
    const arrived = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const server = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/v1/hosts') {
        const chunks: Buffer[] = []
        req.on('data', (chunk) => chunks.push(toBuffer(chunk)))
        req.on('end', () => {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { deviceId: string }
          hosts.add(body.deviceId)
          arrived.resolve()
          void release.promise.then(() => {
            res.writeHead(201, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ credential: 'late-credential', host: { hostId: identity.hostId } }))
          })
        })
        return
      }
      if (req.method === 'DELETE' && req.url?.startsWith('/v1/hosts/')) {
        deletes.push(String(req.headers.authorization ?? ''))
        hosts.delete(decodeURIComponent(req.url.split('/').pop() ?? ''))
        res.writeHead(204)
        res.end()
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    })
    const port = (server.address() as AddressInfo).port
    const node = new ServiceNode({
      origin: `http://127.0.0.1:${port}`,
      storage,
      hostId: identity.hostId,
      identityKey: identity.identityKey,
      clientVersion: '9.9.9',
      upstreamOrigin: loopbackOrigin(1),
      upstreamCookie: () => '',
    })
    cleanups.push(() => node.stop())

    const starting = node.start()
    await arrived.promise
    expect(hosts.size).toBe(1)
    await node.stop()
    release.resolve()
    await starting

    expect(hosts.size).toBe(0)
    expect(deletes).toEqual(['Bearer late-credential'])
    expect(existsSync(join(storage, SERVICE_NODES_FILE))).toBe(false)
  })

  it('does not create a socket from a stopped generation while loadWs is pending', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    const originalLoadWs = (fixture.node as any).loadWs.bind(fixture.node)
    const release = Promise.withResolvers<void>()
    let loads = 0
    ;(fixture.node as any).loadWs = async () => {
      loads += 1
      if (loads === 1) await release.promise
      return originalLoadWs()
    }

    const first = fixture.node.start()
    await waitFor(() => loads === 1, '首次 loadWs 挂起')
    await fixture.node.stop()
    const second = fixture.node.start()
    release.resolve()
    await Promise.all([first, second])

    await waitFor(() => fixture.node.status().connected, '新一代隧道已连接')
    expect(fake.tunnels).toHaveLength(1)
  })

  it('reconnects with exponential backoff after the node drops the tunnel', async () => {
    const storage = await folder()
    const fake = await startFakeNode({
      tunnel: (_peer, index) => {
        if (index === 1) setTimeout(() => fake.tunnels[0]?.close(), 10)
      },
    })
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '首次连接')
    const tunnel = await fake.waitTunnel(2, 3000)
    await waitFor(() => fixture.node.status().connected && tunnel.socket.readyState === WebSocket.OPEN, '重连成功')
    expect(fake.tunnels).toHaveLength(2)
  })

  it('delivers upgraded relay requests to the device-authorized gateway', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const pairing = new PairingService({ file: join(storage, 'devices.json') })
    const peer = { id: '01JABCDEF0123456789ABCDEFG', name: 'Android Edge' }
    let mark: string | undefined
    const gateway = new Gateway({
      pairing,
      upstreamOrigin: loopbackOrigin(upstream.port),
      upstreamCookie: () => 'session=host-cookie-secret',
      manage: async () => ({}),
      index: async () => '<head></head>',
      relayDevice: (value) => (value === 'bound-mark' ? mark : undefined),
      direct: {
        offer: async () => {
          throw new Error('Unexpected offer')
        },
        resolve: () => undefined,
      },
    })
    await gateway.listen('127.0.0.1')
    cleanups.push(() => gateway.close())
    const fixture = serviceNode(fake.origin, storage, upstream.port, {
      relayTarget: (device) => {
        mark = pairing.admitRelay(fake.origin, device)
        return mark ? { port: gateway.port, mark: 'bound-mark' } : undefined
      },
      relayPairRevoked: (id) => pairing.revokeRelay(fake.origin, id),
    })
    await fixture.start()
    const tunnel = await fake.waitTunnel()
    const probe = (id: string) => {
      tunnel.send({
        t: 'http.request',
        id,
        method: 'GET',
        path: '/rc/direct/signal',
        relayDevice: peer,
        headers: { [RELAY_MARK]: 'untrusted-header' },
      })
      tunnel.send({ t: 'http.body.end', id })
    }
    probe('before')
    expect((await tunnel.waitFrame('http.response')).frame).toMatchObject({ id: 'before', status: 204 })
    expect(pairing.list()).toHaveLength(1)
    tunnel.send({ t: 'pair.revoked', clientDeviceId: peer.id })
    probe('after')
    expect((await tunnel.waitFrame('http.response')).frame).toMatchObject({ id: 'after', status: 403 })
    expect(pairing.list()).toHaveLength(0)
  })

  it('forwards a POST body and rewrites the request headers for the loopback Host', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream({
      handle: (_req, res, body) => {
        res.writeHead(200, { 'content-type': 'text/plain' })
        res.end(`size=${body.length}`)
        return true
      },
    })
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    const tunnel = await fake.waitTunnel()

    tunnel.send({
      t: 'http.request',
      id: 'upload',
      method: 'POST',
      path: '/api/upload',
      headers: {
        host: 'device.example',
        cookie: 'device-cookie-secret',
        authorization: 'Bearer device-secret',
        'x-dsh-device': 'secret',
        'x-forwarded-for': '203.0.113.9',
        'content-type': 'text/plain',
      },
    })
    tunnel.send({ t: 'http.body', id: 'upload' }, Buffer.from('hello'))
    tunnel.send({ t: 'http.body.end', id: 'upload' })

    const response = await tunnel.waitFrame('http.response')
    expect(response.frame).toMatchObject({ id: 'upload', status: 200 })
    const end = await tunnel.waitFrame('http.end')
    expect(end.frame).toMatchObject({ id: 'upload' })

    const request = await waitFor(() => upstream.requests[0], '上游收到请求')
    expect(request.method).toBe('POST')
    expect(request.url).toBe('/api/upload')
    expect(request.body.toString()).toBe('hello')
    expect(request.headers.host).toBe(`127.0.0.1:${upstream.port}`)
    expect(request.headers.cookie).toBe('session=host-cookie-secret')
    expect(request.headers.origin).toBe(`http://127.0.0.1:${upstream.port}`)
    expect(request.headers['x-dsh-rc-remote']).toBe('1')
    expect(request.headers['sec-fetch-site']).toBe('same-origin')
    expect(request.headers['accept-encoding']).toBe('identity')
    expect(request.headers['x-dsh-device']).toBeUndefined()
    expect(request.headers.authorization).toBeUndefined()
    expect(request.headers['x-forwarded-for']).toBeUndefined()
  })

  it('streams a large response in bounded chunks and passes a 404 through', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const big = Buffer.alloc(100_000, 7)
    const upstream = await startUpstream({
      handle: (req, res) => {
        if (req.url === '/big') {
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'set-cookie': ['a=1', 'b=2'] })
          res.write(big.subarray(0, 40_000))
          res.write(big.subarray(40_000, 80_000))
          res.end(big.subarray(80_000))
          return true
        }
        if (req.url === '/missing') {
          res.writeHead(404, { 'content-type': 'text/plain' })
          res.end('not here')
          return true
        }
        return false
      },
    })
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    const tunnel = await fake.waitTunnel()

    tunnel.send({ t: 'http.request', id: 'big', method: 'GET', path: '/big', headers: { accept: '*/*' } })
    tunnel.send({ t: 'http.body.end', id: 'big' })
    const response = await tunnel.waitFrame('http.response')
    expect(response.frame).toMatchObject({ id: 'big', status: 200 })
    // B-3: tunneled Host responses must never forward Set-Cookie into the relay's browser jar.
    expect(response.frame.headers['set-cookie']).toBeUndefined()
    expect(response.frame.headers['transfer-encoding']).toBeUndefined()
    await tunnel.waitFrame('http.end')
    const chunks = tunnel.framesOf('http.chunk').filter((entry) => entry.frame.id === 'big')
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.payload.length).toBeLessThanOrEqual(TUNNEL_FRAME_PAYLOAD_MAX)
    expect(Buffer.concat(chunks.map((chunk) => chunk.payload)).equals(big)).toBe(true)

    tunnel.send({ t: 'http.request', id: 'missing', method: 'GET', path: '/missing', headers: {} })
    tunnel.send({ t: 'http.body.end', id: 'missing' })
    const missing = await tunnel.waitFrame('http.response')
    expect(missing.frame).toMatchObject({ id: 'missing', status: 404 })
  })

  it('streams server-sent events before the response ends', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream({
      handle: (req, res) => {
        if (req.url !== '/events') return false
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write('data: first\n\n')
        setTimeout(() => res.write('data: second\n\n'), 80)
        setTimeout(() => res.end(), 160)
        return true
      },
    })
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    const tunnel = await fake.waitTunnel()

    tunnel.send({
      t: 'http.request',
      id: 'sse',
      method: 'GET',
      path: '/events',
      headers: { accept: 'text/event-stream' },
    })
    tunnel.send({ t: 'http.body.end', id: 'sse' })
    const response = await tunnel.waitFrame('http.response')
    expect(response.frame).toMatchObject({ id: 'sse', status: 200 })
    const first = await tunnel.waitFrame('http.chunk')
    expect(first.payload.toString()).toContain('data: first')
    const end = await tunnel.waitFrame('http.end')
    expect(first.index).toBeLessThan(end.index)
  })

  it('proxies a WebSocket both ways and relays close frames', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const closes: Array<{ code: number; reason: string }> = []
    const upstream = await startUpstream({
      onWs: (ws) => {
        ws.on('message', (data: unknown, isBinary: boolean) => ws.send(toBuffer(data), { binary: isBinary }))
        ws.on('close', (code: number, reason: Buffer) => closes.push({ code, reason: reason.toString('utf8') }))
      },
    })
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    const tunnel = await fake.waitTunnel()

    tunnel.send({
      t: 'ws.open',
      id: 'w1',
      path: '/ws',
      headers: { cookie: 'device-cookie-secret', 'x-dsh-device': 'secret' },
    })
    const ack = await tunnel.waitFrame('ws.ack')
    expect(ack.frame).toMatchObject({ id: 'w1', ok: true })

    tunnel.send({ t: 'ws.frame', id: 'w1', binary: false }, Buffer.from('text-ping'))
    const text = await tunnel.waitFrame('ws.frame')
    expect(text.frame).toMatchObject({ id: 'w1', binary: false })
    expect(text.payload.toString()).toBe('text-ping')

    tunnel.send({ t: 'ws.frame', id: 'w1', binary: true }, Buffer.from([1, 2, 3]))
    const binary = await tunnel.waitFrame('ws.frame')
    expect(binary.frame).toMatchObject({ id: 'w1', binary: true })
    expect([...binary.payload]).toEqual([1, 2, 3])

    tunnel.send({ t: 'ws.close', id: 'w1', code: 1000, reason: '节点关闭' })
    await waitFor(() => closes[0], '上游收到关闭帧')
    expect(closes[0]).toEqual({ code: 1000, reason: '节点关闭' })

    tunnel.send({ t: 'ws.open', id: 'w2', path: '/ws', headers: {} })
    const ack2 = await tunnel.waitFrame('ws.ack')
    expect(ack2.frame).toMatchObject({ id: 'w2', ok: true })
    await waitFor(() => upstream.wsSockets[0], '上游 WebSocket 已建立')
    upstream.wsSockets[0]?.close(4001, '上游关闭')
    const closed = await tunnel.waitFrame('ws.close')
    expect(closed.frame).toMatchObject({ id: 'w2', code: 4001, reason: '上游关闭' })
  })

  it('fragments and reassembles WebSocket messages larger than TUNNEL_FRAME_PAYLOAD_MAX', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const received: Array<{ payload: Buffer; isBinary: boolean }> = []
    const upstream = await startUpstream({
      onWs: (ws) => {
        ws.on('message', (data: unknown, isBinary: boolean) => {
          const buf = toBuffer(data)
          received.push({ payload: buf, isBinary })
          ws.send(buf, { binary: isBinary })
        })
      },
    })
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    const tunnel = await fake.waitTunnel()

    tunnel.send({ t: 'ws.open', id: 'w-big', path: '/ws', headers: {} })
    expect((await tunnel.waitFrame('ws.ack')).frame).toMatchObject({ id: 'w-big', ok: true })

    const largeText = Buffer.from('k'.repeat(120 * 1024), 'utf8')
    const slices = splitTunnelWsPayload(largeText)
    expect(slices).toHaveLength(3)
    for (const slice of slices) {
      tunnel.send({ t: 'ws.frame', id: 'w-big', binary: false, fin: slice.fin }, slice.payload)
    }
    await waitFor(() => received[0], '上游收到分片重组后的文本消息')
    expect(received).toHaveLength(1)
    expect(received[0]!.isBinary).toBe(false)
    expect(received[0]!.payload.equals(largeText)).toBe(true)

    const echoedChunks: Buffer[] = []
    for (let i = 0; i < 3; i++) {
      const part = await tunnel.waitFrame('ws.frame')
      expect(part.frame.id).toBe('w-big')
      expect(part.frame.binary).toBe(false)
      if (i < 2) {
        expect(part.frame.fin).toBe(false)
        expect(part.payload.length).toBe(TUNNEL_FRAME_PAYLOAD_MAX)
      } else {
        expect(part.frame.fin).not.toBe(false)
      }
      echoedChunks.push(part.payload)
    }
    expect(Buffer.concat(echoedChunks).equals(largeText)).toBe(true)

    const largeBin = randomBytes(120 * 1024)
    upstream.wsSockets[0]!.send(largeBin, { binary: true })
    const binChunks: Buffer[] = []
    for (let i = 0; i < 3; i++) {
      const part = await tunnel.waitFrame('ws.frame')
      expect(part.frame.id).toBe('w-big')
      expect(part.frame.binary).toBe(true)
      expect(part.frame.fin !== false).toBe(i === 2)
      binChunks.push(part.payload)
    }
    expect(Buffer.concat(binChunks).equals(largeBin)).toBe(true)

    tunnel.send({ t: 'ws.open', id: 'w-bad', path: '/ws', headers: {} })
    expect((await tunnel.waitFrame('ws.ack')).frame).toMatchObject({ id: 'w-bad', ok: true })
    tunnel.send({ t: 'ws.frame', id: 'w-bad', binary: true, fin: false }, Buffer.from([1]))
    tunnel.send({ t: 'ws.frame', id: 'w-bad', binary: false, fin: true }, Buffer.from([2]))
    const closed = await tunnel.waitFrame('ws.close')
    expect(closed.frame).toMatchObject({ id: 'w-bad', code: 1002 })
  })

  it('keeps pairing requests until this computer answers, then relays the answer', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    const tunnel = await fake.waitTunnel()

    const request = {
      t: 'pair.request' as const,
      requestId: 'pair-1',
      clientDeviceId: 'device-1',
      clientName: 'Pixel 9',
      clientIdentityKey: 'spki-key',
      verificationCode: '123456',
      expiresAt: Date.now() + 60_000,
    }
    tunnel.send(request)
    const pending = await waitFor(
      () => fixture.node.status().pendingPairings.find((entry) => entry.requestId === 'pair-1'),
      '待批准配对',
    )
    expect(pending.deviceName).toBe('Pixel 9')
    fixture.node.approvePairing('pair-1')
    const approve = await tunnel.waitFrame('pair.approve')
    expect(approve.frame).toMatchObject({ requestId: 'pair-1' })
    expect(fixture.node.status().pendingPairings).toEqual([])

    tunnel.send({ ...request, requestId: 'pair-2' })
    await waitFor(
      () => fixture.node.status().pendingPairings.find((entry) => entry.requestId === 'pair-2'),
      '第二个待批准配对',
    )
    fixture.node.rejectPairing('pair-2')
    const reject = await tunnel.waitFrame('pair.reject')
    expect(reject.frame).toMatchObject({ requestId: 'pair-2' })
    expect(fixture.node.status().pendingPairings).toEqual([])
  })

  it('waits for the first authenticated node frame before marking connected or resetting backoff', async () => {
    const storage = await folder()
    const onConnected = vi.fn()
    const fake = await startFakeNode({
      autoPong: false,
      tunnel: (peer) => {
        peer.socket.on('message', (data: unknown, isBinary: boolean) => {
          if (!isBinary) return
          try {
            const { frame } = decodeTunnelFrame(toBuffer(data))
            if (frame.t === 'hello') peer.socket.close(4001, 'host id mismatch')
          } catch {
            /* not a valid frame */
          }
        })
      },
    })
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port, {
      onConnected,
      reconnect: { baseDelayMs: 60, maxDelayMs: 480, jitter: () => 0 },
    })
    const touch = vi.spyOn(fixture.node as any, 'touchConnectedAt')
    await fixture.start()
    await waitFor(() => fixture.node.status().lastError, '首帧认证前被拒的错误')
    const firstAttempts = (fixture.node as any).attempts as number
    expect(firstAttempts).toBeGreaterThanOrEqual(1)
    await waitFor(() => ((fixture.node as any).attempts >= firstAttempts + 1 ? true : undefined), '退避计数递增')
    await fake.waitTunnel(2, 2000)
    expect(fixture.node.status().connected).toBe(false)
    expect(onConnected).not.toHaveBeenCalled()
    expect(touch).not.toHaveBeenCalled()
    const saved = JSON.parse(await readFile(join(storage, SERVICE_NODES_FILE), 'utf8')) as {
      nodes: Record<string, { lastConnectedAt: number | null }>
    }
    expect(saved.nodes[fake.origin]?.lastConnectedAt).toBeNull()
    touch.mockRestore()
  })

  it('queues pairing decisions and revocations while offline and flushes them after reconnect', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port, {
      reconnect: { baseDelayMs: 180, maxDelayMs: 600, jitter: () => 0 },
    })
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    const first = await fake.waitTunnel()
    const pairingRequest = (id: string, name: string) => ({
      t: 'pair.request' as const,
      requestId: id,
      clientDeviceId: `device-${id}`,
      clientName: name,
      clientIdentityKey: 'spki-key',
      verificationCode: '123456',
      expiresAt: Date.now() + 60_000,
    })
    first.send(pairingRequest('pair-a', 'Pixel A'))
    first.send(pairingRequest('pair-b', 'Pixel B'))
    await waitFor(() => (fixture.node.status().pendingPairings.length === 2 ? true : undefined), '两个待确认请求')

    first.close()
    await waitFor(() => (fixture.node.status().connected ? undefined : true), '断线')
    fixture.node.approvePairing('pair-a')
    fixture.node.rejectPairing('pair-b')
    fixture.node.notifyDeviceRevoked('client-x')
    fixture.node.notifyDeviceRevoked('client-x')
    expect(fixture.node.status().pendingPairings).toEqual([])

    const second = await fake.waitTunnel(2)
    expect((await second.waitFrame('pair.approve')).frame).toMatchObject({ requestId: 'pair-a' })
    expect((await second.waitFrame('pair.reject')).frame).toMatchObject({ requestId: 'pair-b' })
    expect((await second.waitFrame('pair.revoked')).frame).toMatchObject({ clientDeviceId: 'client-x' })
    expect(second.framesOf('pair.revoked')).toHaveLength(1)
    await waitFor(() => fixture.node.status().connected, '重连认证')

    // Replayed requests are idempotent by requestId, and an already decided request is not shown again.
    second.send(pairingRequest('pair-c', 'Pixel C'))
    second.send(pairingRequest('pair-c', 'Pixel C'))
    second.send(pairingRequest('pair-a', 'Pixel A'))
    await waitFor(() => fixture.node.status().pendingPairings.find((entry) => entry.requestId === 'pair-c'), '重放请求')
    expect(fixture.node.status().pendingPairings).toEqual([
      { requestId: 'pair-c', deviceName: 'Pixel C', expiresAt: expect.any(Number) },
    ])
  })

  it('retransmits an unacknowledged approval on reconnect and replay, then stops after pair.complete', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port, {
      reconnect: { baseDelayMs: 20, maxDelayMs: 60, jitter: () => 0 },
    })
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    const first = await fake.waitTunnel()
    await first.waitFrame('hello')
    const request = {
      t: 'pair.request' as const,
      requestId: 'pair-ack',
      clientDeviceId: 'device-ack',
      clientName: 'Pixel ACK',
      clientIdentityKey: 'spki-key',
      verificationCode: '123456',
      expiresAt: Date.now() + 60_000,
    }

    first.send(request)
    await waitFor(
      () => fixture.node.status().pendingPairings.find((entry) => entry.requestId === 'pair-ack'),
      '待批准请求',
    )
    fixture.node.approvePairing('pair-ack')
    expect((await first.waitFrame('pair.approve')).frame).toMatchObject({ requestId: 'pair-ack' })

    first.close()
    const second = await fake.waitTunnel(2, 3000)
    expect((await second.waitFrame('pair.approve')).frame).toMatchObject({ requestId: 'pair-ack' })
    second.send(request)
    expect((await second.waitFrame('pair.approve')).frame).toMatchObject({ requestId: 'pair-ack' })
    expect(fixture.node.status().pendingPairings).toEqual([])

    second.send({
      t: 'pair.complete',
      requestId: 'pair-ack',
      clientDeviceId: 'device-ack',
      clientIdentityKey: 'spki-key',
    })
    second.send({ t: 'ping', at: 42 })
    await second.waitFrame('pong')
    second.send(request)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(second.framesOf('pair.approve')).toHaveLength(2)
    expect(fixture.node.status().pendingPairings).toEqual([])
  })

  it('never logs the credential or the Host cookie', async () => {
    const storage = await folder()
    const calls: Array<[string, Record<string, unknown>]> = []
    let reject = false
    const fake = await startFakeNode({ authorize: () => !reject })
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port, {
      log: (event, fields) => calls.push([event, fields]),
      reconnect: { baseDelayMs: 20, maxDelayMs: 60, jitter: () => 0 },
    })
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    await fake.waitTunnel()
    await fixture.node.stop()

    // Restarting against a node that now rejects the saved credential exercises the failure path.
    reject = true
    await fixture.node.start()
    await waitFor(() => fixture.node.status().lastError, '失败原因出现')
    expect(fake.refusals()).toBeGreaterThanOrEqual(1)
    expect(fixture.node.status().lastError).toContain('节点拒绝了本机凭据')

    expect(calls.map(([event]) => event)).toContain('service-node-register')
    expect(calls.map(([event]) => event)).toContain('service-node-connect')
    const text = JSON.stringify(calls)
    expect(text).not.toContain('credential-1')
    expect(text).not.toContain('host-cookie-secret')
    expect(text).not.toContain('device-cookie-secret')
  })

  it('asks the node for a pairing ticket and builds the page URL from it', async () => {
    const storage = await folder()
    const ticket = randomBytes(32).toString('base64url')
    const expiresAt = 1_900_000_000_000
    const fake = await startFakeNode({ pairing: () => ({ status: 201, json: { ticket, expiresAt } }) })
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')

    const issued = await fixture.node.issueTicket()
    expect(issued.expiresAt).toBe(expiresAt)
    const url = new URL(issued.url)
    expect(url.origin).toBe(fake.origin)
    expect(url.pathname).toBe('/pair')
    const hash = new URLSearchParams(url.hash.slice(1))
    // The node's pairing page reads `v`, `ticket` and this Host's identity key from the hash.
    expect(hash.get('v')).toBe('1')
    expect(hash.get('ticket')).toBe(ticket)
    expect(hash.get('key')).toBe(fixture.identity.identityKey)
    expect(fake.pairings).toHaveLength(1)
    expect(fake.pairings[0]?.authorization).toBe('Bearer credential-1')
    expect(fake.pairings[0]?.body).toEqual({})
    expect(fixture.node.status().lastError).toBeUndefined()
  })

  it('reports a node that refuses to issue a pairing ticket and keeps the tunnel up', async () => {
    const storage = await folder()
    const fake = await startFakeNode({ pairing: () => ({ status: 500 }) })
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')

    await expect(fixture.node.issueTicket()).rejects.toThrow('节点没有签发配对票据（HTTP 500）。')
    expect(fixture.node.status().lastError).toBe('节点没有签发配对票据（HTTP 500）。')
    expect(fixture.node.status().connected).toBe(true)
  })

  it('refuses a pairing ticket that does not match the node protocol', async () => {
    const storage = await folder()
    const fake = await startFakeNode({
      pairing: () => ({ status: 201, json: { ticket: 'too-short', expiresAt: Date.now() + 60_000 } }),
    })
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')

    await expect(fixture.node.issueTicket()).rejects.toThrow('节点返回的配对票据格式不正确。')
    expect(fixture.node.status().lastError).toBe('节点返回的配对票据格式不正确。')
  })

  it('deletes this Host registration on the node when unregistering', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')

    await fixture.node.unregister()
    expect(fake.unregistrations).toHaveLength(1)
    expect(fake.unregistrations[0]?.method).toBe('DELETE')
    expect(fake.unregistrations[0]?.authorization).toBe('Bearer credential-1')
    expect(fake.unregistrations[0]?.path).toBe(`/v1/hosts/${fixture.identity.hostId}`)
  })

  it('treats 404 as already unregistered and reports every other refusal', async () => {
    const upstream = await startUpstream()
    const gone = await startFakeNode({ unregister: () => ({ status: 404 }) })
    const goneFixture = serviceNode(gone.origin, await folder(), upstream.port)
    await goneFixture.start()
    await waitFor(() => goneFixture.node.status().connected, '隧道已连接')
    await expect(goneFixture.node.unregister()).resolves.toBeUndefined()
    expect(gone.unregistrations).toHaveLength(1)
    await goneFixture.node.stop()

    const refusing = await startFakeNode({ unregister: () => ({ status: 500 }) })
    const refusingFixture = serviceNode(refusing.origin, await folder(), upstream.port)
    await refusingFixture.start()
    await waitFor(() => refusingFixture.node.status().connected, '隧道已连接')
    await expect(refusingFixture.node.unregister()).rejects.toThrow(
      '节点没有撤销主机注册（HTTP 500），节点上的注册可能仍在。',
    )
  })

  it('unregisters a stored node without a running tunnel', async () => {
    const storage = await folder()
    const fake = await startFakeNode({ unregister: () => ({ status: 404 }) })
    const file = join(storage, SERVICE_NODES_FILE)
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        nodes: {
          [fake.origin]: {
            credential: 'stored-credential',
            hostId: 'A'.repeat(43),
            registeredAt: 1,
            lastConnectedAt: null,
          },
        },
      }),
      { mode: 0o600 },
    )

    // A credential saved for another identity must not delete this Host's registration.
    await unregisterServiceNode(storage, fake.origin, { hostId: 'B'.repeat(43) })
    expect(fake.unregistrations).toHaveLength(0)
    expect(JSON.parse(await readFile(file, 'utf8')).nodes[fake.origin]?.credential).toBe('stored-credential')

    await unregisterServiceNode(storage, fake.origin, { hostId: 'A'.repeat(43) })
    expect(fake.unregistrations).toHaveLength(1)
    expect(fake.unregistrations[0]?.authorization).toBe('Bearer stored-credential')
    expect(fake.unregistrations[0]?.path).toBe(`/v1/hosts/${'A'.repeat(43)}`)
    expect(JSON.parse(await readFile(file, 'utf8')).nodes[fake.origin]).toBeUndefined()

    // Nothing is saved any more, so a second call is a no-op.
    await unregisterServiceNode(storage, fake.origin)
    expect(fake.unregistrations).toHaveLength(1)
  })

  it('registers with a custom hostName and sends pair.revoked over the live tunnel', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port, { hostName: 'Office Workstation' })
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    expect(fake.registrations[0]?.body.name).toBe('Office Workstation')
    const tunnel = await fake.waitTunnel()
    await tunnel.waitFrame('hello')
    fixture.node.notifyDeviceRevoked('client-device-xyz')
    const revoked = await tunnel.waitFrame('pair.revoked')
    expect(revoked.frame).toEqual({ t: 'pair.revoked', clientDeviceId: 'client-device-xyz' })
  })

  it('persists offline pending revocations (including wildcard *) across restarts and clears after ack', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const revocationsFile = join(storage, SERVICE_NODE_REVOCATIONS_FILE)

    const first = serviceNode(fake.origin, storage, upstream.port)
    first.node.notifyDeviceRevoked('offline-client-1')
    first.node.notifyDeviceRevoked('*')
    await first.node.stop()

    const persisted = JSON.parse(await readFile(revocationsFile, 'utf8')) as {
      revocations: Record<string, { hostId: string; devices: string[] }>
    }
    expect(persisted.revocations[fake.origin]?.devices).toEqual(['offline-client-1', '*'])

    // Fresh ServiceNode instance after restart: calling notifyDeviceRevoked() BEFORE start()
    // (as ServiceNodeCoordinator does for expired clients) must merge with, not overwrite,
    // previously persisted manual/wildcard revocations on disk.
    const second = serviceNode(fake.origin, storage, upstream.port, {
      hostId: first.identity.hostId,
      identityKey: first.identity.identityKey,
      privateKey: first.identity.privateKey,
    })
    second.node.notifyDeviceRevoked('before-start')
    await second.start()
    await waitFor(() => second.node.status().connected, '重启后隧道已连接')
    const tunnel = await fake.waitTunnel(1)
    const sentDevices: string[] = []
    sentDevices.push((await tunnel.waitFrame('pair.revoked')).frame.clientDeviceId)
    sentDevices.push((await tunnel.waitFrame('pair.revoked')).frame.clientDeviceId)
    sentDevices.push((await tunnel.waitFrame('pair.revoked')).frame.clientDeviceId)
    expect(sentDevices.sort()).toEqual(['*', 'before-start', 'offline-client-1'])

    // Acknowledge all three revocations from the node; persisted queue must clear cleanly.
    tunnel.send({ t: 'pair.revoked', clientDeviceId: 'offline-client-1' })
    tunnel.send({ t: 'pair.revoked', clientDeviceId: 'before-start' })
    tunnel.send({ t: 'pair.revoked', clientDeviceId: '*' })
    await waitFor(() => {
      try {
        const current = JSON.parse(readFileSync(revocationsFile, 'utf8')) as {
          revocations: Record<string, unknown>
        }
        return current.revocations[fake.origin] === undefined
      } catch {
        return false
      }
    }, '确认撤销后清理持久化记录')

    // Forgetting an inactive node via forgetServiceNode also clears any persisted revocations for that origin.
    second.node.notifyDeviceRevoked('stale-after-forget')
    await second.node.stop()
    await forgetServiceNode(storage, fake.origin)
    const afterForget = JSON.parse(await readFile(revocationsFile, 'utf8')) as {
      revocations: Record<string, unknown>
    }
    expect(afterForget.revocations[fake.origin]).toBeUndefined()
  })

  it('persists revocations for inactive relays and replays each queue when that relay is activated', async () => {
    const storage = await folder()
    const fakeA = await startFakeNode()
    const fakeB = await startFakeNode()
    const upstream = await startUpstream()
    const keyPair = generateKeyPairSync('ed25519')
    const publicKey = keyPair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
    const hostIdentity = {
      ...identityOfPublicKey(Buffer.from(publicKey, 'base64url')),
      publicKey,
      privateKey: keyPair.privateKey,
    }
    let coordinator: ServiceNodeCoordinator | undefined
    const pairing = new PairingService({
      file: join(storage, 'devices.json'),
      onRevoke: (id, relayClientId, fromRelay) => {
        if (!fromRelay && id.startsWith('relay-')) coordinator?.notifyDeviceRevoked(id, relayClientId)
      },
      onRevokeAll: () => coordinator?.notifyAllRevoked(),
    })
    let plan: LaunchPlan | undefined
    coordinator = new ServiceNodeCoordinator({
      storage,
      hostIdentity,
      nodeVersion: '0.9.0',
      upstreamOrigin: loopbackOrigin(upstream.port),
      upstreamCookie: () => 'session=host-cookie-secret',
      pairing,
      hostAlias: () => 'Test Host',
      resolveProxy: async () => undefined,
      isDisposed: () => false,
      currentPlan: () => plan,
      planNode: (value) =>
        value?.kind === 'service'
          ? ({ url: value.origin, identityChange: null, node: { id: value.nodeId } } as never)
          : undefined,
      revokeGatewayDevice: () => {},
      log: () => {},
    })
    cleanups.push(async () => {
      await (coordinator as unknown as { serviceNode?: ServiceNode }).serviceNode?.stop()
    })
    const clientA = 'relay_client_inactive_a_1234'
    const clientB = 'relay_client_inactive_b_1234'
    const relayA = pairing.admitRelay('scope-a', { id: clientA, name: 'Phone A' }, fakeA.origin)!
    const relayB = pairing.admitRelay('scope-b', { id: clientB, name: 'Phone B' }, fakeB.origin)!
    expect(relayA).not.toBe(relayB)
    const revocationsFile = join(storage, SERVICE_NODE_REVOCATIONS_FILE)
    const readRevocations = () => {
      try {
        return JSON.parse(readFileSync(revocationsFile, 'utf8')) as {
          revocations: Record<string, { hostId: string; devices: string[] }>
        }
      } catch {
        return { revocations: {} as Record<string, { hostId: string; devices: string[] }> }
      }
    }

    // Revoking a device of an inactive relay keeps local admission denied at once and queues it for that origin.
    pairing.revoke(relayA)
    expect(pairing.admitRelay('scope-a', { id: clientA, name: 'Phone A' }, fakeA.origin)).toBeUndefined()
    await waitFor(
      () => readRevocations().revocations[fakeA.origin]?.devices.includes(clientA),
      '非活跃中继的单设备撤销写入持久队列',
    )
    expect(readRevocations().revocations[fakeA.origin]?.hostId).toBe(hostIdentity.hostId)
    expect(readRevocations().revocations[fakeB.origin]).toBeUndefined()

    // revokeAll queues the wildcard for every relay origin that owned a revoked device.
    pairing.revokeAll()
    await waitFor(() => {
      const entries = readRevocations().revocations
      return Boolean(entries[fakeA.origin]?.devices.includes('*') && entries[fakeB.origin]?.devices.includes('*'))
    }, '非活跃中继的 revokeAll 通配撤销写入持久队列')
    expect(readRevocations().revocations[fakeA.origin]?.devices).toEqual(expect.arrayContaining([clientA, '*']))
    expect(readRevocations().revocations[fakeB.origin]?.devices).toEqual(expect.arrayContaining([clientB, '*']))

    // Activating relay A replays its queued revocations; acknowledging them clears only relay A's entry.
    plan = { kind: 'service', origin: fakeA.origin, nodeId: 'scope-a', port: 43128 }
    await coordinator.reconcile()
    await waitFor(() => coordinator!.isConnected, '中继 A 已激活')
    const tunnelA = await fakeA.waitTunnel()
    const ackedA = new Set<string>()
    for (let i = 0; i < 2; i++) {
      const revoked = (await tunnelA.waitFrame('pair.revoked')).frame
      ackedA.add(revoked.clientDeviceId)
      tunnelA.send({ t: 'pair.revoked', clientDeviceId: revoked.clientDeviceId })
    }
    expect(ackedA).toEqual(new Set([clientA, '*']))
    await waitFor(() => readRevocations().revocations[fakeA.origin] === undefined, '中继 A 确认后清理持久记录')
    expect(readRevocations().revocations[fakeB.origin]?.devices).toEqual(expect.arrayContaining([clientB, '*']))

    // Switching to relay B replays its own queue and clears it after acknowledgement.
    plan = { kind: 'service', origin: fakeB.origin, nodeId: 'scope-b', port: 43128 }
    await coordinator.reconcile()
    await waitFor(() => coordinator!.isConnected, '中继 B 已激活')
    const tunnelB = await fakeB.waitTunnel()
    const ackedB = new Set<string>()
    for (let i = 0; i < 2; i++) {
      const revoked = (await tunnelB.waitFrame('pair.revoked')).frame
      ackedB.add(revoked.clientDeviceId)
      tunnelB.send({ t: 'pair.revoked', clientDeviceId: revoked.clientDeviceId })
    }
    expect(ackedB).toEqual(new Set([clientB, '*']))
    await waitFor(() => readRevocations().revocations[fakeB.origin] === undefined, '中继 B 确认后清理持久记录')
  })

  it('preserves local credentials on transient 403/404/opaque-401 and only forgets on confirmed node 401', async () => {
    const storage = await folder()
    const upstream = await startUpstream()
    const identity = hostIdentity()
    let upgradeMode: 'ok' | '403' | '404' | 'proxy-401' | 'node-401' = 'ok'
    const server = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/v1/hosts') {
        req.resume()
        req.on('end', () => {
          res.writeHead(201, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ credential: 'cred-keep', host: { hostId: identity.hostId } }))
        })
        return
      }
      res.writeHead(404)
      res.end()
    })
    const wss = new WebSocketServer({ noServer: true })
    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => {})
      if (upgradeMode === '403') {
        socket.end('HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\nconnection: close\r\n\r\n')
        return
      }
      if (upgradeMode === '404') {
        socket.end('HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n')
        return
      }
      if (upgradeMode === 'proxy-401') {
        const body = 'Proxy Authentication Required'
        socket.end(
          `HTTP/1.1 401 Unauthorized\r\ncontent-type: text/plain\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`,
        )
        return
      }
      if (upgradeMode === 'node-401') {
        const body = JSON.stringify({ error: { code: 'AUTH_INVALID', message: 'Invalid host credential.' } })
        socket.end(
          `HTTP/1.1 401 Unauthorized\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`,
        )
        return
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('message', (data: unknown, isBinary: boolean) => {
          if (!isBinary) return
          const decoded = decodeTunnelFrame(toBuffer(data))
          if (decoded.frame.t === 'ping') ws.send(encodeTunnelFrame({ t: 'pong', at: decoded.frame.at }))
        })
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(async () => {
      wss.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    })
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const file = join(storage, SERVICE_NODES_FILE)
    const node = new ServiceNode({
      origin,
      storage,
      hostId: identity.hostId,
      identityKey: identity.identityKey,
      privateKey: identity.privateKey,
      clientVersion: '9.9.9',
      upstreamOrigin: loopbackOrigin(upstream.port),
      upstreamCookie: () => '',
      reconnect: { baseDelayMs: 5_000, maxDelayMs: 5_000, jitter: () => 0 },
    })
    cleanups.push(() => node.stop())

    await node.start()
    await waitFor(() => node.status().connected, '首次连接')
    await node.stop()

    // 403, 404, and non-DSH proxy 401 must ALL preserve the saved credential.
    for (const mode of ['403', '404', 'proxy-401'] as const) {
      upgradeMode = mode
      await node.start()
      await node.stop()
      const saved = JSON.parse(await readFile(file, 'utf8')) as { nodes: Record<string, { credential: string }> }
      expect(saved.nodes[origin]?.credential, `credential must survive ${mode}`).toBe('cred-keep')
    }

    // Confirmed relay 401 AUTH_INVALID forgets the credential so the Host can re-register.
    upgradeMode = 'node-401'
    await node.start()
    await waitFor(() => {
      try {
        const saved = JSON.parse(readFileSync(file, 'utf8')) as { nodes: Record<string, unknown> }
        return saved.nodes[origin] === undefined
      } catch {
        return false
      }
    }, '确认 AUTH_INVALID 后删除本地凭据')
    expect(node.status().lastError).toContain('节点拒绝了本机凭据')
  })

  it('supports non-blocking start({ wait: false }) and immediate reconnect() with refreshed proxy settings', async () => {
    const storage = await folder()
    const upstream = await startUpstream()
    const identity = hostIdentity()
    const releaseReg = Promise.withResolvers<void>()
    let tunnelCount = 0
    const server = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/v1/hosts') {
        req.resume()
        req.on('end', () => {
          void releaseReg.promise.then(() => {
            res.writeHead(201, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ credential: 'cred-nonblock', host: { hostId: identity.hostId } }))
          })
        })
        return
      }
      res.writeHead(404)
      res.end()
    })
    const wss = new WebSocketServer({ noServer: true })
    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => {})
      wss.handleUpgrade(req, socket, head, (ws) => {
        tunnelCount += 1
        ws.on('message', (data: unknown, isBinary: boolean) => {
          if (!isBinary) return
          const decoded = decodeTunnelFrame(toBuffer(data))
          if (decoded.frame.t === 'ping') ws.send(encodeTunnelFrame({ t: 'pong', at: decoded.frame.at }))
        })
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(async () => {
      wss.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    })
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    let proxyCalls = 0
    let currentProxy: string | undefined
    const node = new ServiceNode({
      origin,
      storage,
      hostId: identity.hostId,
      identityKey: identity.identityKey,
      privateKey: identity.privateKey,
      clientVersion: '9.9.9',
      upstreamOrigin: loopbackOrigin(upstream.port),
      upstreamCookie: () => '',
      resolveProxy: async () => {
        proxyCalls += 1
        return currentProxy
      },
      reconnect: { baseDelayMs: 60_000, maxDelayMs: 60_000, jitter: () => 0 },
    })
    cleanups.push(() => node.stop())

    // start({ wait: false }) returns promptly while registration is still blocked.
    const startedAt = Date.now()
    await node.start({ wait: false })
    expect(Date.now() - startedAt).toBeLessThan(1_000)
    expect(node.status().connected).toBe(false)

    releaseReg.resolve()
    await waitFor(() => node.status().connected, '后台启动完成连接')
    expect(tunnelCount).toBe(1)
    const callsBeforeReconnect = proxyCalls

    // Inject a fake cached proxyAgent and verify reconnect() destroys it and re-resolves proxy immediately.
    let agentDestroyed = false
    ;(node as any).proxyAgent = {
      url: 'http://127.0.0.1:9999',
      agent: {
        destroy: () => {
          agentDestroyed = true
        },
      },
    }
    currentProxy = undefined
    node.reconnect()
    expect(agentDestroyed).toBe(true)
    expect((node as any).proxyAgent).toBeUndefined()
    await waitFor(() => tunnelCount === 2 && node.status().connected, 'reconnect() 立即重连成功')
    expect(proxyCalls).toBeGreaterThan(callsBeforeReconnect)
  })
})

describe('forwarder edge cases', () => {
  it('clears timeout on SSE responses and rejects duplicate request IDs in ServiceHttpForwarder', async () => {
    const sseServer = createServer((req, res) => {
      if (req.url === '/sse') {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
        res.write('data: hello\n\n')
        return
      }
      res.writeHead(200)
      res.end('ok')
    })
    await new Promise<void>((resolve) => sseServer.listen(0, '127.0.0.1', resolve))
    cleanups.push(async () => {
      sseServer.closeAllConnections()
      await new Promise<void>((resolve) => sseServer.close(() => resolve()))
    })
    const port = (sseServer.address() as AddressInfo).port
    const sent: TunnelFrame[] = []
    const forwarder = new ServiceHttpForwarder({
      send: (frame) => {
        sent.push(frame)
        return true
      },
      resolveTarget: () => ({ origin: loopbackOrigin(port), headers: { host: `127.0.0.1:${port}` } }),
      outboundBuffered: () => 0,
      armDrain: () => {},
    })
    cleanups.push(() => forwarder.failAll())

    forwarder.open('sse-1', 'GET', '/sse', {})
    forwarder.end('sse-1')
    await waitFor(() => sent.some((f) => f.t === 'http.chunk' && f.id === 'sse-1'), 'sse chunk')

    // Duplicate ID must be rejected without clobbering the live SSE call.
    forwarder.open('sse-1', 'GET', '/other', {})
    expect(sent.some((f) => f.t === 'http.error' && f.id === 'sse-1' && f.code === 'DUPLICATE_REQUEST')).toBe(true)
    forwarder.cancel('sse-1')
  })

  it('truncates multi-byte UTF-8 close reasons cleanly and aborts WS open when cancelled during loadWs', async () => {
    const longChinese = '连接断开原因'.repeat(30)
    const truncated = closeReason(longChinese)!
    expect(Buffer.byteLength(truncated, 'utf8')).toBeLessThanOrEqual(123)
    expect(truncated).not.toContain('\uFFFD')
    expect(longChinese.startsWith(truncated)).toBe(true)

    const emoji = '🚀'.repeat(40)
    const truncatedEmoji = closeReason(emoji)!
    expect(Buffer.byteLength(truncatedEmoji, 'utf8')).toBeLessThanOrEqual(123)
    expect(truncatedEmoji).not.toContain('\uFFFD')

    let resolveWs!: (mod: typeof import('ws')) => void
    const pendingWs = new Promise<typeof import('ws')>((resolve) => {
      resolveWs = resolve
    })
    const sent: TunnelFrame[] = []
    let targetCalls = 0
    const forwarder = new ServiceWsForwarder(
      {
        send: (frame) => {
          sent.push(frame)
          return true
        },
        resolveTarget: () => {
          targetCalls++
          return { origin: loopbackOrigin(1), headers: {} }
        },
        outboundBuffered: () => 0,
        armDrain: () => {},
      },
      () => pendingWs,
    )

    const opening = forwarder.open('ws-1', '/api/remote.mux', {})
    // Duplicate ID while still awaiting loadWs is rejected immediately.
    await forwarder.open('ws-1', '/api/remote.mux', {})
    expect(sent.some((f) => f.t === 'ws.ack' && f.id === 'ws-1' && !f.ok && f.status === 409)).toBe(true)

    // Tunnel disconnect while loadWs is pending cancels the open before any local socket is created.
    forwarder.failAll()
    resolveWs({ WebSocket } as unknown as typeof import('ws'))
    await opening
    expect(targetCalls).toBe(0)
  })
})

describe('ws-forwarder invalid close code and host controller service-node fixes', () => {
  it('sanitizes 1005/1006 close codes and terminates loopback socket on close error', async () => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    const serverClosed: number[] = []
    wss.on('connection', (sock) => {
      sock.on('close', (code) => serverClosed.push(code))
    })
    await new Promise<void>((resolve) => wss.once('listening', resolve))
    cleanups.push(async () => {
      for (const c of wss.clients) c.terminate()
      await new Promise<void>((resolve) => wss.close(() => resolve()))
    })
    const port = (wss.address() as AddressInfo).port
    const sent: TunnelFrame[] = []
    const forwarder = new ServiceWsForwarder(
      {
        send: (frame) => {
          sent.push(frame)
          return true
        },
        resolveTarget: () => ({ origin: loopbackOrigin(port), headers: {} }),
        outboundBuffered: () => 0,
        armDrain: () => {},
      },
      async () => ({ WebSocket }) as unknown as typeof import('ws'),
    )
    cleanups.push(() => forwarder.failAll())

    await forwarder.open('ws-1005', '/api/remote.mux', {})
    await waitFor(() => sent.some((f) => f.t === 'ws.ack' && f.id === 'ws-1005' && f.ok), 'ws-1005 ack')
    // 1005 is illegal to send in ws.close(); closeCode() must sanitize it to 1000 so the socket closes cleanly.
    forwarder.close('ws-1005', 1005)
    await waitFor(() => serverClosed.length === 1, 'server observed ws-1005 close')
    expect(serverClosed[0]).toBe(1011)

    await forwarder.open('ws-1006', '/api/remote.mux', {})
    await waitFor(() => sent.some((f) => f.t === 'ws.ack' && f.id === 'ws-1006' && f.ok), 'ws-1006 ack')
    forwarder.close('ws-1006', 1006)
    await waitFor(() => serverClosed.length === 2, 'server observed ws-1006 close')
    expect(serverClosed[1]).toBe(1011)
  })

  it('re-issues expired service QR on refresh() and switches to LAN + prunes relay devices on remove', async () => {
    const storage = await folder()
    const keyPair = generateKeyPairSync('ed25519')
    const publicKey = keyPair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
    const hostIdentity = {
      ...identityOfPublicKey(Buffer.from(publicKey, 'base64url')),
      publicKey,
      privateKey: keyPair.privateKey,
    }
    const controller = new HostController({
      storage,
      legacyStorage: storage,
      upstreamOrigin: loopbackOrigin(1),
      connection: {
        createSharedFetchHandler: () => ({ fetch: async () => new Response('ok') }),
        createPeer: () => ({ dispose: () => {} }),
      } as never,
      authentication: { register: () => () => {} },
      config: {},
      hostIdentity,
      nodeVersion: '0.9.0',
      discovery: {
        name: 'Test Host',
        version: '0.9.0',
        kind: 'gateway',
        protocol: 1,
        capabilities: ['pairing'],
        node: null,
        hostId: hostIdentity.hostId,
        fingerprint: hostIdentity.fingerprint,
      },
      onManage: async () => ({}),
      logWarn: () => {},
    })
    cleanups.push(
      () => vi.restoreAllMocks(),
      () => controller.disposeResources(),
      () => controller.stop(),
    )
    const origin = 'https://relay.example.com'
    const deps = controller.publicNodeDeps()
    const record = deps.nodeStore().add({
      url: origin,
      node: null,
      kind: 'service',
      name: 'Relay',
      version: '1.0.0',
      protocol: 1,
      capabilities: ['pairing'],
      hostId: hostIdentity.hostId,
      fingerprint: hostIdentity.fingerprint,
    })
    const listen = Gateway.prototype.listen
    vi.spyOn(Gateway.prototype, 'listen').mockImplementation(function (this: Gateway) {
      return listen.call(this, '127.0.0.1')
    })
    const closed = vi.spyOn(Gateway.prototype, 'close')
    vi.spyOn(ServiceNode.prototype, 'start').mockResolvedValue(undefined)
    vi.spyOn(ServiceNode.prototype, 'status').mockReturnValue({ origin, connected: true, pendingPairings: [] })
    const tickets = vi
      .spyOn(ServiceNode.prototype, 'issueTicket')
      .mockResolvedValueOnce({ url: `${origin}/pair#expired`, expiresAt: 1 })
      .mockResolvedValue({ url: `${origin}/pair#fresh`, expiresAt: Date.now() + 300_000 })
    const stopped = vi.spyOn(ServiceNode.prototype, 'stop').mockResolvedValue(undefined)
    const unregistered = vi.spyOn(ServiceNode.prototype, 'unregister').mockResolvedValue(undefined)
    const forgotten = vi.spyOn(ServiceNode.prototype, 'forget').mockResolvedValue(undefined)
    const revoked = vi.spyOn(ServiceNode.prototype, 'notifyDeviceRevoked').mockImplementation(() => {})
    await controller.activatePublicNode(record.id)
    await controller.refresh()
    expect(tickets).toHaveBeenCalledTimes(2)
    const refreshed = await controller.status(true)
    expect(refreshed.links[0]?.url).toMatch(/^https:\/\/relay\.example\.com\/pair#fresh&lan=/)
    expect(refreshed.expiresAt).toBeGreaterThan(Date.now())

    const pairing = controller['pairing']
    const relayId = pairing.admitRelay(
      hostIdentity.fingerprint,
      { id: 'relay_client_1234567890', name: 'Phone' },
      origin,
    )
    expect(relayId).toMatch(/^relay-/)
    controller.revokeDevice(relayId!)
    expect(revoked).toHaveBeenCalledWith('relay_client_1234567890')
    const second = pairing.admitRelay(
      hostIdentity.fingerprint,
      { id: 'relay_client_9999999999', name: 'Phone 2' },
      origin,
    )
    expect(second).toMatch(/^relay-/)
    await handleRemovePublicNode(deps, { id: record.id })
    expect(stopped).toHaveBeenCalledOnce()
    expect(closed).toHaveBeenCalledOnce()
    expect(unregistered).toHaveBeenCalledOnce()
    expect(forgotten).toHaveBeenCalledWith(origin)
    expect(await controller.status(true)).toMatchObject({ enabled: true, mode: 'lan', activeMode: 'lan', devices: [] })
    await controller.stop()
    expect(controller.isEnabled()).toBe(false)
  })
})

describe('tunnel protocol validation', () => {
  const rawFrame = (header: unknown, payload?: Uint8Array): Buffer => {
    const json = Buffer.from(JSON.stringify(header))
    const out = Buffer.alloc(4 + json.length + (payload?.length ?? 0))
    out.writeUInt32BE(json.length, 0)
    json.copy(out, 4)
    if (payload) out.set(payload, 4 + json.length)
    return out
  }
  const expectInvalid = (header: unknown): void => {
    try {
      decodeTunnelFrame(rawFrame(header))
      throw new Error('expected FRAME_INVALID')
    } catch (failure) {
      expect(failure).toBeInstanceOf(TunnelFrameError)
      expect((failure as TunnelFrameError).code).toBe('FRAME_INVALID')
    }
  }

  it('rejects unknown frame types and malformed required fields at decode time', () => {
    expectInvalid({ t: 'no.such.frame', id: 'a' })
    expectInvalid({ t: 'http.body', id: 'bad id!' })
    expectInvalid({ t: 'http.body', id: 'x'.repeat(65) })
    expectInvalid({ t: 'http.response', id: 'r', status: '200', headers: {} })
    expectInvalid({ t: 'http.response', id: 'r', status: 200 })
    expectInvalid({ t: 'http.response', id: 'r', status: 200, headers: [] })
    expectInvalid({ t: 'http.error', id: 'r', code: 1, message: 'x' })
    expectInvalid({ t: 'ws.frame', id: 'w', binary: 'yes' })
    expectInvalid({ t: 'ws.open', id: 'w', path: '/', headers: {}, protocols: 'chat' })
    expectInvalid({ t: 'ws.open', id: 'w', path: '/', headers: {}, protocols: ['ok', 2] })
    expectInvalid({ t: 'ws.close', id: 'w', code: '1000' })
    expectInvalid({ t: 'ws.close', id: 'w', reason: 5 })
    expectInvalid({ t: 'hello', hostId: 'h', version: '1', capabilities: [] })
    expectInvalid({ t: 'hello', hostId: 'h', version: '1', tunnelProtocol: '2', capabilities: [] })
    expectInvalid({ t: 'ping', at: 'now' })

    const { frame } = decodeTunnelFrame(
      rawFrame({
        t: 'http.request',
        id: 'req-1',
        method: 'GET',
        path: '/',
        headers: { accept: 'text/plain', broken: 3 },
      }),
    )
    expect(frame).toMatchObject({ t: 'http.request', headers: { accept: 'text/plain' } })
    expect((frame as { headers: Record<string, unknown> }).headers.broken).toBeUndefined()
    const hello = decodeTunnelFrame(
      rawFrame({ t: 'hello', hostId: 'h', version: '1', tunnelProtocol: 2, capabilities: ['http', 'future'] }),
    )
    expect(hello.frame).toMatchObject({ t: 'hello', tunnelProtocol: 2, capabilities: ['http'] })
    expectInvalid({ t: 'hello', hostId: 'h', version: '1', tunnelProtocol: 2, capabilities: [1] })
  })

  it('answers relay heartbeats without duplicating them and resumes pinging a silent relay', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      let now = Date.now()
      const fixture = serviceNode(fake.origin, storage, upstream.port, { now: () => now })
      await fixture.start()
      const tunnel = await fake.waitTunnel()
      await tunnel.waitFrame('hello')
      await tunnel.waitFrame('ping')
      for (let i = 0; i < 3; i++) {
        tunnel.send({ t: 'ping', at: now })
        await tunnel.waitFrame('pong')
        now += 20_000
        vi.advanceTimersByTime(20_000)
      }
      now += 20_000
      vi.advanceTimersByTime(20_000)
      const resumed = await tunnel.waitFrame('ping')
      expect(resumed.frame.at).toBe(now)
      expect(tunnel.framesOf('ping')).toHaveLength(2)
      await fixture.node.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops a single FRAME_INVALID frame without terminating the tunnel', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    const tunnel = await fake.waitTunnel()
    await tunnel.waitFrame('hello')

    tunnel.send({ t: 'http.body', id: 'bad id!' })
    tunnel.send({ t: 'ping', at: 123 })
    const pong = await tunnel.waitFrame('pong')
    expect(pong.frame.at).toBe(123)
    expect(fixture.node.status().connected).toBe(true)
    expect(fake.tunnels).toHaveLength(1)
  })

  it('still terminates the tunnel when a frame exceeds the payload limit', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    const tunnel = await fake.waitTunnel()
    await tunnel.waitFrame('hello')

    const header = Buffer.from(JSON.stringify({ t: 'ping', at: 1 }))
    const oversized = Buffer.alloc(4 + header.length + TUNNEL_FRAME_PAYLOAD_MAX + 1)
    oversized.writeUInt32BE(header.length, 0)
    header.copy(oversized, 4)
    tunnel.socket.send(oversized)

    await fake.waitTunnel(2)
    await waitFor(() => fixture.node.status().connected, '重连成功')
    expect(fake.tunnels).toHaveLength(2)
  })
})

describe('host forwarder flow control', () => {
  it('pauses tunnel uploads above the request high-water mark and resumes after drain', async () => {
    let received = 0
    const release = Promise.withResolvers<void>()
    const server = createServer((req, res) => {
      if (req.url === '/upload') {
        req.pause()
        void release.promise.then(() => {
          req.on('data', (chunk: Buffer) => {
            received += chunk.length
          })
          req.on('end', () => {
            res.writeHead(200)
            res.end('ok')
          })
          req.resume()
        })
        return
      }
      req.resume()
      req.on('end', () => {
        res.writeHead(200)
        res.end('ok')
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    })
    const port = (server.address() as AddressInfo).port
    const sent: TunnelFrame[] = []
    const forwarder = new ServiceHttpForwarder({
      send: (frame) => {
        sent.push(frame)
        return true
      },
      resolveTarget: () => ({ origin: loopbackOrigin(port), headers: { host: '127.0.0.1:' + port } }),
      outboundBuffered: () => 0,
      armDrain: () => {},
    })
    cleanups.push(() => forwarder.failAll())

    forwarder.open('small', 'POST', '/small', {})
    forwarder.write('small', new Uint8Array(1024))
    forwarder.end('small')
    await waitFor(() => sent.some((frame) => frame.t === 'http.end' && frame.id === 'small'), 'small http.end')
    expect(sent.some((frame) => frame.t === 'http.request.pause')).toBe(false)

    forwarder.open('up', 'POST', '/upload', {})
    const chunk = new Uint8Array(64 * 1024)
    for (let index = 0; index < 256; index++) forwarder.write('up', chunk)
    forwarder.end('up')
    await waitFor(
      () => sent.some((frame) => frame.t === 'http.request.pause' && frame.id === 'up'),
      'http.request.pause',
    )
    expect(sent.filter((frame) => frame.t === 'http.request.pause' && frame.id === 'up')).toHaveLength(1)
    expect(sent.some((frame) => frame.t === 'http.request.resume')).toBe(false)
    release.resolve()
    await waitFor(
      () => sent.some((frame) => frame.t === 'http.request.resume' && frame.id === 'up'),
      'http.request.resume',
    )
    await waitFor(() => sent.some((frame) => frame.t === 'http.end' && frame.id === 'up'), 'http.end')
    expect(received).toBe(256 * 64 * 1024)
  })

  it('pauses and resumes reading the upstream response on tunnel flow frames', async () => {
    const parts: string[] = []
    for (let index = 1; index <= 32; index++) parts.push('chunk-' + index + ';')
    const expected = parts.join('')
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      let index = 0
      const timer = setInterval(() => {
        if (index >= parts.length) {
          clearInterval(timer)
          res.end()
          return
        }
        res.write(parts[index++])
      }, 10)
      res.on('close', () => clearInterval(timer))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    })
    const port = (server.address() as AddressInfo).port
    const sent: TunnelFrame[] = []
    const payloads: Buffer[] = []
    const forwarder = new ServiceHttpForwarder({
      send: (frame, payload) => {
        sent.push(frame)
        if (frame.t === 'http.chunk' && payload) payloads.push(Buffer.from(payload))
        return true
      },
      resolveTarget: () => ({ origin: loopbackOrigin(port), headers: { host: '127.0.0.1:' + port } }),
      outboundBuffered: () => 0,
      armDrain: () => {},
    })
    cleanups.push(() => forwarder.failAll())

    forwarder.open('flow', 'GET', '/stream', {})
    forwarder.end('flow')
    await waitFor(() => sent.some((frame) => frame.t === 'http.chunk' && frame.id === 'flow'), 'first chunk')
    forwarder.pauseResponse('flow')
    await new Promise((resolve) => setTimeout(resolve, 30))
    const paused = sent.filter((frame) => frame.t === 'http.chunk' && frame.id === 'flow').length
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(sent.filter((frame) => frame.t === 'http.chunk' && frame.id === 'flow')).toHaveLength(paused)
    forwarder.resumeResponse('flow')
    await waitFor(() => sent.some((frame) => frame.t === 'http.end' && frame.id === 'flow'), 'http.end')
    expect(Buffer.concat(payloads).toString()).toBe(expected)
  })

  it('returns an explicit http.error when upstream response headers exceed the tunnel frame limit', async () => {
    const huge = '"'.repeat(9_000)
    const upstream = await startUpstream({
      handle: (req, res) => {
        if (req.url !== '/huge-headers') return false
        res.writeHead(200, { 'content-type': 'text/event-stream', 'x-big': huge })
        res.write('data: first\n\n')
        return true
      },
    })
    const storage = await folder()
    const fake = await startFakeNode()
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    const tunnel = await fake.waitTunnel()

    tunnel.send({ t: 'http.request', id: 'huge-headers', method: 'GET', path: '/huge-headers', headers: {} })
    tunnel.send({ t: 'http.body.end', id: 'huge-headers' })

    const error = await tunnel.waitFrame('http.error')
    expect(error.frame).toMatchObject({ id: 'huge-headers', code: 'RESPONSE_HEADERS_TOO_LARGE' })
    expect(tunnel.framesOf('http.response')).toHaveLength(0)
  })
})

describe('ws-forwarder negotiation and flow control', () => {
  it('negotiates protocols and drives ws.pause/ws.resume from the local socket send queue', async () => {
    class FakeSocket extends EventEmitter {
      static readonly OPEN = 1
      readonly OPEN = 1
      readyState = 0
      protocol = ''
      bufferedAmount = 0
      isPaused = false
      sent: Array<{ data: unknown; options: unknown }> = []
      closed: { code?: number; reason?: string } | undefined
      constructor(
        readonly url: string,
        readonly protocols: string[],
        readonly socketOptions: Record<string, unknown>,
      ) {
        super()
        this.protocol = protocols.includes('chat.v2') ? 'chat.v2' : ''
        queueMicrotask(() => {
          this.readyState = 1
          this.emit('open')
        })
      }
      send(data: unknown, options?: unknown): void {
        this.sent.push({ data, options })
      }
      pause(): void {
        this.isPaused = true
      }
      resume(): void {
        this.isPaused = false
      }
      close(code?: number, reason?: string): void {
        this.closed = { code, reason }
        this.readyState = 3
        this.emit('close', code ?? 1000, Buffer.from(reason ?? ''))
      }
      terminate(): void {
        this.readyState = 3
      }
    }
    const sockets: FakeSocket[] = []
    class FakeWebSocket extends FakeSocket {
      constructor(url: string | URL, protocols?: string | string[], options?: Record<string, unknown>) {
        super(String(url), Array.isArray(protocols) ? protocols : protocols ? [protocols] : [], options ?? {})
        sockets.push(this)
      }
    }
    const sent: TunnelFrame[] = []
    const forwarder = new ServiceWsForwarder(
      {
        send: (frame) => {
          sent.push(frame)
          return true
        },
        resolveTarget: () => ({ origin: loopbackOrigin(1), headers: {} }),
        outboundBuffered: () => 0,
        armDrain: () => {},
      },
      async () => ({ WebSocket: FakeWebSocket }) as unknown as typeof import('ws'),
    )
    cleanups.push(() => forwarder.failAll())

    await forwarder.open('w1', '/ws', {}, ['chat.v2', 'other'])
    await waitFor(() => sent.some((frame) => frame.t === 'ws.ack' && frame.id === 'w1'), 'ws.ack')
    expect(sockets[0]!.protocols).toEqual(['chat.v2', 'other'])
    expect(sent.find((frame) => frame.t === 'ws.ack' && frame.id === 'w1')).toMatchObject({
      ok: true,
      protocol: 'chat.v2',
    })

    await forwarder.open('w2', '/ws', {}, ['unsupported'])
    await waitFor(() => sent.some((frame) => frame.t === 'ws.ack' && frame.id === 'w2'), 'ws.ack w2')
    expect(sockets[1]!.protocols).toEqual(['unsupported'])
    expect(sent.find((frame) => frame.t === 'ws.ack' && frame.id === 'w2')).not.toHaveProperty('protocol')

    const socket = sockets[0]!
    socket.bufferedAmount = 2 * 1024 * 1024
    forwarder.deliver('w1', false, true, Buffer.from('one'))
    await waitFor(() => sent.some((frame) => frame.t === 'ws.pause' && frame.id === 'w1'), 'ws.pause')
    forwarder.deliver('w1', false, true, Buffer.from('two'))
    expect(sent.filter((frame) => frame.t === 'ws.pause' && frame.id === 'w1')).toHaveLength(1)

    forwarder.pause('w1')
    expect(socket.isPaused).toBe(true)
    forwarder.resumeFromNode('w1')
    expect(socket.isPaused).toBe(false)

    socket.bufferedAmount = 100 * 1024
    await waitFor(() => sent.some((frame) => frame.t === 'ws.resume' && frame.id === 'w1'), 'ws.resume')

    socket.bufferedAmount = 33 * 1024 * 1024
    forwarder.deliver('w1', false, true, Buffer.from('overflow'))
    expect(sent.find((frame) => frame.t === 'ws.close' && frame.id === 'w1')).toMatchObject({ code: 1013 })
    expect(socket.closed?.code).toBe(1013)
  })

  it('keeps an otherwise idle socket alive while protocol ping/pong continues past 120s, then closes true silence', async () => {
    vi.useFakeTimers()
    try {
      class FakeSocket extends EventEmitter {
        static readonly OPEN = 1
        readonly OPEN = 1
        readyState = 1
        protocol = ''
        bufferedAmount = 0
        closed = false
        send(): void {}
        pause(): void {}
        resume(): void {}
        close(): void {
          this.closed = true
          this.readyState = 3
          this.emit('close', 1000, Buffer.alloc(0))
        }
        terminate(): void {
          this.readyState = 3
        }
      }
      let socket!: FakeSocket
      class FakeWebSocket extends FakeSocket {
        constructor() {
          super()
          socket = this
        }
      }
      const sent: TunnelFrame[] = []
      const forwarder = new ServiceWsForwarder(
        {
          send: (frame) => {
            sent.push(frame)
            return true
          },
          resolveTarget: () => ({ origin: loopbackOrigin(1), headers: {} }),
          outboundBuffered: () => 0,
          armDrain: () => {},
        },
        async () => ({ WebSocket: FakeWebSocket }) as unknown as typeof import('ws'),
      )
      try {
        await forwarder.open('idle', '/ws', {})
        await Promise.resolve()
        for (let elapsed = 0; elapsed < 150_000; elapsed += 30_000) {
          socket.emit('ping', Buffer.alloc(0))
          await vi.advanceTimersByTimeAsync(30_000)
        }
        expect(sent.some((frame) => frame.t === 'ws.close' && frame.id === 'idle')).toBe(false)
        expect((forwarder as any).calls.has('idle')).toBe(true)

        await vi.advanceTimersByTimeAsync(89_999)
        expect(sent.some((frame) => frame.t === 'ws.close' && frame.id === 'idle')).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        expect(sent.some((frame) => frame.t === 'ws.close' && frame.id === 'idle')).toBe(true)
      } finally {
        forwarder.failAll()
      }
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('tunnel flow frame routing', () => {
  it('routes http.response.pause and resume from the node to the HTTP forwarder', async () => {
    const storage = await folder()
    const fake = await startFakeNode()
    const upstream = await startUpstream({
      handle: (req, res) => {
        if (req.url !== '/flow') return false
        res.writeHead(200, { 'content-type': 'application/octet-stream' })
        let index = 0
        const timer = setInterval(() => {
          if (index >= 20) {
            clearInterval(timer)
            res.end()
            return
          }
          res.write('part-' + index++ + ';')
        }, 10)
        res.on('close', () => clearInterval(timer))
        return true
      },
    })
    const fixture = serviceNode(fake.origin, storage, upstream.port)
    await fixture.start()
    await waitFor(() => fixture.node.status().connected, '隧道已连接')
    const tunnel = await fake.waitTunnel()
    await tunnel.waitFrame('hello')

    tunnel.send({ t: 'http.request', id: 'flow', method: 'GET', path: '/flow', headers: {} })
    tunnel.send({ t: 'http.body.end', id: 'flow' })
    await tunnel.waitFrame('http.response')
    await tunnel.waitFrame('http.chunk')
    tunnel.send({ t: 'http.response.pause', id: 'flow' })
    await new Promise((resolve) => setTimeout(resolve, 30))
    const paused = tunnel.framesOf('http.chunk').length
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(tunnel.framesOf('http.chunk').length).toBe(paused)
    tunnel.send({ t: 'http.response.resume', id: 'flow' })
    await tunnel.waitFrame('http.end')
    expect(tunnel.framesOf('http.chunk').length).toBeGreaterThan(paused)
  })
})

describe('Track A tunnel compression & forwarding', () => {
  it('forwards accept-encoding: gzip only on relayTarget while preserving identity for direct loopback', () => {
    const relay = resolveForwardTarget(
      {
        upstreamOrigin: loopbackOrigin(3000),
        upstreamCookie: () => 'host=secret',
        relayTarget: () => ({ port: 4000, mark: 'relay-mark' }),
      },
      { 'accept-encoding': ['br', 'Gzip'] },
      { id: 'dev-1', name: 'Phone' },
    )
    expect(relay?.headers['accept-encoding']).toBe('gzip')
    expect(relay?.headers[RELAY_MARK]).toBe('relay-mark')

    const relayIdentity = resolveForwardTarget(
      {
        upstreamOrigin: loopbackOrigin(3000),
        upstreamCookie: () => 'host=secret',
        relayTarget: () => ({ port: 4000, mark: 'relay-mark' }),
      },
      { 'accept-encoding': 'identity' },
      { id: 'dev-1', name: 'Phone' },
    )
    expect(relayIdentity?.headers['accept-encoding']).toBe('identity')

    const direct = resolveForwardTarget(
      {
        upstreamOrigin: loopbackOrigin(3000),
        upstreamCookie: () => 'host=secret',
      },
      { 'accept-encoding': 'gzip, br' },
    )
    expect(direct?.headers['accept-encoding']).toBe('identity')
  })

  it('gzips uncompressed fallback HTTP responses and avoids double-compressing pre-gzipped responses', async () => {
    const rawText = 'console.log("hello-tunnel-gzip");'.repeat(40)
    const preGzipped = gzipSync(Buffer.from('already-compressed-by-gateway'))
    const upstream = await startUpstream({
      handle: (req, res) => {
        if (req.url === '/bundle.js') {
          res.writeHead(200, {
            'content-type': 'application/javascript; charset=utf-8',
            'content-length': String(Buffer.byteLength(rawText)),
          })
          res.end(rawText)
          return true
        }
        if (req.url === '/pre-gzipped.js') {
          res.writeHead(200, {
            'content-type': 'application/javascript; charset=utf-8',
            'content-encoding': 'gzip',
            vary: 'accept-encoding',
          })
          res.end(preGzipped)
          return true
        }
        if (req.url === '/reset-mid-stream.js') {
          res.writeHead(200, {
            'content-type': 'application/javascript; charset=utf-8',
            'content-length': '99999',
          })
          res.write('partial')
          setImmediate(() => res.destroy())
          return true
        }
        return false
      },
    })
    const sent: TunnelFrame[] = []
    const chunks = new Map<string, Buffer[]>()
    const forwarder = new ServiceHttpForwarder({
      send: (frame, payload) => {
        sent.push(frame)
        if (frame.t === 'http.chunk' && payload) {
          const list = chunks.get(frame.id) ?? []
          list.push(Buffer.from(payload))
          chunks.set(frame.id, list)
        }
        return true
      },
      resolveTarget: () => ({ origin: loopbackOrigin(upstream.port), headers: { host: `127.0.0.1:${upstream.port}` } }),
      outboundBuffered: () => 0,
      armDrain: () => {},
    })
    cleanups.push(() => forwarder.failAll())

    // 1. Uncompressed upstream + client accepts gzip (mixed case) -> fallback gzipped chunks.
    forwarder.open('gz-1', 'GET', '/bundle.js', { 'accept-encoding': 'Gzip, deflate' })
    forwarder.end('gz-1')
    await waitFor(() => sent.some((f) => f.t === 'http.end' && f.id === 'gz-1'), 'gz-1 end')
    const gzRes = sent.find((f) => f.t === 'http.response' && f.id === 'gz-1') as Extract<
      TunnelFrame,
      { t: 'http.response' }
    >
    expect(gzRes.headers['content-encoding']).toBe('gzip')
    expect(gzRes.headers.vary).toBe('accept-encoding')
    expect(gzRes.headers['content-length']).toBeUndefined()
    const gzBody = Buffer.concat(chunks.get('gz-1') ?? [])
    expect(gzBody.byteLength).toBeLessThan(Buffer.byteLength(rawText))
    expect(gunzipSync(gzBody).toString('utf8')).toBe(rawText)

    // 2. Upstream already sends content-encoding: gzip -> pass through without double compression.
    forwarder.open('gz-2', 'GET', '/pre-gzipped.js', { 'accept-encoding': 'gzip' })
    forwarder.end('gz-2')
    await waitFor(() => sent.some((f) => f.t === 'http.end' && f.id === 'gz-2'), 'gz-2 end')
    const passThroughBody = Buffer.concat(chunks.get('gz-2') ?? [])
    expect(passThroughBody.equals(preGzipped)).toBe(true)
    expect(gunzipSync(passThroughBody).toString('utf8')).toBe('already-compressed-by-gateway')

    // 3. Premature upstream TCP reset cleans up gzip stream and emits http.error.
    forwarder.open('gz-reset', 'GET', '/reset-mid-stream.js', { 'accept-encoding': 'gzip' })
    forwarder.end('gz-reset')
    await waitFor(() => sent.some((f) => f.t === 'http.error' && f.id === 'gz-reset'), 'gz-reset error')
    expect(sent.some((f) => f.t === 'http.end' && f.id === 'gz-reset')).toBe(false)
  })

  it('sends ws.close (not ws.ack failure) when ws@8 emits error in CLOSING state after open', async () => {
    class FakeSocket extends EventEmitter {
      static readonly OPEN = 1
      readonly OPEN = 1
      readyState = 0
      protocol = ''
      bufferedAmount = 0
      terminated = false
      send(): void {}
      pause(): void {}
      resume(): void {}
      close(): void {}
      terminate(): void {
        this.terminated = true
        this.readyState = 3
      }
    }
    const sockets: FakeSocket[] = []
    class FakeWebSocket extends FakeSocket {
      constructor() {
        super()
        sockets.push(this)
      }
    }
    const sent: TunnelFrame[] = []
    const forwarder = new ServiceWsForwarder(
      {
        send: (frame) => {
          sent.push(frame)
          return true
        },
        resolveTarget: () => ({ origin: loopbackOrigin(1), headers: {} }),
        outboundBuffered: () => 0,
        armDrain: () => {},
      },
      async () => ({ WebSocket: FakeWebSocket }) as unknown as typeof import('ws'),
    )
    cleanups.push(() => forwarder.failAll())

    // Case 1: error BEFORE open -> ws.ack { ok: false, status: 502 }.
    await forwarder.open('ws-pre-open', '/api/remote.mux', {})
    sockets[0]!.readyState = 2 // CLOSING
    sockets[0]!.emit('error', new Error('handshake failed'))
    expect(sent.find((f) => f.t === 'ws.ack' && f.id === 'ws-pre-open')).toMatchObject({ ok: false, status: 502 })
    expect(sent.some((f) => f.t === 'ws.close' && f.id === 'ws-pre-open')).toBe(false)

    // Case 2: error AFTER open while ws@8 already set readyState = CLOSING (2) -> ws.close (never ws.ack).
    await forwarder.open('ws-post-open', '/api/remote.mux', {})
    sockets[1]!.readyState = 1 // OPEN
    sockets[1]!.emit('open')
    expect(sent.filter((f) => f.t === 'ws.ack' && f.id === 'ws-post-open')).toHaveLength(1)

    sockets[1]!.readyState = 2 // CLOSING (ws@8 behavior on error)
    sockets[1]!.emit('error', new Error('protocol error in CLOSING'))
    sockets[1]!.emit('close', 1006, Buffer.alloc(0))
    expect(sent.filter((f) => f.t === 'ws.ack' && f.id === 'ws-post-open')).toHaveLength(1)
    expect(sent.filter((f) => f.t === 'ws.close' && f.id === 'ws-post-open')).toHaveLength(1)
    expect(sent.find((f) => f.t === 'ws.close' && f.id === 'ws-post-open')).toMatchObject({ code: 1011 })
    expect(sockets[1]!.terminated).toBe(true)
  })

  it('disables perMessageDeflate on ServiceWsForwarder loopback upstream WebSockets', async () => {
    const socketOptions: Array<Record<string, unknown>> = []
    class FakeWebSocket extends EventEmitter {
      static readonly OPEN = 1
      readonly OPEN = 1
      readyState = 1
      protocol = ''
      bufferedAmount = 0
      constructor(_url: string | URL, _protocols?: string | string[], options?: Record<string, unknown>) {
        super()
        socketOptions.push(options ?? {})
        queueMicrotask(() => this.emit('open'))
      }
      send(): void {}
      pause(): void {}
      resume(): void {}
      close(): void {}
      terminate(): void {}
    }
    const sent: TunnelFrame[] = []
    const forwarder = new ServiceWsForwarder(
      {
        send: (frame) => {
          sent.push(frame)
          return true
        },
        resolveTarget: () => ({ origin: loopbackOrigin(1), headers: {} }),
        outboundBuffered: () => 0,
        armDrain: () => {},
      },
      async () => ({ WebSocket: FakeWebSocket }) as unknown as typeof import('ws'),
    )
    cleanups.push(() => forwarder.failAll())

    await forwarder.open('ws-no-deflate', '/api/remote.mux', {})
    await waitFor(() => sent.some((f) => f.t === 'ws.ack' && f.id === 'ws-no-deflate'), 'ws.ack')
    expect(socketOptions[0]?.perMessageDeflate).toBe(false)
  })
})
