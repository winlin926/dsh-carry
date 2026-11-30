import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { json } from './http.js'

export const PREVIEW_PREFIX = '/rc/workspace-preview/'
const IDLE_TIME = 2 * 60 * 60 * 1000
// Silence retires an unused preview; total age retires one that is still being used.
const LIFETIME = 12 * 60 * 60 * 1000
const MAX_SITES = 32
const MAX_FILE_BYTES = 48 * 1024 * 1024

export const PREVIEW_MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  map: 'application/json; charset=utf-8',
  webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  csv: 'text/plain; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
  bmp: 'image/bmp',
  pdf: 'application/pdf',
  wasm: 'application/wasm',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  eot: 'application/vnd.ms-fontobject',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
}

/** Accept absolute Windows/Unix paths only; relative segments and UNC hosts stay out. */
function validLocalPath(value: string): boolean {
  if (/[\r\n]/.test(value) || value.startsWith('//')) return false
  if (/^[a-zA-Z]:[\\/]/.test(value)) return !value.split(/[\\/]/).includes('..')
  if (value.startsWith('/')) return !value.split('/').includes('..')
  return false
}

interface PreviewSite {
  deviceId: string
  root: string
  issued: number
  lastUsed: number
}
export interface PreviewRequest {
  deviceId: string
  root: string
  path: string
}

function inside(root: string, path: string): boolean {
  const part = relative(root, path)
  return part === '' || (!isAbsolute(part) && part !== '..' && !part.startsWith(`..${sep}`))
}

/** Capability URLs let sandboxed module scripts load without the remote-control cookie. */
export class WorkspacePreviews {
  private readonly sites = new Map<string, PreviewSite>()

  add(token: string, deviceId: string, root: string): void {
    this.sites.delete(token)
    if (this.sites.size >= MAX_SITES) this.sites.delete(this.sites.keys().next().value!)
    const now = Date.now()
    this.sites.set(token, { deviceId, root, issued: now, lastUsed: now })
  }

  match(pathname: string): PreviewRequest | undefined {
    if (!pathname.startsWith(PREVIEW_PREFIX)) return undefined
    const rest = pathname.slice(PREVIEW_PREFIX.length)
    const slash = rest.indexOf('/')
    if (slash < 1 || slash === rest.length - 1) return undefined
    const token = rest.slice(0, slash)
    const site = this.sites.get(token)
    if (!site) return undefined
    const now = Date.now()
    if (now - site.issued > LIFETIME || now - site.lastUsed > IDLE_TIME) {
      this.sites.delete(token)
      return undefined
    }
    this.sites.delete(token)
    this.sites.set(token, { ...site, lastUsed: now })
    return { deviceId: site.deviceId, root: site.root, path: rest.slice(slash + 1) }
  }

  revoke(deviceId: string): void {
    for (const [token, site] of this.sites) if (site.deviceId === deviceId) this.sites.delete(token)
  }

  clear(): void {
    this.sites.clear()
  }

  /** The gateway authenticates the device before opening a workspace path. */
  async serveFile(
    url: URL,
    req: IncomingMessage,
    res: ServerResponse,
    deviceId: string,
    direct: boolean,
  ): Promise<void> {
    if (req.method !== 'GET') {
      json(res, 405, { error: 'GET only' })
      return
    }
    const requested = url.searchParams.get('p') ?? ''
    const cleaned = requested.replace(/^\/+(?=[a-zA-Z]:[\\/])/, '').replace(/\0/g, '')
    if (!cleaned || !validLocalPath(cleaned)) {
      json(res, 400, { error: '文件路径不正确。' })
      return
    }
    if (/\.html?$/i.test(cleaned) || (direct && /\.svg$/i.test(cleaned) && url.searchParams.get('preview') === '1')) {
      try {
        const path = await realpath(cleaned)
        if (!(await stat(path)).isFile()) {
          json(res, 404, { error: '请选择普通文件。' })
          return
        }
        const token = randomBytes(32).toString('base64url')
        this.add(token, deviceId, dirname(path))
        const location = PREVIEW_PREFIX + token + '/' + previewEntry(path)
        res.writeHead(303, { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
        res.end()
      } catch {
        json(res, 404, { error: '文件不存在或无法读取，可能已被移动或删除。' })
      }
      return
    }
    const mime = PREVIEW_MIME[cleaned.split('.').at(-1)?.toLowerCase() ?? ''] ?? 'application/octet-stream'
    try {
      const file = await open(cleaned, 'r')
      try {
        const info = await file.stat()
        if (!info.isFile()) {
          json(res, 404, { error: '请选择普通文件。' })
          return
        }
        if (info.size > MAX_FILE_BYTES) {
          json(res, 413, { error: '文件超过 48 MiB，请在电脑上打开。' })
          return
        }
        if (res.destroyed) return
        const stream = file.createReadStream({ autoClose: false })
        stream.on('error', () => res.destroy())
        res.once('close', () => stream.destroy())
        res.writeHead(200, {
          'content-type': mime,
          'content-length': info.size,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          ...(mime === 'image/svg+xml' ? { 'content-security-policy': 'sandbox' } : {}),
        })
        await new Promise<void>((resolve) => {
          stream.once('close', resolve)
          stream.once('end', resolve)
          stream.pipe(res)
        })
      } finally {
        await file.close()
      }
    } catch {
      json(res, 404, { error: '文件不存在或无法读取，可能已被移动或删除。' })
    }
  }

  async serve(preview: PreviewRequest, req: IncomingMessage, res: ServerResponse): Promise<void> {
    let relativePath: string
    try {
      relativePath = decodeURIComponent(preview.path)
    } catch {
      res.writeHead(400)
      res.end()
      return
    }
    const candidate = resolve(preview.root, ...relativePath.split('/'))
    if (!inside(preview.root, candidate)) {
      res.writeHead(404)
      res.end()
      return
    }
    try {
      const path = await realpath(candidate)
      const info = await stat(path)
      if (!inside(preview.root, path) || !info.isFile()) {
        if (!res.destroyed) {
          res.writeHead(404)
          res.end()
        }
        return
      }
      if (info.size > MAX_FILE_BYTES) {
        if (!res.destroyed) json(res, 413, { error: '文件超过 48 MiB，请在电脑上打开。' })
        return
      }
      if (res.destroyed) return
      const mime = PREVIEW_MIME[path.split('.').at(-1)?.toLowerCase() ?? ''] ?? 'application/octet-stream'
      const headers: Record<string, string | number> = {
        'content-type': mime,
        'content-length': info.size,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'origin-agent-cluster': '?1',
        'access-control-allow-origin': 'null',
      }
      // The opaque origin can run the artifact but cannot use DSH cookies, storage or APIs.
      // SVG is a document too: without the sandbox its scripts would run in the gateway origin.
      if (mime.startsWith('text/html'))
        headers['content-security-policy'] =
          'sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads'
      else if (mime === 'image/svg+xml') headers['content-security-policy'] = 'sandbox'
      res.writeHead(200, headers)
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      const stream = createReadStream(path)
      stream.on('error', () => res.destroy())
      res.once('close', () => stream.destroy())
      stream.pipe(res)
    } catch {
      if (!res.headersSent) {
        res.writeHead(404)
        res.end()
      } else res.destroy()
    }
  }
}

export function previewEntry(path: string): string {
  return encodeURIComponent(basename(path))
}
