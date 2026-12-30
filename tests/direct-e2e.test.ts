import { tempDir, listenLoopback } from './fixtures/resources.js'
import { createRoutedFetch } from '../src/boot/direct-transport.js'
import { installScopedCookie } from './fixtures/cookie-bridge.js'
import { loopbackOrigin } from '../src/upstream-http.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { installConnection, type ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer, request as httpRequest, type RequestListener } from 'node:http'
import { Readable, pipeline } from 'node:stream'
import { json } from 'node:stream/consumers'
import { join } from 'node:path'
import { RTCPeerConnection } from 'werift'
import { WebSocketServer } from 'ws'
import { Gateway } from '../src/gateway.js'
import { PairingService } from '../src/pairing.js'
import { bootScript } from '../src/boot.js'
import { DirectHost } from '../src/direct/peer.js'
import { remoteDirect } from '../src/boot-direct.js'

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})

/** The phone end of the loop: the shipping boot client, over a real WebRTC channel. */
async function scene(keepAliveMs?: number, fileHandler?: RequestListener, publicLatencyMs = 0) {
  const folder = tempDir('dsh-rc-e2e-')
  const seen: string[] = []
  const upstream = createServer((req, res) => {
    seen.push(req.url ?? '')
    if (fileHandler) return fileHandler(req, res)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ path: req.url }))
  })
  const webSockets = new WebSocketServer({ noServer: true })
  upstream.on('upgrade', (req, socket, head) => {
    if (req.url !== '/api/socket' && req.url !== '/api/remote.mux') {
      socket.destroy()
      return
    }
    webSockets.handleUpgrade(req, socket, head, (client) => {
      client.on('message', (data, binary) => client.send(data, { binary }))
    })
  })
  const upstreamPort = await listenLoopback(upstream)
  cleanup.push(() => webSockets.close())
  const pairing = new PairingService({ file: join(folder, 'devices.json') })
  const claim = pairing.request(pairing.issue().token, 'Pixel')
  pairing.approve(claim.id)
  const credential = pairing.claim(claim.id, claim.key).credential!
  const reportedLatencies: Array<{ deviceId: string; ms: number }> = []
  const host = new DirectHost({
    port: () => gateway.port,
    onLatency: (deviceId, ms) => {
      reportedLatencies.push({ deviceId, ms })
      gateway.recordLatency(deviceId, ms, 'direct')
    },
    ...(keepAliveMs === undefined ? {} : { keepAliveMs }),
  })
  cleanup.push(() => host.close())
  let gateway: Gateway
  gateway = new Gateway({
    pairing,
    upstreamOrigin: loopbackOrigin(upstreamPort),
    upstreamCookie: () => 'host-private=secret',
    manage: async () => ({}),
    index: async () => '<!doctype html><title>Host</title>',
    boot: () => bootScript(),
    direct: {
      offer: (deviceId, sdp) => host.offer(deviceId, sdp),
      resolve: (mark) => host.mark(mark),
      closeDevice: (id) => host.closeDevice(id),
      preference: () => 'lan',
    },
  })
  await gateway.listen('127.0.0.1')
  cleanup.push(() => gateway.close())
  const origin = 'http://127.0.0.1:' + gateway.port
  // Browsers honour iceServers: []; werift must also disable its built-in public STUN fallback.
  vi.stubGlobal(
    'RTCPeerConnection',
    class extends RTCPeerConnection {
      constructor() {
        super({ iceServers: [], iceUseDefaultStunServer: false })
      }
    },
  )
  cleanup.push(() => vi.unstubAllGlobals())
  const network = { physical: 'wifi', vpn: false, entry: 'public' as const }
  let activeCredential = credential
  const link = remoteDirect({
    network: () => network,
    signalPath: '/rc/direct/signal',
    fetch: async (path, init) => {
      if (publicLatencyMs && init?.method === 'GET')
        await new Promise((resolve) => setTimeout(resolve, publicLatencyMs))
      return new Promise<Response>((resolve, reject) => {
        const payload = String(init?.body ?? '')
        const request = httpRequest(
          {
            host: '127.0.0.1',
            port: gateway.port,
            method: init?.method ?? 'POST',
            path: new URL(path instanceof Request ? path.url : path, origin).pathname,
            headers: {
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(payload),
              cookie: 'dsh_rc=' + activeCredential,
              origin,
              host: '127.0.0.1:' + gateway.port,
            },
          },
          (response) => {
            let text = ''
            response.setEncoding('utf8')
            response.on('data', (chunk) => {
              text += chunk
            })
            response.on('end', () =>
              resolve(
                new Response(response.statusCode === 204 ? null : text, {
                  status: response.statusCode,
                  headers: { 'content-type': 'application/json' },
                }),
              ),
            )
          },
        )
        request.on('error', reject)
        request.end(payload)
      })
    },
    setTimeout: ((fn: () => void, ms: number) => setTimeout(fn, ms)) as never,
    clearTimeout: ((handle: never) => clearTimeout(handle)) as never,
    setInterval: ((fn: () => void, ms: number) => setInterval(fn, ms)) as never,
    clearInterval: ((handle: never) => clearInterval(handle)) as never,
    baseUrl: () => origin + '/',
    preference: () => 'lan',
  })
  cleanup.push(() => link.stop())
  const upstreamFetch = vi.fn<typeof fetch>((input, init) =>
    fetch(new URL(String(input), origin), { ...init, headers: { cookie: 'dsh_rc=' + credential, origin } }),
  )
  return {
    link,
    host,
    gateway,
    seen,
    issueLan: () => pairing.issueLanCredential(credential.split('.')[0]!)!,
    reportedLatencies,
    network,
    useCookie: (value: string) => {
      activeCredential = value
    },
    upstreamFetch,
    routedFetch: createRoutedFetch(link, upstreamFetch, new URL(origin)),
  }
}

const until = async (predicate: () => boolean, timeoutMs = 20_000): Promise<void> => {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('等待直连线路超时。')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

describe('direct line end to end', () => {
  it('uses a securely handed-off gateway session across Wi-Fi, cellular and Wi-Fi with one write per route', async () => {
    // Give the public probe a distinct RTT. Exercise normal automatic failback including the recovery debounce.
    const s = await scene(undefined, undefined, 250)
    // The simulated WebExtension cookie jar represents two HTTPS origins in front of the same local gateway.
    const handoff = await installScopedCookie('https://lan.example', s.issueLan())
    expect(handoff.ok).toBe(true)
    const [cookie] = handoff.set.mock.calls[0]!
    expect(cookie.name).toBe('dsh_rc_https_443')
    expect(cookie.url).toBe('https://lan.example/')
    s.useCookie(cookie.value)
    await s.link.start()
    await until(() => s.link.ready)
    await until(() => s.link.line === 'direct')
    const previous = s.link.state().session
    expect((await s.routedFetch('/api/home', { method: 'POST' })).status).toBe(200)
    s.network.physical = 'cellular'
    s.link.checkLines(true)
    expect(s.link.line).toBe('upstream')
    expect(s.link.ready).toBe(false)
    expect((await s.routedFetch('/api/away', { method: 'POST' })).status).toBe(200)
    s.network.physical = 'wifi'
    s.link.checkLines(true)
    await until(() => s.link.ready)
    expect(s.link.state().session).not.toBe(previous)
    await until(() => s.link.line === 'direct')
    expect((await s.routedFetch('/api/back', { method: 'POST' })).status).toBe(200)
    expect(s.upstreamFetch.mock.calls.map(([path]) => path)).toEqual(['/api/away'])
    expect(s.seen).toEqual(['/api/home', '/api/away', '/api/back'])
  }, 40000)

  it('carries a real Host request over the channel the phone opened', async () => {
    const s = await scene()
    await s.link.start()
    await until(() => s.link.ready)
    expect(s.host.state().filter((channel) => channel.connected)).toHaveLength(1)
    const response = await s.link.fetch('/api/hello', { headers: { accept: 'application/json' } })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ path: '/api/hello' })
    // The request reached the Host through the loopback bridge, counted on the direct line.
    expect(s.seen).toContain('/api/hello')
    expect(s.host.state()[0]!.stats.requests).toBe(1)
  }, 40_000)

  it('delivers a multi-frame attachment to the installed DSH RPC decoder', async () => {
    const bytes = new Uint8Array(32_767).map((_, i) => i % 251)
    const s = await scene(undefined, async (req, res) => {
      const { rpcId } = (await json(req)) as { rpcId: string }
      const form = new FormData()
      form.set(
        'metadata',
        JSON.stringify({
          type: 'server-response',
          rpcId,
          result: { ok: true, value: null },
          attachments: [{ codec: 'bytes', part: 'file', path: [] }],
        }),
      )
      form.set('file', new Blob([bytes]))
      const response = new Response(form)
      res.writeHead(200, Object.fromEntries(response.headers))
      res.end(new Uint8Array(await response.arrayBuffer()))
    })
    await s.link.start()
    await until(() => s.link.ready)
    const ctx = new Context()
    installConnection(ctx, { transport: { fetch: s.link.fetch } })
    // Host and browser packages declare the same Cordis service name in this test project.
    const client = ctx.connection as unknown as ConnectionHandle
    const result = await client.rpc.call('/api', 'files/readBytes', {})
    if (!result.ok) throw new Error(result.error.message)
    // DSH 0.4.0 returns bytes, 0.4.1 keeps the multipart Blob.
    const data = result.value
    expect(data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data).toEqual(bytes)
  }, 40_000)

  it('carries standards-compliant WebSocket messages and browser events over the channel', async () => {
    const s = await scene()
    await s.link.start()
    await until(() => s.link.ready)
    const socket = s.link.socket('ws://127.0.0.1:' + s.gateway.port + '/api/socket', ['echo.v1'])
    const signal = AbortSignal.timeout(5000)
    await once(socket, 'open', { signal })
    expect(socket.protocol).toBe('echo.v1')
    for (const value of ['', new Uint8Array(), 'x'.repeat(16_382) + '中🙂', new Uint8Array(32_767).fill(211)]) {
      const reply = once(socket, 'message', { signal })
      socket.send(value)
      const [event] = await reply
      expect(event.data).toEqual(typeof value === 'string' ? value : value.buffer)
    }
    socket.binaryType = 'blob'
    for (const size of [3, 32_767]) {
      const binary = new Uint8Array(size).fill(211)
      const reply = once(socket, 'message', { signal })
      socket.send(new Blob([binary]))
      const [event] = await reply
      expect(event.data).toBeInstanceOf(Blob)
      expect(await event.data.arrayBuffer()).toEqual(binary.buffer)
    }
    socket.close()
    expect(s.host.state()[0]!.stats.sockets).toBe(1)
  }, 40_000)

  it('keeps the same chat socket and RTC session through 20 MiB uploads, downloads and cancellations', async () => {
    const file = Buffer.allocUnsafe(20 * 1024 * 1024)
    for (let i = 0; i < file.length; i += 4) file.writeUInt32LE(i, i)
    const expected = createHash('sha256').update(file).digest('hex')
    const uploadTail = Promise.withResolvers<void>(),
      downloadTail = Promise.withResolvers<void>()
    const chunkSize = 64 * 1024
    async function* chunks(tail: Promise<void>) {
      yield file.subarray(0, chunkSize)
      await tail
      for (let i = chunkSize; i < file.length; i += chunkSize) yield file.subarray(i, i + chunkSize)
    }
    let uploaded = 0,
      cancelUploadStarted = false,
      uploadAborted = false,
      downloadAborted = false
    const s = await scene(undefined, (req, res) => {
      if (req.url === '/file' && req.method === 'POST') {
        const hash = createHash('sha256')
        req.on('data', (part: Buffer) => {
          uploaded += part.length
          hash.update(part)
        })
        req.on('end', () => res.end(hash.digest('hex')))
      } else if (req.url === '/file') {
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': file.length })
        pipeline(Readable.from(chunks(downloadTail.promise), { objectMode: false }), res, (error) => {
          if (error) res.destroy(error)
        })
      } else if (req.url === '/cancel-upload') {
        req.on('data', () => {
          cancelUploadStarted = true
        })
        req.on('aborted', () => {
          uploadAborted = true
        })
      } else if (req.url === '/cancel-download') {
        res.once('close', () => {
          downloadAborted = !res.writableEnded
        })
        res.writeHead(200, { 'content-type': 'application/octet-stream' })
        res.write(file.subarray(0, chunkSize))
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    cleanup.push(() => {
      uploadTail.resolve()
      downloadTail.resolve()
    })
    await s.link.start()
    await until(() => s.link.ready)
    const sessionId = s.link.state().session
    expect(sessionId).toBeTruthy()
    const socket = s.link.socket('ws://127.0.0.1:' + s.gateway.port + '/api/socket')
    await until(() => socket.readyState === 1)
    const echo = async (text: string) => {
      const reply = once(socket, 'message', { signal: AbortSignal.timeout(10_000) })
      socket.send(text)
      expect((await reply)[0].data).toBe(text)
      expect(
        s.host
          .state()
          .filter((peer) => peer.connected)
          .map((peer) => peer.sessionId),
      ).toEqual([sessionId])
      expect(s.link.state().session).toBe(sessionId)
    }

    // The receiver must observe the first bytes before the sender releases the rest.
    const body = Readable.toWeb(
      Readable.from(chunks(uploadTail.promise), { objectMode: false }),
    ) as ReadableStream<Uint8Array>
    const init = { method: 'POST', body, duplex: 'half' }
    const [upload] = await Promise.all([
      s.link.fetch('/file', init),
      (async () => {
        try {
          await until(() => uploaded > 0)
          expect(uploaded).toBeLessThan(file.length)
          await echo('during upload')
        } finally {
          uploadTail.resolve()
        }
      })(),
    ])
    expect(upload.status).toBe(200)
    expect(await upload.text()).toBe(expected)
    expect(uploaded).toBe(file.length)

    const download = await s.link.fetch('/file')
    expect(download.status).toBe(200)
    const reader = download.body!.getReader(),
      hash = createHash('sha256')
    const first = await reader.read()
    expect(first.value?.length).toBeGreaterThan(0)
    hash.update(first.value!)
    await echo('during download')
    downloadTail.resolve()
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      hash.update(part.value)
    }
    expect(hash.digest('hex')).toBe(expected)

    const abort = new AbortController()
    let sourceCancelled = false
    const partial = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(file.subarray(0, chunkSize))
      },
      cancel() {
        sourceCancelled = true
      },
    })
    const cancelInit = { method: 'POST', body: partial, duplex: 'half', signal: abort.signal }
    const cancelled = expect(s.link.fetch('/cancel-upload', cancelInit)).rejects.toMatchObject({ name: 'AbortError' })
    await until(() => cancelUploadStarted)
    abort.abort()
    await cancelled
    await until(() => uploadAborted && sourceCancelled)
    await echo('after upload cancellation')

    const unfinished = (await s.link.fetch('/cancel-download')).body!.getReader()
    expect((await unfinished.read()).value?.length).toBeGreaterThan(0)
    await unfinished.cancel()
    await until(() => downloadAborted)
    await echo('after download cancellation')
    socket.close()
  }, 180_000)

  it('resets the Host keepalive only after receiving its matching pong', async () => {
    const s = await scene(80)
    await s.link.start()
    await until(() => s.link.ready)
    const initial = s.host.state().find((item) => item.connected)?.sessionId
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(s.host.state().find((item) => item.connected)?.sessionId).toBe(initial)
  }, 40_000)

  it('refuses a direct channel for a device that was just revoked', async () => {
    const s = await scene()
    await s.link.start()
    await until(() => s.link.ready)
    s.gateway.revoke(s.host.state()[0]!.deviceId)
    await until(() => s.host.state().length === 0, 5_000)
    expect(s.host.state()).toHaveLength(0)
  }, 40_000)

  it('reports real WebRTC DataChannel ping/pong RTT to Gateway without loopback WS pollution', async () => {
    const s = await scene(80)
    await s.link.start()
    await until(() => s.link.ready)
    const deviceId = s.host.state()[0]!.deviceId
    const socket = s.link.socket('ws://127.0.0.1:' + s.gateway.port + '/api/remote.mux')
    await until(() => socket.readyState === 1)
    await until(() => s.reportedLatencies.length > 0 && s.gateway.latency(deviceId) !== undefined, 5_000)
    expect(s.gateway.route(deviceId)).toBe('direct')
    expect(s.reportedLatencies.every((entry) => entry.deviceId === deviceId && entry.ms >= 1)).toBe(true)
    expect(s.gateway.latency(deviceId)).toBeGreaterThanOrEqual(1)
    socket.close()
  }, 40_000)
})
