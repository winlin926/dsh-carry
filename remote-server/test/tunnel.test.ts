import type * as net from 'node:net'
import './fresh-dist.ts'
import { isNodeOwnedPath } from '#dist/remote-server/src/tunnel/paths.js'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { request as httpRequest, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { connect as netConnect } from 'node:net'
import type { Duplex } from 'node:stream'
import { test } from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import WebSocket from 'ws'
import {
  TUNNEL_BACKPRESSURE_HIGH_WATER,
  TUNNEL_DEFLATE_OPTIONS,
  TUNNEL_FRAME_PAYLOAD_MAX,
  shouldCompressTunnelFrame,
  splitTunnelPayload,
  splitTunnelWsPayload,
  encodeTunnelFrame,
  type TunnelFrame,
  type TunnelHeaders,
  type TunnelHttpRequestFrame,
} from '#dist/src/remote/tunnel-protocol.js'
import {
  api,
  claimBodyFor,
  completePairing,
  delay,
  randomDeviceId,
  randomIdentityKey,
  registerHost,
  hostIdentityFromKey,
  hostRegistration,
  startNode,
  TestHost,
  type HostFrame,
  type PairedDevice,
  type TestNode,
} from './helpers.ts'

function requestFrame(entry: HostFrame): TunnelHttpRequestFrame {
  assert.equal(entry.frame.t, 'http.request')
  return entry.frame as TunnelHttpRequestFrame
}

function sendResponse(
  host: TestHost,
  id: string,
  options: { status?: number; headers?: TunnelHeaders; body?: string | Buffer },
): void {
  host.send({ t: 'http.response', id, status: options.status ?? 200, headers: options.headers ?? {} })
  const body =
    options.body === undefined
      ? Buffer.alloc(0)
      : Buffer.isBuffer(options.body)
        ? options.body
        : Buffer.from(options.body, 'utf8')
  for (const slice of splitTunnelPayload(body)) host.send({ t: 'http.chunk', id }, slice)
  host.send({ t: 'http.end', id })
}

function sendJson(host: TestHost, id: string, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  sendResponse(host, id, {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'content-length': String(Buffer.byteLength(body)) },
    body,
  })
}

async function collectBody(host: TestHost, id: string, timeoutMs = 5_000): Promise<{ body: Buffer; frames: number }> {
  const chunks: Buffer[] = []
  for (;;) {
    const entry = await host.next(
      (frame) => (frame.t === 'http.body' || frame.t === 'http.body.end') && frame.id === id,
      timeoutMs,
    )
    if (entry.frame.t === 'http.body.end') break
    chunks.push(entry.payload)
  }
  return { body: Buffer.concat(chunks), frames: chunks.length }
}

interface HttpClientResult {
  status: number
  headers: IncomingHttpHeaders
  body: string
}

function httpGet(port: number, path: string, headers: Record<string, string>): Promise<HttpClientResult> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path, headers: { host: `127.0.0.1:${port}`, ...headers } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }),
        )
        res.on('error', reject)
      },
    )
    req.on('error', reject)
    req.end()
  })
}

function nodePort(node: TestNode): number {
  return Number(new URL(node.baseUrl).port)
}

/** Pair a phone, then replace the control Host with a tunnel-only Host. */
async function pairAndConnect(node: TestNode): Promise<{ paired: PairedDevice; host: TestHost }> {
  const paired = await completePairing(node)
  paired.hostClient.close()
  await paired.hostClient.waitOffline()
  const host = await TestHost.connect(node, paired.host)
  return { paired, host }
}

async function openDeviceSocket(node: TestNode, host: TestHost, cookie: string, path: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${nodePort(node)}${path}`, { headers: { cookie } })
  const opened = once(ws, 'open', { signal: AbortSignal.timeout(5_000) })
  const { frame } = await host.nextOfType('ws.open')
  assert.equal(frame.t, 'ws.open')
  assert.equal(frame.path, path)
  host.send({ t: 'ws.ack', id: frame.id, ok: true })
  await opened
  return { ws, id: frame.id }
}

async function waitForQueuedBytes(writer: { writableLength: number }, bytes: number): Promise<void> {
  const deadline = Date.now() + 5_000
  while (writer.writableLength < bytes) {
    if (Date.now() > deadline) throw new Error(`only ${writer.writableLength} of ${bytes} expected bytes were queued`)
    await delay(5)
  }
}

test('the relay checks an idle browser mux on its own leg and still requires the Host ping', async () => {
  const node = await startNode()
  const { paired, host } = await pairAndConnect(node)
  const { ws } = await openDeviceSocket(node, host, paired.cookie, '/api/remote.mux')
  try {
    const check = httpGet(nodePort(node), '/rc/ping', { cookie: paired.cookie, 'x-dsh-check-mux': '1' })
    const frame = requestFrame(await host.nextOfType('http.request'))
    assert.equal(frame.path, '/rc/ping')
    sendResponse(host, frame.id, { status: 204 })
    const response = await check
    assert.equal(response.status, 204)
    assert.equal(response.headers['x-dsh-mux'], 'alive')
  } finally {
    ws.terminate()
    host.close()
    await node.stop()
  }
})

test('the relay strips any renewed Set-Cookie when auth is invalidated during /rc/ping mux probe', async () => {
  const node = await startNode()
  const { paired, host } = await pairAndConnect(node)
  const ws = new WebSocket(`ws://127.0.0.1:${nodePort(node)}/api/remote.mux`, {
    headers: { cookie: paired.cookie },
    autoPong: false,
  })
  const opened = once(ws, 'open', { signal: AbortSignal.timeout(5_000) })
  const { frame } = await host.nextOfType('ws.open')
  assert.equal(frame.t, 'ws.open')
  host.send({ t: 'ws.ack', id: frame.id, ok: true })
  await opened
  try {
    // Move session expiry inside the 20-day sliding-renewal window so pairedDevice(req, res) emits Set-Cookie.
    const tokenHash = createHash('sha256').update(paired.sessionToken).digest('hex')
    node.app.services.repos.extendSession(tokenHash, Date.now() + 10 * 86_400_000, Date.now())

    // Revoke the device relationship while checkMux() is awaiting the browser WS pong.
    ws.once('ping', () => {
      node.app.services.repos.revokeRelationship(paired.hostId, paired.client.deviceId, Date.now())
      ws.pong()
    })
    const response = await httpGet(nodePort(node), '/rc/ping', {
      cookie: paired.cookie,
      'x-dsh-check-mux': '1',
    })
    assert.equal(response.status, 401)
    assert.equal(JSON.parse(response.body).error.code, 'AUTH_REQUIRED')
    assert.equal(response.headers['set-cookie'], undefined)
  } finally {
    ws.terminate()
    host.close()
    await node.stop()
  }
})

test('host registration accepts the 43-character Base64URL device id derived from its identity key', async () => {
  const node = await startNode()
  try {
    const identityKey = randomIdentityKey()
    const expected = hostIdentityFromKey(identityKey)
    const deviceId = expected.hostId
    assert.equal(deviceId.length, 43)

    const result = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration({ deviceId, identityKey }),
    })
    assert.equal(result.status, 201)
    assert.equal(typeof result.json.credential, 'string')
    assert.ok(result.json.credential.length >= 16)
    assert.equal(result.json.host.hostId, expected.hostId)
    assert.equal(result.json.host.deviceId, deviceId)
    assert.equal(result.json.host.fingerprint, expected.fingerprint)

    // Pairing clients still require ULID/UUID device ids.
    const client = { deviceId, name: '手机', platform: 'ios', identityKey: randomIdentityKey() }
    const rejected = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: claimBodyFor(node, 'x'.repeat(32), client),
    })
    assert.equal(rejected.status, 400)
  } finally {
    await node.stop()
  }
})

test('a paired device reaches the Host over the tunnel and receives a streamed large body', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    const body = `tunnel-body:${'x'.repeat(120_000)}`
    const cookieHeader = `${paired.cookie.split(';')[0]}; theme=dark`
    const pending = api(node.baseUrl, 'GET', '/api/hello', { cookie: cookieHeader })

    const entry = await host.nextOfType('http.request')
    const request = requestFrame(entry)
    assert.equal(request.method, 'GET')
    assert.equal(request.path, '/api/hello')
    assert.equal(request.headers.cookie, 'theme=dark', 'relay session cookies are stripped and other cookies kept')
    assert.doesNotMatch(String(request.headers.cookie), /dsh_session/u)

    const frames = splitTunnelPayload(Buffer.from(body, 'utf8'))
    assert.ok(frames.length >= 3, `expected several chunk frames, got ${frames.length}`)
    host.send({
      t: 'http.response',
      id: request.id,
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'content-length': String(Buffer.byteLength(body)) },
    })
    for (const slice of frames) host.send({ t: 'http.chunk', id: request.id }, slice)
    host.send({ t: 'http.end', id: request.id })

    const response = await pending
    assert.equal(response.status, 200)
    assert.equal(response.text, body)
    assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8')
  } finally {
    await node.stop()
  }
})

test('Host status codes and headers pass through the tunnel', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    const pending = api(node.baseUrl, 'GET', '/api/missing', { cookie: paired.cookie })
    const entry = await host.nextOfType('http.request')
    const request = requestFrame(entry)
    assert.equal(request.path, '/api/missing')
    sendJson(host, request.id, 404, { error: { code: 'HOST_NOT_FOUND', message: 'The page is not here.' } })
    const response = await pending
    assert.equal(response.status, 404)
    assert.equal(response.json.error.code, 'HOST_NOT_FOUND')
  } finally {
    await node.stop()
  }
})

test('request bodies flow to the Host in multiple tunnel frames', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    const payload = randomBytes(100_000)
    const pending = api(node.baseUrl, 'POST', '/api/echo', {
      cookie: paired.cookie,
      rawBody: payload,
      contentType: 'application/octet-stream',
    })
    const entry = await host.nextOfType('http.request')
    const request = requestFrame(entry)
    assert.equal(request.method, 'POST')
    assert.equal(request.path, '/api/echo')
    assert.equal(request.headers['content-type'], 'application/octet-stream')

    const collected = await collectBody(host, request.id)
    assert.equal(collected.body.length, payload.length)
    assert.ok(collected.body.equals(payload))
    assert.ok(collected.frames >= 2, `expected the body to be split across frames, got ${collected.frames}`)

    sendJson(host, request.id, 200, { received: collected.body.length })
    const response = await pending
    assert.equal(response.status, 200)
    assert.equal(response.json.received, payload.length)
  } finally {
    await node.stop()
  }
})

test('HTTP response backpressure pauses the Host stream and resumes it after draining', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    const serverResponse = Promise.withResolvers<ServerResponse>()
    node.app.server.prependOnceListener('request', (_req: unknown, res: ServerResponse) => serverResponse.resolve(res))
    const req = httpRequest(node.baseUrl + '/api/download', { headers: { cookie: paired.cookie.split(';')[0] } })
    const response = once(req, 'response', { signal: AbortSignal.timeout(5_000) })
    req.end()
    const download = requestFrame(await host.nextOfType('http.request'))
    assert.equal(download.path, '/api/download')
    host.send({
      t: 'http.response',
      id: download.id,
      status: 200,
      headers: { 'content-type': 'application/octet-stream' },
    })
    host.send({ t: 'http.chunk', id: download.id }, Buffer.from('start'))
    const [phone] = await response
    phone.on('error', () => undefined)
    phone.pause()
    const res = await serverResponse.promise
    const socket = res.socket
    assert.ok(socket)
    socket.cork()
    const chunk = Buffer.alloc(TUNNEL_FRAME_PAYLOAD_MAX)
    const sendChunks = (bytes: number) => {
      for (let queued = 0; queued < bytes; queued += chunk.length) {
        host.send({ t: 'http.chunk', id: download.id }, chunk)
      }
    }
    sendChunks(2 * TUNNEL_BACKPRESSURE_HIGH_WATER)
    await host.next((frame) => frame.t === 'http.response.pause' && frame.id === download.id)
    await waitForQueuedBytes(res, 2 * TUNNEL_BACKPRESSURE_HIGH_WATER)
    assert.equal(res.destroyed, false, 'a multi-megabyte stream is paused, not aborted')

    const approved = api(node.baseUrl, 'POST', '/api/approval', {
      cookie: paired.cookie,
      origin: node.baseUrl,
      body: { decision: 'approve' },
    })
    const approval = requestFrame(await host.nextOfType('http.request'))
    assert.equal(approval.path, '/api/approval')
    assert.equal((await collectBody(host, approval.id)).body.toString(), '{"decision":"approve"}')
    sendJson(host, approval.id, 200, { approved: true })
    assert.deepEqual((await approved).json, { approved: true })
    assert.equal(res.destroyed, false)

    const ended = once(phone, 'end', { signal: AbortSignal.timeout(5_000) })
    phone.resume()
    socket.uncork()
    await host.next((frame) => frame.t === 'http.response.resume' && frame.id === download.id)
    host.send({ t: 'http.end', id: download.id })
    await ended
    assert.equal(node.app.services.tunnel.isHostOnline(host.hostId), true)
    const exchanges = (node.app.services.tunnelProxy as any).http.exchanges as Map<string, unknown>
    assert.equal(exchanges.size, 0)
  } finally {
    await node.stop()
  }
})

test('SSE responses stream to the device before the tunnel request ends', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    const port = nodePort(node)
    let status = 0
    let headers: IncomingHttpHeaders = {}
    let body = ''
    let firstChunkSeen = false
    let resolveFirst: () => void = () => undefined
    const firstChunk = new Promise<void>((resolve) => {
      resolveFirst = resolve
    })
    const finished = new Promise<void>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: '/api/events',
          headers: { host: `127.0.0.1:${port}`, cookie: paired.cookie, accept: 'text/event-stream' },
        },
        (res) => {
          status = res.statusCode ?? 0
          headers = res.headers
          res.setEncoding('utf8')
          res.on('data', (chunk: string) => {
            body += chunk
            if (!firstChunkSeen) {
              firstChunkSeen = true
              resolveFirst()
            }
          })
          res.on('end', () => resolve())
          res.on('error', reject)
        },
      )
      req.on('error', reject)
      req.end()
    })

    const entry = await host.nextOfType('http.request')
    const request = requestFrame(entry)
    assert.equal(request.path, '/api/events')
    host.send({
      t: 'http.response',
      id: request.id,
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
    })
    host.send({ t: 'http.chunk', id: request.id }, Buffer.from('data: one\n\n', 'utf8'))
    await firstChunk
    assert.equal(status, 200)
    assert.equal(headers['content-type'], 'text/event-stream')
    assert.equal(body, 'data: one\n\n')

    host.send({ t: 'http.chunk', id: request.id }, Buffer.from('data: two\n\n', 'utf8'))
    await delay(30)
    host.send({ t: 'http.chunk', id: request.id }, Buffer.from('data: three\n\n', 'utf8'))
    host.send({ t: 'http.end', id: request.id })
    await finished
    assert.equal(body, 'data: one\n\ndata: two\n\ndata: three\n\n')
  } finally {
    await node.stop()
  }
})

test('a paired device gets the Host UI at / while the landing page stays on the node', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    assert.equal(host.count('http.request'), 0)
    const pending = api(node.baseUrl, 'GET', '/', { cookie: paired.cookie })
    const entry = await host.nextOfType('http.request')
    const request = requestFrame(entry)
    assert.equal(request.path, '/')
    sendResponse(host, request.id, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: '<!doctype html><title>DSH</title>',
    })
    const response = await pending
    assert.equal(response.status, 200)
    assert.equal(response.text, '<!doctype html><title>DSH</title>')

    const landing = await api(node.baseUrl, 'GET', '/')
    assert.equal(landing.status, 200)
    assert.match(String(landing.headers.get('content-type')), /text\/html/u)
  } finally {
    await node.stop()
  }
})

test('an offline Host produces the exact "no local response" 503', async () => {
  const node = await startNode()
  try {
    const paired = await completePairing(node)
    paired.hostClient.close()
    await paired.hostClient.waitOffline()
    assert.deepEqual(node.app.services.tunnel.onlineHostIds(), [])

    const response = await api(node.baseUrl, 'GET', '/api/hello', { cookie: paired.cookie })
    assert.equal(response.status, 503)
    assert.equal(response.json.error.code, 'HOST_OFFLINE')
    assert.equal(response.json.error.message, '自建服务器已连接，但本机没有响应。请确认 DSH 正在运行。')
  } finally {
    await node.stop()
  }
})

test('a device cannot reach a different online Host after its paired Host disconnects', async () => {
  const node = await startNode()
  try {
    const paired = await completePairing(node)
    paired.hostClient.close()
    await paired.hostClient.waitOffline()
    const unrelated = await registerHost(node, hostRegistration())
    await TestHost.connect(node, unrelated)
    const response = await api(node.baseUrl, 'GET', '/api/hello', { cookie: paired.cookie })
    assert.equal(response.status, 503)
    assert.equal(response.json.error.code, 'HOST_OFFLINE')
  } finally {
    await node.stop()
  }
})

test('upgraded Host receives the authenticated relay identity and revocation after reconnect', async () => {
  const node = await startNode()
  try {
    const paired = await completePairing(node)
    paired.hostClient.close()
    await paired.hostClient.waitOffline()
    const host = await TestHost.connect(node, paired.host, true)
    const pending = api(node.baseUrl, 'GET', '/rc/direct/signal', { cookie: paired.cookie })
    const request = requestFrame(await host.nextOfType('http.request'))
    assert.deepEqual(request.relayDevice, { id: paired.client.deviceId, name: paired.client.name })
    sendResponse(host, request.id, { status: 204 })
    assert.equal((await pending).status, 204)
    host.close()
    await host.waitOffline()
    const revoke = await api(node.baseUrl, 'DELETE', `/v1/hosts/${paired.hostId}/devices/${paired.client.deviceId}`, {
      cookie: paired.cookie,
    })
    assert.equal(revoke.status, 200)
    const reconnected = await TestHost.connect(node, paired.host, true)
    const notice = await reconnected.nextOfType('pair.revoked')
    assert.deepEqual(notice.frame, { t: 'pair.revoked', clientDeviceId: paired.client.deviceId })
  } finally {
    await node.stop()
  }
})

test('a tunnel going away mid-request fails the request without killing the node', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    const pending = api(node.baseUrl, 'GET', '/api/slow', { cookie: paired.cookie })
    await host.nextOfType('http.request')
    host.ws.terminate()

    const response = await pending
    assert.equal(response.status, 502)
    assert.equal(response.json.error.code, 'TUNNEL_CLOSED')
    assert.equal(response.json.error.message, '隧道已断开，请重试。')

    const health = await api(node.baseUrl, 'GET', '/healthz')
    assert.equal(health.status, 200)
    assert.equal(health.json.ok, true)
  } finally {
    await node.stop()
  }
})

test('WebSocket upgrades are proxied to the Host and frames echo back', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    const port = nodePort(node)
    const wsCookie = `${paired.cookie.split(';')[0]}; theme=dark`
    const client = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, { headers: { cookie: wsCookie } })
    const messages: Buffer[] = []
    client.on('message', (data) => messages.push(Buffer.from(data as Buffer)))
    client.on('error', () => undefined)
    const opened = await host.nextOfType('ws.open')
    assert.equal(opened.frame.t, 'ws.open')
    const openFrame = opened.frame as Extract<TunnelFrame, { t: 'ws.open' }>
    assert.equal(openFrame.path, '/api/ws')
    assert.equal(openFrame.headers.cookie, 'theme=dark', 'relay session cookies are stripped from ws upgrades too')
    assert.doesNotMatch(String(openFrame.headers.cookie), /dsh_session/u)
    host.send({ t: 'ws.ack', id: openFrame.id, ok: true })
    await new Promise<void>((resolve, reject) => {
      client.once('open', () => resolve())
      client.once('error', reject)
    })

    client.send(Buffer.from('hello tunnel', 'utf8'))
    const forwarded = await host.next((frame) => frame.t === 'ws.frame')
    assert.equal(forwarded.frame.t, 'ws.frame')
    const forwardedFrame = forwarded.frame as Extract<TunnelFrame, { t: 'ws.frame' }>
    assert.equal(forwardedFrame.binary, true)
    assert.equal(forwarded.payload.toString('utf8'), 'hello tunnel')

    host.send({ t: 'ws.frame', id: openFrame.id, binary: true }, Buffer.from('echoed', 'utf8'))
    const deadline = Date.now() + 5_000
    while (messages.length === 0) {
      if (Date.now() > deadline) throw new Error('the client did not receive the echoed frame')
      await delay(10)
    }
    assert.equal(messages[0]!.toString('utf8'), 'echoed')
    client.close()
  } finally {
    await node.stop()
  }
})

test('pauses a slow phone WebSocket at the high-water mark and resumes it without disturbing another socket', async () => {
  const node = await startNode()
  const clients: WebSocket[] = []
  try {
    const { paired, host } = await pairAndConnect(node)
    const relaySocket = Promise.withResolvers<Duplex>()
    node.app.server.prependOnceListener('upgrade', (_req: unknown, socket: Duplex) => relaySocket.resolve(socket))
    const slow = await openDeviceSocket(node, host, paired.cookie, '/api/ws/slow')
    clients.push(slow.ws)
    const fast = await openDeviceSocket(node, host, paired.cookie, '/api/ws/fast')
    clients.push(fast.ws)
    const socket = await relaySocket.promise
    slow.ws.pause()
    socket.cork()
    const chunk = randomBytes(TUNNEL_FRAME_PAYLOAD_MAX)
    for (let bytes = 0; bytes < 2 * TUNNEL_BACKPRESSURE_HIGH_WATER; bytes += chunk.length) {
      host.send({ t: 'ws.frame', id: slow.id, binary: true }, chunk)
    }

    const pause = await host.next((frame) => frame.t === 'ws.pause' && frame.id === slow.id)
    assert.deepEqual(pause.frame, { t: 'ws.pause', id: slow.id })
    assert.equal(slow.ws.readyState, WebSocket.OPEN, 'slow socket stays open under flow control')

    const fastMessage = once(fast.ws, 'message', { signal: AbortSignal.timeout(5_000) })
    host.send({ t: 'ws.frame', id: fast.id, binary: false }, Buffer.from('still connected'))
    assert.equal(String((await fastMessage)[0]), 'still connected')

    const resume = host.next((frame) => frame.t === 'ws.resume' && frame.id === slow.id)
    socket.uncork()
    slow.ws.resume()
    assert.deepEqual((await resume).frame, { t: 'ws.resume', id: slow.id })
    fast.ws.send('still sending')
    const reply = await host.next((frame) => frame.t === 'ws.frame' && frame.id === fast.id)
    assert.equal(reply.payload.toString(), 'still sending')
  } finally {
    for (const client of clients) client.terminate()
    await node.stop()
  }
})

test('pauses phone WS fragments when the Host send buffer is full and resumes them in order', async () => {
  const node = await startNode()
  let phone: WebSocket | undefined
  try {
    const paired = await completePairing(node)
    paired.hostClient.close()
    await paired.hostClient.waitOffline()
    const relaySocket = Promise.withResolvers<Duplex>()
    node.app.server.prependOnceListener('upgrade', (_req: unknown, socket: Duplex) => relaySocket.resolve(socket))
    const host = await TestHost.connect(node, paired.host)
    const socket = await relaySocket.promise
    const stream = await openDeviceSocket(node, host, paired.cookie, '/api/ws/upload')
    phone = stream.ws
    socket.cork()
    const binary = randomBytes(2 * TUNNEL_BACKPRESSURE_HIGH_WATER)
    phone.send(binary)
    phone.send('after binary')
    await waitForQueuedBytes(socket, TUNNEL_BACKPRESSURE_HIGH_WATER)
    assert.ok(socket.writableLength < TUNNEL_BACKPRESSURE_HIGH_WATER + 2 * TUNNEL_FRAME_PAYLOAD_MAX)

    const queued = socket.writableLength
    const small = api(node.baseUrl, 'GET', '/api/status', { cookie: paired.cookie })
    await waitForQueuedBytes(socket, queued + 1)
    socket.uncork()
    const control = await host.next(
      (frame) =>
        frame.t === 'http.request' || (frame.t === 'ws.frame' && frame.id === stream.id && frame.fin !== false),
    )
    const status = requestFrame(control)
    assert.equal(status.path, '/api/status')
    sendResponse(host, status.id, { body: 'ready' })
    assert.equal((await small).text, 'ready')

    const fragments: Buffer[] = []
    for (;;) {
      const { frame, payload } = await host.next((frame) => frame.t === 'ws.frame' && frame.id === stream.id)
      assert.equal(frame.t, 'ws.frame')
      assert.equal(frame.binary, true)
      fragments.push(payload)
      if (frame.fin !== false) break
    }
    assert.deepEqual(Buffer.concat(fragments), binary)
    const after = await host.next((frame) => frame.t === 'ws.frame' && frame.id === stream.id)
    assert.equal(after.frame.t, 'ws.frame')
    assert.equal(after.frame.binary, false)
    assert.equal(after.payload.toString(), 'after binary')
  } finally {
    phone?.terminate()
    await node.stop()
  }
})

test('revoking one Host preserves the same device session and socket on another Host', async () => {
  const node = await startNode()
  const sockets: WebSocket[] = []
  try {
    const a = await completePairing(node)
    const legacyToken = randomBytes(32).toString('base64url')
    const hash = (token: string) => createHash('sha256').update(token).digest('hex')
    node.app.db
      .prepare(
        `INSERT INTO device_sessions (credential_hash, device_id, bound_origin, created_at, last_seen_at, expires_at)
         SELECT ?, device_id, bound_origin, created_at, last_seen_at, expires_at FROM device_sessions WHERE credential_hash = ?`,
      )
      .run(hash(legacyToken), hash(a.sessionToken))
    const legacyCookie = `dsh_session=${legacyToken}`
    assert.equal((await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: legacyCookie })).status, 200)
    const b = await completePairing(node, { clientOverrides: a.client })

    const dial = (pair: PairedDevice) => {
      const socket = new WebSocket(`ws://127.0.0.1:${nodePort(node)}/api/ws`, { headers: { cookie: pair.cookie } })
      socket.on('error', () => undefined)
      sockets.push(socket)
      return socket
    }
    const connect = async (pair: PairedDevice) => {
      const socket = dial(pair)
      const connected = once(socket, 'open')
      const { frame } = await pair.hostClient.nextOfType('ws.open')
      assert.equal(frame.t, 'ws.open')
      pair.hostClient.send({ t: 'ws.ack', id: frame.id, ok: true })
      await connected
      return { socket, id: frame.id }
    }
    const [aWs, bWs] = await Promise.all([connect(a), connect(b)])
    const pendingA = dial(a)
    const pendingClosed = new Promise<void>((resolve) => pendingA.once('close', () => resolve()))
    const aOpening = await a.hostClient.nextOfType('ws.open')
    assert.equal(aOpening.frame.t, 'ws.open')
    const aClosed = once(aWs.socket, 'close')

    const revoked = await api(node.baseUrl, 'DELETE', `/v1/hosts/${a.hostId}/devices/${a.client.deviceId}`, {
      cookie: a.cookie,
    })
    assert.equal(revoked.status, 200)
    a.hostClient.send({ t: 'ws.ack', id: aOpening.frame.id, ok: true })
    assert.equal((await aClosed)[0], 4004)
    await pendingClosed
    // Both sessions survive because Host B is still paired, but neither can access revoked Host A anymore.
    const aHostsAfter = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: a.cookie })
    assert.equal(aHostsAfter.status, 200)
    assert.deepEqual(
      aHostsAfter.json.hosts.map((h: { hostId: string }) => h.hostId),
      [b.hostId],
    )
    assert.equal(
      (await api(node.baseUrl, 'POST', `/v1/hosts/${a.hostId}/select`, { cookie: a.cookie, body: {} })).status,
      403,
    )
    assert.equal((await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: legacyCookie })).status, 200)

    const bResponse = api(node.baseUrl, 'GET', '/api/session', { cookie: b.cookie })
    const request = requestFrame(await b.hostClient.nextOfType('http.request'))
    sendResponse(b.hostClient, request.id, { body: 'host B' })
    assert.equal((await bResponse).text, 'host B')
    assert.equal(bWs.socket.readyState, WebSocket.OPEN)
    const bMessage = once(bWs.socket, 'message')
    b.hostClient.send({ t: 'ws.frame', id: bWs.id, binary: false }, Buffer.from('still connected'))
    assert.equal(String((await bMessage)[0]), 'still connected')
  } finally {
    for (const socket of sockets) socket.terminate()
    await node.stop()
  }
})

test('WebSocket fragments and reassembles messages larger than TUNNEL_MESSAGE_MAX', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    const port = nodePort(node)
    const client = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, { headers: { cookie: paired.cookie } })
    const messages: Array<{ data: Buffer; isBinary: boolean }> = []
    let closeCode: number | undefined
    client.on('message', (data, isBinary) => messages.push({ data: Buffer.from(data as Buffer), isBinary }))
    client.on('close', (code) => {
      closeCode = code
    })
    client.on('error', () => undefined)
    const opened = await host.nextOfType('ws.open')
    const openFrame = opened.frame as Extract<TunnelFrame, { t: 'ws.open' }>
    host.send({ t: 'ws.ack', id: openFrame.id, ok: true })
    await new Promise<void>((resolve, reject) => {
      client.once('open', () => resolve())
      client.once('error', reject)
    })

    const largeBinary = randomBytes(120 * 1024)
    client.send(largeBinary)
    const receivedFrames: Array<Extract<TunnelFrame, { t: 'ws.frame' }>> = []
    const receivedChunks: Buffer[] = []
    for (;;) {
      const entry = await host.next((frame) => frame.t === 'ws.frame' && frame.id === openFrame.id)
      const frame = entry.frame as Extract<TunnelFrame, { t: 'ws.frame' }>
      receivedFrames.push(frame)
      receivedChunks.push(entry.payload)
      if (frame.fin !== false) break
    }
    assert.equal(receivedFrames.length, 3)
    assert.equal(receivedFrames[0]!.binary, true)
    assert.equal(receivedFrames[0]!.fin, false)
    assert.equal(receivedChunks[0]!.length, TUNNEL_FRAME_PAYLOAD_MAX)
    assert.equal(receivedFrames[1]!.fin, false)
    assert.equal(receivedChunks[1]!.length, TUNNEL_FRAME_PAYLOAD_MAX)
    assert.notEqual(receivedFrames[2]!.fin, false)
    assert.deepEqual(Buffer.concat(receivedChunks), largeBinary)

    const largeText = Buffer.from('z'.repeat(120 * 1024), 'utf8')
    for (const slice of splitTunnelWsPayload(largeText)) {
      host.send(
        slice.fin
          ? { t: 'ws.frame', id: openFrame.id, binary: false }
          : { t: 'ws.frame', id: openFrame.id, binary: false, fin: false },
        slice.payload,
      )
    }
    const textDeadline = Date.now() + 5_000
    while (messages.length === 0) {
      if (Date.now() > textDeadline) throw new Error('the client did not receive the reassembled message')
      await delay(10)
    }
    assert.equal(messages.length, 1)
    assert.equal(messages[0]!.isBinary, false)
    assert.deepEqual(messages[0]!.data, largeText)

    host.send({ t: 'ws.frame', id: openFrame.id, binary: true, fin: false }, Buffer.from([1]))
    host.send({ t: 'ws.frame', id: openFrame.id, binary: false, fin: true }, Buffer.from([2]))
    const closedFrame = await host.next((frame) => frame.t === 'ws.close' && frame.id === openFrame.id)
    assert.equal((closedFrame.frame as Extract<TunnelFrame, { t: 'ws.close' }>).code, 1002)
    const closeDeadline = Date.now() + 5_000
    while (closeCode === undefined) {
      if (Date.now() > closeDeadline) throw new Error('the client did not receive close code 1002')
      await delay(10)
    }
    assert.equal(closeCode, 1002)
  } finally {
    await node.stop()
  }
})

test('/assets/* proxies directly to the Host and /rc/pwa-sw.js proxies when online with built-in fallback', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    // Legacy /v1/assets upload route is removed.
    const upload = await api(
      node.baseUrl,
      'PUT',
      `/v1/assets?rev=${encodeURIComponent('r1')}&path=${encodeURIComponent('/index.html')}`,
      { token: paired.host.credential, rawBody: '<html>cached</html>', contentType: 'text/html' },
    )
    assert.equal(upload.status, 404)

    // /assets/* belongs to the Host UI and is proxied transparently through the tunnel.
    const pendingAsset = api(node.baseUrl, 'GET', '/assets/app-bundle.js', { cookie: paired.cookie })
    const assetReq = requestFrame(await host.nextOfType('http.request'))
    assert.equal(assetReq.path, '/assets/app-bundle.js')
    sendResponse(host, assetReq.id, {
      status: 200,
      headers: { 'content-type': 'application/javascript', 'content-length': '19' },
      body: 'console.log("host")',
    })
    const assetRes = await pendingAsset
    assert.equal(assetRes.status, 200)
    assert.equal(assetRes.text, 'console.log("host")')

    // Paired + online Host: /rc/pwa-sw.js proxies to the Host so unified Web Push + Preview SW is served.
    const pendingSw = api(node.baseUrl, 'GET', '/rc/pwa-sw.js', { cookie: paired.cookie })
    const swReq = requestFrame(await host.nextOfType('http.request'))
    assert.equal(swReq.path, '/rc/pwa-sw.js')
    sendResponse(host, swReq.id, {
      status: 200,
      headers: { 'content-type': 'text/javascript; charset=utf-8', 'service-worker-allowed': '/' },
      body: '// host unified sw',
    })
    const hostSw = await pendingSw
    assert.equal(hostSw.status, 200)
    assert.equal(hostSw.text, '// host unified sw')

    // Paired + offline Host: /rc/pwa-sw.js returns 503 no-store so the installed unified SW is not overwritten.
    host.close()
    await host.waitOffline()
    const offlineSw = await api(node.baseUrl, 'GET', '/rc/pwa-sw.js', { cookie: paired.cookie })
    assert.equal(offlineSw.status, 503)
    assert.equal(offlineSw.headers.get('cache-control'), 'no-store')
    assert.doesNotMatch(offlineSw.text, /skipWaiting/u)

    const offlineSwHead = await api(node.baseUrl, 'HEAD', '/rc/pwa-sw.js', { cookie: paired.cookie })
    assert.equal(offlineSwHead.status, 503)
    assert.equal(offlineSwHead.headers.get('cache-control'), 'no-store')
    assert.equal(offlineSwHead.text, '')

    // Unpaired client still receives the node's static SW fallback.
    const unpairedSw = await api(node.baseUrl, 'GET', '/rc/pwa-sw.js')
    assert.equal(unpairedSw.status, 200)
    assert.equal(unpairedSw.headers.get('service-worker-allowed'), '/')
  } finally {
    await node.stop()
  }
})

test('/rc/pwa-sw.js returns 503 no-store for an authenticated unbound multi-Host session and proxies after selecting an online Host', async () => {
  const node = await startNode()
  try {
    const phoneKey = randomIdentityKey()
    const phoneDeviceId = randomDeviceId()
    const a = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    const b = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    node.app.db.prepare('UPDATE device_sessions SET bound_host_id = NULL WHERE device_id = ?').run(phoneDeviceId)
    assert.equal(node.app.services.tunnel.isHostOnline(b.hostId), true)

    // No Host is bound, so there is nothing to proxy to: never serve the 200 stub SW over a paired session.
    const unboundSw = await api(node.baseUrl, 'GET', '/rc/pwa-sw.js', { cookie: a.cookie })
    assert.equal(unboundSw.status, 503)
    assert.equal(unboundSw.headers.get('cache-control'), 'no-store')
    assert.doesNotMatch(unboundSw.text, /skipWaiting/u)
    const unboundHead = await api(node.baseUrl, 'HEAD', '/rc/pwa-sw.js', { cookie: a.cookie })
    assert.equal(unboundHead.status, 503)
    assert.equal(unboundHead.headers.get('cache-control'), 'no-store')
    assert.equal(unboundHead.text, '')

    // Selecting an online Host restores the online proxy path.
    const selected = await api(node.baseUrl, 'POST', `/v1/hosts/${b.hostId}/select`, { cookie: a.cookie, body: {} })
    assert.equal(selected.status, 200)
    const pendingSw = api(node.baseUrl, 'GET', '/rc/pwa-sw.js', { cookie: a.cookie })
    const swReq = requestFrame(await b.hostClient.nextOfType('http.request'))
    assert.equal(swReq.path, '/rc/pwa-sw.js')
    sendResponse(b.hostClient, swReq.id, {
      status: 200,
      headers: { 'content-type': 'text/javascript; charset=utf-8', 'service-worker-allowed': '/' },
      body: '// host unified sw',
    })
    const proxiedSw = await pendingSw
    assert.equal(proxiedSw.status, 200)
    assert.equal(proxiedSw.text, '// host unified sw')

    // Unpaired browsers still receive the node's static fallback.
    const anonymousSw = await api(node.baseUrl, 'GET', '/rc/pwa-sw.js')
    assert.equal(anonymousSw.status, 200)
    assert.equal(anonymousSw.headers.get('service-worker-allowed'), '/')
  } finally {
    await node.stop()
  }
})

test('unpaired devices get 401 AUTH_REQUIRED for API paths and 302 to / for browser HTML deep links', async () => {
  const node = await startNode()
  try {
    for (const path of ['/api/hello', '/some/deep/path']) {
      const response = await api(node.baseUrl, 'GET', path)
      assert.equal(response.status, 401, `expected 401 for ${path}`)
      assert.equal(response.json.error.code, 'AUTH_REQUIRED')
      assert.equal(response.json.error.message, '请先完成设备配对后再访问此节点。')
    }
    const htmlDeepLink = await fetch(`${node.baseUrl}/some/deep/path`, {
      headers: { accept: 'text/html,application/xhtml+xml' },
      redirect: 'manual',
    })
    assert.equal(htmlDeepLink.status, 302)
    assert.equal(htmlDeepLink.headers.get('location'), '/')
    assert.equal(htmlDeepLink.headers.get('cache-control'), 'no-store')

    const landing = await api(node.baseUrl, 'GET', '/')
    assert.equal(landing.status, 200)
  } finally {
    await node.stop()
  }
})

test('an oversized tunnel frame closes the Host tunnel without killing the node', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    const header = Buffer.from(
      JSON.stringify({ t: 'http.response', id: 'oversized', status: 200, headers: {} }),
      'utf8',
    )
    const payload = Buffer.alloc(49 * 1024, 0x61)
    const message = Buffer.alloc(4 + header.length + payload.length)
    message.writeUInt32BE(header.length, 0)
    header.copy(message, 4)
    payload.copy(message, 4 + header.length)
    assert.ok(message.length < 64 * 1024)
    host.ws.send(message)

    const closed = await host.waitClose()
    assert.ok(closed.code === 1009 || closed.code === 1006, `unexpected close code ${closed.code}`)

    const health = await api(node.baseUrl, 'GET', '/healthz')
    assert.equal(health.status, 200)
    assert.equal(node.app.services.tunnel.isHostOnline(paired.hostId), false)

    // The node still accepts a fresh tunnel after dropping the oversized frame.
    const replacement = await TestHost.connect(node, paired.host)
    assert.equal(node.app.services.tunnel.isHostOnline(paired.hostId), true)
    replacement.close()
  } finally {
    await node.stop()
  }
})

test('a paired device is limited to sixteen concurrent tunnel requests', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    const port = nodePort(node)
    const pending: Array<Promise<HttpClientResult>> = []
    for (let index = 0; index < 16; index += 1) {
      pending.push(httpGet(port, `/api/slow/${index}`, { cookie: paired.cookie }))
    }
    const deadline = Date.now() + 5_000
    while (host.count('http.request') < 16) {
      if (Date.now() > deadline) throw new Error(`only ${host.count('http.request')} tunnel requests arrived`)
      await delay(10)
    }

    const overflow = await api(node.baseUrl, 'GET', '/api/too-many', { cookie: paired.cookie })
    assert.equal(overflow.status, 429)
    assert.equal(overflow.json.error.code, 'TOO_MANY_REQUESTS')
    assert.equal(overflow.json.error.message, '隧道请求过多，请稍后再试。')

    host.terminate()
    const results = await Promise.allSettled(pending)
    for (const result of results) {
      assert.equal(result.status, 'fulfilled')
      if (result.status === 'fulfilled') assert.equal(result.value.status, 502)
    }
  } finally {
    await node.stop()
  }
})

test('a newer tunnel connection replaces the previous one with close code 4001', async () => {
  const node = await startNode()
  try {
    const { paired, host: first } = await pairAndConnect(node)
    const second = await TestHost.connect(node, paired.host)
    const closed = await first.waitClose()
    assert.equal(closed.code, 4001)
    assert.equal(node.app.services.tunnel.isHostOnline(paired.host.host.hostId), true)
    second.close()
  } finally {
    await node.stop()
  }
})

test('the tunnel endpoint rejects an unknown Host credential', async () => {
  const node = await startNode()
  try {
    const status = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${node.baseUrl.replace(/^http/u, 'ws')}/v1/tunnel`, {
        headers: { authorization: 'Bearer this-is-not-a-real-host-credential' },
      })
      ws.on('unexpected-response', (_req, res) => {
        const code = res.statusCode ?? 0
        res.resume()
        ws.terminate()
        resolve(code)
      })
      ws.on('open', () => {
        ws.terminate()
        resolve(-1)
      })
      ws.on('error', () => {
        // A transport error is always followed by close.
      })
      ws.on('close', () => resolve(-1))
    })
    assert.equal(status, 401)
    assert.equal(node.app.services.tunnel.onlineHostIds().length, 0)
  } finally {
    await node.stop()
  }
})

test('isNodeOwnedPath matches /pair and /pair/* without intercepting /pairings, /assets/* or /rc/pwa-sw.js', () => {
  assert.equal(isNodeOwnedPath('/pair'), true)
  assert.equal(isNodeOwnedPath('/pair/status'), true)
  assert.equal(isNodeOwnedPath('/pairings'), false)
  assert.equal(isNodeOwnedPath('/pair-settings'), false)
  assert.equal(isNodeOwnedPath('/hosts'), true)
  assert.equal(isNodeOwnedPath('/hosts/'), true)
  assert.equal(isNodeOwnedPath('/hosts/sub'), true)
  assert.equal(isNodeOwnedPath('/assets'), false)
  assert.equal(isNodeOwnedPath('/assets/index.js'), false)
  assert.equal(isNodeOwnedPath('/rc/pwa-sw.js'), false)
})

test('selecting another host closes active WS on the old host, and unbound multi-host GET / redirects to /hosts', async () => {
  const node = await startNode()
  try {
    const phoneKey = randomIdentityKey()
    const phoneDeviceId = randomDeviceId()
    const a = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    const hostA = await TestHost.connect(node, a.host)
    try {
      // Single-host unbound session still proxies GET / directly without redirect.
      node.app.db.prepare('UPDATE device_sessions SET bound_host_id = NULL WHERE device_id = ?').run(phoneDeviceId)
      const singleReq = api(node.baseUrl, 'GET', '/', { cookie: a.cookie })
      const reqFrame = requestFrame(await hostA.nextOfType('http.request'))
      sendResponse(hostA, reqFrame.id, {
        status: 200,
        headers: { 'content-type': 'text/html' },
        body: '<h1>single</h1>',
      })
      const singleRes = await singleReq
      assert.equal(singleRes.status, 200)
      assert.equal(singleRes.text, '<h1>single</h1>')

      // Pair a second host so the phone has 2 active hosts.
      const b = await completePairing(node, {
        clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
      })

      // Re-bind session to A, open a WS to Host A, then select Host B -> old WS must close.
      const bindA = await api(node.baseUrl, 'POST', `/v1/hosts/${a.hostId}/select`, { cookie: a.cookie, body: {} })
      assert.equal(bindA.status, 200)

      const clientWs = new WebSocket(`${node.baseUrl.replace('http:', 'ws:')}/api/remote.mux`, {
        headers: { cookie: a.cookie, origin: node.baseUrl },
      })
      const openFrame = await hostA.nextOfType('ws.open')
      hostA.send({ t: 'ws.ack', id: openFrame.frame.id, ok: true })
      await once(clientWs, 'open')

      const closed = once(clientWs, 'close')
      const selectB = await api(node.baseUrl, 'POST', `/v1/hosts/${b.hostId}/select`, { cookie: a.cookie, body: {} })
      assert.equal(selectB.status, 200)
      await closed

      // Clear bound_host_id with 2 active hosts -> GET / redirects 302 to /hosts.
      node.app.db.prepare('UPDATE device_sessions SET bound_host_id = NULL WHERE device_id = ?').run(phoneDeviceId)
      const redirectRes = await fetch(`${node.baseUrl}/`, {
        headers: { cookie: a.cookie },
        redirect: 'manual',
      })
      assert.equal(redirectRes.status, 302)
      assert.equal(redirectRes.headers.get('location'), '/hosts')
    } finally {
      hostA.close()
    }
  } finally {
    await node.stop()
  }
})

test('offline bound host redirects browser HTML GET / to /hosts on single-host and multi-host, but returns 503 for API', async () => {
  const node = await startNode()
  try {
    const phoneKey = randomIdentityKey()
    const phoneDeviceId = randomDeviceId()
    const a = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    // Disconnect Host A while only 1 host is paired and clear bound_host_id -> auto-binds and redirects HTML GET / to /hosts.
    node.app.db.prepare('UPDATE device_sessions SET bound_host_id = NULL WHERE device_id = ?').run(phoneDeviceId)
    node.app.services.tunnel.disconnectHost(a.hostId, 'offline')
    const singleOfflineHtml = await fetch(`${node.baseUrl}/`, {
      headers: { cookie: a.cookie, accept: 'text/html,application/xhtml+xml' },
      redirect: 'manual',
    })
    assert.equal(singleOfflineHtml.status, 302)
    assert.equal(singleOfflineHtml.headers.get('location'), '/hosts')
    const boundRow = node.app.db
      .prepare('SELECT bound_host_id FROM device_sessions WHERE device_id = ?')
      .get(phoneDeviceId) as { bound_host_id: string | null }
    assert.equal(boundRow.bound_host_id, a.hostId, 'single-host session must auto-bind')

    // API/JSON request to single-host offline still receives 503 HOST_OFFLINE.
    const singleOfflineApi = await fetch(`${node.baseUrl}/`, {
      headers: { cookie: a.cookie, accept: 'application/json' },
      redirect: 'manual',
    })
    assert.equal(singleOfflineApi.status, 503)

    // Pair a second host so the phone has 2 paired hosts; session a.cookie is still bound to offline Host A.
    await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })

    // Browser HTML navigation to GET / redirects to /hosts so the user can pick an online host.
    const multiHtml = await fetch(`${node.baseUrl}/`, {
      headers: { cookie: a.cookie, accept: 'text/html,application/xhtml+xml' },
      redirect: 'manual',
    })
    assert.equal(multiHtml.status, 302)
    assert.equal(multiHtml.headers.get('location'), '/hosts')

    // API/JSON request to GET / still receives 503 HOST_OFFLINE.
    const multiApi = await fetch(`${node.baseUrl}/`, {
      headers: { cookie: a.cookie, accept: 'application/json' },
      redirect: 'manual',
    })
    assert.equal(multiApi.status, 503)
  } finally {
    await node.stop()
  }
})

test('switching host aborts in-flight HTTP/SSE stream on the old host', async () => {
  const node = await startNode()
  try {
    const phoneKey = randomIdentityKey()
    const phoneDeviceId = randomDeviceId()
    const a = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    const b = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    const hostA = await TestHost.connect(node, a.host)
    try {
      const selectA = await api(node.baseUrl, 'POST', `/v1/hosts/${a.hostId}/select`, { cookie: a.cookie, body: {} })
      assert.equal(selectA.status, 200)

      // Start an open SSE stream to Host A.
      const sseResponsePromise = fetch(`${node.baseUrl}/api/events`, {
        headers: { cookie: a.cookie, accept: 'text/event-stream' },
      })
      const reqFrame = requestFrame(await hostA.nextOfType('http.request'))
      hostA.send({
        t: 'http.response',
        id: reqFrame.id,
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
      hostA.send({ t: 'http.chunk', id: reqFrame.id }, Buffer.from('data: ping\n\n'))

      const sseRes = await sseResponsePromise
      assert.equal(sseRes.status, 200)
      const reader = sseRes.body!.getReader()
      const first = await reader.read()
      assert.equal(first.done, false)

      // Switch to Host B -> Host A must receive http.cancel and the SSE stream must close/abort.
      const cancelPromise = hostA.nextOfType('http.cancel')
      const selectB = await api(node.baseUrl, 'POST', `/v1/hosts/${b.hostId}/select`, { cookie: a.cookie, body: {} })
      assert.equal(selectB.status, 200)
      const cancelFrame = await cancelPromise
      assert.equal(cancelFrame.frame.id, reqFrame.id)

      let streamClosed = false
      try {
        const next = await reader.read()
        streamClosed = next.done
      } catch {
        streamClosed = true
      }
      assert.equal(streamClosed, true, 'in-flight SSE stream must terminate when switching away from old host')
    } finally {
      hostA.close()
    }
  } finally {
    await node.stop()
  }
})

test('Host -> Node pair.revoked deletes only that host relationship, rebinds cleanly, and closes only that host WS', async () => {
  const node = await startNode()
  const sockets: WebSocket[] = []
  try {
    const phoneKey = randomIdentityKey()
    const phoneDeviceId = randomDeviceId()
    const a = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    const b = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    const selectA = await api(node.baseUrl, 'POST', `/v1/hosts/${a.hostId}/select`, { cookie: a.cookie, body: {} })
    assert.equal(selectA.status, 200)

    const wsA = await openDeviceSocket(node, a.hostClient, a.cookie, '/api/ws/a')
    sockets.push(wsA.ws)
    const wsB = await openDeviceSocket(node, b.hostClient, b.cookie, '/api/ws/b')
    sockets.push(wsB.ws)

    const aClosed = once(wsA.ws, 'close', { signal: AbortSignal.timeout(5_000) })
    a.hostClient.send({ t: 'pair.revoked', clientDeviceId: phoneDeviceId })
    const ack = await a.hostClient.nextOfType('pair.revoked')
    assert.deepEqual(ack.frame, { t: 'pair.revoked', clientDeviceId: phoneDeviceId })
    assert.equal((await aClosed)[0], 4004)

    // Device session still works for Host B and bound_host_id cleanly rebound to Host B.
    const hostsAfter = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: a.cookie })
    assert.equal(hostsAfter.status, 200)
    assert.deepEqual(
      hostsAfter.json.hosts.map((h: { hostId: string }) => h.hostId),
      [b.hostId],
    )
    assert.equal(hostsAfter.json.currentHostId, b.hostId)

    // Host B's WebSocket remains open and functional.
    const msgPromise = once(wsB.ws, 'message', { signal: AbortSignal.timeout(5_000) })
    b.hostClient.send({ t: 'ws.frame', id: wsB.id, binary: false }, Buffer.from('still-alive'))
    assert.equal(String((await msgPromise)[0]), 'still-alive')

    // Wildcard revocation (`*`) from Host B revokes the device's last relationship and deletes its session.
    const bClosed = once(wsB.ws, 'close', { signal: AbortSignal.timeout(5_000) })
    b.hostClient.send({ t: 'pair.revoked', clientDeviceId: '*' })
    const bAck = await b.hostClient.nextOfType('pair.revoked')
    assert.deepEqual(bAck.frame, { t: 'pair.revoked', clientDeviceId: '*' })
    assert.equal((await bClosed)[0], 4004)

    const afterLast = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: a.cookie })
    assert.equal(afterLast.status, 401)
    assert.equal(afterLast.json.error.code, 'AUTH_REQUIRED')
    const remainingSessions = node.app.db
      .prepare('SELECT COUNT(*) AS count FROM device_sessions WHERE device_id = ?')
      .get(phoneDeviceId) as { count: number }
    assert.equal(remainingSessions.count, 0, 'revoking the last host relationship must delete orphaned device_sessions')
  } finally {
    for (const s of sockets) s.terminate()
    await node.stop()
  }
})

test('HTTP tunnel strips upstream Set-Cookie while preserving relay-managed dsh_session renewal', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    // Backdate expires_at (< 20 days left) so the relay emits a renewed dsh_session cookie.
    const tenDaysFromNow = Date.now() + 10 * 86_400_000
    node.app.db
      .prepare('UPDATE device_sessions SET expires_at = ? WHERE device_id = ?')
      .run(tenDaysFromNow, paired.client.deviceId)

    const pending = api(node.baseUrl, 'GET', '/api/hijack-cookie', { cookie: paired.cookie })
    const req = requestFrame(await host.nextOfType('http.request'))
    sendResponse(host, req.id, {
      status: 200,
      headers: {
        'content-type': 'text/plain',
        'Set-Cookie': ['dsh_session=attacker-fixation; Path=/', 'evil=1'],
      },
      body: 'ok',
    })
    const res = await pending
    assert.equal(res.status, 200)
    assert.equal(res.text, 'ok')
    assert.equal(res.setCookies.length, 1, 'only the relay-managed dsh_session cookie may be emitted')
    assert.match(res.setCookies[0]!, new RegExp(`^dsh_session=${encodeURIComponent(paired.sessionToken)};`))
    assert.doesNotMatch(res.setCookies.join('\n'), /attacker-fixation|evil=1/)
  } finally {
    await node.stop()
  }
})

test('WS upgrade does not silently advance SQLite expires_at without emitting Set-Cookie', async () => {
  const node = await startNode()
  const sockets: WebSocket[] = []
  try {
    const { paired, host } = await pairAndConnect(node)
    const tenDaysFromNow = Date.now() + 10 * 86_400_000
    node.app.db
      .prepare('UPDATE device_sessions SET expires_at = ? WHERE device_id = ?')
      .run(tenDaysFromNow, paired.client.deviceId)

    const ws = await openDeviceSocket(node, host, paired.cookie, '/api/ws/no-silent-renew')
    sockets.push(ws.ws)

    const afterWs = node.app.db
      .prepare('SELECT expires_at FROM device_sessions WHERE device_id = ?')
      .get(paired.client.deviceId) as { expires_at: number }
    assert.equal(afterWs.expires_at, tenDaysFromNow, 'WS upgrade must not silently slide expires_at')

    // Subsequent HTTP request still sees the expiring session and emits the renewed Set-Cookie.
    const httpRes = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: paired.cookie })
    assert.equal(httpRes.status, 200)
    assert.equal(httpRes.setCookies.length, 1)
    const afterHttp = node.app.db
      .prepare('SELECT expires_at FROM device_sessions WHERE device_id = ?')
      .get(paired.client.deviceId) as { expires_at: number }
    assert.ok(afterHttp.expires_at > tenDaysFromNow + 15 * 86_400_000)
  } finally {
    for (const s of sockets) s.terminate()
    await node.stop()
  }
})

test('WS proxy truncates multi-byte UTF-8 close reasons <= 123 bytes and closes duplicate failed ws.ack', async () => {
  const node = await startNode()
  const sockets: WebSocket[] = []
  try {
    const { paired, host } = await pairAndConnect(node)

    // P2-11: Chinese + emoji close reason > 123 bytes must NOT trigger 1006 RangeError.
    const ws1 = await openDeviceSocket(node, host, paired.cookie, '/api/ws/utf8-reason')
    sockets.push(ws1.ws)
    const closed1 = once(ws1.ws, 'close', { signal: AbortSignal.timeout(5_000) })
    const longReason = `${'中文断开原因'.repeat(15)}${'🚀'.repeat(10)}`
    host.send({ t: 'ws.close', id: ws1.id, code: 4002, reason: longReason })
    const [code1, reasonBuf] = (await closed1) as [number, Buffer]
    const reasonText = reasonBuf.toString('utf8')
    assert.equal(code1, 4002, 'UTF-8 close reason must deliver clean close code instead of 1006')
    assert.ok(Buffer.byteLength(reasonText, 'utf8') <= 123)
    assert.ok(reasonText.length > 0)
    assert.equal(reasonText.includes('\uFFFD'), false)
    assert.equal(longReason.startsWith(reasonText), true)

    // B-8 defense-in-depth: duplicate ws.ack with ok:false closes an already-open socket cleanly.
    const ws2 = await openDeviceSocket(node, host, paired.cookie, '/api/ws/dup-fail-ack')
    sockets.push(ws2.ws)
    const closed2 = once(ws2.ws, 'close', { signal: AbortSignal.timeout(5_000) })
    host.send({ t: 'ws.ack', id: ws2.id, ok: false, status: 502, message: 'upstream error' })
    const [code2] = (await closed2) as [number, Buffer]
    assert.equal(code2, 1011)
  } finally {
    for (const s of sockets) s.terminate()
    await node.stop()
  }
})

test('WS proxy enforces client.bufferedAmount hard cap and skips idle refresh while backpressured', async () => {
  const node = await startNode()
  const sockets: WebSocket[] = []
  try {
    const { paired, host } = await pairAndConnect(node)
    const ws = await openDeviceSocket(node, host, paired.cookie, '/api/ws/backpressure-cap')
    sockets.push(ws.ws)

    const wsProxy = (node.app.services.tunnelProxy as any).ws
    const exchange = wsProxy.exchanges.get(ws.id)
    assert.ok(exchange?.client)

    // Simulate a backpressured client above high-water mark: Host frames and client ping/pong must NOT re-arm idle timer.
    const originalTimer = exchange.timer
    exchange.hostPaused = true
    Object.defineProperty(exchange.client, 'bufferedAmount', { value: 2 * 1024 * 1024, configurable: true })
    host.send({ t: 'ws.frame', id: ws.id, binary: false }, Buffer.from('while-backpressured'))
    exchange.client.emit('pong')
    exchange.client.emit('ping')
    await delay(40)
    assert.equal(exchange.timer, originalTimer, 'idle timer must not refresh while client is backpressured')

    // Exceeding the 32 MiB hard cap closes the stalled client with 1013 and notifies the Host.
    const closed = once(ws.ws, 'close', { signal: AbortSignal.timeout(5_000) })
    Object.defineProperty(exchange.client, 'bufferedAmount', { value: 33 * 1024 * 1024, configurable: true })
    host.send({ t: 'ws.frame', id: ws.id, binary: false }, Buffer.from('overflow'))
    const closeFrame = await host.next((frame) => frame.t === 'ws.close' && frame.id === ws.id)
    assert.equal((closeFrame.frame as Extract<TunnelFrame, { t: 'ws.close' }>).code, 1013)
    const [clientCode] = (await closed) as [number, Buffer]
    assert.equal(clientCode, 1013)
  } finally {
    for (const s of sockets) s.terminate()
    await node.stop()
  }
})

test('HTTP idle timers are re-armed by response frames and WS sanitizes reserved close code 1004', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)

    const ssePromise = fetch(node.baseUrl + '/api/reasoning-sse', {
      headers: { cookie: paired.cookie, accept: 'text/event-stream' },
    })
    const sseReq = requestFrame(await host.nextOfType('http.request'))
    host.send({
      t: 'http.response',
      id: sseReq.id,
      status: 200,
      headers: { 'Content-Type': 'Text/Event-Stream; charset=utf-8' },
    })
    const sseRes = await ssePromise
    assert.equal(sseRes.status, 200)
    const exchanges = (node.app.services.tunnelProxy as any).http.exchanges as Map<
      string,
      { timer: NodeJS.Timeout | null }
    >
    const exchange = exchanges.get(sseReq.id)
    assert.ok(exchange)
    assert.ok(exchange.timer, 'response headers arm the idle timer')
    const firstTimer = exchange.timer
    host.send({ t: 'http.chunk', id: sseReq.id }, Buffer.from('data: one' + '\n\n'))
    const deadline = Date.now() + 5_000
    while (exchange.timer === firstTimer && Date.now() < deadline) await delay(5)
    assert.ok(exchange.timer, 'chunk keeps the idle timer armed')
    assert.notEqual(exchange.timer, firstTimer, 'each response frame re-arms the idle timer')
    host.send({ t: 'http.end', id: sseReq.id })
    await sseRes.text()
    assert.equal(exchanges.has(sseReq.id), false)

    const ws = await openDeviceSocket(node, host, paired.cookie, '/api/ws/close-code')
    const closed = once(ws.ws, 'close', { signal: AbortSignal.timeout(5_000) })
    host.send({ t: 'ws.close', id: ws.id, code: 1004, reason: 'reserved' })
    assert.equal((await closed)[0], 1000)
  } finally {
    await node.stop()
  }
})

test('a reset raw upgrade socket while waiting for ws.ack releases capacity without crashing', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    const port = nodePort(node)
    const raw = netConnect(port, '127.0.0.1')
    await once(raw, 'connect')
    raw.on('error', () => undefined)
    raw.write(
      [
        'GET /api/ws/raw-reset HTTP/1.1',
        'Host: 127.0.0.1:' + port,
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version: 13',
        'Cookie: ' + paired.cookie.split(';')[0],
        '',
        '',
      ].join('\r\n'),
    )
    const opened = await host.nextOfType('ws.open')
    assert.equal(opened.frame.t, 'ws.open')
    raw.resetAndDestroy()
    await delay(200)
    const health = await api(node.baseUrl, 'GET', '/healthz')
    assert.equal(health.status, 200)
    await host.next((frame) => frame.t === 'ws.close' && frame.id === opened.frame.id)
    const proxy = node.app.services.tunnelProxy as any
    const deadline = Date.now() + 2_000
    while (
      (proxy.ws.exchanges.size > 0 || proxy.hostRequests.size > 0 || proxy.deviceRequests.size > 0) &&
      Date.now() < deadline
    )
      await delay(10)
    assert.equal(proxy.ws.exchanges.size, 0)
    assert.equal(proxy.hostRequests.size, 0)
    assert.equal(proxy.deviceRequests.size, 0)
  } finally {
    await node.stop()
  }
})

test('Host can pause and resume reading the client request body', async () => {
  const node = await startNode()
  try {
    const { paired, host } = await pairAndConnect(node)
    const port = nodePort(node)
    const payloadA = Buffer.alloc(70_000, 0x61)
    const payloadB = Buffer.alloc(100_000, 0x62)
    let uploadReq: ReturnType<typeof httpRequest> | undefined
    const responsePromise = new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: '/api/upload',
          method: 'POST',
          headers: {
            host: '127.0.0.1:' + port,
            cookie: paired.cookie.split(';')[0],
            'content-type': 'application/octet-stream',
            'transfer-encoding': 'chunked',
          },
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }))
        },
      )
      req.on('error', reject)
      uploadReq = req
    })
    uploadReq!.write(payloadA)
    const request = requestFrame(await host.nextOfType('http.request'))
    assert.equal(request.method, 'POST')
    host.send({ t: 'http.request.pause', id: request.id })
    await delay(100)
    uploadReq!.write(payloadB)
    uploadReq!.end()
    await delay(100)
    assert.equal(
      host.received.some((entry) => entry.frame.t === 'http.body.end' && entry.frame.id === request.id),
      false,
      'request body end must wait while the Host has paused reading',
    )
    host.send({ t: 'http.request.resume', id: request.id })
    const collected = await collectBody(host, request.id)
    assert.ok(collected.body.equals(Buffer.concat([payloadA, payloadB])))
    sendJson(host, request.id, 200, { received: collected.body.length })
    const response = await responsePromise
    assert.equal(response.status, 200)
    assert.ok(response.body.includes(String(payloadA.length + payloadB.length)))
  } finally {
    await node.stop()
  }
})

test('Host ws.pause stops browser frames and ws.resume delivers them', async () => {
  const node = await startNode()
  const clients: WebSocket[] = []
  try {
    const { paired, host } = await pairAndConnect(node)
    const socket = await openDeviceSocket(node, host, paired.cookie, '/api/ws/flow')
    clients.push(socket.ws)
    host.send({ t: 'ws.pause', id: socket.id })
    await delay(80)
    socket.ws.send('while-paused')
    await delay(100)
    assert.equal(
      host.received.some((entry) => entry.frame.t === 'ws.frame' && entry.frame.id === socket.id),
      false,
      'browser frames must not be forwarded while paused',
    )
    host.send({ t: 'ws.resume', id: socket.id })
    await delay(80)
    socket.ws.send('after-resume')
    const received: string[] = []
    const deadline = Date.now() + 5_000
    while (!received.includes('after-resume')) {
      if (Date.now() > deadline) throw new Error('did not receive frames after ws.resume: ' + received.join(','))
      const entry = await host.next(
        (frame) => frame.t === 'ws.frame' && frame.id === socket.id,
        Math.max(50, deadline - Date.now()),
      )
      received.push(entry.payload.toString('utf8'))
    }
  } finally {
    for (const client of clients) client.terminate()
    await node.stop()
  }
})

test('a duplicate ws.ack does not disturb an open WebSocket', async () => {
  const node = await startNode()
  const clients: WebSocket[] = []
  try {
    const { paired, host } = await pairAndConnect(node)
    const socket = await openDeviceSocket(node, host, paired.cookie, '/api/ws/dup-ack')
    clients.push(socket.ws)
    host.send({ t: 'ws.ack', id: socket.id, ok: true, protocol: 'other' })
    await delay(50)
    assert.equal(socket.ws.readyState, WebSocket.OPEN)
    const message = once(socket.ws, 'message', { signal: AbortSignal.timeout(5_000) })
    host.send({ t: 'ws.frame', id: socket.id, binary: false }, Buffer.from('alive'))
    assert.equal(String((await message)[0]), 'alive')
    socket.ws.send('still-open')
    const forwarded = await host.next((frame) => frame.t === 'ws.frame' && frame.id === socket.id)
    assert.equal(forwarded.payload.toString('utf8'), 'still-open')
  } finally {
    for (const client of clients) client.terminate()
    await node.stop()
  }
})

test('a reset raw socket on a rejected upgrade never crashes the relay', async () => {
  const node = await startNode()
  try {
    const port = nodePort(node)
    const raw = netConnect(port, '127.0.0.1')
    await once(raw, 'connect')
    raw.on('error', () => undefined)
    raw.write(
      [
        'GET /api/ws/rejected HTTP/1.1',
        'Host: 127.0.0.1:' + port,
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version: 13',
        '',
        '',
      ].join('\r\n'),
    )
    raw.resetAndDestroy()
    await delay(120)
    assert.equal((await api(node.baseUrl, 'GET', '/healthz')).status, 200)
  } finally {
    await node.stop()
  }
})

test('WebSocket subprotocols are forwarded as a list and only an upstream-selected offer is returned', async () => {
  const node = await startNode()
  const sockets: net.Socket[] = []
  try {
    const { paired, host } = await pairAndConnect(node)
    const port = nodePort(node)
    const open = async (protocols: string[], ackProtocol?: string) => {
      const socket = netConnect(port, '127.0.0.1')
      sockets.push(socket)
      await once(socket, 'connect')
      socket.on('error', () => undefined)
      socket.write(
        [
          'GET /api/ws/protocol HTTP/1.1',
          'Host: 127.0.0.1:' + port,
          'Upgrade: websocket',
          'Connection: Upgrade',
          'Sec-WebSocket-Key: ' + randomBytes(16).toString('base64'),
          'Sec-WebSocket-Version: 13',
          'Sec-WebSocket-Protocol: ' + protocols.join(', '),
          'Cookie: ' + paired.cookie.split(';')[0],
          '',
          '',
        ].join('\r\n'),
      )
      const entry = await host.nextOfType('ws.open')
      assert.equal(entry.frame.t, 'ws.open')
      const openFrame = entry.frame as Extract<TunnelFrame, { t: 'ws.open' }>
      assert.deepEqual(openFrame.protocols, protocols)
      assert.equal((openFrame as any).protocol, undefined)
      host.send({ t: 'ws.ack', id: openFrame.id, ok: true, ...(ackProtocol ? { protocol: ackProtocol } : {}) })
      let response = ''
      while (!response.includes('\r\n\r\n')) {
        const [chunk] = await once(socket, 'data')
        response += Buffer.from(chunk).toString('latin1')
      }
      const [statusLine, ...headerLines] = response.slice(0, response.indexOf('\r\n\r\n')).split('\r\n')
      const headers: Record<string, string> = {}
      for (const line of headerLines) {
        const index = line.indexOf(':')
        if (index > 0) headers[line.slice(0, index).trim().toLowerCase()] = line.slice(index + 1).trim()
      }
      assert.match(statusLine ?? '', /^HTTP\/1\.1 101/u)
      return { socket, headers, id: openFrame.id }
    }
    const none = await open(['chat', 'superchat'])
    assert.equal(none.headers['sec-websocket-protocol'], undefined)
    none.socket.destroy()

    const selected = await open(['chat', 'superchat'], 'superchat')
    assert.equal(selected.headers['sec-websocket-protocol'], 'superchat')
    selected.socket.destroy()

    const unoffered = await open(['chat'], 'other')
    assert.equal(unoffered.headers['sec-websocket-protocol'], undefined)
    unoffered.socket.destroy()
  } finally {
    for (const socket of sockets) socket.destroy()
    await node.stop()
  }
})

test('a hello with an unsupported tunnel protocol is closed with 4002', async () => {
  const node = await startNode()
  try {
    const host = await registerHost(node, hostRegistration())
    const ws = new WebSocket(node.baseUrl.replace(/^http/u, 'ws') + '/v1/tunnel', {
      headers: { authorization: 'Bearer ' + host.credential },
    })
    ws.on('error', () => undefined)
    await once(ws, 'open')
    const closed = once(ws, 'close')
    ws.send(
      encodeTunnelFrame({
        t: 'hello',
        hostId: host.host.hostId,
        version: 'test',
        tunnelProtocol: 1,
        capabilities: ['http'],
      } as Extract<TunnelFrame, { t: 'hello' }>),
    )
    const [code, reason] = await closed
    assert.equal(code, 4002)
    assert.equal(reason.toString(), 'tunnel protocol unsupported')
    assert.equal(node.app.services.tunnel.isHostOnline(host.host.hostId), false)
  } finally {
    await node.stop()
  }
})

test('rate limits unauthenticated device upgrades and tunnel upgrades independently before auth', async () => {
  const node = await startNode()
  const statusOf = (url: string, headers: Record<string, string>): Promise<number> =>
    new Promise((resolve) => {
      let settled = false
      const finish = (status: number): void => {
        if (settled) return
        settled = true
        resolve(status)
      }
      const ws = new WebSocket(url, { headers })
      ws.on('unexpected-response', (_req, res) => {
        res.resume()
        finish(res.statusCode ?? 0)
        ws.terminate()
      })
      ws.on('open', () => {
        finish(101)
        ws.terminate()
      })
      ws.on('error', () => finish(-1))
      ws.on('close', () => finish(-1))
    })
  try {
    const port = nodePort(node)
    const deviceUrl = `ws://127.0.0.1:${port}/api/ws/rate-limited`
    for (let attempt = 0; attempt < 30; attempt += 1) {
      assert.equal(await statusOf(deviceUrl, {}), 401)
    }
    assert.equal(await statusOf(deviceUrl, {}), 429)

    // A separate bucket: exhausting device upgrades must not block Host tunnel attempts.
    const tunnelUrl = `ws://127.0.0.1:${port}/v1/tunnel`
    const invalid = { authorization: 'Bearer invalid-host-credential-token' }
    for (let attempt = 0; attempt < 30; attempt += 1) {
      assert.equal(await statusOf(tunnelUrl, invalid), 401)
    }
    assert.equal(await statusOf(tunnelUrl, invalid), 429)
  } finally {
    await node.stop()
  }
})

test('negotiates permessage-deflate on /v1/tunnel and client WS proxy and passes gzipped HTTP responses intact', async () => {
  const node = await startNode()
  try {
    const paired = await completePairing(node)
    paired.hostClient.close()
    await paired.hostClient.waitOffline()

    // Connect a tunnel host explicitly negotiating TUNNEL_DEFLATE_OPTIONS.
    const hostWs = new WebSocket(`${node.baseUrl.replace(/^http/u, 'ws')}/v1/tunnel`, {
      headers: { authorization: `Bearer ${paired.host.credential}` },
      perMessageDeflate: TUNNEL_DEFLATE_OPTIONS,
    })
    await once(hostWs, 'open')
    assert.match(hostWs.extensions, /permessage-deflate/u)
    const host = new TestHost(hostWs, node, paired.hostId)
    host.send({
      t: 'hello',
      hostId: paired.hostId,
      version: 'test',
      tunnelProtocol: 2,
      capabilities: ['http', 'ws', 'assets'],
    })
    const deadline = Date.now() + 5_000
    while (!node.app.services.tunnel.isHostOnline(paired.hostId)) {
      if (Date.now() > deadline) throw new Error('the tunnel hello handshake did not complete')
      await delay(5)
    }

    // Verify shouldCompressTunnelFrame selectivity.
    assert.equal(shouldCompressTunnelFrame({ t: 'ws.frame', id: 'x', binary: false }, Buffer.alloc(1024)), true)
    assert.equal(shouldCompressTunnelFrame({ t: 'ws.frame', id: 'x', binary: false }, Buffer.alloc(1023)), false)
    assert.equal(shouldCompressTunnelFrame({ t: 'http.chunk', id: 'x' }, Buffer.alloc(4096)), false)

    // 1. Client WS negotiates permessage-deflate and round-trips >= 1024-byte messages.
    const clientWs = new WebSocket(`ws://127.0.0.1:${nodePort(node)}/api/ws/deflate`, {
      headers: { cookie: paired.cookie },
      perMessageDeflate: true,
    })
    const opened = await host.nextOfType('ws.open')
    host.send({ t: 'ws.ack', id: opened.frame.id, ok: true })
    await once(clientWs, 'open')
    assert.match(clientWs.extensions, /permessage-deflate/u)

    const largeText = 'deflate-ws-roundtrip-'.repeat(80)
    assert.ok(Buffer.byteLength(largeText) >= 1024)
    clientWs.send(largeText)
    const forwarded = await host.next((frame) => frame.t === 'ws.frame' && frame.id === opened.frame.id)
    assert.equal(forwarded.payload.toString('utf8'), largeText)

    const replyPromise = once(clientWs, 'message')
    hostWs.send(
      encodeTunnelFrame({ t: 'ws.frame', id: opened.frame.id, binary: false }, Buffer.from(largeText, 'utf8')),
      { binary: true, compress: true },
    )
    const [reply] = await replyPromise
    assert.equal(String(reply), largeText)
    clientWs.close()

    // 2. HTTP gzipped response passes through HttpTunnelProxy with content-encoding: gzip intact.
    const rawText = 'compressed-http-tunnel-body-'.repeat(50)
    const gzipped = gzipSync(Buffer.from(rawText, 'utf8'))
    const httpDone = new Promise<{ status: number; encoding: string | undefined; body: Buffer }>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: nodePort(node),
          path: '/assets/app.js',
          headers: {
            host: `127.0.0.1:${nodePort(node)}`,
            cookie: paired.cookie.split(';')[0],
            'accept-encoding': 'gzip',
          },
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c) => chunks.push(Buffer.from(c)))
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              encoding: res.headers['content-encoding'],
              body: Buffer.concat(chunks),
            }),
          )
          res.on('error', reject)
        },
      )
      req.on('error', reject)
      req.end()
    })
    const httpReq = requestFrame(await host.nextOfType('http.request'))
    assert.equal(httpReq.headers['accept-encoding'], 'gzip')
    sendResponse(host, httpReq.id, {
      status: 200,
      headers: {
        'content-type': 'application/javascript; charset=utf-8',
        'content-encoding': 'gzip',
        vary: 'accept-encoding',
      },
      body: gzipped,
    })
    const httpRes = await httpDone
    assert.equal(httpRes.status, 200)
    assert.equal(httpRes.encoding, 'gzip')
    assert.equal(gunzipSync(httpRes.body).toString('utf8'), rawText)
    host.close()
  } finally {
    await node.stop()
  }
})
