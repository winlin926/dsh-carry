import { LocalizedManageError } from '../shared/manage-contract.js'

/** Stops must drain behind an in-progress start. Interactive mutations instead fail fast. */
export class GatewayTransitions {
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
