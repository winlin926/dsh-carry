import { request as httpRequest } from 'node:http'
import type { ClientRequest, IncomingMessage, ServerResponse } from 'node:http'
import { pipeline, type Duplex } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { constants, createGzip } from 'node:zlib'
import type { WebSocket, WebSocketServer } from 'ws'
import type { GatewayOptions } from '../gateway.js'
import { gzipFor, json } from '../http.js'
import { upstreamRequestHeaders } from '../upstream-http.js'
import type { GatewayAuth } from './auth.js'

/** `WebSocket.OPEN`, without needing the class at hand. */
const OPEN = 1
const HEARTBEAT_INTERVAL_MS = 30_000
const MAX_MISSED_PONGS = 3

/** `ws` throws on a close code it may not send, and a Host close frame can carry 1005/1006. */
export function closeCode(code: number): number {
  return (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) ||
    (code >= 3000 && code <= 4999)
    ? code
    : 1011
}

export class GatewayProxy {
  constructor(
    private readonly options: Pick<GatewayOptions, 'upstreamPort' | 'upstreamCookie' | 'websocketCompression'>,
    private readonly auth: GatewayAuth,
    private readonly track: (deviceId: string, cancel: () => void) => () => void,
    private readonly onLatency?: (deviceId: string, ms: number) => void,
  ) {}

  /** Compression is on unless the user turns it off; both legs read it once per connection. */
  get deflate(): boolean {
    return this.options.websocketCompression !== false
  }

  /** The loopback headers for one remote request; shared with the service-node tunnel. */
  private upstreamHeaders(req: IncomingMessage): Record<string, string | string[]> {
    return upstreamRequestHeaders(req, {
      upstreamPort: this.options.upstreamPort,
      cookie: this.options.upstreamCookie(),
    })
  }
  http(req: IncomingMessage, res: ServerResponse, deviceId: string): void {
    let upstream: ClientRequest
    upstream = httpRequest(
      {
        hostname: '127.0.0.1',
        port: this.options.upstreamPort,
        path: req.url,
        method: req.method,
        headers: this.upstreamHeaders(req),
      },
      (incoming) => {
        const headers = { ...incoming.headers }
        delete headers['set-cookie']
        delete headers['connection']
        delete headers['transfer-encoding']
        if (headers.location) {
          try {
            const target = new URL(headers.location, `http://127.0.0.1:${this.options.upstreamPort}`)
            if (target.host === `127.0.0.1:${this.options.upstreamPort}`)
              headers.location = target.pathname + target.search
          } catch {
            delete headers.location
          }
        }
        const status = incoming.statusCode ?? 502
        // The Host now answers with ETag and 304, and a 304 must arrive without a body: it tells the
        // phone to reuse the copy it already has, which was this plugin's gzip variant.
        // A 304 carries no representation type, so it is always treated as the variant this gateway
        // would have compressed: the copy the phone kept is that gzip body.
        const compressible =
          !headers['content-encoding'] &&
          req.headers.range === undefined &&
          (status === 304 || gzipFor(req, String(headers['content-type'] ?? '')))
        if (compressible && (status === 304 || req.method === 'HEAD')) headers.vary = 'accept-encoding'
        if (
          compressible &&
          status !== 204 &&
          status !== 304 &&
          req.method !== 'HEAD' &&
          headers['content-length'] !== '0'
        ) {
          delete headers['content-length']
          res.writeHead(status, { ...headers, 'content-encoding': 'gzip', vary: 'accept-encoding' })
          // Flushed as it goes, so a response the Host writes in pieces still arrives in pieces.
          const gzip = createGzip({ flush: constants.Z_SYNC_FLUSH })
          pipeline(incoming, gzip, res, () => {})
          return
        }
        res.writeHead(status, headers)
        pipeline(incoming, res, () => {})
      },
    )
    const untrack = this.track(deviceId, () => upstream.destroy())
    upstream.once('close', untrack)
    upstream.on('error', () => {
      if (!res.headersSent) json(res, 502, { error: 'DSH 宿主连接失败。' })
      else res.destroy()
    })
    // The idle timer only covers the wait for response headers: a Host that streams a long
    // answer quietly for over two minutes is working, not stuck.
    upstream.setTimeout(120_000, () => upstream.destroy())
    upstream.once('response', () => upstream.setTimeout(0))
    req.once('aborted', () => upstream.destroy())
    res.once('close', () => upstream.destroy())
    req.pipe(upstream)
  }
  websocket(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    url: URL,
    deviceId: string,
    transport: { ws: typeof import('ws'); wss: WebSocketServer },
    onOpen: (ws: WebSocket) => void,
  ): void {
    // Only registered Host WS routes are reachable; no port or destination supplied by clients.
    const headers = this.upstreamHeaders(req)
    delete headers['sec-websocket-protocol']
    const protocols = req.headers['sec-websocket-protocol']?.split(',').map((p) => p.trim()) ?? []
    const upstream = new transport.ws.WebSocket(
      `ws://127.0.0.1:${this.options.upstreamPort}${url.pathname}${url.search}`,
      protocols,
      { headers, maxPayload: 32 * 1024 * 1024, perMessageDeflate: this.deflate },
    )
    const release = this.track(deviceId, () => {
      upstream.terminate()
      socket.destroy()
    })
    socket.once('close', () => {
      upstream.terminate()
      release()
    })
    upstream.on('error', () => socket.destroy())
    upstream.once('open', () => {
      if (socket.destroyed) {
        upstream.terminate()
        return
      }
      transport.wss.handleUpgrade(req, socket, head, (ws) => {
        onOpen(ws)
        const isLoopbackBridge = Boolean(this.auth.directDevice(req) || this.auth.relayDevice(req))
        let missedPongs = 0
        let pingSentAt: number | undefined
        ws.on('pong', () => {
          missedPongs = 0
          if (!isLoopbackBridge && pingSentAt !== undefined) {
            const rtt = Math.max(1, Math.round(Date.now() - pingSentAt))
            pingSentAt = undefined
            this.onLatency?.(deviceId, rtt)
          }
        })
        if (ws.readyState === OPEN) {
          if (!isLoopbackBridge) pingSentAt = Date.now()
          ws.ping()
        }
        const heartbeat = setInterval(() => {
          let authorized = false
          try {
            authorized = Boolean(this.auth.authenticate(req))
          } catch {
            authorized = false
          }
          if (!authorized || missedPongs >= MAX_MISSED_PONGS) {
            ws.terminate()
            upstream.terminate()
            return
          }
          missedPongs++
          if (!isLoopbackBridge) pingSentAt = Date.now()
          ws.ping()
        }, HEARTBEAT_INTERVAL_MS)
        heartbeat.unref()
        const send = (destination: WebSocket, data: Buffer, binary: boolean) => {
          if (destination.readyState !== OPEN || destination.bufferedAmount > 8 * 1024 * 1024) {
            ws.terminate()
            upstream.terminate()
            return
          }
          destination.send(data, { binary })
        }
        ws.on('message', (data, binary) => send(upstream, data as Buffer, binary))
        upstream.on('message', (data, binary) => send(ws, data as Buffer, binary))
        ws.on('error', () => upstream.terminate())
        ws.once('close', () => {
          clearInterval(heartbeat)
          upstream.terminate()
          release()
        })
        // A close frame the Host sent with no code arrives as 1005, which `ws` refuses to send:
        // the throw happens inside an EventEmitter callback, where nothing can catch it for us.
        upstream.once('close', (code, reason) => {
          if (ws.readyState !== OPEN) return
          try {
            ws.close(closeCode(code), reason)
          } catch {
            ws.terminate()
          }
        })
      })
    })
  }
  sse(req: IncomingMessage, ws: WebSocket, path: string, lastId: string, deviceId: string): void {
    const headers = this.upstreamHeaders(req)
    headers.accept = 'text/event-stream'
    if (lastId && lastId.length < 4096 && !/[\r\n]/.test(lastId)) headers['last-event-id'] = lastId
    const decoder = new StringDecoder('utf8')
    const upstream = httpRequest(
      { hostname: '127.0.0.1', port: this.options.upstreamPort, path, headers },
      (response) => {
        if (response.statusCode !== 200 || !response.headers['content-type']?.includes('text/event-stream')) {
          ws.send(JSON.stringify({ type: 'error' }))
          response.destroy()
          ws.close()
          return
        }
        ws.send(JSON.stringify({ type: 'ready' }))
        response.on('data', (chunk) => {
          if (ws.readyState !== OPEN || ws.bufferedAmount > 1024 * 1024) {
            upstream.destroy()
            ws.terminate()
            return
          }
          ws.send(JSON.stringify({ type: 'chunk', data: decoder.write(chunk) }))
        })
        response.once('end', () => {
          const tail = decoder.end()
          if (tail && ws.readyState === OPEN) ws.send(JSON.stringify({ type: 'chunk', data: tail }))
          ws.close()
        })
        response.once('error', () => ws.terminate())
        ws.once('close', () => response.destroy())
      },
    )
    const release = this.track(deviceId, () => {
      upstream.destroy()
      ws.terminate()
    })
    const isLoopbackBridge = Boolean(this.auth.directDevice(req) || this.auth.relayDevice(req))
    let missedPongs = 0
    let pingSentAt: number | undefined
    ws.on('pong', () => {
      missedPongs = 0
      if (!isLoopbackBridge && pingSentAt !== undefined) {
        const rtt = Math.max(1, Math.round(Date.now() - pingSentAt))
        pingSentAt = undefined
        this.onLatency?.(deviceId, rtt)
      }
    })
    if (ws.readyState === OPEN) {
      if (!isLoopbackBridge) pingSentAt = Date.now()
      ws.ping()
    }
    const ping = setInterval(() => {
      let authorized = false
      try {
        authorized = Boolean(this.auth.authenticate(req))
      } catch {
        authorized = false
      }
      if (!authorized || missedPongs >= MAX_MISSED_PONGS) {
        upstream.destroy()
        ws.terminate()
        return
      }
      if (ws.readyState === OPEN) {
        missedPongs++
        if (!isLoopbackBridge) pingSentAt = Date.now()
        ws.ping()
      }
    }, HEARTBEAT_INTERVAL_MS)
    ping.unref()
    ws.once('close', () => {
      clearInterval(ping)
      upstream.destroy()
      release()
    })
    ws.on('error', () => upstream.destroy())
    upstream.on('error', () => ws.close(1011, 'Host unavailable'))
    upstream.end()
  }
}
