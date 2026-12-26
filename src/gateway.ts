import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { createServer as createSecureServer, Server as HttpsServer } from 'node:https'
import type { Duplex } from 'node:stream'
import { createSecureContext } from 'node:tls'
import type { WebSocket, WebSocketServer } from 'ws'
import { ACME_CHALLENGE_PREFIX } from './acme-certificate.js'
import { BOOT_PATH, type BootContext } from './boot.js'
import { DIRECT_SIGNAL_PATH } from './direct/protocol.js'
import { deviceCookieHeader, GatewayAuth } from './gateway/auth.js'
import { GatewayProxy, immutableAssetCacheControl } from './gateway/proxy.js'
import { GatewayRoutes } from './gateway/routes.js'
import type { AndroidApkDownloadHandler } from './host/android-apk.js'
import { isLoopback, json, sameOrigin } from './http.js'
import type { LanTlsMaterial } from './lan-tls.js'
import { DEVICE_MODEL_HEADER, type PairingService } from './pairing.js'
import { PREVIEW_WORKER_PATH } from './preview-worker.js'
import {
  APPLE_TOUCH_ICON_PATH,
  PWA_BADGE_PATH,
  PWA_ICON_PATH,
  PWA_MANIFEST_PATH,
  PWA_WORKER_PATH,
} from './pwa-paths.js'
import type { PublicAccess } from './public-access.js'
import { PUBLIC_NODE_PATH, type PublicNodeDiscovery } from './public-node.js'
import type { ManageRequestContext } from './shared/manage-contract.js'
import { PREVIEW_PREFIX, WorkspacePreviews } from './workspace-preview.js'

export { closeCode } from './gateway/proxy.js'
export { REMOTE_MARK } from './upstream-http.js'

export const MANAGE_PATH = '/api/dsh-remote-connect/manage'

type SessionRoute = 'lan' | 'public' | 'direct'

export interface GatewayOptions {
  onUsage?: (channel: 'browser' | 'app') => void
  pairing: PairingService
  upstreamOrigin: URL
  upstreamCookie: () => string
  manage: (
    input: Record<string, unknown>,
    local: boolean,
    callerDeviceId?: string,
    afterResponse?: (fn: () => void) => void,
    context?: ManageRequestContext,
  ) => Promise<unknown>
  /** The Host's own index page, rendered by the Host so the phone always runs its current version. */
  index: () => Promise<string>
  /** The boot script the page loads from {@link BOOT_PATH}, built per request from the plugin settings. */
  boot: (context?: BootContext) => string
  /** Addresses this computer can currently be reached at; read on every request, since they change with the network. */
  addresses?: () => string[]
  lanTls?: LanTlsMaterial
  /** Fixed-domain public entry: its domain admits the tunnel, and its mode turns on the double confirmation. */
  public?: () => PublicAccess | undefined
  /**
   * True while the public entry is a temporary tunnel: its pairings stay in memory and its cookie
   * expires with the working day instead of the usual 30 days.
   */
  ephemeral?: () => boolean
  /** Compress the WebSocket legs; a phone with a long session history spends most of its time here. */
  websocketCompression?: boolean
  /** Receives one diagnostic report per remote boot, also from devices that fail to pair. */
  onBootReport?: (
    report: Record<string, unknown>,
    device: { id: string; name: string } | undefined,
  ) => void | Promise<void>
  /** Public identity document at {@link PUBLIC_NODE_PATH}; a getter keeps route hints current. Absent means "not advertised". */
  discovery?: PublicNodeDiscovery | (() => PublicNodeDiscovery)
  /**
   * The direct line. Its offer is answered here, and the bridge's mark is resolved back to the
   * device it was bound to, so a direct request is admitted by the same rules as a remote one.
   */
  relayDevice?: (mark: string) => string | undefined
  direct?: {
    offer: (deviceId: string, sdp: string) => Promise<{ sessionId: string; sdp: string }>
    resolve: (mark: string) => string | undefined
    /** Which line this phone prefers; read per boot, because the panel may change it later. */
    preference?: () => 'lan' | 'public'
    /** Every channel bound to this device ends; called when the device is revoked. */
    closeDevice?: (deviceId: string) => void
  }
  /** LAN-only Android APK relay; when absent, `/rc/app-download/*` is not enabled. */
  androidApkDownload?: AndroidApkDownloadHandler
}

const ANDROID_APP_DOWNLOAD_PREFIX = '/rc/app-download/'
const HIGH_CARDINALITY_RATE_BUCKETS = new Set(['pair-request:ticket', 'pair-claim:ticket', 'boot-report:identity'])
const DEVICE_RATE_BUCKETS = new Set(['manage', 'direct-signal'])
const MAX_RATE_ENTRIES = 20_000

function clearDeviceCookieHeader(secure: boolean, ephemeral = false): string {
  return `dsh_rc=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure || ephemeral ? '; Secure' : ''}`
}

/** Any proxy/CDN forwarding header means the request did not originate on the LAN. */
export function hasForwardingHeaders(req: IncomingMessage): boolean {
  return Object.keys(req.headers).some((name) => {
    const lower = name.toLowerCase()
    return (
      lower === 'forwarded' ||
      lower === 'x-real-ip' ||
      lower.startsWith('x-forwarded-') ||
      lower.startsWith('cf-') ||
      lower === 'via' ||
      lower === 'true-client-ip' ||
      lower === 'x-client-ip' ||
      lower.startsWith('x-original-forwarded') ||
      lower === 'cdn-loop' ||
      lower.startsWith('fastly-') ||
      lower.startsWith('x-vercel-') ||
      lower.startsWith('x-nf-')
    )
  })
}
export function safePath(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//') || /[\x00-\x1f\\]/.test(path)) return false
  try {
    const pathname = path.split('?')[0]!
    let decoded = pathname
    for (let i = 0; i < 3; i++) {
      const next = decodeURIComponent(decoded)
      if (next === decoded) break
      decoded = next
    }
    return (
      !decoded.startsWith('//') &&
      !decoded.includes('\\') &&
      !/[\x00-\x1f]/.test(decoded) &&
      !decoded.split('/').some((part) => part === '..' || part === '.')
    )
  } catch {
    return false
  }
}

/** Authenticates every remote request before the privileged loopback leg. */
export class Gateway {
  private server?: Server | HttpsServer
  private lanTls?: LanTlsMaterial
  private readonly sockets = new Set<Duplex>()
  private readonly active = new Map<string, Set<() => void>>()
  private readonly routes = new Map<string, Map<WebSocket, SessionRoute>>()
  private readonly latencies = new Map<string, number>()
  // `ws` is loaded when the gateway is opened, not when the plugin is: most Host starts never open one.
  private ws!: typeof import('ws')
  private wss!: WebSocketServer
  private readonly rates = new Map<string, { count: number; until: number }>()
  private readonly deviceRates = new Map<string, { count: number; until: number }>()
  private readonly subjectRates = new Map<string, Map<string, { count: number; until: number }>>()
  private readonly authorities = new Set<string>()
  private readonly previews = new WorkspacePreviews()
  private readonly auth: GatewayAuth
  private readonly localRoutes: GatewayRoutes
  private readonly proxy: GatewayProxy
  port = 0
  constructor(private readonly options: GatewayOptions) {
    this.lanTls = options.lanTls
    this.auth = new GatewayAuth({ ...options, isLanDirect: (req) => this.isLanDirectRequest(req) })
    this.localRoutes = new GatewayRoutes(
      options,
      this.auth,
      () => !!this.lanTls,
      (bucket, subject, limit) => this.rate(bucket, subject, limit),
      () =>
        this.lanTls
          ? [this.lanTls.origin]
          : (this.options.addresses?.() ?? []).map((address) => `http://${address}:${this.port}`),
    )
    this.proxy = new GatewayProxy(
      options,
      this.auth,
      (deviceId, cancel) => this.track(deviceId, cancel),
      (deviceId, ms) => this.recordLatency(deviceId, ms),
    )
  }
  allowAuthority(authority: string): void {
    this.authorities.add(authority.toLowerCase())
  }
  private validHost(req: IncomingMessage): boolean {
    const host = req.headers.host?.toLowerCase()
    if (!host) return false
    if (this.lanTls) return host === new URL(this.lanTls.origin).host
    const publicHost = this.options.public?.()?.domain
    // Browsers omit the default HTTP port from Host, so :80 must compare equal to the bare name.
    const withoutHttpDefaultPort = (value: string): string =>
      this.port === 80 && value.endsWith(':80') ? value.slice(0, -3) : value
    const hostKey = withoutHttpDefaultPort(host)
    const publicHostKey = publicHost ? withoutHttpDefaultPort(new URL(publicHost).host.toLowerCase()) : undefined
    // A forwarded request must still carry the configured public Host. Accepting a rewritten
    // loopback Host here would serve GETs and then fail sameOrigin on every POST/WebSocket.
    // Loopback bridges authenticate with a mark and may carry stray hop headers from the relay.
    if (
      publicHostKey &&
      hasForwardingHeaders(req) &&
      hostKey !== publicHostKey &&
      !this.auth.directDevice(req) &&
      !this.auth.relayDevice(req)
    )
      return false
    return (
      [...this.authorities].some((authority) => withoutHttpDefaultPort(authority) === hostKey) ||
      publicHostKey === hostKey ||
      (this.options.addresses?.().some((address) => withoutHttpDefaultPort(`${address}:${this.port}`) === hostKey) ??
        false)
    )
  }
  async listen(host: '127.0.0.1' | '0.0.0.0', port = 0): Promise<number> {
    if (this.server) throw new Error('远程网关已启动。')
    if (this.lanTls && port !== Number(new URL(this.lanTls.origin).port || 443))
      throw new Error('局域网 HTTPS 监听端口必须与配置地址一致。')
    this.ws ??= await import('ws')
    this.wss ??= new this.ws.WebSocketServer({
      noServer: true,
      maxPayload: 32 * 1024 * 1024,
      perMessageDeflate: this.proxy.deflate,
      handleProtocols: (protocols, req) => this.proxy.protocolFor(req, protocols),
    })
    const listener = (req: IncomingMessage, res: ServerResponse): void => {
      void this.handle(req, res).catch(() => {
        if (!res.headersSent) json(res, 500, { error: '请求处理失败，请在本机查看状态。' })
        else res.destroy()
      })
    }
    const server = this.lanTls
      ? createSecureServer({ cert: this.lanTls.cert, key: this.lanTls.key }, listener)
      : createServer(listener)
    this.server = server
    server.on('connection', (socket) => {
      this.sockets.add(socket)
      socket.on('error', () => {})
      socket.once('close', () => this.sockets.delete(socket))
    })
    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => {})
      void this.upgrade(req, socket, head).catch(() => socket.destroy())
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, host, () => {
        server.off('error', reject)
        resolve()
      })
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('无法读取网关端口。')
    this.port = address.port
    if (!this.lanTls) {
      this.allowAuthority(`127.0.0.1:${this.port}`)
      this.allowAuthority(`localhost:${this.port}`)
    }
    return this.port
  }
  reloadLanCertificate(material: LanTlsMaterial): void {
    if (!(this.server instanceof HttpsServer) || !this.lanTls) throw new Error('局域网 HTTPS 尚未启动。')
    if (material.origin !== this.lanTls.origin) throw new Error('重新加载证书不能改变局域网 HTTPS 地址。')
    createSecureContext({ cert: material.cert, key: material.key })
    this.server.setSecureContext({ cert: material.cert, key: material.key })
    this.lanTls = material
  }
  private sameOrigin(req: IncomingMessage): boolean {
    return sameOrigin(req, this.lanTls?.origin)
  }
  private publicRequest(req: IncomingMessage): boolean {
    if (this.auth.relayDevice(req)) return true
    if (this.lanTls) return false
    const access = this.options.public?.()
    if (!access?.domain) return false
    if (req.headers.host?.toLowerCase() === new URL(access.domain).host.toLowerCase()) return true
    // Only trust forwarding headers when the immediate peer is a local reverse proxy on loopback.
    if (!isLoopback(req.socket.remoteAddress)) return false
    return Object.keys(req.headers).some(
      (name) =>
        name === 'forwarded' || name === 'x-real-ip' || name.startsWith('x-forwarded-') || name.startsWith('cf-'),
    )
  }
  private publicDomainRequest(req: IncomingMessage): boolean {
    const domain = this.options.public?.()?.domain
    if (!domain) return false
    try {
      return req.headers.host?.toLowerCase() === new URL(domain).host.toLowerCase()
    } catch {
      return false
    }
  }
  private isLanDirectRequest(req: IncomingMessage): boolean {
    return !this.publicRequest(req) && !this.publicDomainRequest(req) && !hasForwardingHeaders(req)
  }
  private track(deviceId: string, cancel: () => void): () => void {
    let set = this.active.get(deviceId)
    if (!set) {
      set = new Set()
      this.active.set(deviceId, set)
    }
    set.add(cancel)
    return () => {
      set!.delete(cancel)
      if (!set!.size) {
        this.active.delete(deviceId)
        this.latencies.delete(deviceId)
      }
    }
  }
  onlineIds(): string[] {
    return [...this.active.keys()]
  }
  route(id: string): SessionRoute | undefined {
    return [...(this.routes.get(id)?.values() ?? [])].at(-1)
  }
  latency(id: string): number | undefined {
    return this.active.has(id) ? this.latencies.get(id) : undefined
  }
  recordLatency(deviceId: string, ms: number, expectedRoute?: SessionRoute): void {
    if (!this.active.has(deviceId) || !Number.isFinite(ms) || ms <= 0) return
    const currentRoute = this.route(deviceId)
    if (expectedRoute && currentRoute && currentRoute !== expectedRoute) return
    this.latencies.set(deviceId, Math.max(1, Math.round(ms)))
  }
  revoke(id: string): void {
    this.routes.delete(id)
    this.latencies.delete(id)
    this.previews.revoke(id)
    this.options.direct?.closeDevice?.(id)
    for (const cancel of [...(this.active.get(id) ?? [])]) cancel()
    this.active.delete(id)
  }
  private rateIn(store: Map<string, { count: number; until: number }>, key: string, limit: number): boolean {
    const now = Date.now()
    if (store.size > 1024) {
      for (const [entryKey, row] of store) if (row.until < now) store.delete(entryKey)
    }
    let row = store.get(key)
    if (!row || row.until < now) {
      if (row) store.delete(key)
      if (store.size >= MAX_RATE_ENTRIES) {
        const oldest = store.keys().next().value
        if (oldest !== undefined) store.delete(oldest)
      }
      row = { count: 0, until: now + 60_000 }
      store.set(key, row)
    }
    return ++row.count <= limit
  }
  private rate(bucket: string, subject: string, limit: number): boolean {
    if (HIGH_CARDINALITY_RATE_BUCKETS.has(bucket)) {
      let store = this.subjectRates.get(bucket)
      if (!store) {
        store = new Map()
        this.subjectRates.set(bucket, store)
      }
      return this.rateIn(store, subject, limit)
    }
    if (DEVICE_RATE_BUCKETS.has(bucket)) {
      return this.rateIn(this.deviceRates, `${bucket}:${subject}`, limit)
    }
    return this.rateIn(this.rates, `${bucket}:${subject}`, limit)
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!safePath(req.url ?? '/') || !this.validHost(req)) {
      json(res, 403, { error: '不受信任的访问地址。' })
      return
    }
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    if (url.pathname === PUBLIC_NODE_PATH) {
      this.localRoutes.discovery(req, res)
      return
    }
    const publicRequest = this.publicRequest(req)
    if (
      this.options.androidApkDownload &&
      (url.pathname === '/rc/app-download' || url.pathname.startsWith(ANDROID_APP_DOWNLOAD_PREFIX))
    ) {
      // Never expose the LAN relay through a public tunnel, relay, public domain, or forwarded hop.
      if (publicRequest || this.publicDomainRequest(req) || hasForwardingHeaders(req)) {
        json(res, 404, { error: 'not found' })
        return
      }
      return this.localRoutes.androidApkDownload(req, res, url.pathname)
    }
    if (url.pathname.startsWith(ACME_CHALLENGE_PREFIX)) {
      if (!publicRequest) {
        json(res, 404, { error: 'not found' })
        return
      }
      return this.localRoutes.acme(req, res, url.pathname)
    }
    if (url.pathname === '/rc/health') {
      if (!publicRequest) {
        json(res, 404, { error: 'not found' })
        return
      }
      json(res, 200, { ok: true, service: 'dsh-remote-connect', instanceId: this.options.public?.()?.instanceId })
      return
    }
    if (url.pathname === PWA_MANIFEST_PATH) {
      this.localRoutes.pwaManifest(req, res)
      return
    }
    if (url.pathname === PWA_ICON_PATH || url.pathname === APPLE_TOUCH_ICON_PATH || url.pathname === PWA_BADGE_PATH) {
      this.localRoutes.pwaIcon(req, res)
      return
    }
    if (url.pathname === '/pair' && req.method === 'GET') {
      this.localRoutes.pairingPage(req, res, publicRequest)
      return
    }
    if (url.pathname === '/rc/pair/request' || url.pathname === '/rc/pair/claim') {
      if (req.method !== 'POST' || !this.sameOrigin(req)) {
        json(res, 403, { error: '需要同源 POST 请求。' })
        return
      }
      return this.localRoutes.pair(req, res, url, publicRequest)
    }
    if (url.pathname === '/rc/public-credential') {
      if (req.method !== 'POST' || !publicRequest) {
        json(res, 403, { error: '仅允许通过公网 HTTPS 兑换凭据。' })
        return
      }
      if (!this.rate('public-credential', req.socket.remoteAddress ?? 'unknown', 20)) {
        json(res, 429, { error: '请求过于频繁，请稍后再试。' })
        return
      }
      return this.localRoutes.redeemPublicCredential(req, res)
    }
    // A boot that only fails on the phone would otherwise be undebuggable: accept one small
    // diagnostic report per page load even from unpaired devices, and note who did report.
    if (url.pathname === '/rc/boot-report') {
      if (req.method !== 'POST' || !this.sameOrigin(req)) {
        json(res, 403, { error: '需要同源 POST 请求。' })
        return
      }
      return this.localRoutes.bootReport(req, res)
    }
    if (url.pathname.startsWith(PREVIEW_PREFIX)) {
      const preview = this.previews.match(url.pathname)
      // Images and styles from an opaque origin may be marked cross-site without an Origin
      // header. The unguessable, read-only capability path is their authorization.
      if (
        !['GET', 'HEAD'].includes(req.method ?? '') ||
        (req.headers.origin && req.headers.origin !== 'null' && !this.sameOrigin(req))
      ) {
        json(res, 403, { error: '拒绝跨站请求。' })
        return
      }
      if (!preview) {
        json(res, 404, { error: '预览已过期，请在对话中重新打开。' })
        return
      }
      const untrack = this.track(preview.deviceId, () => {
        req.destroy()
        res.destroy()
      })
      res.once('close', untrack)
      await this.previews.serve(preview, req, res)
      return
    }
    const authorization = this.auth.authenticate(req, true, { allowLanScoped: this.isLanDirectRequest(req) })
    if (!authorization) {
      this.localRoutes.deny(req, res, url)
      return
    }
    const { device, source } = authorization
    // Arriving from elsewhere may only open the app page itself; that reads nothing and changes nothing.
    const opening =
      req.method === 'GET' &&
      req.headers['sec-fetch-mode'] === 'navigate' &&
      req.headers['sec-fetch-dest'] === 'document' &&
      (url.pathname === '/' || url.pathname === '/index.html')
    if (!this.sameOrigin(req) && !opening) {
      json(res, 403, { error: '拒绝跨站请求。' })
      return
    }
    const pathname = decodeURIComponent(url.pathname)
    // A paired DshCarry app visiting the app page or the panel may heal an old `· Firefox` name.
    if (pathname === '/' || pathname === '/index.html' || pathname === MANAGE_PATH) {
      const reported = req.headers[DEVICE_MODEL_HEADER]
      this.options.pairing.syncAppDeviceName(
        device.id,
        req.headers['user-agent'] ?? '',
        Array.isArray(reported) ? reported[0] : reported,
      )
    }
    if (url.pathname === '/rc/lan-credential') {
      if (
        req.method !== 'POST' ||
        !((source === 'cookie' && authorization.scope === 'primary') || source === 'relay')
      ) {
        json(res, 403, { error: '需要主凭据或中继会话才能签发局域网凭据。' })
        return
      }
      if (!this.rate('lan-credential', device.id, 20)) {
        json(res, 429, { error: '请求过于频繁，请稍后再试。' })
        return
      }
      return this.localRoutes.issueLanCredential(req, res, device.id)
    }
    if (url.pathname === '/rc/ping' && req.method === 'GET') {
      res.writeHead(204, { 'cache-control': 'no-store' })
      res.end()
      return
    }
    if (url.pathname === DIRECT_SIGNAL_PATH) {
      return this.localRoutes.directSignal(req, res, device.id, source === 'direct', () =>
        this.rate('direct-signal', device.id, 120),
      )
    }
    const immutableStaticRequest =
      (req.method === 'GET' || req.method === 'HEAD') && immutableAssetCacheControl(req.url) !== undefined
    const cookieSecure = !!this.lanTls || publicRequest
    // Renew the browser expiry along with the durable 30-day idle authorization; a temporary entry
    // renews only its 24-hour cookie, because the authorization itself dies with this process.
    // Never emit Set-Cookie on public immutable static assets, and let manage decide between renew
    // and cookie clearing (e.g. unpairSelf).
    if (source === 'cookie' && !immutableStaticRequest && pathname !== MANAGE_PATH) {
      res.setHeader('set-cookie', deviceCookieHeader(authorization.credential, cookieSecure, device.ephemeral))
    }
    const untrack = this.track(device.id, () => {
      req.destroy()
      res.destroy()
    })
    res.once('close', untrack)
    if (pathname === MANAGE_PATH) {
      if (!this.rate('manage', device.id, 300)) {
        json(res, 429, { error: '请求过于频繁，请稍后再试。' })
        return
      }
      // Only a paired browser cookie arriving directly over the LAN may use LAN relay downloads.
      const lanDirect =
        source === 'cookie' && !publicRequest && !this.publicDomainRequest(req) && !hasForwardingHeaders(req)
      const context: ManageRequestContext = { lanDirect }
      if (lanDirect) {
        const origin = this.lanTls?.origin ?? (req.headers.host ? `http://${req.headers.host}` : undefined)
        if (origin) context.origin = origin
      }
      return this.localRoutes.manage(
        req,
        res,
        device.id,
        context,
        source === 'cookie'
          ? {
              renew: deviceCookieHeader(authorization.credential, cookieSecure, device.ephemeral),
              clear: clearDeviceCookieHeader(cookieSecure, device.ephemeral),
            }
          : undefined,
      )
    }
    if (url.pathname === '/rc/preview-access') {
      return this.previews.access(url, req, res, device.id)
    }
    if (url.pathname === '/rc/workspace-file') {
      await this.previews.serveFile(url, req, res, device.id, source === 'direct')
      return
    }
    if (url.pathname === PWA_WORKER_PATH && source !== 'direct') {
      this.localRoutes.pwaWorker(req, res)
      return
    }
    if (url.pathname === PREVIEW_WORKER_PATH && this.options.direct && !this.lanTls && source !== 'direct') {
      this.localRoutes.previewWorker(req, res)
      return
    }
    if (url.pathname === BOOT_PATH) {
      this.localRoutes.bootScript(req, res, url, publicRequest)
      return
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const channel = /\bDshCarry\//.test(req.headers['user-agent'] ?? '') ? 'app' : 'browser'
      res.once('finish', () => {
        if (res.statusCode === 200) this.options.onUsage?.(channel)
      })
      return this.localRoutes.index(req, res, url, publicRequest)
    }
    this.proxy.http(req, res, device.id)
  }

  private async upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const device = this.auth.authenticate(req, false, { allowLanScoped: this.isLanDirectRequest(req) })?.device
    if (!device || !this.validHost(req) || !this.sameOrigin(req) || !safePath(req.url ?? '/')) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    const url = new URL(req.url ?? '/', 'http://gateway.invalid')
    if (url.pathname === '/rc/sse') {
      const target = url.searchParams.get('path') ?? ''
      if (!safePath(target) || target.startsWith('/rc/') || decodeURIComponent(target.split('?')[0]!) === MANAGE_PATH) {
        socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
        return
      }
      this.wss.handleUpgrade(req, socket, head, (ws) =>
        this.proxy.sse(req, ws, target, url.searchParams.get('lastEventId') ?? '', device.id),
      )
      return
    }
    const route = this.auth.directDevice(req) ? 'direct' : this.publicRequest(req) ? 'public' : 'lan'
    this.proxy.websocket(req, socket, head, url, device.id, { ws: this.ws, wss: this.wss, route }, (ws) => {
      if (url.pathname === '/api/remote.mux') {
        let sessions = this.routes.get(device.id)
        if (!sessions) {
          sessions = new Map()
          this.routes.set(device.id, sessions)
        }
        const activeSessions = sessions
        const previousRoute = this.route(device.id)
        activeSessions.set(ws, route)
        if (previousRoute && previousRoute !== route) this.latencies.delete(device.id)
        ws.once('close', () => {
          const routeBeforeClose = this.route(device.id)
          activeSessions.delete(ws)
          if (!activeSessions.size && this.routes.get(device.id) === activeSessions) this.routes.delete(device.id)
          if (routeBeforeClose !== this.route(device.id)) this.latencies.delete(device.id)
        })
      }
    })
  }

  async close(): Promise<void> {
    this.previews.clear()
    this.proxy.clearCache()
    for (const id of [...this.active.keys()]) this.revoke(id)
    for (const socket of this.sockets) socket.destroy()
    for (const socket of this.wss?.clients ?? []) socket.terminate()
    const server = this.server
    this.server = undefined
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
    this.port = 0
    this.latencies.clear()
    this.authorities.clear()
  }
}
