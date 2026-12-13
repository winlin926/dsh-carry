import { request as httpRequest } from 'node:http'
import type { ClientRequest, IncomingMessage, ServerResponse } from 'node:http'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
import { injectOverlay } from './inject.js'

/** HTML larger than this is not a dev-server document; pass it through untouched. */
const HTML_LIMIT = 4 * 1024 * 1024

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

export interface ProxyOptions {
  upstreamPort: number
  upstreamHost?: string
  log: (message: string) => void
}

function authorityOf(options: ProxyOptions): string {
  return (options.upstreamHost ?? '127.0.0.1') + ':' + options.upstreamPort
}

/**
 * Headers for the leg to the dev server.
 *
 * Host and Origin are rewritten to the upstream authority: Vite's allowedHosts, Next's dev origin checks
 * and every DNS-rebinding guard reject a tunnel hostname, and this proxy is the one place that can hide it.
 */
function upstreamHeaders(req: IncomingMessage, options: ProxyOptions): Record<string, string | string[]> {
  const authority = authorityOf(options)
  const headers: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    const key = name.toLowerCase()
    if (HOP_BY_HOP.has(key) || key === 'host' || key === 'origin') continue
    headers[key] = value
  }
  headers.host = authority
  if (req.headers.origin) headers.origin = 'http://' + authority
  if (req.headers.host) headers['x-forwarded-host'] = req.headers.host
  headers['x-forwarded-proto'] = 'http'
  // Only encodings this proxy can decode: a `zstd` document would arrive opaque and skip the injection.
  headers['accept-encoding'] = 'gzip, deflate, br'
  return headers
}

function decode(body: Buffer, encoding: string): Buffer | undefined {
  try {
    if (!encoding || encoding === 'identity') return body
    if (encoding === 'gzip' || encoding === 'x-gzip') return gunzipSync(body)
    if (encoding === 'deflate') return inflateSync(body)
    if (encoding === 'br') return brotliDecompressSync(body)
    return undefined
  } catch {
    return undefined
  }
}

/**
 * A dev server that redirects to an absolute loopback URL would send the phone back to its own
 * localhost; a relative Location keeps the phone on this proxy.
 */
function rewriteLocation(location: string, options: ProxyOptions): string {
  const origins = [
    'http://' + authorityOf(options),
    'http://localhost:' + options.upstreamPort,
    'http://127.0.0.1:' + options.upstreamPort,
  ]
  for (const origin of origins) {
    if (location !== origin && !location.startsWith(origin + '/')) continue
    try {
      const url = new URL(location)
      return url.pathname + url.search + url.hash
    } catch {
      return location
    }
  }
  return location
}

/** Answer a dead upstream with a page the phone can actually read. */
function upstreamFailure(res: ServerResponse, status: number, message: string): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  const html =
    '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<body style="font:16px/1.6 -apple-system,system-ui,sans-serif;padding:32px;color:#111;background:#fff">' +
    '<h1 style="font-size:18px">carry-preview</h1><p>' + message + '</p>' +
    '<p style="color:#666">Start the dev server, then reload this page.</p></body>'
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
  res.end(html)
}

export function forward(req: IncomingMessage, res: ServerResponse, options: ProxyOptions): void {
  let upstream: ClientRequest
  upstream = httpRequest(
    {
      hostname: options.upstreamHost ?? '127.0.0.1',
      port: options.upstreamPort,
      path: req.url,
      method: req.method,
      headers: upstreamHeaders(req, options),
    },
    (incoming) => {
      const status = incoming.statusCode ?? 502
      const type = String(incoming.headers['content-type'] ?? '')
      const encoding = String(incoming.headers['content-encoding'] ?? '').toLowerCase()
      const rewrap =
        /text\/html/i.test(type) &&
        status === 200 &&
        req.method === 'GET' &&
        req.headers.range === undefined
      if (!rewrap) {
        const headers = { ...incoming.headers }
        if (status >= 300 && status < 400 && typeof headers.location === 'string') {
          headers.location = rewriteLocation(headers.location, options)
        }
        res.writeHead(status, headers)
        incoming.pipe(res)
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      let streaming = false
      incoming.on('data', (chunk: Buffer) => {
        if (streaming) {
          res.write(chunk)
          return
        }
        chunks.push(chunk)
        size += chunk.length
        if (size > HTML_LIMIT) {
          streaming = true
          const headers = { ...incoming.headers }
          delete headers['content-length']
          res.writeHead(status, headers)
          for (const buffered of chunks) res.write(buffered)
          chunks.length = 0
        }
      })
      incoming.on('end', () => {
        if (streaming) {
          res.end()
          return
        }
        const body = decode(Buffer.concat(chunks), encoding)
        if (!body) {
          options.log('响应无法解码（' + (encoding || 'unknown') + '），已原样透传')
          const headers = { ...incoming.headers }
          const raw = Buffer.concat(chunks)
          headers['content-length'] = String(raw.length)
          delete headers['transfer-encoding']
          res.writeHead(status, headers)
          res.end(raw)
          return
        }
        const html = Buffer.from(injectOverlay(body.toString('utf8')), 'utf8')
        const headers = { ...incoming.headers }
        delete headers['content-encoding']
        delete headers['transfer-encoding']
        // A strict CSP would block the same-origin overlay script; the dev page is ours to annotate.
        if (headers['content-security-policy'] !== undefined || headers['content-security-policy-report-only'] !== undefined) {
          delete headers['content-security-policy']
          delete headers['content-security-policy-report-only']
          options.log('已移除上游 CSP 头，否则批注脚本会被拦截')
        }
        delete headers.etag
        delete headers['last-modified']
        headers['content-length'] = String(html.length)
        headers['cache-control'] = 'no-store'
        res.writeHead(status, headers)
        res.end(html)
      })
      incoming.on('error', () => upstreamFailure(res, 502, '本地开发服务在响应中途断开了。'))
    },
  )
  upstream.on('error', () => upstreamFailure(res, 502, '连不上本地开发服务（127.0.0.1:' + options.upstreamPort + '）。'))
  upstream.setTimeout(120_000, () => upstream.destroy())
  upstream.once('response', () => upstream.setTimeout(0))
  req.once('aborted', () => upstream.destroy())
  res.once('close', () => upstream.destroy())
  req.pipe(upstream)
}
