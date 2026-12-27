import { HASHED_ASSET_PATH, PACKAGE_HASHED_ASSET_PATH, ASSET_REV } from '../shared/asset-patterns.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline, type Duplex } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { constants, createGzip } from 'node:zlib'
import type { WebSocket, WebSocketServer } from 'ws'
import { closeCode } from '../remote/tunnel-protocol.js'
import type { GatewayOptions } from '../gateway.js'
import { gzipFor, isCompressibleMime, json } from '../http.js'
import { rewriteLocation, upstreamRequest, upstreamRequestHeaders, upstreamWebSocket } from '../upstream-http.js'

/** `WebSocket.OPEN`, without needing the class at hand. */
const OPEN = 1
/** Bound the upstream WebSocket handshake so a stalled Host cannot pin both sockets forever. */
const WEBSOCKET_HANDSHAKE_TIMEOUT_MS = 12_000
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'
const STATIC_ASSET_EXT = /\.(?:js|mjs|css|woff2?|svg|png|webp)$/i
const NO_STORE_DIRECTIVE = /(?:^|,)\s*no-store\s*(?:,|$)/i
const S_MAXAGE_DIRECTIVE = /(?:^|,)\s*s-maxage\s*=\s*[^,\s]+(?=\s*(?:,|$))/gi
const MAX_CACHE_ENTRY_BYTES = 4 * 1024 * 1024
const MAX_CACHE_TOTAL_BYTES = 16 * 1024 * 1024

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
}

/** Versioned static assets can bypass revalidation even over plain HTTP on the LAN. */
export function immutableAssetCacheControl(url: URL): string | undefined {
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

export class GatewayProxy {
  /** The protocol the Host selected for one in-flight upgrade, consumed by the shared WebSocketServer. */
  private readonly negotiated = new WeakMap<IncomingMessage, string>()
  private readonly cache = new Map<string, CacheEntry>()
  private totalCacheBytes = 0

  constructor(
    private readonly options: Pick<GatewayOptions, 'upstreamOrigin' | 'upstreamCookie' | 'websocketCompression'>,
    private readonly track: (deviceId: string, cancel: () => void) => () => void,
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

  private putCache(key: string, body: Buffer, headers: Record<string, string | string[]>): void {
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
    this.cache.set(key, { body, headers })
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
  http(req: IncomingMessage, res: ServerResponse, deviceId: string, immutable: string | undefined): void {
    const reqUrl = req.url ?? '/'
    if (immutable && req.headers.range === undefined) {
      const clientWantsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))
      const hit = this.lookupCache(reqUrl, clientWantsGzip)
      if (hit) {
        const { key, entry } = hit
        this.cache.delete(key)
        this.cache.set(key, entry)
        res.removeHeader('set-cookie')
        const headers = { ...entry.headers }
        if (headers.etag && req.headers['if-none-match'] === headers.etag) {
          delete headers['content-encoding']
          delete headers['content-length']
          res.writeHead(304, headers).end()
          return
        }
        res.writeHead(200, { ...headers, 'content-length': String(entry.body.byteLength) })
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
        const hasNoStore = NO_STORE_DIRECTIVE.test(String(headers['cache-control'] ?? ''))
        if (immutable && (status === 200 || status === 304) && !hasNoStore) {
          res.removeHeader('set-cookie')
          headers['cache-control'] = immutable
        } else if (res.getHeader('set-cookie') !== undefined && headers['cache-control'] !== undefined) {
          headers['cache-control'] = privatizeCacheControl(headers['cache-control'])
        }
        // A 304 for a compressed asset must still vary on Accept-Encoding.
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
          !hasNoStore
        const gzip =
          compressible && status !== 204 && status !== 304 && req.method !== 'HEAD' && headers['content-length'] !== '0'
            ? createGzip({ level: constants.Z_BEST_SPEED, flush: constants.Z_SYNC_FLUSH })
            : undefined
        if (gzip) {
          delete headers['content-length']
          headers['content-encoding'] = 'gzip'
          headers.vary = 'accept-encoding'
        }
        res.writeHead(status, headers)
        // Store exactly the bytes sent to the phone, only after a complete transfer.
        let chunks: Buffer[] | undefined
        let bytes = 0
        if (cacheable) {
          chunks = []
          const output = gzip ?? incoming
          output.on('data', (chunk: Buffer) => {
            if (!chunks) return
            bytes += chunk.length
            if (bytes > MAX_CACHE_ENTRY_BYTES) chunks = undefined
            else chunks.push(chunk)
          })
        }
        const finish = (error: NodeJS.ErrnoException | null) => {
          if (error || !chunks || !incoming.complete || !res.writableFinished || req.aborted) return
          const variant = gzip ? 'gzip' : isCompressibleMime(contentType) ? 'identity' : 'raw'
          this.putCache(`${reqUrl}\u0000${variant}`, Buffer.concat(chunks, bytes), headers)
        }
        if (gzip) pipeline(incoming, gzip, res, finish)
        else pipeline(incoming, res, finish)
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
    ws.once('close', () => {
      upstream.destroy()
      release()
    })
    ws.on('error', () => upstream.destroy())
    upstream.on('error', () => ws.close(1011, 'Host unavailable'))
    upstream.end()
  }
}
