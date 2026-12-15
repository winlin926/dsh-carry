import { normalizePublicUrl } from '../public-url-settings.js'
import type { PublicAccess } from '../public-access.js'
import {
  QuickPublicError,
  openQuickPublic,
  waitForPublicEntry,
  type QuickPublicOpening,
  type QuickPublicProvider,
  type QuickPublicState,
  type QuickPublicTunnel,
} from './quick-public.js'
import type { LaunchPlan } from './types.js'

const QUICK_CANCEL = Symbol('cancel public startup')
const QUICK_STOP = Symbol('stop remote connection')

export interface QuickPublicCoordinatorDeps {
  access: PublicAccess
  publicPort: () => number
  resolveProxy: (signal: AbortSignal) => Promise<string | undefined>
  isDisposed: () => boolean
  isGatewayBusy: () => boolean
  currentGateway: () => unknown
  currentPlan: () => LaunchPlan | undefined
  launch: (plan: LaunchPlan, options?: { signal?: AbortSignal }) => Promise<void>
  stopGateway: () => Promise<void>
  clearEphemeral: () => void
  onQuickReady: (provider: QuickPublicProvider) => void
  issueQr: () => void
  startMonitor: (immediate: boolean) => void
}

/**
 * Coordinates the one-click public tunnel lifecycle (probing -> starting -> verifying -> ready),
 * cancellation, unexpected tunnel exit handling, and rollback to the previous gateway/domain.
 */
export class QuickPublicCoordinator {
  private _state: QuickPublicState = { phase: 'idle', provider: null }
  private tunnel: QuickPublicTunnel | undefined
  private task: { abort: AbortController; done: Promise<void> } | undefined
  private stopping = false

  constructor(private readonly deps: QuickPublicCoordinatorDeps) {}

  get state(): QuickPublicState {
    return this._state
  }

  isInProgress(): boolean {
    return this.task !== undefined || this.stopping
  }

  isReady(): boolean {
    return this._state.phase === 'ready'
  }

  /** Ends the tunnel and drops memory-only authorizations. */
  async closeTunnel(): Promise<void> {
    const tunnel = this.tunnel
    const { provider } = this._state
    this.tunnel = undefined
    this._state = { phase: 'idle', provider: null }
    this.deps.clearEphemeral()
    if (!tunnel) return
    try {
      await tunnel.stop()
    } catch (failure) {
      const reason = failure instanceof Error ? failure.message : '公网隧道关闭失败，请重试。'
      this.tunnel = tunnel
      this._state = { phase: 'error', provider, reason }
      throw failure instanceof Error ? failure : new QuickPublicError(reason)
    }
  }

  private trackTask(abort: AbortController, done: Promise<void>): void {
    const entry = { abort, done }
    entry.done = done.finally(() => {
      if (this.task === entry) this.task = undefined
    })
    this.task = entry
  }

  /**
   * One button, three steps: find a provider, open a tunnel, then let the public entry prove it is
   * this computer. The pairing code appears only after that proof, never before.
   */
  start(preferredProvider?: QuickPublicProvider): void {
    if (this.isInProgress()) throw new Error('一键开启公网正在进行，请稍候。')
    if (this.deps.isGatewayBusy()) throw new Error('连接操作正在进行，请稍后再试。')
    if (this._state.phase === 'ready' && (!preferredProvider || this._state.provider === preferredProvider)) return
    const abort = new AbortController()
    this.trackTask(abort, this.run(abort, preferredProvider))
  }

  async abortActive(reason: 'cancel' | 'stop'): Promise<void> {
    const current = this.task
    if (!current) return
    current.abort.abort(reason === 'stop' ? QUICK_STOP : QUICK_CANCEL)
    await current.done
  }

  /** Closing the one-click entry closes the remote connection it was holding open. */
  async stop(cancelOnly: boolean, stopHost: () => Promise<void>): Promise<void> {
    if (this.task) {
      await this.abortActive('cancel')
      return
    }
    if (cancelOnly || this.stopping) return
    this.stopping = true
    try {
      await stopHost()
    } finally {
      this.stopping = false
    }
  }

  private async run(abort: AbortController, preferredProvider?: QuickPublicProvider): Promise<void> {
    const { signal } = abort
    const previousGateway = this.deps.currentGateway()
    const previousPlan = this.deps.currentPlan()
    const previousDomain = this.deps.access.savedDomain
    const port = this.deps.publicPort()
    let opening: QuickPublicOpening | undefined

    const rollback = async (failure: unknown) => {
      const provider = opening?.provider ?? this._state.provider
      const problems =
        failure === QUICK_CANCEL || failure === QUICK_STOP
          ? []
          : [failure instanceof Error ? failure.message : '一键开启公网失败。']
      let cleaned = true
      try {
        await this.closeTunnel()
      } catch (cleanup) {
        cleaned = false
        const message = cleanup instanceof Error ? cleanup.message : '公网隧道关闭失败，请重试。'
        if (!problems.includes(message)) problems.push(message)
      }
      if (opening?.provider === 'tailscale' && this.deps.access.savedDomain !== previousDomain) {
        try {
          await this.deps.access.saveDomain(previousDomain ?? '')
        } catch {
          problems.push('原公网域名恢复失败，请在面板重新保存。')
        }
      }
      if (
        cleaned &&
        !this.deps.isDisposed() &&
        signal.reason !== QUICK_STOP &&
        this.deps.currentGateway() !== previousGateway
      ) {
        try {
          if (previousPlan) await this.deps.launch(previousPlan)
          else await this.deps.stopGateway()
        } catch (error) {
          if (this.deps.currentPlan()?.kind === 'quick') await this.deps.stopGateway()
          problems.push(error instanceof Error ? `原有连接恢复失败：${error.message}` : '原有连接恢复失败。')
        }
      }
      if (problems.length) {
        const installHints = failure instanceof QuickPublicError ? failure.installHints : undefined
        this._state = {
          phase: 'error',
          provider,
          reason: problems.join(' '),
          ...(installHints?.length ? { installHints } : {}),
        }
      }
    }

    if (this.tunnel) {
      try {
        await this.closeTunnel()
      } catch {
        return
      }
    }
    try {
      signal.throwIfAborted()
      this._state = { phase: 'probing', provider: preferredProvider ?? null }
      opening = await openQuickPublic({
        port,
        proxy: await this.deps.resolveProxy(signal),
        preferredProvider,
        signal,
        onStarting: (provider) => {
          this._state = { phase: 'starting', provider }
        },
        onExit: (failure) => {
          if (signal.aborted) return
          abort.abort(failure)
          if (this._state.phase === 'ready' && this.tunnel === opening?.tunnel) {
            this.trackTask(abort, rollback(failure))
          }
        },
      })
      this.tunnel = opening.tunnel
      signal.throwIfAborted()
      const temporary = opening.provider === 'cloudflared'
      const origin = normalizePublicUrl(opening.tunnel.url)
      if (!origin) throw new QuickPublicError('公网隧道没有返回有效地址。')
      this._state = {
        phase: 'starting',
        provider: opening.provider,
        url: origin,
        ...(opening.reason ? { reason: opening.reason } : {}),
      }
      await this.deps.launch({ kind: 'quick', origin, temporary, port }, { signal })
      signal.throwIfAborted()
      this._state = { ...this._state, phase: 'verifying' }
      const reachable = await waitForPublicEntry({
        probe: async () => (await this.deps.access.checkDomain(signal, origin)).reachable,
        signal,
        timeoutMs: temporary ? 60_000 : 30_000,
      })
      signal.throwIfAborted()
      if (!reachable) throw new QuickPublicError('公网地址已建立，但还没有验证通过：请检查电脑的出站网络或代理后重试。')
      // Only a verified Tailscale address survives the process and is worth saving.
      if (!temporary) await this.deps.access.saveDomain(origin)
      signal.throwIfAborted()
      this.deps.onQuickReady(opening.provider)
      this.deps.issueQr()
      this._state = {
        phase: 'ready',
        provider: opening.provider,
        url: origin,
        ...(opening.reason ? { reason: opening.reason } : {}),
      }
      this.deps.startMonitor(false)
    } catch (failure) {
      await rollback(failure)
    }
  }
}
