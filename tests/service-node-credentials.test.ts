import { generateKeyPairSync, verify as verifySignature } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, request as httpRequest, type Server } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { identityOfPublicKey } from '../src/host-identity.js'
import { ServiceNode } from '../src/service-node.js'
import { loopbackOrigin } from '../src/upstream-http.js'
import { hostRegistrationTranscript } from '../src/remote/node-api.js'
import {
  SERVICE_NODES_FILE,
  ServiceNodeError,
  issueNodePairingTicket,
  readNodes,
  registerHostOnNode,
  type ResolveOutboundProxy,
} from '../src/service-node/credentials.js'

const cleanups: Array<() => Promise<unknown> | undefined> = []
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  return (server.address() as { port: number }).port
}

function hostIdentity() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const der = publicKey.export({ format: 'der', type: 'spki' })
  return {
    identityKey: Buffer.from(der).toString('base64url'),
    hostId: identityOfPublicKey(Buffer.from(der)).hostId,
    publicKey,
    privateKey,
  }
}

/** Local HTTP proxy: tunnels CONNECT upgrades and forwards absolute-form requests. */
async function startProxy(): Promise<string> {
  const server = createServer((req, res) => {
    let target: URL
    try {
      target = new URL(req.url ?? '/')
    } catch {
      res.writeHead(400)
      res.end()
      return
    }
    const upstream = httpRequest(
      {
        host: target.hostname,
        port: target.port ? Number(target.port) : 80,
        method: req.method,
        path: target.pathname + target.search,
        headers: req.headers,
      },
      (response) => {
        res.writeHead(response.statusCode ?? 502, response.headers)
        response.pipe(res)
      },
    )
    upstream.on('error', () => {
      res.writeHead(502)
      res.end()
    })
    req.pipe(upstream)
  })
  server.on('connect', (req, clientSocket, head) => {
    const target = new URL('http://' + (req.url ?? ''))
    const upstream = connect(Number(target.port || 80), target.hostname, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) upstream.write(head)
      upstream.pipe(clientSocket)
      clientSocket.pipe(upstream)
    })
    const destroy = () => {
      upstream.destroy()
      clientSocket.destroy()
    }
    upstream.on('error', destroy)
    clientSocket.on('error', destroy)
  })
  const port = await listen(server)
  return `http://127.0.0.1:${port}`
}

async function startTarget() {
  const registrations: Array<Record<string, unknown>> = []
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v1/hosts') {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
        registrations.push(body)
        res.writeHead(201, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ credential: 'credential-via-proxy', host: { hostId: body.deviceId } }))
      })
      return
    }
    res.writeHead(404)
    res.end()
  })
  const port = await listen(server)
  return { origin: `http://127.0.0.1:${port}`, registrations }
}

async function storageFolder(): Promise<string> {
  const storage = await mkdtemp(join(tmpdir(), 'dsh-rc-credentials-'))
  cleanups.push(() => rm(storage, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  return storage
}

describe('service-node credentials', () => {
  it('reads the registration response body through an outbound HTTP proxy', async () => {
    const target = await startTarget()
    const proxy = await startProxy()
    const identity = hostIdentity()
    const resolveProxy: ResolveOutboundProxy = async () => proxy
    const credential = await registerHostOnNode({
      origin: target.origin,
      hostId: identity.hostId,
      identityKey: identity.identityKey,
      privateKey: identity.privateKey,
      clientVersion: '1.0.0',
      resolveProxy,
    })
    expect(credential).toBe('credential-via-proxy')
    expect(target.registrations).toHaveLength(1)
    const reg = target.registrations[0]!
    expect(typeof reg.proof).toBe('string')
    const transcript = Buffer.from(
      hostRegistrationTranscript({
        deviceId: String(reg.deviceId),
        name: String(reg.name),
        identityKey: String(reg.identityKey),
        clientVersion: String(reg.clientVersion),
      }),
      'utf8',
    )
    expect(verifySignature(null, transcript, identity.publicKey, Buffer.from(String(reg.proof), 'base64url'))).toBe(
      true,
    )
  })

  it('keeps the non-proxy registration path working', async () => {
    const target = await startTarget()
    const identity = hostIdentity()
    const credential = await registerHostOnNode({
      origin: target.origin,
      hostId: identity.hostId,
      identityKey: identity.identityKey,
      privateKey: identity.privateKey,
      clientVersion: '1.0.0',
    })
    expect(credential).toBe('credential-via-proxy')
    expect(target.registrations).toHaveLength(1)
  })

  it('rejects a corrupt or unsupported credential file instead of returning empty credentials', async () => {
    const storage = await storageFolder()
    const file = join(storage, SERVICE_NODES_FILE)
    expect(await readNodes(file)).toEqual({})

    const corrupt = '{"version":1,"nodes":{"https://node.example":'
    await writeFile(file, corrupt)
    await expect(readNodes(file)).rejects.toBeInstanceOf(ServiceNodeError)
    expect(await readFile(file, 'utf8')).toBe(corrupt)

    const future = JSON.stringify({ version: 2, nodes: {} })
    await writeFile(file, future)
    await expect(readNodes(file)).rejects.toThrow(/版本/)
    expect(await readFile(file, 'utf8')).toBe(future)
  })

  it('does not register or overwrite a corrupt credential file on start', async () => {
    const storage = await storageFolder()
    const file = join(storage, SERVICE_NODES_FILE)
    const corrupt = '{"version":1,"nodes":{"https://node.example":'
    await writeFile(file, corrupt)
    const target = await startTarget()
    const identity = hostIdentity()
    const node = new ServiceNode({
      origin: target.origin,
      storage,
      hostId: identity.hostId,
      identityKey: identity.identityKey,
      clientVersion: '1.0.0',
      upstreamOrigin: new URL('http://127.0.0.1:1'),
      upstreamCookie: () => '',
      reconnect: { baseDelayMs: 10, maxDelayMs: 20, jitter: () => 0 },
    })
    cleanups.push(() => node.stop())
    await node.start()
    expect(target.registrations).toHaveLength(0)
    expect(node.status().connected).toBe(false)
    expect(node.status().lastError).toMatch(/凭据/)
    await expect(node.issueTicket()).rejects.toBeInstanceOf(ServiceNodeError)
    expect(target.registrations).toHaveLength(0)
    expect(await readFile(file, 'utf8')).toBe(corrupt)
  })

  it('does not write a credential registered in flight after the node was stopped', async () => {
    const storage = await storageFolder()
    const identity = hostIdentity()
    const arrived = Promise.withResolvers<void>()
    let release!: () => void
    const responseGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const server = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/v1/hosts') {
        req.resume()
        req.on('end', () => {
          arrived.resolve()
          void responseGate.then(() => {
            res.writeHead(201, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ credential: 'late-credential', host: { hostId: identity.hostId } }))
          })
        })
        return
      }
      res.writeHead(404)
      res.end()
    })
    const port = await listen(server)
    const node = new ServiceNode({
      origin: `http://127.0.0.1:${port}`,
      storage,
      hostId: identity.hostId,
      identityKey: identity.identityKey,
      clientVersion: '1.0.0',
      upstreamOrigin: loopbackOrigin(1),
      upstreamCookie: () => '',
      reconnect: { baseDelayMs: 20, maxDelayMs: 40, jitter: () => 0 },
    })
    cleanups.push(() => node.stop())
    const starting = node.start()
    await arrived.promise
    await node.stop()
    release()
    await starting
    await new Promise((resolve) => setTimeout(resolve, 80))
    const file = join(storage, SERVICE_NODES_FILE)
    expect(existsSync(file)).toBe(false)
    expect(node.status().connected).toBe(false)
  })

  it('reads nested relay error codes from 409 registration conflicts', async () => {
    const identity = hostIdentity()
    for (const [code, expected] of [
      ['HOST_ALREADY_REGISTERED', /已存在该主机的注册记录/],
      ['IDENTITY_IN_USE', /身份已被其他注册占用/],
    ] as const) {
      const server = createServer((_req, res) => {
        res.writeHead(409, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { code, message: 'conflict' } }))
      })
      const port = await listen(server)
      await expect(
        registerHostOnNode({
          origin: `http://127.0.0.1:${port}`,
          hostId: identity.hostId,
          identityKey: identity.identityKey,
          privateKey: identity.privateKey,
          clientVersion: '1.0.0',
        }),
      ).rejects.toThrow(expected)
    }
  })

  it('distinguishes old-relay proof rejection, old-plugin rejection, and transient server/network errors', async () => {
    const identity = hostIdentity()

    // New plugin -> Old relay (rejects unknown `proof` field with 400 INVALID_REQUEST): tells user to update relay.
    const oldRelay = createServer((_req, res) => {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          error: { code: 'INVALID_REQUEST', message: 'Unrecognized key: "proof"' },
        }),
      )
    })
    const oldRelayPort = await listen(oldRelay)
    await expect(
      registerHostOnNode({
        origin: `http://127.0.0.1:${oldRelayPort}`,
        hostId: identity.hostId,
        identityKey: identity.identityKey,
        privateKey: identity.privateKey,
        clientVersion: '1.4.0',
      }),
    ).rejects.toThrow(/更新自建中继/)

    // Old plugin (no proof) -> New relay (426 CLIENT_UPGRADE_REQUIRED): tells user to update desktop plugin.
    const newRelay = createServer((_req, res) => {
      res.writeHead(426, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          error: { code: 'CLIENT_UPGRADE_REQUIRED', message: 'Please update desktop plugin.' },
        }),
      )
    })
    const newRelayPort = await listen(newRelay)
    await expect(
      registerHostOnNode({
        origin: `http://127.0.0.1:${newRelayPort}`,
        hostId: identity.hostId,
        identityKey: identity.identityKey,
        clientVersion: '1.3.5',
      }),
    ).rejects.toThrow(/更新电脑端插件/)

    // Transient 502 / generic 400 / proxy 403 must NEVER be misclassified as version incompatibility.
    for (const [status, body] of [
      [502, 'Bad Gateway'],
      [403, 'WAF Forbidden'],
      [400, JSON.stringify({ error: { code: 'INVALID_REQUEST', message: 'Device name is required.' } })],
    ] as const) {
      const server = createServer((_req, res) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(body)
      })
      const port = await listen(server)
      await expect(
        registerHostOnNode({
          origin: `http://127.0.0.1:${port}`,
          hostId: identity.hostId,
          identityKey: identity.identityKey,
          privateKey: identity.privateKey,
          clientVersion: '1.4.0',
        }),
      ).rejects.toThrow(`节点注册失败（HTTP ${status}）。`)
    }
  })

  it('issueNodePairingTicket only invokes onUnauthorized on confirmed 401 AUTH_INVALID/AUTH_REQUIRED', async () => {
    const identity = hostIdentity()
    for (const [status, body, shouldForget] of [
      [403, JSON.stringify({ error: { code: 'FORBIDDEN' } }), false],
      [404, JSON.stringify({ error: { code: 'NOT_FOUND' } }), false],
      [401, 'Proxy Auth Required', false],
      [401, JSON.stringify({ error: { code: 'AUTH_INVALID', message: 'invalid' } }), true],
      [401, JSON.stringify({ error: { code: 'AUTH_REQUIRED', message: 'required' } }), true],
    ] as const) {
      let unauthorizedCalls = 0
      const server = createServer((_req, res) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(body)
      })
      const port = await listen(server)
      await expect(
        issueNodePairingTicket({
          origin: `http://127.0.0.1:${port}`,
          credential: 'cred-1',
          identityKey: identity.identityKey,
          onUnauthorized: () => {
            unauthorizedCalls += 1
          },
        }),
      ).rejects.toBeInstanceOf(ServiceNodeError)
      expect(unauthorizedCalls, `status=${status} body=${body}`).toBe(shouldForget ? 1 : 0)
    }
  })
})
