import { randomBytes } from 'node:crypto'
import { constants as fsConstants, realpathSync, type BigIntStats } from 'node:fs'
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, relative, resolve, sep, win32 } from 'node:path'
import { body, json } from './http.js'
import { localWindowsPath } from './shared/local-path.js'
import { PreviewResources } from './preview-resources.js'
import { WORKSPACE_FILE_MAX_BYTES } from './shared/file-limits.js'

export const PREVIEW_PREFIX = '/rc/workspace-preview/'
const IDLE_TIME = 2 * 60 * 60 * 1000
// Silence retires an unused preview; total age retires one that is still being used.
const LIFETIME = 12 * 60 * 60 * 1000
const MAX_SITES = 32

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
  ts: 'text/plain; charset=utf-8',
  tsx: 'text/plain; charset=utf-8',
  mts: 'text/plain; charset=utf-8',
  cts: 'text/plain; charset=utf-8',
  jsx: 'text/plain; charset=utf-8',
  py: 'text/plain; charset=utf-8',
  rs: 'text/plain; charset=utf-8',
  go: 'text/plain; charset=utf-8',
  java: 'text/plain; charset=utf-8',
  kt: 'text/plain; charset=utf-8',
  c: 'text/plain; charset=utf-8',
  cpp: 'text/plain; charset=utf-8',
  h: 'text/plain; charset=utf-8',
  hpp: 'text/plain; charset=utf-8',
  cs: 'text/plain; charset=utf-8',
  rb: 'text/plain; charset=utf-8',
  php: 'text/plain; charset=utf-8',
  swift: 'text/plain; charset=utf-8',
  sh: 'text/plain; charset=utf-8',
  bash: 'text/plain; charset=utf-8',
  ps1: 'text/plain; charset=utf-8',
  yaml: 'text/plain; charset=utf-8',
  yml: 'text/plain; charset=utf-8',
  toml: 'text/plain; charset=utf-8',
  ini: 'text/plain; charset=utf-8',
  sql: 'text/plain; charset=utf-8',
  graphql: 'text/plain; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  diff: 'text/plain; charset=utf-8',
  patch: 'text/plain; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  geojson: 'application/geo+json',
  tsv: 'text/tab-separated-values; charset=utf-8',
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

const PROTECTED_BASENAMES = new Set([
  '.env',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.git-credentials',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'id_dsa',
  'application_default_credentials.json',
])

const PROTECTED_HOME_DIRS = [
  ['.dsh'],
  ['.ssh'],
  ['.gnupg'],
  ['.aws'],
  ['.kube'],
  ['.config', 'gcloud'],
  ['.docker'],
] as const

function normalizeForComparison(filePath: string): string {
  const resolved = resolve(filePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Windows absolute paths can arrive through APPDATA/storage config even when the host runs POSIX. */
function isWindowsStylePath(filePath: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(filePath) || /^\\\\[^\\]+\\/.test(filePath)
}

function normalizeProtectedPath(filePath: string): string {
  if (isWindowsStylePath(filePath)) {
    return win32.normalize(filePath).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  }
  const resolved = normalizeForComparison(filePath).replace(/\/+$/, '')
  return resolved || '/'
}

function insideProtected(root: string, target: string): boolean {
  const normalizedRoot = normalizeProtectedPath(root)
  const normalizedTarget = normalizeProtectedPath(target)
  return (
    normalizedTarget === normalizedRoot ||
    normalizedTarget.startsWith(normalizedRoot.endsWith('/') ? normalizedRoot : `${normalizedRoot}/`)
  )
}

function inside(root: string, target: string): boolean {
  const part = relative(normalizeForComparison(root), normalizeForComparison(target))
  return part === '' || (!isAbsolute(part) && part !== '..' && !part.startsWith(`..${sep}`))
}

function canonicalPath(filePath: string): string {
  try {
    return typeof realpathSync.native === 'function' ? realpathSync.native(filePath) : realpathSync(filePath)
  } catch {
    return isWindowsStylePath(filePath) ? win32.normalize(filePath) : resolve(filePath)
  }
}

function insideProtectedRoot(root: string, realFilePath: string): boolean {
  if (insideProtected(root, realFilePath)) return true
  const resolvedRoot = canonicalPath(root)
  if (insideProtected(resolvedRoot, realFilePath)) return true
  const resolvedTarget = canonicalPath(realFilePath)
  return insideProtected(root, resolvedTarget) || insideProtected(resolvedRoot, resolvedTarget)
}

interface VerifiedOpenFile {
  file: FileHandle
  info: BigIntStats
}

/**
 * Open a canonical regular file and prove the opened handle is the same inode that passed the
 * path checks. O_NOFOLLOW blocks a final-component symlink swap; the identity re-check covers
 * platforms without O_NOFOLLOW (Windows) and intermediate-directory swaps.
 */
async function openVerifiedFile(resolvedPath: string): Promise<VerifiedOpenFile> {
  const before = await lstat(resolvedPath, { bigint: true })
  if (!before.isFile() || before.isSymbolicLink()) throw new Error('Not a regular file.')
  const canonical = await realpath(resolvedPath)
  if (normalizeForComparison(canonical) !== normalizeForComparison(resolvedPath)) {
    throw new Error('File path changed while opening.')
  }
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)
  const file = await open(resolvedPath, flags)
  try {
    const info = await file.stat({ bigint: true })
    const canonicalAfter = await realpath(resolvedPath)
    if (
      !info.isFile() ||
      info.dev !== before.dev ||
      info.ino !== before.ino ||
      normalizeForComparison(canonicalAfter) !== normalizeForComparison(resolvedPath)
    ) {
      throw new Error('File changed while opening.')
    }
    return { file, info }
  } catch (error) {
    await file.close().catch(() => undefined)
    throw error
  }
}

/**
 * Returns true if `realFilePath` points inside a sensitive credential/config directory
 * (`$DSH_HOME`, `~/.dsh`, `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.config/gcloud`, `~/.docker`)
 * or matches a sensitive secret file (`.env`, `.env.*`, `.npmrc`, `.pypirc`, `.netrc`,
 * `.git/config`, `.git-credentials`, `*.pem`, `*.key`, `id_rsa`, `id_ed25519`).
 */
export function isProtectedPath(realFilePath: string, storageHome?: string): boolean {
  const normalized = isWindowsStylePath(realFilePath) ? win32.normalize(realFilePath) : resolve(realFilePath)
  const home = homedir()
  const roots: string[] = PROTECTED_HOME_DIRS.map((parts) => resolve(home, ...parts))
  if (process.env.DSH_HOME) roots.push(resolve(process.env.DSH_HOME))
  if (storageHome) roots.push(resolve(storageHome))
  const appDataRoots = new Set<string>()
  const addAppData = (value: string | undefined) => {
    if (!value) return
    appDataRoots.add(isWindowsStylePath(value) ? win32.normalize(value) : resolve(value))
  }
  addAppData(process.env.APPDATA)
  addAppData(process.env.LOCALAPPDATA)
  if (process.platform === 'win32') {
    appDataRoots.add(resolve(home, 'AppData', 'Roaming'))
    appDataRoots.add(resolve(home, 'AppData', 'Local'))
  }
  for (const appData of appDataRoots) {
    const windows = isWindowsStylePath(appData)
    const child = (...parts: string[]) => (windows ? win32.join(appData, ...parts) : resolve(appData, ...parts))
    roots.push(child('gcloud'))
    roots.push(child('Google', 'Chrome', 'User Data'))
    roots.push(child('Microsoft', 'Edge', 'User Data'))
    roots.push(child('BraveSoftware', 'Brave-Browser', 'User Data'))
    roots.push(child('Mozilla', 'Firefox', 'Profiles'))
  }

  for (const root of roots) {
    if (insideProtectedRoot(root, normalized)) return true
  }

  const segments = normalized
    .split(/[\\/]+/)
    .filter(Boolean)
    .map((part) => part.toLowerCase())
  const base = segments.at(-1) ?? ''
  if (PROTECTED_BASENAMES.has(base) || base.startsWith('.env.')) return true
  if (
    base.endsWith('.pem') ||
    base.endsWith('.key') ||
    base.endsWith('.p12') ||
    base.endsWith('.pfx') ||
    base.endsWith('.kdbx')
  )
    return true

  if (segments.length >= 2 && segments.at(-2) === '.git' && segments.at(-1) === 'config') return true

  return false
}

type ParsedByteRange = { start: number; end: number } | 'unsatisfiable' | null

function parseByteRange(header: string | undefined, size: number): ParsedByteRange {
  if (!header) return null
  const trimmed = header.trim()
  if (!/^bytes=/i.test(trimmed)) return null
  const spec = trimmed.slice(6).trim()
  // Multi-range requests fall back to full 200 per RFC 9110.
  if (spec.includes(',')) return null
  const match = /^(\d*)-(\d*)$/.exec(spec)
  if (!match) return 'unsatisfiable'
  const [, startRaw, endRaw] = match
  if (!startRaw && !endRaw) return 'unsatisfiable'
  if (size <= 0) return 'unsatisfiable'

  if (!startRaw && endRaw) {
    const suffix = Number(endRaw)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'unsatisfiable'
    const start = Math.max(0, size - suffix)
    return { start, end: size - 1 }
  }

  const start = Number(startRaw)
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) return 'unsatisfiable'
  if (!endRaw) return { start, end: size - 1 }

  const end = Number(endRaw)
  if (!Number.isSafeInteger(end) || end < start) return 'unsatisfiable'
  return { start, end: Math.min(end, size - 1) }
}

/** Accept absolute Windows/Unix paths only; relative segments and UNC hosts stay out. */
function validLocalPath(value: string): boolean {
  if (/[\r\n\0]/.test(value) || /^[\\/]{2}/.test(value)) return false
  if (process.platform === 'win32' || /^[a-zA-Z]:/.test(value)) return localWindowsPath(value)
  if (value.startsWith('/')) return !value.split('/').includes('..')
  return false
}

interface PreviewSite {
  deviceId: string
  root: string
  resources: PreviewResources
  issued: number
  lastUsed: number
}
export interface PreviewRequest {
  deviceId: string
  root: string
  resources: PreviewResources
  path: string
}

/** Capability URLs let sandboxed module scripts load without the remote-control cookie. */
export class WorkspacePreviews {
  private readonly sites = new Map<string, PreviewSite>()

  private add(token: string, deviceId: string, file: string, resources: PreviewResources): void {
    this.sites.delete(token)
    if (this.sites.size >= MAX_SITES) this.sites.delete(this.sites.keys().next().value!)
    const now = Date.now()
    this.sites.set(token, { deviceId, root: dirname(file), resources, issued: now, lastUsed: now })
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
    return { deviceId: site.deviceId, root: site.root, resources: site.resources, path: rest.slice(slash + 1) }
  }

  /** Only reachable through the authenticated, same-origin gateway, never from an opaque preview. */
  async access(url: URL, req: IncomingMessage, res: ServerResponse, deviceId: string): Promise<void> {
    const now = Date.now()
    const current = (site: PreviewSite) =>
      site.deviceId === deviceId && now - site.issued <= LIFETIME && now - site.lastUsed <= IDLE_TIME
    if (req.method === 'GET') {
      const input = url.searchParams.get('p')
      if (!input || !validLocalPath(input)) {
        res.writeHead(400).end()
        return
      }
      // The request may arrive via an 8.3 short name or symlink; compare against the canonical path.
      const path = normalizeForComparison(await realpath(input).catch(() => input))
      for (const [token, site] of [...this.sites].reverse()) {
        const { entry, requested } = site.resources
        if (!current(site) || normalizeForComparison(resolve(site.root, entry)) !== path) continue
        if (requested.size) {
          json(res, 200, { token, entry, files: [...requested] })
          return
        }
        break
      }
      res.writeHead(204, { 'cache-control': 'no-store' }).end()
      return
    }
    if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) {
      res.writeHead(405).end()
      return
    }
    const input = await body(req, 48_000).catch(() => undefined)
    const site = typeof input?.token === 'string' && this.sites.get(input.token)
    if (
      !site ||
      !current(site) ||
      !Array.isArray(input?.files) ||
      !input.files.length ||
      !input.files.every((path) => typeof path === 'string' && site.resources.requested.has(path))
    ) {
      res.writeHead(404).end()
      return
    }
    if (input.allow === true) site.resources.approve(input.files)
    else for (const path of input.files) site.resources.requested.delete(path)
    res.writeHead(204, { 'cache-control': 'no-store' }).end()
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
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'GET only' })
      return
    }
    const requested = url.searchParams.get('p') ?? ''
    const cleaned = requested.replace(/^\/(?=[a-zA-Z]:[\\/])/, '')
    if (!cleaned || !validLocalPath(cleaned)) {
      json(res, 400, { error: '文件路径不正确。' })
      return
    }
    let resolvedPath: string
    try {
      resolvedPath = await realpath(cleaned)
    } catch {
      json(res, 404, { error: '文件不存在或无法读取，可能已被移动或删除。' })
      return
    }
    if (isProtectedPath(resolvedPath)) {
      json(res, 403, { error: '该文件属于受保护的敏感凭据路径，禁止远程预览。' })
      return
    }
    if (
      /\.html?$/i.test(resolvedPath) ||
      (direct && /\.(?:svg|xml)$/i.test(resolvedPath) && url.searchParams.get('preview') === '1')
    ) {
      try {
        const opened = await openVerifiedFile(resolvedPath)
        const resources = new PreviewResources(basename(resolvedPath))
        try {
          if (opened.info.size > WORKSPACE_FILE_MAX_BYTES) {
            json(res, 413, { error: '文件超过 48 MiB，请在电脑上打开。' })
            return
          }
          await resources.discover(resources.entry, opened.file, Number(opened.info.size))
        } finally {
          await opened.file.close().catch(() => undefined)
        }
        if (res.destroyed) return
        const token = randomBytes(32).toString('base64url')
        this.add(token, deviceId, resolvedPath, resources)
        const location = PREVIEW_PREFIX + token + '/' + previewEntry(resolvedPath)
        res.writeHead(303, { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
        res.end()
      } catch {
        json(res, 404, { error: '文件不存在或无法读取，可能已被移动或删除。' })
      }
      return
    }
    const mime = PREVIEW_MIME[resolvedPath.split('.').at(-1)?.toLowerCase() ?? ''] ?? 'application/octet-stream'
    try {
      const opened = await openVerifiedFile(resolvedPath)
      const file = opened.file
      try {
        const size = Number(opened.info.size)
        if (size > WORKSPACE_FILE_MAX_BYTES) {
          json(res, 413, { error: '文件超过 48 MiB，请在电脑上打开。' })
          return
        }
        if (res.destroyed) return
        const range = parseByteRange(req.headers.range, size)
        if (range === 'unsatisfiable') {
          res.writeHead(416, {
            'content-range': `bytes */${size}`,
            'accept-ranges': 'bytes',
            'cache-control': 'no-store',
          })
          res.end()
          return
        }
        const baseHeaders: Record<string, string | number> = {
          'content-type': mime,
          'accept-ranges': 'bytes',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          'content-security-policy': 'sandbox',
        }
        if (range) {
          const length = range.end - range.start + 1
          res.writeHead(206, {
            ...baseHeaders,
            'content-length': length,
            'content-range': `bytes ${range.start}-${range.end}/${size}`,
          })
        } else {
          res.writeHead(200, {
            ...baseHeaders,
            'content-length': size,
          })
        }
        if (req.method === 'HEAD') {
          res.end()
          return
        }
        const stream = file.createReadStream(
          range ? { start: range.start, end: range.end, autoClose: false } : { autoClose: false },
        )
        stream.on('error', () => res.destroy())
        res.once('close', () => stream.destroy())
        await new Promise<void>((resolveStream) => {
          stream.once('close', resolveStream)
          stream.once('end', resolveStream)
          stream.pipe(res)
        })
      } finally {
        await file.close().catch(() => undefined)
      }
    } catch {
      if (!res.headersSent) json(res, 404, { error: '文件不存在或无法读取，可能已被移动或删除。' })
      else res.destroy()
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
    if (
      /[\\:\0-\x1f\u202a-\u202e\u2066-\u2069]/.test(relativePath) ||
      relativePath.split('/').some((part) => !part || part === '.' || part === '..') ||
      (process.platform === 'win32' && !localWindowsPath('C:/' + relativePath))
    ) {
      res.writeHead(404).end()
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
      if (isProtectedPath(path)) {
        if (!res.destroyed) json(res, 403, { error: '该文件属于受保护的敏感凭据路径，禁止远程预览。' })
        return
      }
      if (!inside(preview.root, path) || normalizeForComparison(path) !== normalizeForComparison(candidate)) {
        if (!res.destroyed) {
          res.writeHead(404)
          res.end()
        }
        return
      }
      const opened = await openVerifiedFile(path)
      const file = opened.file
      try {
        if (!inside(preview.root, path) || normalizeForComparison(path) !== normalizeForComparison(candidate)) {
          if (!res.destroyed) {
            res.writeHead(404)
            res.end()
          }
          return
        }
        const size = Number(opened.info.size)
        if (size > WORKSPACE_FILE_MAX_BYTES) {
          if (!res.destroyed) json(res, 413, { error: '文件超过 48 MiB，请在电脑上打开。' })
          return
        }
        if (res.destroyed) return
        const range = parseByteRange(req.headers.range, size)
        if (range === 'unsatisfiable') {
          res.writeHead(416, {
            'content-range': `bytes */${size}`,
            'accept-ranges': 'bytes',
            'cache-control': 'no-store',
          })
          res.end()
          return
        }
        if (relativePath.split('/').some((part) => part.startsWith('.')) || !preview.resources.permits(relativePath)) {
          res.writeHead(404, { 'cache-control': 'no-store' }).end()
          return
        }
        if (relativePath !== preview.resources.entry) await preview.resources.discover(relativePath, file, size)
        const mime = PREVIEW_MIME[path.split('.').at(-1)?.toLowerCase() ?? ''] ?? 'application/octet-stream'
        const headers: Record<string, string | number> = {
          'content-type': mime,
          'accept-ranges': 'bytes',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          'origin-agent-cluster': '?1',
          'access-control-allow-origin': 'null',
        }
        // Navigating to any other document (including XML) starts a fresh sandbox.
        // WebKit does not match 'self' against a sandboxed document's opaque origin, so the
        // preview's own gateway origin is named explicitly. Public HTTPS/WSS resources are always
        // reachable; plain HTTP/WS only on an HTTP preview (HTTPS pages leave mixed content to the browser).
        const origin = previewOrigin(req)
        const local = origin ? `'self' ${origin}` : "'self'"
        const external = origin?.startsWith('https:') ? 'https:' : 'https: http:'
        const sockets = origin?.startsWith('https:') ? 'https: wss:' : 'https: wss: http: ws:'
        headers['content-security-policy'] = mime.startsWith('text/html')
          ? [
              'sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads',
              "default-src 'none'",
              `base-uri ${local}`,
              "form-action 'none'",
              `script-src ${local} 'unsafe-inline' 'wasm-unsafe-eval' ${external} blob: data:`,
              `style-src ${local} 'unsafe-inline' ${external} data:`,
              `connect-src ${local} ${sockets} data: blob:`,
              `img-src ${local} ${external} data: blob:`,
              `font-src ${local} ${external} data:`,
              `media-src ${local} ${external} blob: data:`,
              `worker-src ${local} blob:`,
              `frame-src ${local} ${external}`,
            ].join('; ')
          : 'sandbox'
        if (range) {
          headers['content-length'] = range.end - range.start + 1
          headers['content-range'] = `bytes ${range.start}-${range.end}/${size}`
          res.writeHead(206, headers)
        } else {
          headers['content-length'] = size
          res.writeHead(200, headers)
        }
        if (req.method === 'HEAD') {
          res.end()
          return
        }
        const stream = file.createReadStream(
          range ? { start: range.start, end: range.end, autoClose: false } : { autoClose: false },
        )
        stream.on('error', () => res.destroy())
        res.once('close', () => stream.destroy())
        await new Promise<void>((resolveStream) => {
          stream.once('close', resolveStream)
          stream.once('end', resolveStream)
          stream.pipe(res)
        })
      } finally {
        await file.close().catch(() => undefined)
      }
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

/** The origin the preview is being served from, or undefined when the Host header is unusable. */
function previewOrigin(req: IncomingMessage): string | undefined {
  const host = req.headers.host
  if (!host || !/^(?:\[[0-9a-f:.]+\]|[a-z0-9._-]+)(?::\d{1,5})?$/i.test(host)) return undefined
  const encrypted = Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted)
  const forwarded = String(req.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    ?.trim()
    .toLowerCase()
  return `${encrypted || forwarded === 'https' ? 'https' : 'http'}://${host}`
}
