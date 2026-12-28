import { GatewayTransitions, type GatewaySession } from './gateway-transitions.js'
import { Usage } from './usage.js'
import { join } from 'node:path'
import { sign } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { bootScript } from '../boot.js'
import { DirectHost } from '../direct/peer.js'
import { Gateway } from '../gateway.js'
import { fingerprintGroupsOf, type HostIdentity } from '../host-identity.js'
import { readLanTls, type LanTlsMaterial } from '../lan-tls.js'
import { PairingService } from '../pairing.js'
import { PUBLIC_PORT, PublicAccess } from '../public-access.js'
import { PublicNodeConfig, type PublicNodeRecord } from '../public-node-config.js'
import { discoveryRoutes, lanOrigins } from './discovery.js'
import type { PublicNodeDiscovery } from '../public-node.js'
import { normalizePublicUrl } from '../public-url-settings.js'
import {
  LocalizedManageError,
  type AndroidAppInfoResult,
  type AndroidLanDownloadInfo,
  type ManageRequestContext,
  type MobileStatus,
  type LocalizedText,
  type PushSubscriptionPayload,
  type Status,
} from '../shared/manage-contract.js'
import { detectSystemProxy, type SystemProxy } from '../system-proxy.js'
import { AndroidApkService } from './android-apk.js'
import { getAndroidAppInfo, prepareAndroidAppLan } from './android-app-handler.js'
import { appendBootReport } from './boot-report.js'
import { KeepAwakeController } from './keep-awake.js'
import {
  createHostUpstreamAuth,
  createQrCache,
  fetchUpstreamIndex,
  type HostUpstreamAuth,
  type HostUpstreamAuthentication,
  lanAddresses,
  PRIVATE_IPV4,
} from './network.js'
import { preferenceChange, loadPreferences, resolveHostAlias, savePreferencesFile } from './preferences.js'
import { handleSetCurrentPublicNode, type PublicNodeDeps } from './public-node-actions.js'
import { QuickPublicCoordinator } from './quick-public-coordinator.js'
import { installHints, type QuickPublicProvider } from './quick-public.js'
import { RouteProbes } from './route-probe.js'
import { ServiceNodeCoordinator } from './service-node-coordinator.js'
import {
  PhonePanelChanges,
  pairingEntryStatus,
  projectStatusDevices,
  resolveActivePublicChannel,
  type PublicEntry,
  resolveStatusPhase,
} from './status.js'
import {
  IDENTITY_CHANGE_ERROR,
  type HostPluginConfig,
  type LaunchPlan,
  type Mode,
  type Preferences,
  type PushBridge,
} from './types.js'

/**
 * A quick tunnel crosses a public edge that drops a probe now and then while the tunnel itself is
 * fine. A ready temporary entry is only withdrawn after this many misses in a row.
 */
const TEMPORARY_MISS_TOLERANCE = 3

export interface HostControllerOptions {
  storage: string
  legacyStorage: string
  config: HostPluginConfig
  hostIdentity: HostIdentity
  discovery: PublicNodeDiscovery
  nodeVersion: string
  connection: Context['connection']
  upstreamOrigin: URL
  authentication?: HostUpstreamAuthentication
  logWarn?: (message: string) => void
  onManage: (
    input: Record<string, unknown>,
    local: boolean,
    callerDeviceId?: string,
    afterResponse?: (fn: () => void) => void,
    context?: ManageRequestContext,
  ) => Promise<unknown>
  pushBridge?: PushBridge
  keepAwake?: KeepAwakeController
  /** Optional test seam; the Host otherwise owns one AndroidApkService per controller. */
  androidApk?: AndroidApkService
}

export class HostController {
  readonly usage: Usage
  private readonly prefsFile: string
  private readonly pairing: PairingService
  private readonly access: PublicAccess
  private readonly qrImage: (url: string) => Promise<string>
  private readonly quickCoordinator: QuickPublicCoordinator
  private readonly serviceCoordinator: ServiceNodeCoordinator
  private readonly upstreamAuth: HostUpstreamAuth
  private pushBridge: PushBridge | undefined
  private publicNodes: PublicNodeConfig | undefined
  private publicNodesError: LocalizedText | undefined
  private preferences: Preferences
  private prefsMigrated: boolean
  private credentialTimer: ReturnType<typeof setInterval>
  private detectedProxy: { at: number; value: SystemProxy | null } | undefined
  private lanTlsError: string | undefined
  private readonly transitions = new GatewayTransitions()
  private disposed = false
  private preferredLanBase: string | undefined
  private deferredDisconnect: string | undefined
  private error: LocalizedText | undefined
  private readonly routeProbes = new RouteProbes(() => this.routeTargets())
  private readonly phonePanels = new PhonePanelChanges()
  private readonly keepAwake: KeepAwakeController
  private readonly androidApk: AndroidApkService
  private readonly pendingPushRemovals = new Set<string>()
  private pushCleanupTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly options: HostControllerOptions) {
    this.usage = new Usage(join(options.storage, 'usage.json'), undefined, options.nodeVersion)
    this.pushBridge = options.pushBridge
    this.keepAwake = options.keepAwake ?? new KeepAwakeController({ log: options.logWarn })
    this.androidApk =
      options.androidApk ??
      new AndroidApkService({
        storageDir: options.storage,
        resolveProxy: () => this.resolveOutboundProxy(),
      })
    this.prefsFile = join(options.storage, 'preferences.json')
    const loadedPrefs = loadPreferences(this.prefsFile)
    this.preferences = loadedPrefs.preferences
    this.prefsMigrated = loadedPrefs.migrated === true
    if (loadedPrefs.error)
      this.error = {
        zh: loadedPrefs.error,
        en: 'Settings were reset because the file was damaged. Your paired devices are unchanged.',
      }

    try {
      this.publicNodes = new PublicNodeConfig({
        file: join(options.storage, 'public-nodes.json'),
        legacyFile: join(options.storage, 'public-url.json'),
      })
    } catch (failure) {
      this.publicNodesError = {
        zh: failure instanceof Error ? failure.message : '自建服务器配置文件读取失败。',
        en: 'Could not read the server configuration. Check the settings file.',
      }
      this.error = this.publicNodesError
    }

    this.pairing = new PairingService({
      file: join(options.storage, 'devices.json'),
      onRevoke: (id, relayClientId, fromRelay) => {
        if (this.deferredDisconnect === id) return
        this.disconnectRevoked(id, relayClientId, fromRelay)
      },
      onRevokeAll: () => {
        this.serviceCoordinator?.notifyAllRevoked()
      },
      onEphemeralCleared: (ids) => {
        for (const id of ids) this.cleanupRevokedPush(id)
      },
      isOnline: (id) => this.gateway?.onlineIds().includes(id) ?? false,
    })

    this.upstreamAuth = createHostUpstreamAuth(options.connection, options.upstreamOrigin, options.authentication)
    this.credentialTimer = setInterval(() => {
      try {
        this.upstreamAuth.refresh()
      } catch {
        /* keep the current cookie */
      }
    }, 12 * 3600_000)
    this.credentialTimer.unref()

    this.qrImage = createQrCache()
    this.access = new PublicAccess({
      certificateDir: options.config.certificateDir || process.env.DSH_RC_CERTIFICATE_DIR,
      storage: options.storage,
      legacyStorage: options.legacyStorage,
      identity: { hostId: options.hostIdentity.hostId, fingerprint: options.hostIdentity.fingerprint },
      proxy: () => this.resolveProxy(),
      beforeIssue: async () => {
        const plan = this.activePlan
        if (plan?.kind !== 'gateway' || plan.port !== this.publicPort || plan.origin !== this.access.savedDomain) {
          throw new LocalizedManageError(
            'INVALID_INPUT',
            '请先开启固定外网连接，再申请证书。',
            'Enable the fixed public address before requesting a certificate.',
          )
        }
      },
      log: options.logWarn,
    })

    this.serviceCoordinator = new ServiceNodeCoordinator({
      storage: options.storage,
      hostIdentity: options.hostIdentity,
      nodeVersion: options.nodeVersion,
      upstreamOrigin: options.upstreamOrigin,
      upstreamCookie: () => this.upstreamAuth.cookie(),
      pairing: this.pairing,
      hostAlias: () => this.hostDisplayName(),
      resolveProxy: () => this.resolveProxy(),
      isDisposed: () => this.disposed,
      currentPlan: () => this.activePlan,
      planNode: (plan) => this.planNode(plan),
      revokeGatewayDevice: (id) => this.gateway?.revoke(id),
      log: (event, fields) => this.logServiceNode(event, fields),
    })

    // Expiry can synchronously disconnect devices and queue relay revocations.
    this.pairing.expire()
    this.pairing.prune((device) => !!device.host && /(?:\.trycloudflare\.com|\.lhr\.life)$/i.test(device.host))

    this.quickCoordinator = new QuickPublicCoordinator({
      access: this.access,
      storage: options.storage,
      log: options.logWarn,
      publicPort: () => this.publicPort,
      resolveProxy: (signal) => this.resolveProxy(signal),
      isDisposed: () => this.disposed,
      isGatewayBusy: () => this.transitions.transitioning,
      currentGateway: () => this.gateway,
      currentPlan: () => this.activePlan,
      launch: (plan, opts) => this.launch(plan, opts),
      stopGateway: async () => {
        await this.stopGateway()
        await this.keepAwake.sync(false)
      },
      clearEphemeral: () => {
        this.pairing.clearEphemeral()
      },
      onQuickReady: (provider) => {
        if (provider === 'tailscale') {
          this.persistConnectionState(true, 'tailscale')
        } else if (this.preferences.quickProvider) {
          this.persistConnectionState(this.preferences.enabled)
        }
      },
      issueQr: () => {
        const active = this.transitions.active
        if (active) active.qr = this.pairing.issue()
      },
      startMonitor: (immediate) => this.startMonitor(immediate),
    })
  }

  setPushBridge(bridge: PushBridge | undefined): void {
    this.pushBridge = bridge
  }

  /** Expose outbound proxy resolution so auxiliary services (e.g., Web Push) share the Host proxy policy. */
  resolveOutboundProxy(): Promise<string | undefined> {
    return this.resolveProxy()
  }

  private hostDisplayName(): string {
    return resolveHostAlias(this.preferences.hostAlias)
  }

  /** On-demand lookup only: never called at startup or during status polling. */
  androidAppInfo(lanDirect = true): Promise<AndroidAppInfoResult> {
    return getAndroidAppInfo(this.androidApk, this.enabled, () => this.lanURLs().urls, lanDirect)
  }

  androidAppPrepareLan(preferredBase?: string): Promise<AndroidLanDownloadInfo> {
    return prepareAndroidAppLan(this.androidApk, this.enabled, () => this.lanURLs().urls, preferredBase)
  }

  private persistConnectionState(enabled: boolean, quickProvider?: 'tailscale'): void {
    if (this.preferences.enabled === enabled && this.preferences.quickProvider === quickProvider) return
    const next: Preferences = { ...this.preferences, enabled }
    if (quickProvider) next.quickProvider = quickProvider
    else delete next.quickProvider
    this.preferences = next
    try {
      savePreferencesFile(this.prefsFile, this.preferences)
    } catch {
      /* best effort persistence */
    }
  }

  async init(): Promise<void> {
    if (this.prefsMigrated) {
      try {
        savePreferencesFile(this.prefsFile, this.preferences)
        this.prefsMigrated = false
      } catch {
        /* best effort migration; loadPreferences still migrates on read */
      }
    }
    await this.access.migrate()
    this.migrateDevices()
    await this.quickCoordinator.cleanupStaleTailscaleFunnel().catch((failure) => {
      this.options.logWarn?.(
        `[quick-public] stale Tailscale Funnel cleanup error: ${failure instanceof Error ? failure.message : String(failure)}`,
      )
    })
    this.access.certificates.startAutoRenew()
  }

  async restoreConnection(): Promise<void> {
    if (!this.preferences.enabled || this.disposed) return
    if (this.preferences.quickProvider === 'tailscale') {
      this.quickPublicStart('tailscale')
      return
    }
    await this.start().catch((failure) => {
      if (this.disposed) return
      this.error = this.launchError(failure)
    })
  }

  private launchError(failure: unknown): LocalizedText {
    if (failure instanceof LocalizedManageError) return failure.localized
    return {
      zh: failure instanceof Error ? failure.message : '启动失败。',
      en: 'Remote access could not start. Check the connection settings and try again.',
    }
  }

  markDisposed(): void {
    this.disposed = true
  }

  disposeResources(): void {
    this.phonePanels.notify()
    this.stopMonitor()
    if (this.pushCleanupTimer) clearTimeout(this.pushCleanupTimer)
    this.pushCleanupTimer = undefined
    clearInterval(this.credentialTimer)
    this.usage.dispose()
    this.upstreamAuth.dispose()
    void this.keepAwake.dispose()
    this.androidApk.dispose()
    void this.access.certificates.stop()
    void this.access.resetOutbound()
  }

  isInternalRequest(req: Parameters<HostUpstreamAuth['isInternalRequest']>[0]): boolean {
    return this.upstreamAuth.isInternalRequest(req)
  }

  isEnabled(): boolean {
    return this.enabled
  }

  private get activePlan() {
    return this.transitions.active?.plan
  }

  private get gateway() {
    return this.transitions.active?.gateway
  }

  private get enabled(): boolean {
    return this.transitions.active !== undefined
  }

  private get activeMode(): Mode | undefined {
    return this.activePlan && (this.activePlan.kind === 'lan' ? 'lan' : 'public')
  }

  private get busy(): boolean {
    return this.transitions.transitioning || this.quickCoordinator.isInProgress()
  }

  private get publicGatewayPlan() {
    const plan = this.activePlan
    return plan?.kind === 'gateway' || plan?.kind === 'quick' ? plan : undefined
  }

  private get publicPort(): number {
    return this.preferences.publicPort ?? (this.options.config.gatewayPort || PUBLIC_PORT)
  }

  private planNode(plan: LaunchPlan | undefined): PublicNodeRecord | undefined {
    if (plan?.kind !== 'gateway' && plan?.kind !== 'service') return undefined
    if (!plan.nodeId) return undefined
    const record = this.publicNodes?.get(plan.nodeId)
    return record?.kind === plan.kind && record.url === plan.origin ? record : undefined
  }

  currentNode(): PublicNodeRecord | undefined {
    return this.publicNodes?.get(this.publicNodes.current)
  }

  private nodeStore(): PublicNodeConfig {
    if (!this.publicNodes)
      throw new LocalizedManageError(
        'INTERNAL_ERROR',
        this.publicNodesError?.zh ?? '自建服务器配置不可用。',
        'Could not read the server configuration. Check the settings file.',
      )
    return this.publicNodes
  }

  private migrateDevices(): void {
    try {
      this.pairing.migratePublicDevices(this.access.domain ? [this.access.domain] : [])
    } catch (failure) {
      this.error = {
        zh: failure instanceof Error ? failure.message : '旧外网设备授权迁移失败。',
        en: 'Could not migrate existing device authorizations.',
      }
    }
  }

  private async renderIndex(): Promise<string> {
    try {
      return await fetchUpstreamIndex(this.options.upstreamOrigin, this.upstreamAuth.cookie())
    } catch (failure) {
      if ((failure as { status?: number }).status !== 401) throw failure
      return fetchUpstreamIndex(this.options.upstreamOrigin, this.upstreamAuth.refresh())
    }
  }

  private lanURLs() {
    return lanOrigins(this.activePlan?.port, this.transitions.active?.lanTls?.origin, this.preferredLanBase)
  }

  private discoveryDocument(): PublicNodeDiscovery {
    const routes = discoveryRoutes(this.activePlan, this.transitions.active?.lanTls?.origin, this.preferredLanBase)
    return { ...this.options.discovery, name: this.hostDisplayName(), routes }
  }

  selectLanAddress(base: unknown): void {
    // Older panels may still send a mode toggle. Only an explicit NIC changes the hint order.
    if (base == null) return
    if (typeof base !== 'string' || !this.lanURLs().urls.includes(base))
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '该局域网地址已不可用，请选择当前可用的地址。',
        'This LAN address is no longer available. Select another address.',
      )
    this.preferredLanBase = base
  }

  private async systemProxy(fresh = false, signal?: AbortSignal): Promise<SystemProxy | null> {
    if (fresh || !this.detectedProxy || Date.now() - this.detectedProxy.at > 15_000) {
      const value = await detectSystemProxy({ signal }).catch(() => null)
      signal?.throwIfAborted()
      this.detectedProxy = { at: Date.now(), value }
    }
    return this.detectedProxy.value
  }

  private async resolveProxy(signal?: AbortSignal): Promise<string | undefined> {
    if (this.preferences.proxyMode === 'manual') return this.preferences.proxy
    if (this.preferences.proxyMode === 'system') return (await this.systemProxy(true, signal))?.url
    return undefined
  }

  private direct(session: GatewaySession | undefined): DirectHost {
    if (!session || this.transitions.active !== session) throw new Error('Gateway is no longer active')
    session.direct ??= new DirectHost({
      port: () => session.plan.port,
      onLatency: (deviceId, ms) => session.gateway.recordLatency(deviceId, ms, 'direct'),
      log: (message) => {
        try {
          this.options.logWarn?.(`[direct] ${message}`)
        } catch {
          /* logging must never break a connection */
        }
      },
    })
    return session.direct
  }

  private logServiceNode(event: string, fields: Record<string, unknown>): void {
    try {
      this.options.logWarn?.(`[${event}] ${JSON.stringify(fields)}`)
    } catch {
      /* logging must never break the tunnel */
    }
  }

  private disconnectRevoked(id: string, relayClientId?: string, fromRelay = false): void {
    this.gateway?.revoke(id)
    this.cleanupRevokedPush(id)
    if (!fromRelay && id.startsWith('relay-')) {
      this.serviceCoordinator?.notifyDeviceRevoked(id, relayClientId)
    }
  }

  /** Push cleanup is bookkeeping after a revocation: report and retry a failed subscription write. */
  private cleanupRevokedPush(id: string): void {
    if (!this.pushBridge) return
    try {
      this.pushBridge.onDeviceRevoked(id)
      this.pendingPushRemovals.delete(id)
    } catch (failure) {
      this.pendingPushRemovals.add(id)
      this.options.logWarn?.(
        `[push-cleanup] 撤销设备后清理推送订阅失败（${id}）：${failure instanceof Error ? failure.message : String(failure)}，稍后重试。`,
      )
      this.schedulePushCleanupRetry()
    }
  }

  private schedulePushCleanupRetry(): void {
    if (this.pushCleanupTimer || this.disposed) return
    this.pushCleanupTimer = setTimeout(() => {
      this.pushCleanupTimer = undefined
      this.retryPendingPushCleanup()
    }, 30_000)
    this.pushCleanupTimer.unref?.()
  }

  private retryPendingPushCleanup(): void {
    if (this.disposed || !this.pushBridge) return
    for (const id of [...this.pendingPushRemovals]) {
      try {
        this.pushBridge.onDeviceRevoked(id)
        this.pendingPushRemovals.delete(id)
      } catch {
        /* still unwritable: the next timer retries again */
      }
    }
    if (this.pendingPushRemovals.size) this.schedulePushCleanupRetry()
  }

  private stopMonitor(): void {
    clearInterval(this.transitions.active?.monitor)
  }

  private get toleratedMiss(): boolean {
    return (
      this.activePlan?.kind === 'quick' &&
      this.activePlan.temporary &&
      this.quickCoordinator.isReady() &&
      this.access.lastCheck !== undefined &&
      this.access.consecutiveMisses < TEMPORARY_MISS_TOLERANCE
    )
  }

  private async probeDomain(): Promise<void> {
    const active = this.transitions.active
    const plan = active?.plan
    if (!active || !plan || (plan.kind !== 'gateway' && plan.kind !== 'quick') || active.probing) return
    active.probing = true
    try {
      let started = performance.now()
      let result = await this.access.checkDomain(undefined, plan.origin, { countMiss: false })
      if (!result.reachable && this.activePlan === plan) {
        started = performance.now()
        result = await this.access.checkDomain(undefined, plan.origin, { countMiss: true })
      }
      if (this.activePlan === plan) {
        this.routeProbes.record(plan.origin, result, started)
      }
    } catch {
      /* the check reports its own failures */
    } finally {
      active.probing = false
    }
  }

  private startMonitor(immediate = true): void {
    const active = this.transitions.active
    if (!active) return
    this.stopMonitor()
    active.monitor = setInterval(() => void this.probeDomain(), 30_000)
    active.monitor.unref()
    if (immediate) void this.probeDomain()
  }

  private async stopGateway(restarting = false): Promise<void> {
    await this.transitions.close(restarting, () => {
      this.access.setActive(false)
      this.access.setRuntimeDomain(null)
      this.pairing.invalidate()
    })
    await this.serviceCoordinator.reconcile()
  }

  async stop(options: { persist?: boolean } = {}): Promise<void> {
    this.transitions.invalidate()
    this.error = undefined
    // Abort a quick attempt synchronously: its own launch may be occupying the transition queue.
    this.quickCoordinator.requestStop()
    await this.transitions.enqueue(async () => {
      this.error = undefined
      await this.quickCoordinator.abortActive('stop')
      await this.stopGateway()
      const ticket = this.transitions.generation
      this.preferredLanBase = undefined
      if (ticket === this.transitions.generation && options.persist !== false && !this.disposed)
        this.persistConnectionState(false)
      if (ticket !== this.transitions.generation) return
      await this.keepAwake.sync(false)
      if (ticket !== this.transitions.generation) return
      await this.quickCoordinator.closeTunnel()
    })
  }

  private requireQuickIdle(): void {
    if (this.quickCoordinator.isInProgress())
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '一键开启外网正在进行，请稍候。',
        'Remote access is starting. Wait or cancel setup.',
      )
  }

  async start(): Promise<void> {
    this.requireQuickIdle()
    await this.launch(this.savedLaunchPlan(this.preferences.mode), { replaceQuick: true })
  }

  private savedLaunchPlan(mode: Mode): LaunchPlan {
    const port = this.options.config.gatewayPort || this.preferences.port || 0
    if (mode === 'lan') return { kind: 'lan', port }
    const node = this.currentNode()
    if (node?.identityChange)
      throw new LocalizedManageError(
        'INVALID_INPUT',
        IDENTITY_CHANGE_ERROR,
        'The server identity changed. Check its fingerprint before continuing.',
      )
    if (node?.kind === 'service') return { kind: 'service', origin: node.url, nodeId: node.id, port }
    const origin = this.access.savedDomain
    if (!origin)
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '请先添加自建服务器并设为当前，或配置自定义域名后再开启外网访问。',
        'Select a self-hosted server or set up a custom domain first.',
      )
    return { kind: 'gateway', origin, nodeId: node?.url === origin ? node.id : undefined, port: this.publicPort }
  }

  private async launch(
    plan: LaunchPlan,
    { signal, replaceQuick }: { signal?: AbortSignal; replaceQuick?: boolean } = {},
  ): Promise<void> {
    if ((plan.kind === 'service' || (plan.kind === 'gateway' && plan.nodeId)) && !this.planNode(plan))
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '当前自建服务器已不可用。',
        'The selected server is unavailable. Choose another server.',
      )
    const publicGateway = plan.kind === 'gateway' || plan.kind === 'quick'

    await this.transitions.run(async () => {
      this.error = undefined
      let ticket = this.transitions.generation
      let next: Gateway | undefined
      let stopped = false
      try {
        let tls: LanTlsMaterial | undefined
        if (plan.kind === 'lan' && this.options.config.lanTls) {
          try {
            tls = await readLanTls(this.options.config.lanTls, this.options.config.gatewayPort ?? 0)
            this.lanTlsError = undefined
          } catch (failure) {
            this.lanTlsError = failure instanceof Error ? failure.message : '局域网证书读取失败。'
            throw failure
          }
        }
        if (this.disposed || ticket !== this.transitions.generation) return
        signal?.throwIfAborted()
        const stopping = this.stopGateway(true)
        ticket = this.transitions.generation
        stopped = true
        await stopping
        if (replaceQuick) await this.quickCoordinator.closeTunnel()
        signal?.throwIfAborted()
        if (this.disposed || ticket !== this.transitions.generation) return

        this.upstreamAuth.refresh()
        let session: GatewaySession | undefined
        const create = () =>
          new Gateway({
            pairing: this.pairing,
            upstreamOrigin: this.options.upstreamOrigin,
            upstreamCookie: () => this.upstreamAuth.cookie(),
            manage: this.options.onManage,
            onUsage: (channel) => this.usage.record(channel),
            index: () => this.renderIndex(),
            boot: (context) => bootScript({ ...context, version: this.options.nodeVersion }),
            discovery: () => this.discoveryDocument(),
            signConnection: (statement) =>
              sign(null, Buffer.from(statement), this.options.hostIdentity.privateKey).toString('base64url'),
            lanTls: tls,
            addresses: (local) => (local && PRIVATE_IPV4.test(local) ? [local] : lanAddresses()),
            public: publicGateway
              ? () =>
                  session && this.transitions.active === session && !this.planNode(session.plan)?.identityChange
                    ? this.access
                    : undefined
              : undefined,
            ephemeral: () => plan.kind === 'quick' && plan.temporary,
            websocketCompression: this.options.config.websocketCompression !== false,
            relayDevice: (mark) => this.serviceCoordinator.resolveRelayDevice(mark),
            direct: {
              offer: (deviceId, sdp) => this.direct(session).offer(deviceId, sdp),
              resolve: (mark) => session?.direct?.mark(mark),
              preference: () => this.preferences.line,
              closeDevice: (deviceId) => session?.direct?.closeDevice(deviceId),
            },
            onBootReport: (report, device) =>
              appendBootReport(join(this.options.storage, 'boot-reports.jsonl'), report, device).catch(() => undefined),
            androidApkDownload: this.androidApk,
          })

        const host = '0.0.0.0'
        next = create()
        try {
          await next.listen(host, plan.port)
        } catch (failure) {
          const code = (failure as NodeJS.ErrnoException).code ?? ''
          if (publicGateway && code === 'EADDRINUSE') {
            throw new LocalizedManageError(
              'INVALID_INPUT',
              `外网端口 ${plan.port} 已被占用：可能另一个 DSH 实例正在使用此端口，请先关闭它，或在「自定义域名」中修改转发端口。`,
              `Port ${plan.port} is in use. Close the other DSH instance or change the forwarding port under Custom domain.`,
            )
          }
          if (
            publicGateway ||
            this.options.config.gatewayPort ||
            !plan.port ||
            !['EADDRINUSE', 'EACCES'].includes(code)
          ) {
            throw failure
          }
          await next.close()
          next = create()
          await next.listen(host, 0)
        }

        signal?.throwIfAborted()
        if (this.disposed || ticket !== this.transitions.generation) {
          await next.close()
          return
        }
        const nextPort =
          !publicGateway && !this.options.config.gatewayPort && next.port !== this.preferences.port
            ? next.port
            : undefined
        const persistEnabled = plan.kind !== 'quick'
        if (
          nextPort !== undefined ||
          (persistEnabled && (!this.preferences.enabled || this.preferences.quickProvider !== undefined))
        ) {
          const updated: Preferences = {
            ...this.preferences,
            ...(nextPort !== undefined ? { port: nextPort } : {}),
            ...(persistEnabled ? { enabled: true } : {}),
          }
          if (persistEnabled) delete updated.quickProvider
          this.preferences = updated
          try {
            savePreferencesFile(this.prefsFile, this.preferences)
          } catch {
            /* only a convenience */
          }
        }

        session = { gateway: next, plan: { ...plan, port: next.port }, lanTls: tls }
        this.transitions.activate(ticket, session)
        if (!tls) this.lanTlsError = undefined
        this.access.setRuntimeDomain(publicGateway ? plan.origin : null)
        this.access.setActive(plan.kind === 'gateway')
        session.qr = signal ? undefined : this.pairing.issue()
        this.serviceCoordinator.resetQr()
        if (plan.kind === 'gateway') this.startMonitor()
        if (this.preferences.keepAwake) void this.keepAwake.sync(true)

        try {
          await this.serviceCoordinator.reconcile()
        } catch (failure) {
          this.logServiceNode('service-node-error', {
            origin: plan.kind === 'service' ? plan.origin : '',
            message: failure instanceof Error ? failure.message : '自建服务器启动失败。',
          })
        }
      } catch (failure) {
        if (this.gateway !== next) await next?.close()
        if (ticket === this.transitions.generation && !this.disposed) {
          if (!signal?.aborted) this.error = this.launchError(failure)
          if (stopped) {
            await this.stopGateway()
            void this.keepAwake.sync(false)
          }
        }
        throw failure
      }
    })
  }

  async quickPublicStart(provider?: QuickPublicProvider): Promise<void> {
    this.quickCoordinator.start(provider)
  }

  async quickPublicStop(cancelOnly: boolean): Promise<void> {
    const hadTask = this.quickCoordinator.isInProgress()
    await this.quickCoordinator.stop(cancelOnly, () => this.stop())
    if (cancelOnly && hadTask && !this.enabled && (this.preferences.enabled || this.preferences.quickProvider)) {
      this.persistConnectionState(false)
    }
  }

  /** Save a custom HTTPS domain to the list without disrupting the current connection. */
  async addCustomDomain(rawUrl: string): Promise<string> {
    this.transitions.assertIdle()
    return this.access.addDomain(rawUrl)
  }

  private saveModePreference(mode: Mode, keepQuick = false): void {
    const next: Preferences = { ...this.preferences, mode }
    if (!keepQuick) delete next.quickProvider
    if (next.mode === this.preferences.mode && next.quickProvider === this.preferences.quickProvider) return
    savePreferencesFile(this.prefsFile, next)
    this.preferences = next
  }

  /** Remove a saved custom domain; falls back to LAN if it was the active public gateway. */
  async removeCustomDomain(rawUrl: string): Promise<void> {
    this.requireQuickIdle()
    this.transitions.assertIdle()
    const origin = normalizePublicUrl(rawUrl)
    if (!origin)
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '请输入不带路径的 https:// 域名。',
        'Enter an https:// domain without a path.',
      )
    const wasActive = this.activePlan?.kind === 'gateway' && this.activePlan.origin === origin
    const selected = this.access.savedDomain === origin && this.currentNode()?.kind !== 'service'
    if (await this.access.removeDomain(origin)) await this.afterPublicRemoval(wasActive, selected)
  }

  private async afterPublicRemoval(active: boolean, selected: boolean): Promise<void> {
    if (!active && this.activePlan?.kind === 'quick') {
      // A running one-click tunnel keeps its connection and its persisted on/off state. Only the saved
      // mode falls back to LAN once nothing fixed is left, so ending or restarting the tunnel is not stuck
      // in public mode without a config. The tunnel's own saved address is not a fixed fallback.
      if (this.preferences.mode === 'public' && !this.hasFixedPublicFallback()) this.saveModePreference('lan', true)
      return
    }
    if (!active) {
      if (this.enabled || this.preferences.mode !== 'public') return
      if (!selected && (this.access.savedDomain || this.currentNode()?.kind === 'service')) return
    }
    // Even if LAN TLS preflight fails, the deleted public listener must be gone.
    if (active) await this.stop({ persist: false })
    this.saveModePreference('lan')
    if (active) await this.start()
  }

  /** Whether a saved fixed entry (another custom domain or the current self-hosted server) can still be restored. */
  private hasFixedPublicFallback(): boolean {
    const quickOrigin = this.activePlan?.kind === 'quick' ? this.activePlan.origin : undefined
    const domain = this.access.savedDomain
    if (domain && domain !== quickOrigin) return true
    const node = this.currentNode()
    return node?.kind === 'service' && !node.identityChange
  }

  /** Switch seamlessly to a fixed custom HTTPS domain, stopping any active quick tunnel or relay selection. */
  async activatePublicDomain(rawUrl: string): Promise<void> {
    this.requireQuickIdle()
    const origin = normalizePublicUrl(rawUrl)
    if (!origin)
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '请输入不带路径的 https:// 域名。',
        'Enter an https:// domain without a path.',
      )
    await this.transitions.withControlLock(async () => {
      await this.quickCoordinator.closeTunnel()
      if (this.currentNode()?.kind === 'service') {
        this.publicNodes?.setCurrent(null)
      }
      await this.access.saveDomain(origin)
      this.saveModePreference('public')
      this.migrateDevices()
      await this.start()
    })
  }

  /** Turn off any active public channel (quick tunnel, custom domain, or self-hosted relay) and stay on LAN. */
  async disablePublicAccess(): Promise<void> {
    await this.transitions.withControlLock(async () => {
      await this.quickCoordinator.abortActive('cancel')
      await this.quickCoordinator.closeTunnel()
      this.saveModePreference('lan')
      if (this.enabled) await this.start()
      else this.error = this.publicNodesError
    })
  }

  /** Select a public node and activate public mode immediately (closing any active quick tunnel). */
  async activatePublicNode(id: string): Promise<void> {
    this.requireQuickIdle()
    await this.transitions.withControlLock(async () => {
      const wasPublicNonQuick = this.activePlan?.kind === 'gateway' || this.activePlan?.kind === 'service'
      await this.quickCoordinator.closeTunnel()
      await handleSetCurrentPublicNode(this.publicNodeDeps(), { id })
      this.saveModePreference('public')
      if (!wasPublicNonQuick) {
        await this.start()
      }
    })
  }

  private routeTargets() {
    const quick = this.quickCoordinator.state
    const nodes = this.publicNodes?.list() ?? []
    const current = nodes.find((node) => node.id === this.publicNodes?.current)
    const relay =
      current?.kind === 'service' ? current : nodes.find((item) => item.kind === 'service' && !item.identityChange)
    const { hostId, fingerprint } = this.options.hostIdentity
    return {
      identity: { id: hostId, fingerprint },
      quickProvider: quick.phase === 'ready' ? quick.provider : null,
      quickReadyUrl: quick.phase === 'ready' ? quick.url : undefined,
      savedDomain: this.access.savedDomain,
      savedDomains: this.access.savedDomains,
      relay: relay?.identityChange ? undefined : relay,
    }
  }

  probeRoutes(): Promise<void> {
    return this.routeProbes.probe(() => this.resolveProxy())
  }

  async reloadLanCertificate(): Promise<void> {
    if (!this.options.config.lanTls || !this.enabled || this.activeMode !== 'lan' || !this.gateway)
      throw new LocalizedManageError('INVALID_INPUT', '请先开启局域网 HTTPS。', 'Enable LAN HTTPS first.')
    await this.transitions.run(async () => {
      const current = this.transitions.active
      const ticket = this.transitions.generation
      if (!this.options.config.lanTls || !current)
        throw new LocalizedManageError('INVALID_INPUT', '请先开启局域网 HTTPS。', 'Enable LAN HTTPS first.')
      try {
        const next = await readLanTls(this.options.config.lanTls, this.options.config.gatewayPort ?? 0)
        if (this.disposed || ticket !== this.transitions.generation || this.transitions.active !== current)
          throw new LocalizedManageError(
            'INVALID_INPUT',
            '连接状态已变化，请重新开启后再重载证书。',
            'The connection changed. Reconnect before reloading the certificate.',
          )
        current.gateway.reloadLanCertificate(next)
        current.lanTls = next
        this.lanTlsError = undefined
      } catch (failure) {
        this.lanTlsError = failure instanceof Error ? failure.message : '证书重载失败。'
        throw failure
      }
    })
  }

  async switchMode(local: boolean): Promise<Status> {
    if (this.busy)
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '连接操作正在进行，请稍后再试。',
        'The connection is changing. Try again shortly.',
      )
    if (this.preferences.mode === this.activeMode && this.activePlan?.kind !== 'quick') return this.status(local)
    await this.start()
    return this.status(local)
  }

  async refresh(): Promise<void> {
    if (this.currentNode()?.identityChange && !this.enabled)
      throw new LocalizedManageError(
        'INVALID_INPUT',
        IDENTITY_CHANGE_ERROR,
        'The server identity changed. Check its fingerprint before continuing.',
      )
    const active = this.transitions.active
    if (!active) throw new LocalizedManageError('INVALID_INPUT', '请先开启远程连接。', 'Turn on Remote Control first.')
    this.requireQuickIdle()
    if (this.serviceCoordinator.isConnected) {
      await this.serviceCoordinator.issueServiceQr()
      const ticket = this.serviceCoordinator.ticket
      if (ticket && ticket.expiresAt > Date.now()) return
    }
    if (this.pairing.outstanding())
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '还有配对请求在等待确认，请先处理后再刷新二维码。',
        'Review pending requests before refreshing the QR code.',
      )
    if (this.transitions.active === active) active.qr = this.pairing.issue()
  }

  approvePairing(input: Record<string, unknown>): void {
    const id = String(input.id)
    const pending = this.pairing.requests().find((request) => request.id === id)
    if (!pending)
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '配对请求已失效，请重新扫码。',
        'The pairing request expired. Scan again.',
      )
    const reject = (reason: string, en: string): never => {
      this.pairing.reject(id)
      this.pairing.reportFailure(pending.name, reason, en)
      throw new LocalizedManageError('INVALID_INPUT', reason, en)
    }
    if (String(input.name ?? '') !== pending.name)
      reject('设备名与配对页不一致，本次配对已拒绝。', 'Pairing declined because the device name did not match.')
    if (String(input.fingerprint ?? '') !== this.options.hostIdentity.fingerprint)
      reject('主机指纹与配对页不一致，本次配对已拒绝。', 'Pairing declined because the host fingerprint did not match.')
    this.pairing.approve(id)
  }

  rejectPairing(id: string): void {
    this.pairing.reject(id)
  }

  revokeDevice(id: string): { revoked: true } {
    this.pairing.revoke(id)
    return { revoked: true }
  }

  revokeAllDevices(): { revoked: true } {
    this.pairing.revokeAll()
    if (this.transitions.active) this.transitions.active.qr = undefined
    return { revoked: true }
  }

  /** Used by `unpairSelf`: persist the revocation now, cut the caller's socket only after the response flushes. */
  scheduleRevoke(id: string, afterResponse?: (fn: () => void) => void): { revoked: true } {
    const relayClientId = this.pairing.relayClientIdOf(id)
    this.deferredDisconnect = id
    try {
      this.pairing.revoke(id)
    } finally {
      this.deferredDisconnect = undefined
    }
    const disconnect = () => this.disconnectRevoked(id, relayClientId)
    if (afterResponse) afterResponse(disconnect)
    else disconnect()
    return { revoked: true }
  }

  renameDevice(id: string, name: string): void {
    this.pairing.rename(id, name)
    this.phonePanels.notify()
  }

  pushSubscribe(deviceId: string, payload: PushSubscriptionPayload): void {
    if (!this.pushBridge) {
      throw new LocalizedManageError(
        'PUSH_UNAVAILABLE',
        '当前宿主机未启用离席推送服务。',
        'Push notifications are not enabled on this host.',
        503,
      )
    }
    this.pushBridge.subscribe(deviceId, payload)
    this.phonePanels.notify()
  }

  pushUnsubscribe(deviceId: string): void {
    this.pushBridge?.unsubscribe(deviceId)
    this.phonePanels.notify()
  }

  pushPreferences(deviceId: string, patch: { enabled?: boolean; approvals?: boolean; taskComplete?: boolean }): void {
    if (!this.pushBridge) {
      throw new LocalizedManageError(
        'PUSH_UNAVAILABLE',
        '当前宿主机未启用离席推送服务。',
        'Push notifications are not enabled on this host.',
        503,
      )
    }
    this.pushBridge.updatePreferences(deviceId, patch)
    this.phonePanels.notify()
  }

  pushHeartbeat(deviceId: string, visible: boolean) {
    return this.pushBridge?.heartbeat(deviceId, visible)
  }

  async setKeepAwake(enabled: boolean): Promise<void> {
    const previous = this.preferences
    if (previous.keepAwake !== enabled) {
      const next: Preferences = { ...previous, keepAwake: enabled }
      savePreferencesFile(this.prefsFile, next)
      this.preferences = next
    }
    await this.keepAwake.sync(this.preferences.keepAwake && this.enabled)
    this.phonePanels.notify()
  }

  async updatePreferences(input: Record<string, unknown>, local: boolean): Promise<void> {
    const previous = this.preferences
    const { next, rawDomain } = preferenceChange(previous, input, {
      local,
      quickReady: this.quickCoordinator.isReady(),
      publicActive: this.enabled && this.activeMode === 'public',
      domain: this.access.domain,
      serviceSelected: this.currentNode()?.kind === 'service',
    })
    const previousDomain = this.access.savedDomain
    const previousDomains = this.access.savedDomains
    this.requireQuickIdle()
    if (Object.keys(input).some((key) => key !== 'action')) this.transitions.assertIdle()

    if (rawDomain !== undefined) await this.access.saveDomain(rawDomain)
    this.preferences = next
    try {
      savePreferencesFile(this.prefsFile, this.preferences)
    } catch (failure) {
      this.preferences = previous
      if (rawDomain !== undefined) {
        try {
          const added = normalizePublicUrl(rawDomain)
          if (added && !previousDomains.includes(added)) await this.access.removeDomain(added)
          await this.access.saveDomain(previousDomain ?? '')
        } catch {
          throw new LocalizedManageError(
            'INVALID_INPUT',
            '偏好设置保存失败，且自定义域名回滚失败，请检查配置文件。',
            'Could not save settings or restore the previous domain. Check the configuration file.',
          )
        }
      }
      throw failure
    }
    if (previous.proxy !== next.proxy || previous.proxyMode !== next.proxyMode) {
      await this.access.resetOutbound()
      this.serviceCoordinator.reconnect()
    }
    if (previous.publicPort !== next.publicPort && this.activePlan?.kind === 'gateway') {
      try {
        await this.start()
      } catch (failure) {
        this.preferences = previous
        try {
          savePreferencesFile(this.prefsFile, previous)
        } catch {
          /* best effort rollback */
        }
        await this.start().catch(() => undefined)
        throw failure
      }
    }
    if (rawDomain !== undefined) {
      this.migrateDevices()
      if (input.enablePublic === true && this.enabled && next.mode !== this.activeMode && !this.pairing.outstanding())
        await this.start()
    }
    if (previous.hostAlias !== next.hostAlias) this.phonePanels.notify()
  }

  async checkPublicUrl(rawUrl?: string) {
    const target =
      rawUrl !== undefined ? normalizePublicUrl(rawUrl) : (this.publicGatewayPlan?.origin ?? this.access.savedDomain)
    if (rawUrl !== undefined && !target)
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '请输入不带路径的 https:// 域名。',
        'Enter an https:// domain without a path.',
      )
    if (!target)
      throw new LocalizedManageError('INVALID_INPUT', '尚未配置自定义域名。', 'Set up a custom domain first.')
    return this.routeProbes.check(target, () => this.access.checkDomain(undefined, target))
  }

  requestCertificate(): void {
    if (this.activePlan?.kind === 'quick')
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '当前外网入口由隧道托管 HTTPS，无需申请证书。',
        'This tunnel already provides HTTPS. No certificate request is needed.',
      )
    if (!this.access.savedDomain)
      throw new LocalizedManageError('INVALID_INPUT', '请先保存自定义域名。', 'Save the custom domain first.')
    if (this.activePlan?.kind !== 'gateway' || this.activePlan.origin !== this.access.savedDomain)
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '请先开启外网连接，再申请证书。',
        'Enable remote access before requesting a certificate.',
      )
    if (this.activePlan.port !== this.publicPort)
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '外网监听端口与自定义域名转发目标不一致，请先修复端口配置。',
        'Set the forwarding target to the port shown under Custom domain.',
      )
    void this.access.certificates.ensure(true).catch((failure: unknown) => {
      this.error = {
        zh: failure instanceof Error && failure.message ? failure.message : '证书申请失败，请稍后重试。',
        en: 'Certificate request failed. Check the domain and try again.',
      }
    })
  }

  approveServicePairing(id: string): void {
    this.serviceCoordinator.approvePairing(id)
  }

  rejectServicePairing(id: string): void {
    this.serviceCoordinator.rejectPairing(id)
  }

  publicNodeDeps(): PublicNodeDeps {
    return {
      nodeStore: () => this.nodeStore(),
      resolveProxy: () => this.resolveProxy(),
      reconcile: () => this.serviceCoordinator.reconcile(),
      clearUnregisterNoticeIfOrigin: (origin) => this.serviceCoordinator.clearUnregisterNoticeIfOrigin(origin),
      onSelectGatewayDomain: async (url) => {
        await this.access.saveDomain(url)
      },
      onSwitchToServiceNode: async () => {
        const domain = this.access.savedDomain
        if (
          domain &&
          this.nodeStore()
            .list()
            .some((item) => item.kind === 'gateway' && item.url === domain)
        ) {
          await this.access.saveDomain('')
        }
      },
      onRemoveGatewayNode: async (origin, selected = false) => {
        const active = this.activePlan?.kind === 'gateway' && this.activePlan.origin === origin
        const current = this.access.savedDomain === origin && this.currentNode()?.kind !== 'service'
        await this.access.removeDomain(origin)
        await this.afterPublicRemoval(active, selected || current)
      },
      onRemoveServiceNode: async (origin, selected = false) => {
        const active = this.activePlan?.kind === 'service' && this.activePlan.origin === origin
        await this.serviceCoordinator.removeServiceNode(origin, active, () => this.afterPublicRemoval(true, selected))
        if (!active) await this.afterPublicRemoval(false, selected)
      },
      onForgetNonServiceNode: (origin) => this.serviceCoordinator.forgetOrigin(origin),
      onPruneDevicesForOrigin: (origin) => {
        const host = URL.parse(origin)?.host.toLowerCase()
        if (host) this.pairing.prune((device) => device.via !== 'lan' && device.host?.toLowerCase() === host)
      },
      onRestartPublicGateway: () => this.launch(this.savedLaunchPlan('public')),
      isPublicActiveAndBusy: () => ({
        enabledPublic: this.activePlan?.kind === 'gateway' || this.activePlan?.kind === 'service',
        busy: this.busy,
      }),
    }
  }

  requestsStatus(local: boolean) {
    return {
      enabled: this.enabled,
      node: {
        name: this.hostDisplayName(),
        fingerprint: this.options.hostIdentity.fingerprint,
        fingerprintGroups: fingerprintGroupsOf(this.options.hostIdentity.fingerprint),
      },
      requests: local ? this.pairing.requests() : [],
      servicePairings: local ? this.serviceCoordinator.pendingPairings : [],
    }
  }

  private panelFields(deviceId?: string) {
    const session = this.transitions.active
    const plan = session?.plan
    return {
      enabled: this.enabled,
      busy: this.busy,
      version: this.options.nodeVersion,
      keepAwake: this.preferences.keepAwake,
      keepAwakeState: this.keepAwake.status(),
      push: this.pushBridge?.status(deviceId, Boolean(session?.lanTls || (plan && plan.kind !== 'lan'))),
    }
  }

  async mobileStatus(id: string, since?: unknown, signal?: AbortSignal): Promise<MobileStatus> {
    if (signal) await this.phonePanels.wait(since, signal)
    const device = this.pairing.panelDevice(id)
    if (!device) throw new LocalizedManageError('CALLER_DEVICE_REQUIRED', '请重新配对。', 'Pair this phone again.', 403)
    const session = this.transitions.active
    const plan = session?.plan
    return {
      ...this.panelFields(id),
      panelRevision: this.phonePanels.revision,
      local: false,
      node: {
        name: this.hostDisplayName(),
        kind: this.options.discovery.kind,
        fingerprint: this.options.hostIdentity.fingerprint,
      },
      serviceNode: plan?.kind === 'service' ? { origin: plan.origin } : undefined,
      currentDeviceId: id,
      devices: [
        { ...device, online: true, route: session?.gateway.route(id), latencyMs: session?.gateway.latency(id) },
      ],
    }
  }

  async status(local: boolean, callerDeviceId?: string): Promise<Status> {
    const record = this.currentNode()
    const session = this.transitions.active
    const plan = session?.plan
    const activeNode = this.planNode(plan)
    const identityBlocked = !!(plan ? activeNode?.identityChange : record?.identityChange)
    const tunnel = this.serviceCoordinator.tunnelStatus(identityBlocked, plan?.kind === 'service')
    const gatewayPlan = this.publicGatewayPlan
    const domain = gatewayPlan?.origin ?? this.access.savedDomain
    const quick = this.quickCoordinator.state
    let publicEntry: PublicEntry | undefined
    if (!identityBlocked && plan?.kind === 'service' && activeNode && tunnel?.connected) {
      const ticket = this.serviceCoordinator.ticket
      if (ticket && ticket.expiresAt > Date.now()) publicEntry = { base: plan.origin, ticket }
    } else if (!identityBlocked && gatewayPlan) {
      // Fixed domains survive timeouts. Temporary tunnels also need a live provider.
      const check = this.access.lastCheck
      const blocked = check?.failure === 'identity' || check?.failure === 'tls' || check?.failure === 'incompatible'
      const ready =
        gatewayPlan.kind === 'gateway' || (quick.phase === 'ready' && (check?.reachable || this.toleratedMiss))
      if (!blocked && ready) publicEntry = { base: gatewayPlan.origin }
    }
    const { urls: lanUrls, hints } = local ? this.lanURLs() : { urls: [], hints: [] }
    const { entry, expiresAt, links } = pairingEntryStatus(local, session?.qr, lanUrls, publicEntry, {
      fingerprint: this.options.hostIdentity.fingerprint,
      hints,
      holdEntry: session?.lastShownEntry,
      hasPendingPairing: this.pairing.outstanding() > 0,
    })
    if (local && session) session.lastShownEntry = entry
    const active = new Set(session?.gateway.onlineIds() ?? [])
    const devices = this.pairing.list()
    const publicNodeList = this.publicNodes?.list() ?? []
    const service = this.serviceCoordinator.panelStatus(record, activeNode, tunnel)
    const phase = resolveStatusPhase({
      identityBlocked,
      quickPhase: quick.phase,
      plan,
      activeNode,
      tunnelConnected: tunnel?.connected,
      enabled: this.enabled,
      error: this.error?.zh,
    })
    const errorLocalized = identityBlocked
      ? { zh: IDENTITY_CHANGE_ERROR, en: 'The server identity changed. Check its fingerprint before continuing.' }
      : this.error
    const lastError = errorLocalized?.zh
    const activePublicChannel = resolveActivePublicChannel(plan, quick)
    return {
      ...this.panelFields(callerDeviceId),
      mode: this.preferences.mode,
      line: this.preferences.line,
      entry,
      activeMode: this.activeMode,
      activePublicChannel,
      hostAlias: this.hostDisplayName(),
      usage: local ? this.usage.status() : undefined,
      currentDeviceId: local ? undefined : callerDeviceId,
      proxyConfigured: !!this.preferences.proxy,
      proxyMode: this.preferences.proxyMode,
      manualProxy: local ? this.preferences.proxy : undefined,
      quickPublic: local ? quick : undefined,
      installHints: local ? installHints() : undefined,
      routeProbes: local ? this.routeProbes.value : undefined,
      systemProxy: local && this.preferences.proxyMode === 'system' ? await this.systemProxy() : undefined,
      publicUrl: domain,
      savedPublicUrl: local ? this.access.savedDomain : undefined,
      savedPublicDomains: local ? this.access.savedDomains : undefined,
      publicPort: this.publicPort,
      customPublicPort: local ? (this.preferences.publicPort ?? null) : undefined,
      node: {
        name: this.hostDisplayName(),
        kind: this.options.discovery.kind,
        protocol: this.options.discovery.protocol,
        fingerprint: this.options.hostIdentity.fingerprint,
        fingerprintGroups: fingerprintGroupsOf(this.options.hostIdentity.fingerprint),
      },
      pairingFailure: local ? this.pairing.failure() : undefined,
      repairRequired: devices.filter((device) => device.requiresRepair).length,
      publicUrlCheck: local ? this.access.lastCheck : undefined,
      certificate: local && this.access.savedDomain ? await this.access.certificateStatus() : undefined,
      lanTls: this.options.config.lanTls
        ? { origin: session?.lanTls?.origin, expiresAt: session?.lanTls?.expiresAt, error: this.lanTlsError }
        : undefined,
      publicNodes: {
        current: this.publicNodes?.current ?? null,
        list: publicNodeList,
        pendingReview: publicNodeList.some((item) => item.pending),
      },
      serviceNode: service,
      phase,
      error: lastError,
      errorLocalized,
      lastError,
      gatewayPort: plan?.port ?? 0,
      local,
      lanAvailable: local ? lanUrls.length > 0 : undefined,
      expiresAt,
      links,
      qr: local && links[0]?.url ? await this.qrImage(links[0].url) : undefined,
      requests: local ? this.pairing.requests() : [],
      devices: projectStatusDevices(
        devices,
        active,
        domain,
        (id) => session?.gateway.route(id),
        (id) => session?.gateway.latency(id),
      ),
      lanHint: this.options.config.lanTls
        ? '手机需在同一局域网，并将 HTTPS 域名解析到电脑的局域网地址。证书需由手机信任；插件不修改 DNS、防火墙或证书信任。'
        : '手机需与电脑处于同一局域网。若连接被防火墙阻断，请手动允许网关端口；插件不会修改防火墙。',
    }
  }
}
