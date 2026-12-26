import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline, type Duplex } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { constants, createGzip } from 'node:zlib'
import type { WebSocket, WebSocketServer } from 'ws'
import type { GatewayOptions } from '../gateway.js'
import { gzipFor, json } from '../http.js'
import { rewriteLocation, upstreamRequest, upstreamRequestHeaders, upstreamWebSocket } from '../upstream-http.js'
import type { GatewayAuth } from './auth.js'

/** `WebSocket.OPEN`, without needing the class at hand. */
const OPEN = 1
const HEARTBEAT_INTERVAL_MS = 30_000
const MAX_MISSED_PONGS = 3
/** Bound the upstream WebSocket handshake so a stalled Host cannot pin both sockets forever. */
const WEBSOCKET_HANDSHAKE_TIMEOUT_MS = 12_000
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'
const HASHED_ASSET_PATH = /^\/assets\/.+[-.][A-Za-z0-9_-]{6,}\.(?:js|mjs|css|woff2?|svg|png|webp)$/i
const PACKAGE_HASHED_ASSET_PATH =
  /^\/plugins\/(?:@[^/]+\/[^/]+|[^@/][^/]*)\/assets\/.+-[A-Fa-f0-9]{12}\.(?:js|mjs|css|woff2?|svg|png|webp|ico|jpg|jpeg|gif)$/i
const STATIC_ASSET_EXT = /\.(?:js|mjs|css|woff2?|svg|png|webp)$/i
const ASSET_REV = /^[\w-]{1,64}$/
const NO_STORE_DIRECTIVE = /(?:^|,)\s*no-store\s*(?:,|$)/i
const S_MAXAGE_DIRECTIVE = /(?:^|,)\s*s-maxage\s*=\s*[^,\s]+(?=\s*(?:,|$))/gi
const MAX_CACHE_ENTRY_BYTES = 4 * 1024 * 1024
const MAX_CACHE_TOTAL_BYTES = 16 * 1024 * 1024
const COMPRESSIBLE_MIME = /^(text\/|application\/(javascript|json|manifest\+json|xml)|image\/svg)/

function privatizeCacheControl(value: string | string[]): string {
  const joined = Array.isArray(value) ? value.join(', ') : value
  const directives = joined
    .replace(S_MAXAGE_DIRECTIVE, '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (part.toLowerCase() === 'public' ? 'private' : part))
  if (!directives.some((part) => /^(?:private|no-store|no-cache)$/i.test(part))) {
    directives.unshift('private')
  }
  return directives.join(', ')
}

interface CacheEntry {
  body: Buffer
  headers: Record<string, string | string[]>
  headers304: Record<string, string | string[]>
  etag?: string
  hasVary: boolean
}

function isCompressibleMime(type: string): boolean {
  return Boolean(type) && !type.includes('event-stream') && COMPRESSIBLE_MIME.test(type)
}

/** Versioned static assets can bypass revalidation even over plain HTTP on the LAN. */
export function immutableAssetCacheControl(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined
  let url: URL
  try {
    url = new URL(rawUrl, 'http://gateway.invalid')
  } catch {
    return undefined
  }
  if (HASHED_ASSET_PATH.test(url.pathname) || PACKAGE_HASHED_ASSET_PATH.test(url.pathname))
    return IMMUTABLE_CACHE_CONTROL
  const rev = url.searchParams.get('rev')
  if (rev !== null && ASSET_REV.test(rev)) {
    if (url.pathname === '/plugins/' && url.search.startsWith('??')) return IMMUTABLE_CACHE_CONTROL
    if (STATIC_ASSET_EXT.test(url.pathname) && !/^\/(?:api|rc|v1|\.well-known)(?:\/|$)/i.test(url.pathname)) {
      return IMMUTABLE_CACHE_CONTROL
    }
  }
  return undefined
}

/** `ws` throws on a close code it may not send, and a Host close frame can carry 1005/1006. */
export function closeCode(code: number): number {
  return (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) ||
    (code >= 3000 && code <= 4999)
    ? code
    : 1011
}

export class GatewayProxy {
  /** The protocol the Host selected for one in-flight upgrade, consumed by the shared WebSocketServer. */
  private readonly negotiated = new WeakMap<IncomingMessage, string>()
  private readonly cache = new Map<string, CacheEntry>()
  private totalCacheBytes = 0

  constructor(
    private readonly options: Pick<GatewayOptions, 'upstreamOrigin' | 'upstreamCookie' | 'websocketCompression'>,
    private readonly auth: GatewayAuth,
    private readonly track: (deviceId: string, cancel: () => void) => () => void,
    private readonly onLatency?: (deviceId: string, ms: number) => void,
  ) {}

  clearCache(): void {
    this.cache.clear()
    this.totalCacheBytes = 0
  }

  private lookupCache(url: string, clientWantsGzip: boolean): { key: string; entry: CacheEntry } | undefined {
    const primaryKey = `${url}\u0000${clientWantsGzip ? 'gzip' : 'identity'}`
    const primary = this.cache.get(primaryKey)
    if (primary) return { key: primaryKey, entry: primary }
    const rawKey = `${url}\u0000raw`
    const raw = this.cache.get(rawKey)
    if (raw) return { key: rawKey, entry: raw }
    return undefined
  }

  private putCache(key: string, body: Buffer, headers: Record<string, string | string[]>, hasVary: boolean): void {
    if (body.byteLength > MAX_CACHE_ENTRY_BYTES) return
    const existing = this.cache.get(key)
    if (existing) {
      this.totalCacheBytes -= existing.body.byteLength
      this.cache.delete(key)
    }
    while (this.totalCacheBytes + body.byteLength > MAX_CACHE_TOTAL_BYTES) {
      const oldestKey = this.cache.keys().next().value
      if (oldestKey === undefined) break
      const oldest = this.cache.get(oldestKey)
      this.cache.delete(oldestKey)
      if (oldest) this.totalCacheBytes -= oldest.body.byteLength
    }
    const headers304: Record<string, string | string[]> = { ...headers }
    delete headers304['content-encoding']
    delete headers304['content-length']
    delete headers304.vary
    delete headers304.etag
    delete headers304['cache-control']
    const etag = typeof headers.etag === 'string' ? headers.etag : undefined
    this.cache.set(key, {
      body,
      headers: { ...headers },
      headers304,
      ...(etag !== undefined ? { etag } : {}),
      hasVary,
    })
    this.totalCacheBytes += body.byteLength
  }

  /** Compression is on unless the user turns it off; both legs read it once per connection. */
  get deflate(): boolean {
    return this.options.websocketCompression !== false
  }

  /** Echo only the protocol the upstream actually selected, never a client-only offer. */
  protocolFor(req: IncomingMessage, offered: Set<string>): string | false {
    const selected = this.negotiated.get(req)
    return selected && offered.has(selected) ? selected : false
  }

  /** The loopback headers for one remote request; shared with the service-node tunnel. */
  private upstreamHeaders(req: IncomingMessage): Record<string, string | string[]> {
    return upstreamRequestHeaders(req, {
      upstreamOrigin: this.options.upstreamOrigin,
      cookie: this.options.upstreamCookie(),
    })
  }
  http(req: IncomingMessage, res: ServerResponse, deviceId: string): void {
    const reqUrl = req.url
    const immutableUrl =
      (req.method === 'GET' || req.method === 'HEAD') && req.headers.range === undefined && reqUrl
        ? immutableAssetCacheControl(reqUrl)
        : undefined
    if (immutableUrl !== undefined && reqUrl) {
      const clientWantsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))
      const hit = this.lookupCache(reqUrl, clientWantsGzip)
      if (hit) {
        const { key, entry } = hit
        this.cache.delete(key)
        this.cache.set(key, entry)
        res.removeHeader('set-cookie')
        if (entry.etag !== undefined && req.headers['if-none-match'] === entry.etag) {
          res.writeHead(304, {
            ...entry.headers304,
            etag: entry.etag,
            'cache-control': IMMUTABLE_CACHE_CONTROL,
            ...(entry.hasVary ? { vary: 'accept-encoding' } : {}),
          })
          res.end()
          return
        }
        res.writeHead(200, { ...entry.headers, 'content-length': String(entry.body.byteLength) })
        res.end(req.method === 'HEAD' ? undefined : entry.body)
        return
      }
    }
    const upstream = upstreamRequest(
      this.options.upstreamOrigin,
      {
        path: req.url,
        method: req.method,
        headers: this.upstreamHeaders(req),
      },
      (incoming) => {
        const hasSetCookie = incoming.headers['set-cookie'] !== undefined
        const hasIncomingContentEncoding = incoming.headers['content-encoding'] !== undefined
        const headers: Record<string, string | string[]> = {}
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (value !== undefined) headers[name] = value
        }
        delete headers['set-cookie']
        delete headers.connection
        delete headers['transfer-encoding']
        rewriteLocation(headers, this.options.upstreamOrigin)
        const status = incoming.statusCode ?? 502
        const immutable =
          (req.method === 'GET' || req.method === 'HEAD') && (status === 200 || status === 304)
            ? immutableAssetCacheControl(req.url)
            : undefined
        const hasNoStore = NO_STORE_DIRECTIVE.test(String(headers['cache-control'] ?? ''))
        if (immutable && !hasNoStore) {
          res.removeHeader('set-cookie')
          headers['cache-control'] = immutable
        } else if (res.getHeader('set-cookie') !== undefined && headers['cache-control'] !== undefined) {
          headers['cache-control'] = privatizeCacheControl(headers['cache-control'])
        }
        // The Host now answers with ETag and 304, and a 304 must arrive without a body: it tells the
        // phone to reuse the copy it already has, which was this plugin's gzip variant.
        // A 304 carries no representation type, so it is always treated as the variant this gateway
        // would have compressed: the copy the phone kept is that gzip body.
        const contentType = String(headers['content-type'] ?? '')
        const compressible =
          !headers['content-encoding'] &&
          req.headers.range === undefined &&
          (status === 304 || gzipFor(req, contentType))
        if (compressible && (status === 304 || req.method === 'HEAD')) headers.vary = 'accept-encoding'
        const cacheable =
          req.method === 'GET' &&
          req.headers.range === undefined &&
          status === 200 &&
          immutable !== undefined &&
          !hasIncomingContentEncoding &&
          !hasSetCookie &&
          !hasNoStore &&
          Boolean(reqUrl)
        if (
          compressible &&
          status !== 204 &&
          status !== 304 &&
          req.method !== 'HEAD' &&
          headers['content-length'] !== '0'
        ) {
          delete headers['content-length']
          const responseHeaders = { ...headers, 'content-encoding': 'gzip', vary: 'accept-encoding' }
          res.writeHead(status, responseHeaders)
          // Flushed as it goes, so a response the Host writes in pieces still arrives in pieces.
          const gzip = createGzip({ level: constants.Z_BEST_SPEED, flush: constants.Z_SYNC_FLUSH })
          if (cacheable && reqUrl) {
            const cacheKey = `${reqUrl}\u0000gzip`
            let chunks: Buffer[] | null = []
            let bufferedBytes = 0
            let aborted = false
            let errored = false
            const markAborted = () => {
              aborted = true
              chunks = null
            }
            req.once('aborted', markAborted)
            incoming.once('aborted', markAborted)
            res.once('close', () => {
              if (!res.writableFinished) markAborted()
            })
            pipeline(incoming, gzip, res, (err) => {
              if (err) {
                errored = true
                chunks = null
                return
              }
              if (!aborted && !errored && res.writableFinished && incoming.complete !== false && chunks !== null) {
                this.putCache(cacheKey, Buffer.concat(chunks, bufferedBytes), responseHeaders, true)
              }
            })
            gzip.on('data', (chunk: Buffer) => {
              if (chunks === null) return
              bufferedBytes += chunk.byteLength
              if (bufferedBytes > MAX_CACHE_ENTRY_BYTES) {
                chunks = null
                return
              }
              chunks.push(Buffer.from(chunk))
            })
          } else {
            pipeline(incoming, gzip, res, () => {})
          }
          return
        }
        res.writeHead(status, headers)
        if (cacheable && reqUrl) {
          const cacheKey = `${reqUrl}\u0000${isCompressibleMime(contentType) ? 'identity' : 'raw'}`
          const hasVary = /\baccept-encoding\b/i.test(String(headers.vary ?? ''))
          let chunks: Buffer[] | null = []
          let bufferedBytes = 0
          let aborted = false
          let errored = false
          const markAborted = () => {
            aborted = true
            chunks = null
          }
          req.once('aborted', markAborted)
          incoming.once('aborted', markAborted)
          res.once('close', () => {
            if (!res.writableFinished) markAborted()
          })
          pipeline(incoming, res, (err) => {
            if (err) {
              errored = true
              chunks = null
              return
            }
            if (!aborted && !errored && res.writableFinished && incoming.complete !== false && chunks !== null) {
              const storedHeaders = { ...headers }
              delete storedHeaders['content-length']
              this.putCache(cacheKey, Buffer.concat(chunks, bufferedBytes), storedHeaders, hasVary)
            }
          })
          incoming.on('data', (chunk: Buffer) => {
            if (chunks === null) return
            bufferedBytes += chunk.byteLength
            if (bufferedBytes > MAX_CACHE_ENTRY_BYTES) {
              chunks = null
              return
            }
            chunks.push(Buffer.from(chunk))
          })
        } else {
          pipeline(incoming, res, () => {})
        }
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
    transport: { ws: typeof import('ws'); wss: WebSocketServer; route: 'direct' | 'public' | 'lan' },
    onOpen: (ws: WebSocket) => void,
  ): void {
    // Only registered Host WS routes are reachable; no port or destination supplied by clients.
    const headers = this.upstreamHeaders(req)
    delete headers['sec-websocket-protocol']
    const protocols = req.headers['sec-websocket-protocol']?.split(',').map((p) => p.trim()) ?? []
    const upstream = new transport.ws.WebSocket(
      upstreamWebSocket(this.options.upstreamOrigin, url.pathname + url.search),
      protocols,
      {
        headers,
        maxPayload: 32 * 1024 * 1024,
        perMessageDeflate: false,
        handshakeTimeout: WEBSOCKET_HANDSHAKE_TIMEOUT_MS,
      },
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
      this.negotiated.set(req, upstream.protocol)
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
        // Compress history snapshots, but skip zlib work for small streaming deltas on LAN.
        const local = transport.route === 'lan'
        const send = (destination: WebSocket, data: Buffer, binary: boolean, compress: boolean) => {
          if (destination.readyState !== OPEN || destination.bufferedAmount > 8 * 1024 * 1024) {
            ws.terminate()
            upstream.terminate()
            return
          }
          destination.send(data, { binary, compress })
        }
        ws.on('message', (data, binary) => send(upstream, data as Buffer, binary, false))
        upstream.on('message', (data, binary) =>
          send(ws, data as Buffer, binary, this.deflate && (!local || (data as Buffer).byteLength >= 1024)),
        )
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
    const upstream = upstreamRequest(this.options.upstreamOrigin, { path, headers }, (response) => {
      if (response.statusCode !== 200 || !response.headers['content-type']?.includes('text/event-stream')) {
        ws.send(
          JSON.stringify({
            type: 'error',
            retryable: (response.statusCode ?? 502) >= 500 || response.statusCode === 429,
          }),
        )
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
    })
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
