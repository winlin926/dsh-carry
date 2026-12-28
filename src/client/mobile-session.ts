import type { RemoteRuntime, RemoteSnapshot } from '../remote-runtime.js'
import type { MobileStatus } from '../shared/manage-contract.js'
import { clientText, requestManage, type ClientLocale } from './model.js'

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
  private snapshot: { state: MobileStatus | null; remote: RemoteSnapshot; statusError: string; workingAction: string }
  private updated = 0
  private timer?: ReturnType<typeof setTimeout>
  private read?: { controller: AbortController; waiting: boolean }
  private locale?: ClientLocale
  ended = false
  private observing = false
  private readonly runtime: RemoteRuntime

  constructor(runtime: RemoteRuntime) {
    this.runtime = runtime
    this.snapshot = { state: null, remote: runtime.getSnapshot(), statusError: '', workingAction: '' }
  }

  getSnapshot = () => this.snapshot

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
    return this.listeners.size && !document.hidden && !this.ended && this.snapshot.remote.phase === 'connected'
  }

  private schedule() {
    clearTimeout(this.timer)
    if (!this.available() || this.read || this.snapshot.workingAction) return
    const { state, statusError } = this.snapshot
    const since = statusError || state?.busy ? undefined : state?.panelRevision
    // Legacy hosts do not advertise change notifications. Keep their foreground refresh interval.
    this.timer = setTimeout(() => void this.refresh(since), since === undefined ? freshMs : 250)
  }

  private onConnection = () => {
    const next = this.runtime.getSnapshot()
    const last = this.snapshot.remote
    // The latency indicator subscribes separately. A ping never restarts a status read.
    if (next.route === last.route && next.phase === last.phase && next.reason === last.reason) return
    this.cancelRead()
    this.updated = 0
    if (next.phase === 'blocked' || next.reason === 'identity-mismatch') {
      this.publish({ remote: next, state: null, statusError: '' })
      return
    }
    this.publish({ remote: next })
    void this.refresh()
  }

  private onVisibility = () => {
    if (document.hidden) this.cancelRead()
    else void this.refresh()
  }

  subscribe(listener: () => void, locale?: ClientLocale) {
    if (!this.observing) {
      // Keep observing revocation for the lifetime of the page, including while the panel is closed.
      this.runtime.subscribe(this.onConnection)
      this.observing = true
    }
    this.locale = locale
    this.listeners.add(listener)
    if (this.listeners.size === 1) {
      document.addEventListener('visibilitychange', this.onVisibility)
      this.onConnection()
      if (Date.now() - this.updated < freshMs) this.schedule()
      else void this.refresh()
    }
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size) return
      document.removeEventListener('visibilitychange', this.onVisibility)
      clearTimeout(this.timer)
      // A rapid close/reopen can still join the first bounded read, never a long wait.
      if (this.read?.waiting) this.cancelRead()
    }
  }

  private accept(state: MobileStatus) {
    const previous = this.snapshot.state
    const fingerprint = this.runtime.fingerprint ?? previous?.node.fingerprint
    if (
      state.local !== false ||
      !state.currentDeviceId ||
      !state.node?.fingerprint ||
      (fingerprint && state.node.fingerprint !== fingerprint) ||
      (previous && previous.currentDeviceId !== state.currentDeviceId)
    ) {
      this.ended = true
      this.publish({ state: null })
      throw new Error(
        clientText(this.locale, '连接身份已变化，请刷新页面。', 'Connection identity changed. Reload the page.'),
      )
    }
    this.updated = Date.now()
    this.publish({ state, statusError: '' })
  }

  refresh = async (since?: number) => {
    if (!this.available() || this.read || this.snapshot.workingAction) return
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
    const { state, workingAction, statusError } = this.snapshot
    if (!state || workingAction || statusError || !this.available()) return
    this.cancelRead()
    this.publish({ workingAction: action })
    try {
      const result = await requestManage<MobileStatus | { revoked: true }>(
        { ...fields, action, mobile: true },
        this.locale,
      )
      if ('revoked' in result && result.revoked) {
        this.ended = true
        this.publish({ state: null, statusError: '' })
      } else if ('node' in result && this.snapshot.state === state) this.accept(result)
      else return
      return result
    } finally {
      this.publish({ workingAction: '' })
      this.schedule()
    }
  }
}
