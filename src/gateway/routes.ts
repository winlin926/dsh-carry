import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { ACME_CHALLENGE_PREFIX } from '../acme-certificate.js'
import { injectBoot, type BootContext } from '../boot.js'
import { DIRECT_SIGNAL_PATH } from '../direct/protocol.js'
import type { GatewayOptions } from '../gateway.js'
import { fingerprintGroupsOf } from '../host-identity.js'
import { body, isLoopback, json } from '../http.js'
import { PairingError } from '../pairing.js'
import { deniedPage, pairingPage, unavailablePage, type PageLanguage, type PairingNode } from '../pages.js'
import {
  PUBLIC_NODE_PATH,
  PUBLIC_NODE_PROTOCOL_V2,
  isPublicNodeProtocol,
  nodeIdentityOf,
  type PublicNodeIdentityFields,
} from '../public-node.js'
import { previewWorkerScript } from '../preview-worker.js'
import { pwaManifestJson, pwaWorkerScript, readPwaLogo } from '../pwa.js'
import { deviceCookieHeader, type GatewayAuth } from './auth.js'

function pageLanguage(req: IncomingMessage): PageLanguage {
  const preferred = req.headers['accept-language']?.split(',')[0]?.trim()
  return preferred && !/^zh\b/i.test(preferred) ? 'en' : 'zh'
}

export class GatewayRoutes {
  constructor(
    private readonly options: GatewayOptions,
    private readonly auth: GatewayAuth,
    private readonly hasLanTls: () => boolean,
  ) {}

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
  private hostIdentity(): PublicNodeIdentityFields | undefined {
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
  /** The LAN origin of this same computer while the public entry runs; nothing else may be a fallback target. */
  private lanFallback(): string | undefined {
    if (this.hasLanTls()) return undefined
    return this.options.lanFallback?.()
  }
  /**
   * The LAN node's own discovery document must name this same computer: kind, protocol and the node
   * identity. A LAN address belonging to another computer or another Host never passes. Protocol 1
   * documents are compared by their flat fields, protocol 2 documents by `node`.
   */
  private async checkLanNode(origin: string): Promise<'same' | 'identity' | 'lan-unavailable'> {
    const expected = this.hostIdentity()
    if (!expected) return 'identity'
    try {
      const response = await globalThis.fetch(origin + PUBLIC_NODE_PATH, {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
        headers: { accept: 'application/json' },
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(3_000),
      })
      if (response.status !== 200 || response.type === 'opaqueredirect') return 'lan-unavailable'
      const body: unknown = await response.json()
      if (!body || typeof body !== 'object' || Array.isArray(body)) return 'identity'
      const node = body as Record<string, unknown>
      if (!isPublicNodeProtocol(node.protocol) || node.kind !== 'gateway') return 'identity'
      const actual = nodeIdentityOf(node)
      return actual?.id === expected.id && actual.fingerprint === expected.fingerprint ? 'same' : 'identity'
    } catch {
      return 'lan-unavailable'
    }
  }
  private bootContext(publicRequest: boolean, offerDirect: boolean): BootContext {
    const identity = this.hostIdentity(),
      lan = publicRequest ? this.lanFallback() : undefined
    const direct =
      offerDirect && this.options.direct && !this.hasLanTls()
        ? { signal: DIRECT_SIGNAL_PATH, preference: this.options.direct.preference?.() ?? 'lan' }
        : undefined
    return {
      entry: publicRequest ? 'public' : 'lan',
      ...(identity && lan
        ? { fallback: { node: identity, hostId: identity.id, fingerprint: identity.fingerprint, url: lan } }
        : {}),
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
    try {
      const input = await body(req)
      if (url.pathname.endsWith('/request')) {
        // The public page confirms this host's fingerprint before it asks for a ticket. A page that
        // cannot show the same fingerprint as this gateway (a proxy, a stale copy) is refused, and
        // the panel learns why instead of waiting for a pairing that will never be approved.
        if (publicRequest) {
          const expected = this.hostIdentity()?.fingerprint
          if (!expected || String(input.fingerprint ?? '') !== expected) {
            const reason = '配对页面的主机指纹与这台电脑不一致，请重新打开配对页。'
            this.options.pairing.reportFailure('', reason)
            json(res, 403, { error: reason, code: 'fingerprint_mismatch' })
            return
          }
        }
        json(
          res,
          200,
          this.options.pairing.request(
            String(input.token ?? ''),
            req.headers['user-agent'] ?? '',
            req.headers.host,
            typeof input.model === 'string' ? input.model : undefined,
            publicRequest ? 'public' : 'lan',
            publicRequest,
            publicRequest && this.options.ephemeral?.() === true,
          ),
        )
      } else {
        const result = this.options.pairing.claim(String(input.id ?? ''), String(input.key ?? ''))
        if (result.credential)
          res.setHeader(
            'set-cookie',
            deviceCookieHeader(result.credential, this.hasLanTls() || publicRequest, result.ephemeral),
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

  async bootReport(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const reporter = this.auth.authenticate(req)?.device
      this.options.onBootReport?.(
        await body(req, 8192),
        reporter ? { id: reporter.id, name: reporter.name } : undefined,
      )
    } catch {
      /* a malformed report is dropped, never a reason to fail the page */
    }
    res.writeHead(204)
    res.end()
  }

  deny(req: IncomingMessage, res: ServerResponse, url: URL): void {
    if (req.headers.accept?.includes('text/html') && req.method === 'GET') {
      // A fallback landing without a LAN authorization is told to scan again on this same computer.
      const language = pageLanguage(req)
      const reason =
        url.searchParams.get('rc') === 'lan'
          ? language === 'en'
            ? 'This device has no LAN authorization for this computer.'
            : '这台设备没有这台电脑的局域网授权，不能从公网连接自动切换。'
          : undefined
      res.writeHead(403, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(deniedPage(reason, language))
    } else json(res, 403, { error: '设备尚未配对或授权已撤销。', code: 'unpaired' })
    req.resume()
  }

  async fallback(res: ServerResponse): Promise<void> {
    const lan = this.lanFallback(),
      identity = this.hostIdentity()
    if (!lan) {
      json(res, 200, { sameHost: false, reason: 'no-lan-entry' })
      return
    }
    if (!identity) {
      json(res, 200, { sameHost: false, reason: 'no-identity' })
      return
    }
    const match = await this.checkLanNode(lan)
    if (match !== 'same') {
      json(res, 200, { sameHost: false, reason: match })
      return
    }
    // Protocol 2 identity plus the flat aliases an older boot script may still compare.
    json(res, 200, {
      sameHost: true,
      url: lan,
      node: identity,
      hostId: identity.id,
      fingerprint: identity.fingerprint,
    })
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

  async manage(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST') {
      json(res, 405, { error: 'POST only' })
      return
    }
    try {
      json(res, 200, await this.options.manage(await body(req), false))
    } catch (error) {
      json(res, 400, { error: error instanceof Error ? error.message : '操作失败。' })
    }
  }

  pwaManifest(req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'GET only' })
      return
    }
    const payload = pwaManifestJson()
    res.writeHead(200, {
      'content-type': 'application/manifest+json; charset=utf-8',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      'content-length': Buffer.byteLength(payload),
    })
    res.end(req.method === 'HEAD' ? undefined : payload)
  }

  pwaIcon(req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'GET only' })
      return
    }
    const logo = readPwaLogo()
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
    res.end(req.method === 'HEAD' ? undefined : pwaWorkerScript())
  }

  previewWorker(req: IncomingMessage, res: ServerResponse): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'GET only' })
      return
    }
    res.writeHead(200, {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-store',
      'service-worker-allowed': '/',
    })
    res.end(req.method === 'HEAD' ? undefined : previewWorkerScript())
  }

  bootScript(req: IncomingMessage, res: ServerResponse, publicRequest: boolean): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'GET only' })
      return
    }
    // This is a blocking script in the page head, so a phone that already holds this exact
    // build must be able to revalidate it instead of downloading it again on every cold start.
    const script = this.options.boot(
      this.bootContext(publicRequest, publicRequest || isLoopback(req.socket.remoteAddress)),
    )
    const etag = '"' + createHash('sha256').update(script).digest('base64url').slice(0, 22) + '"'
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { 'cache-control': 'private, no-cache', etag })
      res.end()
      return
    }
    res.writeHead(200, {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'private, no-cache',
      etag,
      'x-content-type-options': 'nosniff',
    })
    res.end(req.method === 'HEAD' ? undefined : script)
  }

  async index(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    // `?ui=custom` and `?ui=native` were two phone interfaces in earlier releases; the phone now
    // shows the Host's own page, and a saved link or QR code must not 404 on the way there.
    if (url.searchParams.has('ui')) {
      res.writeHead(302, { location: '/', 'cache-control': 'no-store' })
      res.end()
      return
    }
    let html: string
    try {
      html = injectBoot(await this.options.index())
    } catch {
      res.writeHead(502, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      })
      res.end(unavailablePage(pageLanguage(req)))
      return
    }
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    })
    res.end(html)
  }
}
