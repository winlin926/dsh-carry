import { normalizePublicUrl } from '../public-url-settings.js'
import type { PublicAccess } from '../public-access.js'
import type { LocalizedText } from '../shared/manage-contract.js'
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
const localized = (zh: string, en: string): LocalizedText => ({ zh, en })
const combinedLocalized = (problems: readonly LocalizedText[]): LocalizedText => ({
  zh: problems.map((item) => item.zh).join(' '),
  en: problems.map((item) => item.en).join(' '),
})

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
      const reasonLocalized =
        failure instanceof QuickPublicError && failure.reasonLocalized
          ? failure.reasonLocalized
          : localized(reason, 'Could not close the public tunnel. Try again.')
      this.tunnel = tunnel
      this._state = { phase: 'error', provider, reason, reasonLocalized }
      throw failure instanceof Error ? failure : new QuickPublicError(reason, undefined, reasonLocalized)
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

  /** Synchronously signal the active attempt to stop; callers await completion with {@link abortActive}. */
  requestStop(): void {
    this.task?.abort.abort(QUICK_STOP)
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
    const previousState = this._state
    const previousTunnel = this.tunnel
    // A verified tunnel stays alive until its replacement has been verified too.
    const keepingPrevious = previousTunnel !== undefined && previousState.phase === 'ready'
    const port = this.deps.publicPort()
    let opening: QuickPublicOpening | undefined
    let nextTunnel: QuickPublicTunnel | undefined
    let committed = false
    let previousTunnelStopped = false

    const rollback = async (failure: unknown) => {
      const cancelled = failure === QUICK_CANCEL || failure === QUICK_STOP
      const provider = opening?.provider ?? this._state.provider ?? previousState.provider
      const preservePrevious = keepingPrevious && !previousTunnelStopped
      const problems: string[] = []
      const localizedProblems: LocalizedText[] = []
      const addProblem = (reason: string, text: LocalizedText): void => {
        problems.push(reason)
        localizedProblems.push(text)
      }
      if (!cancelled) {
        if (failure instanceof QuickPublicError)
          addProblem(
            failure.reason,
            failure.reasonLocalized ?? localized(failure.reason, 'Could not enable public access.'),
          )
        else if (failure instanceof Error)
          addProblem(failure.message, localized(failure.message, 'Could not enable public access.'))
        else addProblem('一键开启公网失败。', localized('一键开启公网失败。', 'Could not enable public access.'))
      }
      let cleaned = true
      if (nextTunnel) {
        try {
          await nextTunnel.stop()
        } catch (cleanup) {
          cleaned = false
          const message = cleanup instanceof Error ? cleanup.message : '公网隧道关闭失败，请重试。'
          if (!problems.includes(message))
            addProblem(
              message,
              cleanup instanceof QuickPublicError && cleanup.reasonLocalized
                ? cleanup.reasonLocalized
                : localized(message, 'Could not close the public tunnel. Try again.'),
            )
        }
      }
      if (cleaned) {
        if (committed && this.tunnel === nextTunnel) this.tunnel = undefined
      } else if (!preservePrevious) {
        // Keep a reference so the next attempt can retry closing the tunnel that would not stop.
        this.tunnel = nextTunnel
      }
      if (!preservePrevious) this.deps.clearEphemeral()
      if (opening?.provider === 'tailscale' && this.deps.access.savedDomain !== previousDomain) {
        try {
          await this.deps.access.saveDomain(previousDomain ?? '')
        } catch {
          addProblem(
            '原公网域名恢复失败，请在面板重新保存。',
            localized(
              '原公网域名恢复失败，请在面板重新保存。',
              'Could not restore the previous public domain. Save it again in the panel.',
            ),
          )
        }
      }
      const stopping = this.deps.isDisposed() || signal.reason === QUICK_STOP
      const gatewayReplaced = this.deps.currentGateway() !== previousGateway
      // Restoring "ready" is only truthful while the gateway still serves the old tunnel or was relaunched.
      let restoredPrevious = preservePrevious && !stopping && !gatewayReplaced
      if (cleaned && !stopping && gatewayReplaced) {
        try {
          if (preservePrevious) {
            // Gateway was replaced during the switch: only a successful relaunch makes the old tunnel usable.
            restoredPrevious = false
            if (previousPlan) {
              await this.deps.launch(previousPlan)
              restoredPrevious = true
            } else {
              await this.deps.stopGateway()
            }
          } else if (previousPlan?.kind === 'quick') {
            // Never relaunch a quick plan whose tunnel is gone: that would point a live gateway at a dead URL.
            await this.deps.stopGateway()
          } else if (previousPlan) await this.deps.launch(previousPlan)
          else await this.deps.stopGateway()
        } catch (error) {
          if (this.deps.currentPlan()?.kind === 'quick') await this.deps.stopGateway()
          addProblem(
            error instanceof Error ? `原有连接恢复失败：${error.message}` : '原有连接恢复失败。',
            localized(
              error instanceof Error ? `原有连接恢复失败：${error.message}` : '原有连接恢复失败。',
              error instanceof Error && !/[\u4e00-\u9fff]/.test(error.message)
                ? `Could not restore the previous connection: ${error.message}`
                : 'Could not restore the previous connection.',
            ),
          )
          restoredPrevious = false
        }
      }
      if (preservePrevious) {
        // The old tunnel stays reachable for cleanup (stop/dispose closes it), but it is only ready when restored.
        this.tunnel = previousTunnel
        if (!stopping && restoredPrevious) {
          this._state = problems.length
            ? { ...previousState, reason: problems.join(' '), reasonLocalized: combinedLocalized(localizedProblems) }
            : previousState
          return
        }
        if (stopping && !problems.length) {
          this._state = { phase: 'idle', provider: null }
          return
        }
      }
      if (problems.length) {
        const installHints = failure instanceof QuickPublicError ? failure.installHints : undefined
        this._state = {
          phase: 'error',
          provider,
          reason: problems.join(' '),
          reasonLocalized: localized(problems.join(' '), localizedProblems.map((item) => item.en).join(' ')),
          ...(installHints?.length ? { installHints } : {}),
        }
      } else {
        this._state = { phase: 'idle', provider: null }
      }
    }

    if (this.tunnel && !keepingPrevious) {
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
          if (committed && this._state.phase === 'ready' && this.tunnel === nextTunnel) {
            this.trackTask(abort, rollback(failure))
          }
        },
      })
      nextTunnel = opening.tunnel
      signal.throwIfAborted()
      const temporary = opening.provider === 'cloudflared'
      const origin = normalizePublicUrl(opening.tunnel.url)
      if (!origin)
        throw new QuickPublicError(
          '公网隧道没有返回有效地址。',
          undefined,
          localized('公网隧道没有返回有效地址。', 'The public tunnel did not return a valid address.'),
        )
      this._state = {
        phase: 'starting',
        provider: opening.provider,
        url: origin,
        ...(opening.reason
          ? { reason: opening.reason, ...(opening.reasonLocalized ? { reasonLocalized: opening.reasonLocalized } : {}) }
          : {}),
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
      if (!reachable)
        throw new QuickPublicError(
          '公网地址已建立，但还没有验证通过：请检查电脑的出站网络或代理后重试。',
          undefined,
          localized(
            '公网地址已建立，但还没有验证通过：请检查电脑的出站网络或代理后重试。',
            'The public address is up but did not pass verification. Check outbound network or proxy and retry.',
          ),
        )
      // Only a verified Tailscale address survives the process and is worth saving.
      if (!temporary) await this.deps.access.saveDomain(origin)
      signal.throwIfAborted()
      if (previousTunnel && keepingPrevious) {
        // The new entry is verified; retire the old tunnel only now.
        await previousTunnel.stop()
        previousTunnelStopped = true
      }
      signal.throwIfAborted()
      this.deps.clearEphemeral()
      this.tunnel = nextTunnel
      committed = true
      this.deps.onQuickReady(opening.provider)
      this.deps.issueQr()
      this._state = {
        phase: 'ready',
        provider: opening.provider,
        url: origin,
        ...(opening.reason
          ? { reason: opening.reason, ...(opening.reasonLocalized ? { reasonLocalized: opening.reasonLocalized } : {}) }
          : {}),
      }
      this.deps.startMonitor(false)
    } catch (failure) {
      await rollback(failure)
    }
  }
}
