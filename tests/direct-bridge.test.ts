import { tempDir, listenLoopback } from './fixtures/resources.js'
import { gunzipSync } from 'node:zlib'
import { loopbackOrigin } from '../src/upstream-http.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import { Gateway } from '../src/gateway.js'
import { PairingService } from '../src/pairing.js'
import { DirectBridge } from '../src/direct/bridge.js'
import { DirectHost } from '../src/direct/peer.js'
import {
  DIRECT_PROTOCOL,
  controlPayload,
  decodeDirectFrame,
  encodeDirectFrame,
  readControl,
  type DirectFrame,
} from '../src/direct/protocol.js'

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

/** One fake DataChannel: frames delivered to the bridge, and everything the bridge sends back. */
function channel() {
  const out: DirectFrame[] = []
  let deliver: ((data: Uint8Array) => void) | undefined
  let holding = false,
    queued = 0,
    low = 0
  let drained: (() => void) | undefined
  return {
    out,
    hold() {
      holding = true
    },
    drain(to = 0, keepHolding = false) {
      const previous = queued
      queued = to
      holding = keepHolding
      if (previous > low && to <= low) drained?.()
    },
    transport: {
      get bufferedAmount() {
        return queued
      },
      onBufferedAmountLow(threshold: number, listener: () => void) {
        low = threshold
        drained = listener
        return () => {
          drained = undefined
        }
      },
      send(data: Uint8Array) {
        if (holding) queued += data.length
        out.push(decodeDirectFrame(data))
      },
      close() {},
    },
    wire: (handle: ReturnType<DirectBridge['attach']>) => {
      deliver = (bytes) => handle.handle(decodeDirectFrame(bytes), bytes.byteLength)
    },
    send: (frame: DirectFrame) => {
      if (!deliver) throw new Error('channel not attached')
      deliver(encodeDirectFrame(frame))
    },
    async until(predicate: (frames: DirectFrame[]) => boolean, timeoutMs = 4000) {
      const started = Date.now()
      while (!predicate(out)) {
        if (Date.now() - started > timeoutMs)
          throw new Error('等待直连帧超时：' + JSON.stringify(out.map((frame) => frame.t)))
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      return out
    },
  }
}

async function fixture(mark = 'mark-1', requestTimeoutMs?: number, bigBytes = 4 * 1024 * 1024) {
  const folder = tempDir('dsh-rc-direct-')
  const seen: Array<{ path: string; cookie?: string; body: number }> = []
  const pairing = new PairingService({ file: join(folder, 'devices.json') })
  const claim = pairing.request(pairing.issue().token, 'Android')
  pairing.approve(claim.id)
  const credential = pairing.claim(claim.id, claim.key).credential!
  const deviceId = pairing.list()[0]!.id
  const bigData = Buffer.allocUnsafe(bigBytes)
  for (let index = 0; index < bigData.length; index++) bigData[index] = (index * 13 + (index >>> 10)) & 0xff
  let bigPushed = 0
  const upstream = createServer((req, res) => {
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
    })
    req.on('end', () => {
      seen.push({ path: req.url ?? '', cookie: req.headers.cookie, body: size })
      if (req.url === '/api/big') {
        res.writeHead(200, { 'content-type': 'application/octet-stream' })
        let offset = 0
        const push = () => {
          while (offset < bigData.length) {
            const part = bigData.subarray(offset, offset + 64 * 1024)
            offset += part.length
            bigPushed = offset
            if (!res.write(part)) {
              res.once('drain', push)
              return
            }
          }
          res.end()
        }
        push()
        return
      }
      if (req.url === '/api/stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write('id: 1\ndata: 第一条\n\n')
        setTimeout(() => {
          res.write('id: 2\ndata: 第二条\n\n')
          res.end()
        }, 800)
        return
      }
      res.setHeader('set-cookie', 'host-secret=never')
      res.end(JSON.stringify({ path: req.url, cookie: req.headers.cookie ?? null, size }))
    })
  })
  const upstreamPort = await listenLoopback(upstream)
  let gateway: Gateway
  gateway = new Gateway({
    pairing,
    upstreamOrigin: loopbackOrigin(upstreamPort),
    upstreamCookie: () => 'host-private=secret',
    manage: async () => ({}),
    index: async () => '<!doctype html><title>Host</title>',
    direct: {
      offer: async () => ({ sessionId: 'unused', sdp: '' }),
      resolve: (value) => (value === mark ? deviceId : undefined),
    },
  })
  await gateway.listen('127.0.0.1')
  cleanup.push(() => gateway.close())
  const bridge = new DirectBridge({ port: () => gateway.port, mark: () => mark, requestTimeoutMs })
  const wire = channel()
  const session = bridge.attach(wire.transport)
  cleanup.push(session.dispose)
  wire.wire(session)
  return {
    upstream,
    gateway,
    bridge,
    wire,
    session,
    deviceId,
    credential,
    seen,
    folder,
    bigData,
    bigPushed: () => bigPushed,
  }
}

const open = (
  wire: ReturnType<typeof channel>,
  id: string,
  method: string,
  path: string,
  headers: Record<string, string> = {},
) => wire.send({ t: 'open', id, payload: controlPayload({ method, path, headers }) })

describe('direct bridge', () => {
  it.each(['svg', 'xml'])('opens a direct %s preview at a sandboxed capability URL', async (ext) => {
    const f = await fixture()
    const image = join(f.folder, `preview.${ext}`)
    writeFileSync(image, ext === 'xml' ? '<items/>' : '<svg xmlns="http://www.w3.org/2000/svg"/>')
    open(f.wire, 'resolve', 'GET', '/rc/workspace-file?p=' + encodeURIComponent(image) + '&preview=1')
    const frames = await f.wire.until((items) => items.some((frame) => frame.id === 'resolve' && frame.t === 'done'))
    const resolved = JSON.parse(
      Buffer.from(frames.find((frame) => frame.id === 'resolve' && frame.t === 'result')!.payload).toString(),
    )
    expect(resolved.status).toBe(303)
    expect(resolved.headers.location).toMatch(/^\/rc\/workspace-preview\/.+\/preview\.(?:svg|xml)$/)
    expect(resolved.headers.location.endsWith('.' + ext)).toBe(true)
    open(f.wire, 'preview', 'GET', resolved.headers.location)
    const preview = await f.wire.until((items) => items.some((frame) => frame.id === 'preview' && frame.t === 'done'))
    const result = JSON.parse(
      Buffer.from(preview.find((frame) => frame.id === 'preview' && frame.t === 'result')!.payload).toString(),
    )
    expect(result).toMatchObject({ status: 200, headers: { 'content-security-policy': 'sandbox' } })
  })

  it('carries a Host response over frames, admitted by the channel mark alone', async () => {
    const f = await fixture()
    open(f.wire, 'r1', 'GET', '/api/hello', { accept: 'application/json' })
    const frames = await f.wire.until((list) => list.some((frame) => frame.t === 'done'))
    const result = JSON.parse(Buffer.from(frames.find((frame) => frame.t === 'result')!.payload).toString())
    expect(result.status).toBe(200)
    const body = Buffer.concat(
      frames.filter((frame) => frame.t === 'chunk').map((frame) => Buffer.from(frame.payload)),
    ).toString()
    expect(JSON.parse(body)).toMatchObject({ path: '/api/hello', size: 0 })
    // The device's own cookie never travels inward: the Host sees only the gateway's session cookie,
    // and the Host's own set-cookie never travels back out to the phone.
    expect(JSON.parse(body).cookie).toBe('host-private=secret')
    expect(JSON.stringify(result.headers)).not.toContain('host-secret')
    // The request did reach the Host, and it was counted on the direct line.
    expect(f.seen.map((entry) => entry.path)).toEqual(['/api/hello'])
    expect(f.bridge.snapshot().requests).toBe(1)
    expect(f.session).toBeDefined()
  })

  it('keeps an idle event stream live past the request budget and delivers its later event', async () => {
    const f = await fixture('mark-1', 400)
    open(f.wire, 'r2', 'GET', '/api/stream')
    await f.wire.until((list) => list.some((frame) => frame.t === 'done' || frame.t === 'fail'))
    const chunks = f.wire.out
      .filter((frame) => frame.t === 'chunk')
      .map((frame) => Buffer.from(frame.payload).toString())
    expect(chunks.join('')).toContain('第一条')
    expect(chunks.join('')).toContain('第二条')
    expect(f.wire.out.at(-1)!.t).toBe('done')
  })

  it('streams a request body inward and reports its size to the Host', async () => {
    const f = await fixture()
    open(f.wire, 'r3', 'POST', '/api/upload', { 'content-type': 'application/octet-stream' })
    const payload = new Uint8Array(40_000).fill(7)
    for (let offset = 0; offset < payload.length; offset += 16 * 1024)
      f.wire.send({ t: 'body', id: 'r3', payload: payload.subarray(offset, offset + 16 * 1024) })
    f.wire.send({ t: 'end', id: 'r3', payload: new Uint8Array() })
    await f.wire.until((list) => list.some((frame) => frame.t === 'done'))
    const body = Buffer.concat(
      f.wire.out.filter((frame) => frame.t === 'chunk').map((frame) => Buffer.from(frame.payload)),
    ).toString()
    expect(JSON.parse(body).size).toBe(40_000)
  })

  it('pauses files at high water, keeps control frames live and resumes just the remaining request at low water', async () => {
    const { wire, folder } = await fixture()
    const data = Buffer.alloc(768 * 1024 + 37)
    for (let i = 0; i < data.length; i++) data[i] = (i * 7 + (i >>> 12)) & 255
    const path = join(folder, 'payload.bin')
    writeFileSync(path, data)
    const url = '/rc/workspace-file?p=' + encodeURIComponent(path)
    wire.hold()
    open(wire, 'file', 'GET', url)
    await wire.until(() => wire.transport.bufferedAmount >= 512 * 1024)
    const held = wire.out.filter((frame) => frame.t === 'chunk').length
    expect(wire.transport.bufferedAmount).toBeLessThan(535 * 1024)
    open(wire, 'other', 'GET', url)
    await wire.until((frames) => frames.some((frame) => frame.id === 'other' && frame.t === 'result'))
    wire.send({ t: 'cancel', id: 'other', payload: new Uint8Array() })
    wire.send({ t: 'ping', id: 'alive', payload: controlPayload({}) })
    expect(wire.out.at(-1)).toMatchObject({ id: 'alive', t: 'pong' })
    wire.drain(128 * 1024 + 1, true)
    expect(wire.out.filter((frame) => frame.t === 'chunk')).toHaveLength(held)
    wire.drain(128 * 1024)
    await wire.until((frames) => frames.some((frame) => frame.id === 'file' && frame.t === 'done'))
    expect(wire.out.filter((frame) => frame.id === 'other').map((frame) => frame.t)).toEqual(['result'])
    expect(
      Buffer.concat(
        wire.out.filter((frame) => frame.id === 'file' && frame.t === 'chunk').map((frame) => frame.payload),
      ).equals(data),
    ).toBe(true)
  })

  it('preserves a short message on another socket when a large message does not fit', async () => {
    const { wire, upstream } = await fixture()
    const server = new WebSocketServer({ server: upstream })
    cleanup.push(() => {
      for (const socket of server.clients) socket.terminate()
      server.close()
    })
    const clients = new Map<string, WebSocket>()
    server.on('connection', (socket, req) => clients.set(req.url!, socket))
    for (const id of ['bulk', 'chat']) {
      wire.send({ t: 'ws.open', id, payload: controlPayload({ path: '/api/socket/' + id }) })
    }
    await wire.until((frames) => frames.filter((frame) => frame.t === 'ws.ack').length === 2)

    wire.drain(16 * 1024 * 1024 - 129 * 1024, true)
    clients.get('/api/socket/bulk')!.send(Buffer.alloc(48 * 1024))
    await wire.until((frames) => frames.some((frame) => frame.id === 'bulk' && frame.t === 'ws.close'))
    const message = 'x'.repeat(2 * 1024)
    clients.get('/api/socket/chat')!.send(message)
    const frames = await wire.until((items) =>
      items.some((frame) => frame.id === 'chat' && (frame.t === 'ws.text' || frame.t === 'ws.close')),
    )
    const reply = frames.find((frame) => frame.id === 'chat' && frame.t !== 'ws.ack')!
    expect(reply.t).toBe('ws.text')
    expect(Buffer.from(reply.payload.subarray(1)).toString()).toBe(message)
    expect(frames.filter((frame) => frame.id === 'bulk').map((frame) => frame.t)).toEqual(['ws.ack', 'ws.close'])
    wire.send({ t: 'ping', id: 'alive', payload: controlPayload({}) })
    expect(wire.out.at(-1)).toMatchObject({ id: 'alive', t: 'pong' })
  })

  it('times out a stalled file by ID and still accepts requests on the channel', async () => {
    const { wire, folder } = await fixture('mark-1', 250)
    const path = join(folder, 'stalled.bin')
    writeFileSync(path, Buffer.alloc(768 * 1024))
    wire.hold()
    open(wire, 'stalled', 'GET', '/rc/workspace-file?p=' + encodeURIComponent(path))
    await wire.until(() => wire.transport.bufferedAmount >= 512 * 1024)
    const failure = (
      await wire.until((frames) => frames.some((frame) => frame.id === 'stalled' && frame.t === 'fail'))
    ).find((frame) => frame.t === 'fail')!
    expect(JSON.parse(Buffer.from(failure.payload).toString()).code).toBe('TIMEOUT')
    wire.drain()
    open(wire, 'ok', 'GET', '/api/hello')
    await wire.until((frames) => frames.some((frame) => frame.id === 'ok' && frame.t === 'done'))
    expect(wire.out.filter((frame) => frame.id === 'stalled').at(-1)?.t).toBe('fail')
  })

  it('renews the request deadline while an upload makes progress', async () => {
    const { wire } = await fixture('mark-1', 400)
    open(wire, 'slow', 'POST', '/api/upload')
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setTimeout(resolve, 110))
      wire.send({ t: 'body', id: 'slow', payload: new Uint8Array([i]) })
    }
    wire.send({ t: 'end', id: 'slow', payload: new Uint8Array() })
    const frames = await wire.until((items) => items.some((frame) => frame.t === 'done' || frame.t === 'fail'))
    expect(frames.at(-1)?.t).toBe('done')
    expect(
      JSON.parse(Buffer.concat(frames.filter((frame) => frame.t === 'chunk').map((frame) => frame.payload)).toString())
        .size,
    ).toBe(5)
  })

  it('refuses a channel whose mark is not bound to a live device', async () => {
    const f = await fixture('mark-1')
    const stranger = new DirectBridge({ port: () => f.gateway.port, mark: () => 'forged' })
    const wire = channel()
    wire.wire(stranger.attach(wire.transport))
    open(wire, 'r4', 'GET', '/api/hello')
    const answer = (await wire.until((list) => list.some((frame) => frame.t === 'fail' || frame.t === 'result'))).find(
      (frame) => frame.t === 'result' || frame.t === 'fail',
    )!
    expect(answer.t).toBe('result')
    expect(JSON.parse(Buffer.from(answer.payload).toString()).status).toBe(403)
  })

  it('stops reading an upstream response after pause and resumes with the complete body', async () => {
    // Larger than any loopback socket buffer so a paused bridge leaves the upstream visibly blocked.
    const f = await fixture('mark-1', undefined, 32 * 1024 * 1024)
    open(f.wire, 'big', 'GET', '/api/big')
    f.wire.send({ t: 'pause', id: 'big', payload: new Uint8Array() })
    await f.wire.until((frames) => frames.some((frame) => frame.id === 'big' && frame.t === 'result'))
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(f.wire.out.filter((frame) => frame.id === 'big' && frame.t === 'chunk')).toHaveLength(0)
    expect(f.bigPushed()).toBeLessThan(f.bigData.length)
    f.wire.send({ t: 'resume', id: 'big', payload: new Uint8Array() })
    await f.wire.until((frames) => frames.some((frame) => frame.id === 'big' && frame.t === 'done'))
    const body = Buffer.concat(
      f.wire.out
        .filter((frame) => frame.id === 'big' && frame.t === 'chunk')
        .map((frame) => Buffer.from(frame.payload)),
    )
    expect(body.equals(f.bigData)).toBe(true)
  }, 20_000)

  it('delivers a result above 16 KiB and below 64 KiB, and fails oversized headers with HEADERS_TOO_LARGE', async () => {
    const upstream = createServer((req, res) => {
      res.setHeader('x-quote', '"'.repeat(req.url === '/big' ? 9_000 : 40_000))
      res.end('headers')
    })
    const port = await listenLoopback(upstream)
    const bridge = new DirectBridge({ port: () => port, mark: () => 'mark-1' })
    const wire = channel()
    const session = bridge.attach(wire.transport)
    cleanup.push(session.dispose)
    wire.wire(session)

    open(wire, 'big-headers', 'GET', '/big')
    const frames = await wire.until((list) => list.some((frame) => frame.id === 'big-headers' && frame.t === 'done'))
    const result = frames.find((frame) => frame.id === 'big-headers' && frame.t === 'result')!
    expect(result.payload.length).toBeGreaterThan(16 * 1024)
    expect(result.payload.length).toBeLessThan(64 * 1024)
    const parsed = JSON.parse(Buffer.from(result.payload).toString()) as { headers: Record<string, string> }
    expect(parsed.headers['x-quote']).toBe('"'.repeat(9_000))

    open(wire, 'huge-headers', 'GET', '/huge')
    const failed = await wire.until((list) => list.some((frame) => frame.id === 'huge-headers' && frame.t === 'fail'))
    const failure = failed.find((frame) => frame.id === 'huge-headers' && frame.t === 'fail')!
    expect(JSON.parse(Buffer.from(failure.payload).toString())).toMatchObject({ code: 'HEADERS_TOO_LARGE' })
    expect(wire.out.some((frame) => frame.id === 'huge-headers' && frame.t === 'result')).toBe(false)
    expect(bridge.snapshot().requests).toBe(2)

    open(wire, 'after', 'GET', '/big')
    await wire.until((list) => list.some((frame) => frame.id === 'after' && frame.t === 'done'))
  })

  it('compresses eligible HTTP responses when open requests gzip: true and preserves identity for legacy opens', async () => {
    const payload = 'direct-bridge-gzip-payload-'.repeat(200)
    const acceptEncodings: string[] = []
    const upstream = createServer((req, res) => {
      acceptEncodings.push(String(req.headers['accept-encoding'] ?? ''))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(payload)
    })
    const upstreamPort = await listenLoopback(upstream)
    const folder = tempDir('dsh-rc-direct-gzip-')
    const pairing = new PairingService({ file: join(folder, 'devices.json') })
    const claim = pairing.request(pairing.issue().token, 'Android')
    pairing.approve(claim.id)
    const deviceId = pairing.list()[0]!.id
    const gateway = new Gateway({
      pairing,
      upstreamOrigin: loopbackOrigin(upstreamPort),
      upstreamCookie: () => 'host-private=secret',
      manage: async () => ({}),
      index: async () => '<!doctype html><title>Host</title>',
      direct: {
        offer: async () => ({ sessionId: 'unused', sdp: '' }),
        resolve: (value) => (value === 'mark-gzip' ? deviceId : undefined),
      },
    })
    await gateway.listen('127.0.0.1')
    cleanup.push(() => gateway.close())

    const bridge = new DirectBridge({ port: () => gateway.port, mark: () => 'mark-gzip' })
    const wire = channel()
    const session = bridge.attach(wire.transport)
    cleanup.push(session.dispose)
    wire.wire(session)

    // 1. Opt-in gzip: true -> compressed chunk bytes, result { gzip: true }, no content-encoding/content-length.
    wire.send({ t: 'open', id: 'gz', payload: controlPayload({ method: 'GET', path: '/api/data', gzip: true }) })
    await wire.until((frames) => frames.some((frame) => frame.id === 'gz' && frame.t === 'done'))
    const gzResult = readControl(wire.out.find((frame) => frame.id === 'gz' && frame.t === 'result')!)
    expect(gzResult.gzip).toBe(true)
    expect((gzResult.headers as Record<string, unknown>)['content-encoding']).toBeUndefined()
    expect((gzResult.headers as Record<string, unknown>)['content-length']).toBeUndefined()
    const gzBody = Buffer.concat(
      wire.out.filter((frame) => frame.id === 'gz' && frame.t === 'chunk').map((frame) => frame.payload),
    )
    expect(gzBody.byteLength).toBeLessThan(Buffer.byteLength(payload))
    expect(gunzipSync(gzBody).toString('utf8')).toBe(payload)

    // 2. Legacy open without gzip: true -> uncompressed identity bytes.
    wire.send({ t: 'open', id: 'raw', payload: controlPayload({ method: 'GET', path: '/api/data' }) })
    await wire.until((frames) => frames.some((frame) => frame.id === 'raw' && frame.t === 'done'))
    const rawResult = readControl(wire.out.find((frame) => frame.id === 'raw' && frame.t === 'result')!)
    expect(rawResult.gzip).toBeUndefined()
    const rawBody = Buffer.concat(
      wire.out.filter((frame) => frame.id === 'raw' && frame.t === 'chunk').map((frame) => frame.payload),
    )
    expect(rawBody.toString('utf8')).toBe(payload)
    expect(acceptEncodings).toEqual(['identity', 'identity'])
  })
})

function hostChannel() {
  const sent: Uint8Array[] = []
  let onMessage: ((data: Uint8Array) => void) | undefined
  const channel = {
    label: 'rc-direct',
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    bufferedAmountLow: { subscribe: () => ({ unSubscribe: () => {} }) },
    send: (data: Uint8Array) => {
      sent.push(data)
    },
    close: () => {},
    stateChanged: { subscribe: vi.fn() },
    onMessage: {
      subscribe: (fn: (data: Uint8Array) => void) => {
        onMessage = fn
        return { unSubscribe: () => {} }
      },
    },
  }
  return { sent, channel, emit: (data: Uint8Array) => onMessage?.(data) }
}

function hostSession() {
  return {
    sessionId: 'sess-1',
    deviceId: 'dev-1',
    mark: 'mark-1',
    createdAt: Date.now(),
    peer: { close: () => {} },
    missed: 0,
    connected: false,
  }
}

describe('direct host handshake and liveness', () => {
  it('answers a mismatched hello with fail PROTOCOL_VERSION and drops the session', async () => {
    const host = new DirectHost({ port: () => 0 })
    const { sent, channel, emit } = hostChannel()
    const session = hostSession()
    try {
      ;(host as unknown as { sessions: Map<string, unknown> }).sessions.set('sess-1', session)
      ;(host as unknown as { bindChannel: (s: unknown, c: unknown) => void }).bindChannel(session, channel)
      emit(
        encodeDirectFrame({
          t: 'hello',
          id: 'hello',
          payload: controlPayload({ protocol: DIRECT_PROTOCOL + 1, sessionId: 'sess-1' }),
        }),
      )
      const fail = sent.map(decodeDirectFrame).find((frame) => frame.t === 'fail' && frame.id === 'hello')
      expect(fail).toBeDefined()
      expect(readControl(fail!)).toMatchObject({ code: 'PROTOCOL_VERSION' })
      expect(host.state()).toHaveLength(0)
    } finally {
      await host.close()
    }
  })

  it('shares foreground keepalives, samples host RTT again and restores the cadence on silence', async () => {
    vi.useFakeTimers()
    const host = new DirectHost({ port: () => 0 })
    const { sent, channel, emit } = hostChannel()
    const session = hostSession()
    const replies = (type: string) => sent.map(decodeDirectFrame).filter((frame) => frame.t === type)
    try {
      ;(host as unknown as { sessions: Map<string, unknown> }).sessions.set('sess-1', session)
      ;(host as unknown as { bindChannel: (s: unknown, c: unknown) => void }).bindChannel(session, channel)
      emit(
        encodeDirectFrame({
          t: 'hello',
          id: 'hello',
          payload: controlPayload({ protocol: DIRECT_PROTOCOL, sessionId: 'sess-1' }),
        }),
      )
      emit(encodeDirectFrame({ t: 'pong', id: 'ka', payload: replies('ping')[0]!.payload }))
      for (let i = 0; i < 4; i++) {
        emit(encodeDirectFrame({ t: 'ping', id: 'phone', payload: new Uint8Array() }))
        vi.advanceTimersByTime(5_000)
      }
      expect(replies('pong')).toHaveLength(4)
      expect(replies('ping')).toHaveLength(2)
      emit(encodeDirectFrame({ t: 'pong', id: 'ka', payload: replies('ping')[1]!.payload }))
      vi.advanceTimersByTime(10_000)
      expect(replies('ping')).toHaveLength(3)
      vi.advanceTimersByTime(20_000)
      expect(host.state()).toHaveLength(0)
    } finally {
      await host.close()
      vi.useRealTimers()
    }
  })

  it('clears missed keepalives on any inbound frame', async () => {
    vi.useFakeTimers()
    const host = new DirectHost({ port: () => 0, keepAliveMs: 10_000 })
    const { channel, emit } = hostChannel()
    const session = hostSession()
    try {
      ;(host as unknown as { sessions: Map<string, unknown> }).sessions.set('sess-1', session)
      ;(host as unknown as { bindChannel: (s: unknown, c: unknown) => void }).bindChannel(session, channel)
      emit(
        encodeDirectFrame({
          t: 'hello',
          id: 'hello',
          payload: controlPayload({ protocol: DIRECT_PROTOCOL, sessionId: 'sess-1' }),
        }),
      )
      expect(host.state()[0]?.connected).toBe(true)
      vi.advanceTimersByTime(10_000)
      emit(encodeDirectFrame({ t: 'ping', id: 'ka', payload: new Uint8Array() }))
      vi.advanceTimersByTime(10_000)
      vi.advanceTimersByTime(10_000)
      expect(host.state()).toHaveLength(1)
      vi.advanceTimersByTime(10_000)
      expect(host.state()).toHaveLength(0)
    } finally {
      await host.close()
      vi.useRealTimers()
    }
  })

  it('resolves DirectHost.offer() immediately via iceGatheringStateChange without 100ms polling', async () => {
    const host = new DirectHost({ port: () => 0 })
    const unsubscribe = vi.fn()
    class EventPeer {
      iceGatheringState = 'gathering'
      connectionState = 'new'
      localDescription: { sdp: string } | null = null
      onDataChannel = { subscribe: () => {} }
      connectionStateChange = { subscribe: () => {} }
      private listeners = new Set<(state: string) => void>()
      iceGatheringStateChange = {
        subscribe: (fn: (state: string) => void) => {
          this.listeners.add(fn)
          return {
            unSubscribe: () => {
              this.listeners.delete(fn)
              unsubscribe()
            },
          }
        },
      }
      async setRemoteDescription() {}
      async createAnswer() {
        return { type: 'answer' as const, sdp: 'v=0\r\n' }
      }
      async setLocalDescription(desc: { sdp: string }) {
        this.localDescription = desc
        setTimeout(() => {
          this.iceGatheringState = 'complete'
          for (const fn of this.listeners) fn('complete')
        }, 5)
      }
      async close() {}
    }
    ;(host as unknown as { load: () => Promise<unknown> }).load = async () => ({ RTCPeerConnection: EventPeer })
    try {
      const started = performance.now()
      const answer = await host.offer('dev-fast', 'v=0\r\noffer\r\n')
      const elapsed = performance.now() - started
      expect(answer.sdp).toBe('v=0\r\n')
      expect(elapsed).toBeLessThan(50)
      expect(unsubscribe).toHaveBeenCalledOnce()
    } finally {
      await host.close()
    }
  })
})
