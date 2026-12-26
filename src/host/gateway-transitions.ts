import type { DirectHost } from '../direct/peer.js'
import type { Gateway } from '../gateway.js'
import type { LanTlsMaterial } from '../lan-tls.js'
import type { PairingService } from '../pairing.js'
import type { LaunchPlan, Mode } from './types.js'
import { LocalizedManageError } from '../shared/manage-contract.js'

export interface GatewaySession {
  readonly gateway: Gateway
  readonly plan: LaunchPlan
  lanTls?: LanTlsMaterial
  direct?: DirectHost
  qr?: ReturnType<PairingService['issue']>
  manualLanQr: boolean
  lastShownEntry?: Mode
  monitor?: ReturnType<typeof setInterval>
  probing?: boolean
}

type GatewayState = { phase: 'off' | 'stopping' | 'starting' } | { phase: 'active'; session: GatewaySession }

/** Stops must drain behind an in-progress start. Interactive mutations instead fail fast. */
export class GatewayTransitions {
  private state: GatewayState = { phase: 'off' }
  private revision = 0
  get active() {
    return this.state.phase === 'active' ? this.state.session : undefined
  }

  get generation() {
    return this.revision
  }

  // A queued stop must invalidate an in-flight listen or certificate read immediately.
  invalidate() {
    this.revision++
  }

  async close(restarting: boolean, onDetached: () => void) {
    const previous = this.active
    const closing = { phase: 'stopping' } as const
    this.state = closing
    const ticket = ++this.revision
    clearInterval(previous?.monitor)
    try {
      onDetached()
      await previous?.gateway.close()
    } finally {
      try {
        await previous?.direct?.close()
      } finally {
        if (this.state === closing) this.state = { phase: 'off' }
      }
    }
    if (restarting && ticket === this.revision) this.state = { phase: 'starting' }
  }

  activate(ticket: number, session: GatewaySession) {
    if (this.state.phase !== 'starting' || this.revision !== ticket) throw new Error('Gateway start was superseded')
    this.state = { phase: 'active', session }
  }

  private transitionQueue: Promise<void> = Promise.resolve()
  private mutating = false
  private transitionDepth = 0
  get transitioning() {
    return this.transitionDepth > 0
  }

  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    this.transitionDepth += 1
    const run = this.transitionQueue.then(async () => {
      try {
        return await fn()
      } finally {
        this.transitionDepth -= 1
      }
    })
    this.transitionQueue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.transitioning)
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '连接操作正在进行，请稍后再试。',
        'A connection change is in progress. Try again shortly.',
      )
    return this.enqueue(fn)
  }

  async withControlLock<T>(fn: () => Promise<T>): Promise<T> {
    this.assertIdle(this.mutating)
    this.mutating = true
    try {
      return await fn()
    } finally {
      this.mutating = false
    }
  }

  assertIdle(mutating = false): void {
    if (this.transitioning || mutating)
      throw new LocalizedManageError(
        'INVALID_INPUT',
        '请等待当前连接操作完成。',
        'Wait for the current connection change to finish.',
      )
  }
}
