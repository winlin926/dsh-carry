import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { cookieHeader, isDirect, presentedToken } from './auth.js'
import { OVERLAY_PATH, RESERVED_PREFIX } from './inject.js'
import { forward } from './proxy.js'
import { upgrade } from './ws.js'
import type { Store } from './store.js'
import type { ConsoleEntry, FeedbackRecord, NetworkEntry, TargetInfo } from './types.js'

const BODY_LIMIT = 256 * 1024

export interface ServerOptions {
  upstreamPort: number
  upstreamHost?: string
  listenPort: number
  token: string
  store: Store
  overlayScript: string
  version: string
  localHosts: Set<string>
  log: (message: string) => void
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

function text(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.slice(0, limit) : ''
}

function round(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > BODY_LIMIT) {
        reject(new Error('请求过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function targetFrom(value: unknown): TargetInfo {
  const raw = (value ?? {}) as Record<string, unknown>
  const classes = Array.isArray(raw.classes) ? raw.classes.filter((item) => typeof item === 'string').slice(0, 8) : []
  return {
    selector: text(raw.selector, 300),
    tag: text(raw.tag, 40),
    id: text(raw.id, 80) || undefined,
    classes: classes as string[],
    text: text(raw.text, 200),
    outerHTML: text(raw.outerHTML, 400),
  }
}

function consoleFrom(value: unknown): ConsoleEntry[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, 20).map((item) => {
    const raw = (item ?? {}) as Record<string, unknown>
    return { level: text(raw.level, 20), text: text(raw.text, 500), at: round(raw.at) }
  })
}

function networkFrom(value: unknown): NetworkEntry[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, 20).map((item) => {
    const raw = (item ?? {}) as Record<string, unknown>
    return {
      method: text(raw.method, 10),
      url: text(raw.url, 400),
      status: round(raw.status),
      ok: raw.ok === true,
      ms: round(raw.ms),
    }
  })
}

/** Keep only the fields of window.visualViewport that mean something numerically. */
function visualFrom(value: unknown): { visual?: { w: number; h: number; offsetTop: number; scale: number } } {
  if (!value || typeof value !== 'object') return {}
  const raw = value as Record<string, unknown>
  const scale = typeof raw.scale === 'number' && Number.isFinite(raw.scale) && raw.scale > 0 ? raw.scale : 1
  return { visual: { w: round(raw.w), h: round(raw.h), offsetTop: round(raw.offsetTop), scale } }
}

function feedbackFrom(raw: Record<string, unknown>): FeedbackRecord {
  const viewport = (raw.viewport ?? {}) as Record<string, unknown>
  const safe = (viewport.safeArea ?? {}) as Record<string, unknown>
  const rect = (raw.rect ?? {}) as Record<string, unknown>
  return {
    type: 'feedback',
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    at: Date.now(),
    url: text(raw.url, 600),
    note: text(raw.note, 2000),
    target: targetFrom(raw.target),
    rect: { x: round(rect.x), y: round(rect.y), w: round(rect.w), h: round(rect.h) },
    viewport: {
      w: round(viewport.w),
      h: round(viewport.h),
      dpr: typeof viewport.dpr === 'number' ? viewport.dpr : 0,
      safeArea: { t: round(safe.t), r: round(safe.r), b: round(safe.b), l: round(safe.l) },
      viewportFit: viewport.viewportFit === true,
      ...visualFrom(viewport.visual),
    },
    console: consoleFrom(raw.console),
    network: networkFrom(raw.network),
    ua: text(raw.ua, 300),
  }
}

function deny(res: ServerResponse): void {
  res.writeHead(401, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
  res.end(
    '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<body style="font:16px/1.6 -apple-system,system-ui,sans-serif;padding:32px">' +
      '<h1 style="font-size:18px">链接已失效</h1><p>请回到电脑终端，用最新的二维码重新打开。</p></body>',
  )
}

/** The token gate: a tunnel request needs the cookie or the query key, a direct one does not. */
function admit(req: IncomingMessage, url: URL, options: ServerOptions): 'ok' | 'redirect' | 'deny' {
  if (isDirect(req, options.localHosts)) return 'ok'
  const presented = presentedToken(req, url.searchParams)
  if (presented !== options.token) return 'deny'
  return url.searchParams.has('k') ? 'redirect' : 'ok'
}

export function createCarryServer(options: ServerOptions): Server {
  const proxyOptions = {
    upstreamPort: options.upstreamPort,
    ...(options.upstreamHost ? { upstreamHost: options.upstreamHost } : {}),
    log: options.log,
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://carry.local')

    if (url.pathname === OVERLAY_PATH) {
      if (admit(req, url, options) !== 'ok') return deny(res)
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      res.end(options.overlayScript)
      return
    }
    if (url.pathname.startsWith(RESERVED_PREFIX)) {
      if (admit(req, url, options) !== 'ok') return deny(res)
      if (url.pathname === '/_carry_/health') {
        json(res, 200, { ok: true, version: options.version, upstream: options.upstreamPort, port: options.listenPort })
        return
      }
      if (url.pathname === '/_carry_/feedback' && req.method === 'POST') {
        readBody(req).then(
          (body) => {
            let raw: unknown
            try {
              raw = JSON.parse(body || '{}')
            } catch {
              json(res, 400, { error: 'invalid json' })
              return
            }
            const record = feedbackFrom((raw ?? {}) as Record<string, unknown>)
            options.store.append(record)
            options.log('收到手机批注 ' + record.id + ' · ' + (record.target.selector || 'unknown'))
            json(res, 200, { id: record.id })
          },
          () => json(res, 413, { error: 'too large' }),
        )
        return
      }
      json(res, 404, { error: 'not found' })
      return
    }

    const verdict = admit(req, url, options)
    if (verdict === 'deny') return deny(res)
    if (verdict === 'redirect') {
      const target = new URL(url)
      target.searchParams.delete('k')
      const secure = req.headers['x-forwarded-proto'] === 'https'
      res.writeHead(302, {
        location: target.pathname + target.search,
        'set-cookie': cookieHeader(options.token, secure),
        'cache-control': 'no-store',
      })
      res.end()
      return
    }
    forward(req, res, proxyOptions)
  })

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://carry.local')
    if (url.pathname.startsWith(RESERVED_PREFIX) || admit(req, url, options) !== 'ok') {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    upgrade(req, socket, head, proxyOptions)
  })

  return server
}

export function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      server.removeListener('listening', onListening)
      reject(error)
    }
    const onListening = (): void => {
      server.removeListener('error', onError)
      const address = server.address()
      resolve(typeof address === 'object' && address ? address.port : port)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, '0.0.0.0')
  })
}
