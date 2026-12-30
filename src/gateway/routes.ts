import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { gzipSync } from 'node:zlib'
import { ACME_CHALLENGE_PREFIX } from '../acme-certificate.js'
import { BOOT_PATH, bootVersion, injectBoot, type BootContext } from '../boot.js'
import { DIRECT_SIGNAL_PATH } from '../direct/protocol.js'
import type { GatewayOptions } from '../gateway.js'
import { fingerprintGroupsOf } from '../host-identity.js'
import type { AndroidApkDownloadFile } from '../host/android-apk.js'
import { body, gzipFor, isLoopback, json } from '../http.js'
import { DEVICE_MODEL_HEADER, type Device, PairingError } from '../pairing.js'
import {
  appUpgradeRequiredPage,
  deniedPage,
  pairingPage,
  unavailablePage,
  type PageLanguage,
  type PairingNode,
} from '../pages.js'
import { PUBLIC_NODE_PROTOCOL_V2, type PublicNodeIdentityFields } from '../public-node.js'
import { unifiedWorkerScript } from '../pwa-paths.js'
import { PWA_MANIFEST, readPwaIcon } from '../remote/pwa-assets.js'
import { LocalizedManageError, type ManageRequestContext } from '../shared/manage-contract.js'
import { deviceCookieHeader, deviceCookieMaxAge, type GatewayAuth } from './auth.js'

function pageLanguage(req: IncomingMessage): PageLanguage {
  const preferred = req.headers['accept-language']?.split(',')[0]?.trim()
  return preferred && !/^zh\b/i.test(preferred) ? 'en' : 'zh'
}

function rejectOutdatedApp(res: ServerResponse, minAppVersion: string): void {
  json(res, 426, { error: '请先将 Android 客户端升级至最新版本。', code: 'app_update_required', minAppVersion })
}

const PAIR_LIMITS = {
  request: { ticket: 120, global: 1200 },
  claim: { ticket: 1000, global: 6000 },
} as const
const BOOT_REPORT_IDENTITY_LIMIT = 30
const BOOT_REPORT_GLOBAL_LIMIT = 600

export class GatewayRoutes {
  private readonly bootCache = new Map<string, { version: string; etag: string; body: Buffer; gzipped?: Buffer }>()

  constructor(
    private readonly options: GatewayOptions,
    private readonly auth: GatewayAuth,
    private readonly hasLanTls: () => boolean,
    private readonly rate: (bucket: string, subject: string, limit: number) => boolean,
    private readonly lanOrigins: () => string[],
  ) {}

  private digest(value: string): string {
    return createHash('sha256').update(value).digest('base64url')
  }

  /** Only a direct peer address is a real client identity; loopback is the shared local proxy. */
  private realClientIp(req: IncomingMessage): string | undefined {
    const address = req.socket.remoteAddress
    return address && !isLoopback(address) ? address : undefined
  }

  private allowPair(isClaim: boolean, credential: unknown, req: IncomingMessage): boolean {
    const limits = isClaim ? PAIR_LIMITS.claim : PAIR_LIMITS.request
    const bucket = isClaim ? 'pair-claim' : 'pair-request'
    const ip = this.realClientIp(req)
    if (typeof credential === 'string' && credential && credential.length <= 512) {
      if (!this.rate(`${bucket}:ticket`, this.digest(credential), limits.ticket)) return false
      // Credential-bearing traffic is isolated per ticket. Behind a local reverse proxy every
      // client shares loopback, so keep a generous shared ceiling there to block random-ticket floods.
      return ip
        ? this.rate(bucket, `global:${ip}`, limits.global)
        : this.rate(bucket, 'proxy-ceiling:loopback', limits.global * 6)
    }
    return this.rate(bucket, ip ? `global:${ip}` : 'fallback:loopback', limits.global)
  }

  private allowBootReport(input: Record<string, unknown>, deviceId: string | undefined, req: IncomingMessage): boolean {
    const identity = deviceId
      ? `device:${deviceId}`
      : typeof input.hostId === 'string' && input.hostId
        ? `host:${input.hostId}`
        : typeof input.origin === 'string' && input.origin
          ? `origin:${input.origin}`
          : undefined
    if (identity && !this.rate('boot-report:identity', this.digest(identity), BOOT_REPORT_IDENTITY_LIMIT)) return false
    const ip = this.realClientIp(req)
    if (ip) return this.rate('boot-report', `global:${ip}`, BOOT_REPORT_GLOBAL_LIMIT)
    // Reports with a device/origin identity are bounded per identity, plus a generous loopback
    // proxy ceiling so random forged identities cannot flood the limiter indefinitely.
    return identity
      ? this.rate('boot-report', 'proxy-ceiling:loopback', BOOT_REPORT_GLOBAL_LIMIT * 6)
      : this.rate('boot-report', 'fallback:loopback', BOOT_REPORT_GLOBAL_LIMIT)
  }

  async acme(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
    const name = pathname.slice(ACME_CHALLENGE_PREFIX.length),
      directory = this.options.public?.()?.challengeDir
    if (req.method !== 'GET' || !directory || !/^[A-Za-z0-9_-]{1,128}$/.test(name)) {
      json(res, 404, { error: 'not found' })
      return
    }
    try {
      const content = await readFile(join(directory, name))
      res.writeHead(200, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      })
      res.end(content)
    } catch {
      json(res, 404, { error: 'not found' })
    }
  }

  /**
   * The discovery document is public by design: an unpaired device must be able to learn what this
   * node is. It still sits behind safePath/validHost and answers only this exact path with GET/HEAD,
   * so it cannot become a way around pairing for any other route.
   */
  discovery(req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: '发现接口只支持 GET 或 HEAD。' })
      return
    }
    const document = this.options.discovery
    if (!document) {
      json(res, 404, { error: 'not found' })
      return
    }
    const payload = JSON.stringify(document)
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'content-length': Buffer.byteLength(payload),
    })
    // HEAD reports the bytes a GET would return without sending them.
    res.end(req.method === 'HEAD' ? undefined : payload)
  }
  /** This computer's own identity as the discovery document names it: protocol-2 `node`, protocol-1 flat fields. */
  hostIdentity(): PublicNodeIdentityFields | undefined {
    const discovery = this.options.discovery
    if (!discovery) return undefined
    if (discovery.protocol === PUBLIC_NODE_PROTOCOL_V2) {
      const node = discovery.node
      return node ? { id: node.id, fingerprint: node.fingerprint } : undefined
    }
    return discovery.hostId && discovery.fingerprint
      ? { id: discovery.hostId, fingerprint: discovery.fingerprint }
      : undefined
  }
  /** The public pairing page shows the node before anything is sent; LAN pages stay as they were. */
  private pairingNode(): PairingNode | undefined {
    const discovery = this.options.discovery
    const identity = this.hostIdentity()
    if (!discovery || !identity || this.hasLanTls()) return undefined
    return {
      name: discovery.name,
      kind: discovery.kind,
      fingerprint: identity.fingerprint,
      fingerprintGroups: fingerprintGroupsOf(identity.fingerprint),
      publicKey: discovery.node?.publicKey ?? null,
      protocol: discovery.protocol,
    }
  }
  private bootContext(publicRequest: boolean, offerDirect: boolean): BootContext {
    const direct =
      offerDirect && this.options.direct && !this.hasLanTls()
        ? { signal: DIRECT_SIGNAL_PATH, preference: this.options.direct.preference?.() ?? 'lan' }
        : undefined
    return {
      entry: publicRequest ? 'public' : 'lan',
      fingerprint: this.hostIdentity()?.fingerprint,
      ...(direct ? { direct } : {}),
    }
  }
  pairingPage(req: IncomingMessage, res: ServerResponse, publicRequest: boolean): void {
    // The public page starts with what node it reached: the browser and the computer each confirm
    // this same identity before any device cookie is issued. A LAN page keeps its single QR flow.
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY',
    })
    res.end(pairingPage(publicRequest ? this.pairingNode() : undefined, pageLanguage(req)))
  }

  async pair(req: IncomingMessage, res: ServerResponse, url: URL, publicRequest: boolean): Promise<void> {
    const isClaim = url.pathname.endsWith('/claim')
    let input: Record<string, unknown>
    try {
      input = await body(req)
    } catch (error) {
      if (!this.allowPair(isClaim, undefined, req)) {
        json(res, 429, { error: '请求过于频繁，请稍后再试。', code: 'pairing_busy' })
        return
      }
      const message = error instanceof Error ? error.message : '配对失败。'
      this.options.pairing.reportFailure('', message)
      json(res, 400, { error: message })
      return
    }
    if (!this.allowPair(isClaim, isClaim ? input.id : input.token, req)) {
      json(res, 429, { error: '请求过于频繁，请稍后再试。', code: 'pairing_busy' })
      return
    }
    try {
      if (url.pathname.endsWith('/request')) {
        // The public page confirms this host's fingerprint before it asks for a ticket. A page that
        // cannot show the same fingerprint as this gateway (a proxy, a stale copy) is refused, and
        // the panel learns why instead of waiting for a pairing that will never be approved.
        if (publicRequest) {
          const expected = this.hostIdentity()?.fingerprint
          if (!expected || String(input.fingerprint ?? '') !== expected) {
            const reason = '配对页面的主机指纹与这台电脑不一致，请重新打开配对页。'
            this.options.pairing.reportFailure(
              '',
              reason,
              'The host fingerprint does not match. Reopen the pairing page.',
            )
            json(res, 403, { error: reason, code: 'fingerprint_mismatch' })
            return
          }
        }
        const reported = req.headers[DEVICE_MODEL_HEADER]
        const model =
          typeof input.model === 'string' && input.model.trim()
            ? input.model
            : Array.isArray(reported)
              ? reported[0]
              : reported
        json(
          res,
          200,
          this.options.pairing.request(
            String(input.token ?? ''),
            req.headers['user-agent'] ?? '',
            req.headers.host,
            model,
            publicRequest ? 'public' : 'lan',
            publicRequest,
            (publicRequest || typeof input.publicBootstrapKey === 'string') && this.options.ephemeral?.() === true,
            typeof input.retryKey === 'string' ? input.retryKey : undefined,
            !publicRequest && typeof input.publicBootstrapKey === 'string' ? input.publicBootstrapKey : undefined,
          ),
        )
      } else {
        const result = this.options.pairing.claim(String(input.id ?? ''), String(input.key ?? ''))
        if (result.credential)
          res.setHeader(
            'set-cookie',
            deviceCookieHeader(
              req,
              result.credential,
              this.hasLanTls() || publicRequest,
              result.ephemeral,
              result.lanScoped,
            ),
          )
        json(res, 200, { state: result.state })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '配对失败。'
      // Ticket expired or already used: the browser is told, and so is the panel.
      this.options.pairing.reportFailure('', message)
      json(res, error instanceof PairingError && error.code === 'pairing_busy' ? 429 : 400, {
        error: message,
        ...(error instanceof PairingError ? { code: error.code } : {}),
      })
    }
  }

  /** Authenticated capability discovery. One grant covers this computer's NICs, never its public entry. */
  async connection(req: IncomingMessage, res: ServerResponse, device: Device): Promise<void> {
    const fingerprint = this.hostIdentity()?.fingerprint
    const lanOrigins = this.lanOrigins()
    if (!fingerprint || !lanOrigins.length) return json(res, 404, { error: 'unavailable' })
    const input = await body(req, 512).catch(() => null)
    if (input?.version !== 1 || (input.fingerprint && input.fingerprint !== fingerprint))
      return json(res, 409, { error: 'identity mismatch' })
    // Bind a new HTTPS alias to the actual host key. Public discovery alone cannot merge records.
    const domain = this.options.public?.()?.domain
    const origin = domain && URL.parse(domain)?.origin
    const publicKey = this.options.discovery?.node?.publicKey
    const signature =
      origin && publicKey && typeof input.nonce === 'string' && /^[a-f0-9]{32}$/.test(input.nonce)
        ? this.options.signConnection?.(`dsh-connection-v1\n${origin}\n${fingerprint}\n${device.id}\n${input.nonce}`)
        : undefined
    const info = {
      fingerprint,
      lanOrigins,
      deviceId: device.id,
      maxAge: deviceCookieMaxAge(device.ephemeral),
      ...(signature ? { publicKey, signature } : {}),
    }
    // An HTTPS refresh can update addresses without rotating a working LAN cookie.
    if (device.lanHash && input.known === this.digest(device.lanHash)) return json(res, 200, info)
    const credential = this.options.pairing.issueLanCredential(device.id)
    if (!credential) return json(res, 403, { error: 'unavailable' })
    json(res, 200, { ...info, credential })
  }

  lanProof(req: IncomingMessage, res: ServerResponse): void {
    const id = req.headers['x-dsh-device']
    const nonce = req.headers['x-dsh-challenge']
    const origin = URL.parse(`${this.hasLanTls() ? 'https' : 'http'}://${req.headers.host}`)?.origin
    if (
      typeof id !== 'string' ||
      typeof nonce !== 'string' ||
      !/^[a-f0-9]{32}$/.test(nonce) ||
      !origin ||
      !this.lanOrigins().some((raw) => URL.parse(raw)?.origin === origin)
    ) {
      json(res, 403, { error: 'unavailable' })
      return
    }
    const proof = this.options.pairing.lanProof(id, nonce, origin)
    if (proof) json(res, 200, { proof })
    else json(res, 403, { error: 'unavailable' })
  }

  /** Issues an independent LAN-scoped credential; the caller must not attach a Set-Cookie header. */
  issueLanCredential(res: ServerResponse, deviceId: string): void {
    const credential = this.options.pairing.issueLanCredential(deviceId)
    if (!credential) {
      json(res, 403, { error: '设备尚未配对或授权已撤销。' })
      return
    }
    json(res, 200, { credential, lanOrigins: this.lanOrigins() })
  }

  /** Redeems the one-time EC P-256 bootstrap key over HTTPS for the primary credential. */
  async redeemPublicCredential(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const fingerprint = this.hostIdentity()?.fingerprint
    let publicOrigin: string
    try {
      publicOrigin = new URL(this.options.public?.()?.domain ?? '').origin
    } catch {
      publicOrigin = ''
    }
    if (!fingerprint || !publicOrigin) {
      json(res, 403, { error: '无法确认主机身份或公网入口。' })
      return
    }
    let input: Record<string, unknown>
    try {
      input = await body(req)
    } catch {
      json(res, 400, { error: '请求格式不正确。' })
      return
    }
    const { deviceId, timestamp, nonce, signature } = input
    if (
      typeof deviceId !== 'string' ||
      typeof timestamp !== 'number' ||
      typeof nonce !== 'string' ||
      typeof signature !== 'string'
    ) {
      json(res, 403, { error: '凭据兑换校验失败。' })
      return
    }
    const message = `v1\n${fingerprint}\n${publicOrigin}\n${deviceId}\n${timestamp}\n${nonce}`
    const credential = this.options.pairing.redeemPublicCredential(deviceId, { timestamp, nonce, signature }, message)
    if (!credential) {
      json(res, 403, { error: '凭据兑换校验失败。' })
      return
    }
    json(res, 200, { credential, maxAge: deviceCookieMaxAge(this.options.ephemeral?.()) })
  }

  async bootReport(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const reporter = this.auth.authenticate(req)?.device
    let input: Record<string, unknown> = {}
    try {
      input = await body(req, 8192)
    } catch {
      /* a malformed report is dropped, never a reason to fail the page */
    }
    if (!this.allowBootReport(input, reporter?.id, req)) {
      json(res, 429, { error: '请求过于频繁，请稍后再试。' })
      return
    }
    if (reporter) {
      // The native bridge reports the real phone name on startup. Only auto-generated names heal;
      // names the user chose themselves are never overwritten here.
      this.options.pairing.syncAppDeviceName(
        reporter.id,
        req.headers['user-agent'] ?? '',
        typeof input.deviceName === 'string' ? input.deviceName : undefined,
      )
    }
    try {
      await this.options.onBootReport?.(input, reporter ? { id: reporter.id, name: reporter.name } : undefined)
    } catch {
      /* a malformed report is dropped, never a reason to fail the page */
    }
    res.writeHead(204)
    res.end()
  }

  deny(req: IncomingMessage, res: ServerResponse, url: URL): void {
    const revoked = this.options.pairing.wasRevoked(this.auth.credential(req))
    if (revoked) res.setHeader('x-dsh-access', 'revoked')
    if (req.headers.accept?.includes('text/html') && req.method === 'GET') {
      // A fallback landing without a LAN authorization is told to scan again on this same computer.
      const language = pageLanguage(req)
      const reason =
        url.searchParams.get('rc') === 'lan'
          ? language === 'en'
            ? 'This device has no LAN authorization for this computer.'
            : '这台设备没有这台电脑的局域网授权，不能从外网连接自动切换。'
          : undefined
      res.writeHead(403, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(deniedPage(reason, language, revoked))
    } else json(res, 403, { error: '设备尚未配对或授权已撤销。', code: 'unpaired' })
    req.resume()
  }

  async directSignal(
    req: IncomingMessage,
    res: ServerResponse,
    deviceId: string,
    direct: boolean,
    rate: () => boolean,
  ): Promise<void> {
    if (!this.options.direct) {
      json(res, 404, { error: '直连未启用。' })
      return
    }
    if (req.method === 'GET') {
      res.writeHead(204, {
        'cache-control': 'no-store',
        'x-dsh-line-preference': this.options.direct.preference?.() ?? 'lan',
      })
      res.end()
      return
    }
    if (req.method !== 'POST' || direct) {
      json(res, 403, { error: '需要浏览器同源配对会话。' })
      return
    }
    if (!rate()) {
      json(res, 429, { error: '请求过于频繁，请稍后再试。' })
      return
    }
    try {
      const input = await body(req)
      if (input.op !== 'offer') {
        json(res, 400, { error: '未知的直连操作。' })
        return
      }
      json(res, 200, await this.options.direct.offer(deviceId, String(input.sdp ?? '')))
    } catch (error) {
      json(res, 400, { error: error instanceof Error ? error.message : '直连协商失败。' })
    }
  }

  upgradeRequired(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
    { installedVersion, minAppVersion }: { installedVersion: string; minAppVersion: string },
  ): void {
    if (req.method !== 'GET' || (path !== '/' && path !== '/index.html' && path !== BOOT_PATH)) {
      rejectOutdatedApp(res, minAppVersion)
      return
    }

    // v1.4 only refreshes a cached "/" for a changed shell. Cache a neutral navigation,
    // never a decision tied to one app or computer. A missing boot script takes the same path.
    const recheck = 'location.replace("/index.html" + location.search + location.hash)'
    res.writeHead(200, {
      'content-type': path === BOOT_PATH ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8',
      ...(path === '/' && { 'x-dsh-shell': '1' }),
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY',
    })
    if (path === BOOT_PATH) res.end(recheck)
    else if (path === '/') res.end(`<!doctype html><script>${recheck}</script>`)
    else res.end(appUpgradeRequiredPage(installedVersion, minAppVersion, pageLanguage(req)))
  }

  async manage(
    req: IncomingMessage,
    res: ServerResponse,
    callerDeviceId: string,
    context?: ManageRequestContext,
    cookies?: { renew: string | string[]; clear: string | string[] },
    requiredAppVersion?: string,
  ): Promise<void> {
    if (req.method !== 'POST') {
      json(res, 405, { error: 'POST only' })
      return
    }
    const afterResponse = (fn: () => void): void => {
      let done = false
      const run = () => {
        if (done) return
        done = true
        fn()
      }
      if (res.writableFinished) run()
      else {
        res.once('finish', run)
        res.once('close', run)
      }
    }
    let action: unknown
    try {
      const input = await body(req)
      action = input.action
      if (requiredAppVersion && action !== 'androidAppInfo' && action !== 'androidAppPrepareLan')
        return rejectOutdatedApp(res, requiredAppVersion)
      if (action === 'status' && input.mobile === true && typeof input.since === 'number') {
        if (res.destroyed) return
        const wait = new AbortController()
        res.once('close', () => wait.abort())
        context = { ...context, signal: wait.signal }
      }
      const result = await this.options.manage(input, false, callerDeviceId, afterResponse, context)
      if (res.destroyed) return
      if (cookies) {
        res.setHeader('set-cookie', action === 'unpairSelf' ? cookies.clear : cookies.renew)
      }
      json(res, 200, result)
    } catch (error) {
      if (res.destroyed) return
      if (cookies && action !== 'unpairSelf') {
        res.setHeader('set-cookie', cookies.renew)
      }
      if (error instanceof LocalizedManageError) {
        json(res, error.status, error.toPayload())
      } else {
        json(res, 400, { error: error instanceof Error ? error.message : '操作失败。' })
      }
    }
  }

  /** LAN-only capability download: exact single-segment token, GET only, no token in errors/logs. */
  async androidApkDownload(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
    const handler = this.options.androidApkDownload
    if (!handler) {
      json(res, 404, { error: 'not found' })
      return
    }
    if (req.method !== 'GET') {
      res.setHeader('allow', 'GET')
      json(res, 405, { error: 'Method Not Allowed' })
      return
    }
    const match = /^\/rc\/app-download\/([A-Za-z0-9_-]{43})$/.exec(pathname)
    if (!match) {
      json(res, 404, { error: 'not found' })
      return
    }
    let file: AndroidApkDownloadFile | undefined
    try {
      file = handler.resolveDownload(match[1]!)
    } catch {
      file = undefined
    }
    if (!file) {
      json(res, 404, { error: 'not found' })
      return
    }
    const filename = file.filename.replace(/[^A-Za-z0-9._-]/g, '_')
    if (!filename) {
      json(res, 404, { error: 'not found' })
      return
    }
    let info: Awaited<ReturnType<typeof stat>>
    try {
      info = await stat(file.path)
    } catch {
      json(res, 404, { error: 'not found' })
      return
    }
    if (!info.isFile() || info.size !== file.size) {
      json(res, 404, { error: 'not found' })
      return
    }
    res.writeHead(200, {
      'content-type': 'application/vnd.android.package-archive',
      'content-disposition': `attachment; filename="${filename}"`,
      'content-length': String(info.size),
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    })
    const stream = createReadStream(file.path)
    try {
      await pipeline(stream, res)
    } catch {
      stream.destroy()
      if (!res.destroyed) res.destroy()
    }
  }

  pwaManifest(req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'GET only' })
      return
    }
    res.writeHead(200, {
      'content-type': 'application/manifest+json; charset=utf-8',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      'content-length': Buffer.byteLength(PWA_MANIFEST),
    })
    res.end(req.method === 'HEAD' ? undefined : PWA_MANIFEST)
  }

  async pwaIcon(req: IncomingMessage, res: ServerResponse, file: string): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'GET only' })
      return
    }
    const logo = await readPwaIcon(file)
    if (!logo) {
      json(res, 404, { error: 'not found' })
      return
    }
    res.writeHead(200, {
      'content-type': 'image/png',
      'cache-control': 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
      'content-length': logo.byteLength,
    })
    res.end(req.method === 'HEAD' ? undefined : logo)
  }

  pwaWorker(req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'GET only' })
      return
    }
    res.writeHead(200, {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-store',
      'service-worker-allowed': '/',
      'x-content-type-options': 'nosniff',
    })
    res.end(req.method === 'HEAD' ? undefined : unifiedWorkerScript())
  }

  private preparedBoot(
    req: IncomingMessage,
    publicRequest: boolean,
  ): { version: string; etag: string; body: Buffer; gzipped: () => Buffer } {
    const script = this.options.boot(
      this.bootContext(publicRequest, publicRequest || isLoopback(req.socket.remoteAddress)),
    )
    let entry = this.bootCache.get(script)
    if (!entry) {
      if (this.bootCache.size >= 8) {
        const oldest = this.bootCache.keys().next().value
        if (oldest !== undefined) this.bootCache.delete(oldest)
      }
      const version = bootVersion(script)
      entry = { version, etag: `"${version}"`, body: Buffer.from(script, 'utf8') }
      this.bootCache.set(script, entry)
    }
    const cached = entry
    return {
      version: cached.version,
      etag: cached.etag,
      body: cached.body,
      gzipped: () => {
        cached.gzipped ??= gzipSync(cached.body)
        return cached.gzipped
      },
    }
  }

  bootScript(req: IncomingMessage, res: ServerResponse, url: URL, publicRequest: boolean): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'GET only' })
      return
    }
    // This is a blocking script in the page head. When the page requests the exact content
    // fingerprint (`?v=<hash>`), allow immutable private caching to eliminate the 304 round-trip;
    // unversioned or mismatched requests stay on `private, no-cache` + ETag revalidation.
    const prepared = this.preparedBoot(req, publicRequest)
    const versionMatch = url.searchParams.get('v') === prepared.version
    const cacheControl = versionMatch ? 'private, max-age=31536000, immutable' : 'private, no-cache'
    const useGzip = gzipFor(req, 'text/javascript; charset=utf-8')
    if (req.headers['if-none-match'] === prepared.etag) {
      res.writeHead(304, {
        'cache-control': cacheControl,
        etag: prepared.etag,
        vary: 'accept-encoding',
      })
      res.end()
      return
    }
    const payload = useGzip ? prepared.gzipped() : prepared.body
    res.writeHead(200, {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': cacheControl,
      etag: prepared.etag,
      vary: 'accept-encoding',
      ...(useGzip ? { 'content-encoding': 'gzip' } : {}),
      'content-length': payload.byteLength,
      'x-content-type-options': 'nosniff',
    })
    res.end(req.method === 'HEAD' ? undefined : payload)
  }

  async index(req: IncomingMessage, res: ServerResponse, url: URL, publicRequest: boolean): Promise<void> {
    // `?ui=custom` and `?ui=native` were two phone interfaces in earlier releases; the phone now
    // shows the Host's own page, and a saved link or QR code must not 404 on the way there.
    if (url.searchParams.has('ui')) {
      res.writeHead(302, { location: '/', 'cache-control': 'no-store' })
      res.end()
      return
    }
    let html: string
    let version: string
    try {
      const prepared = this.preparedBoot(req, publicRequest)
      version = prepared.version
      html = injectBoot(await this.options.index(), version)
    } catch {
      res.writeHead(502, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      })
      res.end(unavailablePage(pageLanguage(req)))
      return
    }
    // Validate the complete injected document after authorization. Even LAN HTTP clients
    // without a service worker can reuse the exact document on a 304.
    const etag = `W/"shell-${bootVersion(html)}"`
    const headers = {
      'cache-control': 'private, no-cache, must-revalidate',
      'referrer-policy': 'no-referrer',
      'x-dsh-shell': '1',
      vary: 'accept-encoding',
      etag,
    }
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers)
      res.end()
      return
    }
    const raw = Buffer.from(html, 'utf8')
    const useGzip = gzipFor(req, 'text/html; charset=utf-8')
    const payload = useGzip ? gzipSync(raw) : raw
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      ...headers,
      link: `<${BOOT_PATH}?v=${version}>; rel=preload; as=script`,
      ...(useGzip ? { 'content-encoding': 'gzip' } : {}),
      'content-length': payload.byteLength,
    })
    res.end(req.method === 'HEAD' ? undefined : payload)
  }
}
