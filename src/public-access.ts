import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { normalizePublicUrl, readPublicUrlSettings, writePublicUrlSettings } from './public-url-settings.js'
import {
  createCertificateManager,
  migrateLegacyAccountKey,
  type CertificateManager,
  type CertificateStatus,
} from './acme-certificate.js'
import { createOutboundProxy, type OutboundProxy } from './outbound-proxy.js'
import { matchesPublicNode, detectPublicNode, type PublicNodeDetection } from './public-node.js'

/** Reverse proxies or tunnels forward the public domain to this fixed port; a test run may point it elsewhere. */
export const PUBLIC_PORT = (() => {
  const override = Number(process.env.DSH_RC_PUBLIC_PORT)
  return Number.isInteger(override) && override > 0 && override < 65536 ? override : 43128
})()
export const FRPC_CERTIFICATE_DIR = join(
  process.env.ProgramData ?? 'C:\\ProgramData',
  'SakuraFrpService',
  'FrpcWorkingDirectory',
)

/** The ways a public entry can fail, each with the line the panel shows. */
export type PublicUrlFailure = 'unreachable' | 'identity' | 'tls' | 'incompatible'
export const PUBLIC_UNREACHABLE_MESSAGE = '外网入口不可达，请确认隧道客户端正在运行，或检查域名配置。'
export const PUBLIC_IDENTITY_MESSAGE = '外网入口不是本机：节点指纹与这台电脑不一致，请检查域名或隧道是否指向这台电脑。'
export const PUBLIC_TLS_MESSAGE = '外网入口的证书或域名错误，请检查 HTTPS 证书和域名解析。'
const OUTBOUND_RETIRE_MS = 60_000

export interface PublicUrlCheck {
  at: number
  reachable: boolean
  status: number | null
  failure: PublicUrlFailure | null
  error: string | null
}
export interface PublicAccessOptions {
  storage: string
  legacyStorage: string
  proxy(): Promise<string | undefined>
  certificateDir?: string
  now?: () => number
  log?(message: string): void
  beforeIssue?(): Promise<void>
  /** The host identity the public entry must present; a tunnel that reaches another computer is refused. */
  identity: { hostId: string; fingerprint: string }
}

export class PublicAccess {
  readonly instanceId = randomUUID()
  readonly challengeDir: string
  readonly certificates: CertificateManager
  private readonly settingsFile: string
  private readonly now: () => number
  private outbound?: { address?: string; client: OutboundProxy }
  private active = false
  /** The domain saved for the fixed entry; only this one is written and issued certificates for. */
  private storedDomain: string | null
  /** All saved fixed custom domains (FRP / ZeroNews / cpolar / Caddy / DDNS) for quick switching & probing. */
  private storedDomains: string[]
  /** The running gateway's origin, held independently of the saved settings. */
  private runtimeDomain: string | null = null
  private probeRevision = 0
  /** Probes in a row that reported this entry down; a reachable one resets it. */
  private misses = 0
  lastCheck?: PublicUrlCheck

  constructor(private readonly options: PublicAccessOptions) {
    this.now = options.now ?? Date.now
    this.settingsFile = join(options.storage, 'public-url.json')
    const initial = existsSync(this.settingsFile)
      ? readPublicUrlSettings(this.settingsFile)
      : readPublicUrlSettings(join(options.legacyStorage, 'settings.json'))
    this.storedDomain = initial.publicUrl
    this.storedDomains = initial.domains
    this.challengeDir = join(options.storage, 'acme', 'challenge')
    this.certificates = createCertificateManager({
      domain: () => (this.storedDomain ? new URL(this.storedDomain).hostname : undefined),
      stateDir: join(options.storage, 'acme'),
      legacyStateDir: join(this.options.legacyStorage, 'acme'),
      challengeDir: this.challengeDir,
      deployDir: options.certificateDir ?? FRPC_CERTIFICATE_DIR,
      proxyAddress: options.proxy,
      log: options.log,
      beforeIssue: async (domain) => {
        if (domain !== (this.storedDomain ? new URL(this.storedDomain).hostname : undefined))
          throw new Error('自定义域名已变更，请按新域名重新申请证书。')
        if (!this.active) throw new Error('远程连接未开启或外网监听已停止，不能申请证书。')
        await options.beforeIssue?.()
      },
    })
  }

  /** The running gateway's origin, or the saved domain for a check before startup. */
  get domain(): string | null {
    return this.runtimeDomain ?? this.storedDomain
  }
  /** The fixed entry's domain; a temporary tunnel never touches it. */
  get savedDomain(): string | null {
    return this.storedDomain
  }
  /** All saved custom domains in user-added order (always includes `savedDomain` when set). */
  get savedDomains(): string[] {
    return [...this.storedDomains]
  }
  /** How many probes in a row reported this entry down; the Host tolerates a few before it degrades. */
  get consecutiveMisses(): number {
    return this.misses
  }
  setRuntimeDomain(raw: string | null): void {
    const next = raw ? normalizePublicUrl(raw) : null
    if (next === this.runtimeDomain) return
    this.runtimeDomain = next
    this.resetChecks()
  }

  private resetChecks(): void {
    ++this.probeRevision
    this.lastCheck = undefined
    this.misses = 0
  }

  setActive(active: boolean): void {
    if (this.active === active) return
    this.active = active
    if (active) this.certificates.startAutoRenew()
    else this.certificates.pauseAutoRenew()
  }
  certificateStatus(): Promise<CertificateStatus> {
    return this.certificates.status()
  }

  async migrate(): Promise<void> {
    if (!existsSync(this.settingsFile) && (this.storedDomain || this.storedDomains.length)) {
      await writePublicUrlSettings(this.settingsFile, {
        publicUrl: this.storedDomain,
        domains: this.storedDomains,
      })
    }
    await migrateLegacyAccountKey(join(this.options.storage, 'acme'), join(this.options.legacyStorage, 'acme'))
  }

  async saveDomain(raw: string): Promise<void> {
    const next = normalizePublicUrl(raw)
    const nextDomains = next
      ? this.storedDomains.includes(next)
        ? this.storedDomains
        : [...this.storedDomains, next]
      : this.storedDomains.length <= 1
        ? []
        : this.storedDomains
    if (next === this.storedDomain && nextDomains.length === this.storedDomains.length) return
    const domain = this.domain
    await writePublicUrlSettings(this.settingsFile, { publicUrl: next, domains: nextDomains })
    this.storedDomain = next
    this.storedDomains = nextDomains
    if (domain !== this.domain) this.resetChecks()
  }

  async addDomain(raw: string): Promise<string> {
    const next = normalizePublicUrl(raw)
    if (!next) throw new Error('请输入不带路径的 https:// 域名。')
    if (this.storedDomains.includes(next)) return next
    const nextDomains = [...this.storedDomains, next]
    const nextActive = this.storedDomain ?? next
    await writePublicUrlSettings(this.settingsFile, { publicUrl: nextActive, domains: nextDomains })
    this.storedDomains = nextDomains
    this.storedDomain = nextActive
    return next
  }

  async removeDomain(raw: string): Promise<boolean> {
    const target = normalizePublicUrl(raw)
    if (!target || !this.storedDomains.includes(target)) return false
    const nextDomains = this.storedDomains.filter((item) => item !== target)
    const nextActive = this.storedDomain === target ? (nextDomains[0] ?? null) : this.storedDomain
    const domain = this.domain
    await writePublicUrlSettings(this.settingsFile, { publicUrl: nextActive, domains: nextDomains })
    this.storedDomains = nextDomains
    this.storedDomain = nextActive
    if (domain !== this.domain) this.resetChecks()
    return true
  }

  /**
   * Probe the public entry's discovery document and classify the failure for the panel. A reachable
   * document is not enough: its `kind`, `protocol`, `hostId` and `fingerprint` must be this computer's,
   * otherwise the domain points at another Host (or at a service that only looks like one).
   */
  async checkDomain(
    signal?: AbortSignal,
    domain = this.domain,
    options?: { countMiss?: boolean },
  ): Promise<PublicUrlCheck> {
    signal?.throwIfAborted()
    if (!domain) throw new Error('尚未配置自定义域名。')
    const revision = domain === this.domain ? ++this.probeRevision : this.probeRevision
    const detection = await detectPublicNode(domain, {
      timeoutMs: 24_000,
      signal,
      fetch: (url, init) => this.fetch(url, init),
    })
    signal?.throwIfAborted()
    const check = this.classify(detection)
    // A check that raced a domain switch describes an entry this Host no longer serves.
    if (revision === this.probeRevision && domain === this.domain) {
      this.lastCheck = check
      if (check.reachable) this.misses = 0
      else if (options?.countMiss !== false) this.misses += 1
    }
    return check
  }

  private classify(detection: PublicNodeDetection): PublicUrlCheck {
    const at = this.now()
    if (detection.ok) {
      const { hostId, fingerprint } = this.options.identity
      const same = matchesPublicNode(detection.node, 'gateway', { id: hostId, fingerprint })
      return same
        ? { at, reachable: true, status: 200, failure: null, error: null }
        : { at, reachable: false, status: 200, failure: 'identity', error: PUBLIC_IDENTITY_MESSAGE }
    }
    switch (detection.code) {
      // The tunnel client is not running, the domain does not resolve, or nothing answers.
      case 'unreachable':
        return { at, reachable: false, status: null, failure: 'unreachable', error: PUBLIC_UNREACHABLE_MESSAGE }
      // A certificate, port or DNS misconfiguration: the request never reaches a valid node document.
      case 'not-https':
      case 'bad-url':
      case 'bad-tls':
      case 'redirect':
        return { at, reachable: false, status: null, failure: 'tls', error: PUBLIC_TLS_MESSAGE }
      // Something answered with an HTTP error (a tunnel error page, the wrong origin, a 404): the
      // public node is not reachable, and retrying once the tunnel is fixed is the right advice.
      case 'bad-response':
        return {
          at,
          reachable: false,
          status: null,
          failure: 'unreachable',
          error: detection.message?.trim() || PUBLIC_UNREACHABLE_MESSAGE,
        }
      // Something answered, but this plugin or host cannot use it: do not blame the fingerprint.
      case 'bad-protocol':
      case 'bad-capability':
      case 'bad-kind':
        return {
          at,
          reachable: false,
          status: null,
          failure: 'incompatible',
          error: detection.message?.trim() || '外网入口的协议、能力或类型与本插件不兼容，请更新插件或服务后重试。',
        }
      // A malformed identity document, or a node document that is not this gateway.
      default:
        return { at, reachable: false, status: null, failure: 'identity', error: PUBLIC_IDENTITY_MESSAGE }
    }
  }

  private async fetch(input: string | URL, init?: RequestInit): Promise<Response> {
    const address = await this.options.proxy()
    init?.signal?.throwIfAborted()
    if (!this.outbound || this.outbound.address !== address) {
      const previous = this.outbound
      this.outbound = { address, client: createOutboundProxy(address) }
      if (previous) this.retire(previous.client)
    }
    return this.outbound.client.fetch(input, init)
  }

  private retire(client: OutboundProxy): void {
    const timer = setTimeout(() => {
      void client.close().catch(() => undefined)
    }, OUTBOUND_RETIRE_MS)
    timer.unref?.()
  }

  async resetOutbound(): Promise<void> {
    const previous = this.outbound
    this.outbound = undefined
    this.resetChecks()
    if (previous) this.retire(previous.client)
  }
}
