import type { RemoteRuntime, RemoteSnapshot } from '../remote-runtime.js'
import type { MobileStatus } from '../shared/manage-contract.js'
import { clientText, invalidManageResponse, requestManage, type ClientLocale } from './model.js'

const sessions = new WeakMap<RemoteRuntime, MobileSession>()
const freshMs = 5000

/** A page owns one authenticated session, even when both panel entry points are mounted. */
export function mobileSession(runtime: RemoteRuntime) {
  let session = sessions.get(runtime)
  if (!session) {
    session = new MobileSession(runtime)
    sessions.set(runtime, session)
  }
  return session
}

class MobileSession {
  private listeners = new Set<() => void>()
  private snapshot: {
    state: MobileStatus | null
    remote: RemoteSnapshot
    statusError: string
    actionError: string
    workingAction: string
    pendingKeepAwake?: boolean
  }
  private updated = 0
  private statusGeneration?: number
  private timer?: ReturnType<typeof setTimeout>
  private read?: { controller: AbortController; waiting: boolean }
  private locale?: ClientLocale
  ended = false
  private observing = false
  private readonly runtime: RemoteRuntime

  constructor(runtime: RemoteRuntime) {
    this.runtime = runtime
    this.snapshot = { state: null, remote: runtime.getSnapshot(), statusError: '', actionError: '', workingAction: '' }
  }

  getSnapshot = () => this.snapshot

  clearActionError = () => {
    if (this.snapshot.actionError) this.publish({ actionError: '' })
  }

  private get awaitingEntryStatus() {
    return this.statusGeneration !== this.snapshot.remote.entryGeneration
  }

  get canAct() {
    const { state, workingAction, statusError, remote } = this.snapshot
    return (
      !!state &&
      !state.busy &&
      !workingAction &&
      !statusError &&
      remote.phase === 'connected' &&
      !this.awaitingEntryStatus
    )
  }

  private publish(next: Partial<typeof this.snapshot>) {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of this.listeners) listener()
  }

  private cancelRead() {
    clearTimeout(this.timer)
    this.read?.controller.abort()
    this.read = undefined
  }

  private available() {
    return !document.hidden && !this.ended && this.snapshot.remote.phase === 'connected'
  }

  private schedule() {
    clearTimeout(this.timer)
    if (!this.listeners.size || !this.available() || this.read || this.snapshot.workingAction) return
    const { state, statusError } = this.snapshot
    const since = statusError || state?.busy ? undefined : state?.panelRevision
    // Legacy hosts do not advertise change notifications. Keep their foreground refresh interval.
    this.timer = setTimeout(() => void this.refresh(since), since === undefined ? freshMs : 250)
  }

  private onConnection = () => {
    const next = this.runtime.getSnapshot()
    const last = this.snapshot.remote
    // The latency indicator subscribes separately. A ping never restarts a status read.
    if (
      next.entry === last.entry &&
      next.entryGeneration === last.entryGeneration &&
      next.route === last.route &&
      next.phase === last.phase &&
      next.reason === last.reason
    )
      return
    this.cancelRead()
    this.updated = 0
    if (next.phase === 'blocked' || next.reason === 'identity-mismatch') {
      this.publish({ remote: next, state: null, statusError: '', actionError: '' })
      return
    }
    this.publish({ remote: next })
    if (this.listeners.size) void this.refresh()
  }

  private onVisibility = () => {
    if (document.hidden) this.cancelRead()
    else void this.refresh()
  }

  prepare(locale?: ClientLocale) {
    if (!this.observing) {
      // Keep observing revocation for the lifetime of the page, including while the panel is closed.
      this.runtime.subscribe(this.onConnection)
      this.observing = true
    }
    this.locale = locale
    this.onConnection()
    if (Date.now() - this.updated >= freshMs) void this.refresh()
  }

  subscribe(listener: () => void, locale?: ClientLocale) {
    this.listeners.add(listener)
    if (this.listeners.size === 1) {
      document.addEventListener('visibilitychange', this.onVisibility)
      this.prepare(locale)
      this.schedule()
    }
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size) return
      document.removeEventListener('visibilitychange', this.onVisibility)
      clearTimeout(this.timer)
      this.clearActionError()
      // A rapid close/reopen can still join the first bounded read, never a long wait.
      if (this.read?.waiting) this.cancelRead()
    }
  }

  private accept(state: MobileStatus) {
    const { currentDeviceId, devices, node } = state
    if (
      state.local !== false ||
      typeof currentDeviceId !== 'string' ||
      !currentDeviceId ||
      typeof node?.fingerprint !== 'string' ||
      !node.fingerprint ||
      !Array.isArray(devices)
    ) {
      throw invalidManageResponse(this.locale)
    }
    const self = devices.find((device) => device?.id === currentDeviceId)
    if (!self) throw invalidManageResponse(this.locale)
    const previous = this.snapshot.state
    const fingerprint = this.runtime.fingerprint ?? previous?.node.fingerprint
    if (
      (fingerprint && state.node.fingerprint !== fingerprint) ||
      (previous && !this.awaitingEntryStatus && previous.currentDeviceId !== state.currentDeviceId)
    ) {
      this.ended = true
      const message = clientText(
        this.locale,
        '连接身份已变化，请刷新页面。',
        'Connection identity changed. Reload the page.',
      )
      this.publish({ state: null, statusError: message, actionError: '' })
      throw new Error(message)
    }
    this.statusGeneration = this.snapshot.remote.entryGeneration
    this.updated = Date.now()
    // Legacy hosts send all devices. Keep only this phone in the shared session.
    this.publish({ state: { ...state, devices: [self] }, statusError: '' })
  }

  refresh = async (since?: number) => {
    if (!this.available() || this.read || this.snapshot.workingAction) return
    // Join a current entry sample on panel open or refresh. The existing long poll sets the cadence.
    if (this.snapshot.remote.route !== 'direct') this.runtime.ensureEntryLatency?.()
    clearTimeout(this.timer)
    const request = new AbortController()
    this.read = { controller: request, waiting: since !== undefined }
    try {
      const state = await requestManage<MobileStatus>({ action: 'status', mobile: true, since }, this.locale, {
        signal: request.signal,
      })
      if (!request.signal.aborted) this.accept(state)
    } catch (error) {
      if (!request.signal.aborted) this.publish({ statusError: (error as Error).message })
    } finally {
      if (this.read?.controller === request) {
        this.read = undefined
        this.schedule()
      }
    }
  }

  async act(action: string, fields: Record<string, unknown>) {
    if (!this.listeners.size || document.hidden || !this.canAct) return
    const { state } = this.snapshot
    this.cancelRead()
    // Reopening the panel joins the pending write without changing the last confirmed snapshot.
    this.publish({
      workingAction: action,
      pendingKeepAwake: action === 'keepAwake' ? fields.enabled === true : undefined,
      actionError: '',
    })
    let actionError = ''
    try {
      const result = await requestManage<MobileStatus | { revoked: true }>(
        { ...fields, action, mobile: true },
        this.locale,
      )
      if (this.snapshot.state !== state || this.awaitingEntryStatus) return
      if (action === 'unpairSelf') {
        if (!('revoked' in result) || result.revoked !== true) throw invalidManageResponse(this.locale)
        this.ended = true
        this.publish({ state: null, statusError: '' })
      } else {
        if (!('node' in result)) throw invalidManageResponse(this.locale)
        this.accept(result)
      }
      return result
    } catch (error) {
      if (this.snapshot.state === state && !this.awaitingEntryStatus) {
        actionError = error instanceof Error ? error.message : clientText(this.locale, '操作失败。', 'Action failed.')
      }
    } finally {
      this.publish({ workingAction: '', pendingKeepAwake: undefined, actionError })
      if (this.listeners.size && this.awaitingEntryStatus) void this.refresh()
      else this.schedule()
    }
  }
}
