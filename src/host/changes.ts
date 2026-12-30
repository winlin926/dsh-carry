import { setTimeout as sleep } from 'node:timers/promises'

/** Wait only while the caller still has the current revision. */
export class ChangeSignal {
  revision = 0
  private changed?: AbortController

  notify() {
    this.revision++
    this.changed?.abort()
    this.changed = undefined
  }

  async wait(since: unknown, signal: AbortSignal, timeoutMs = 20_000) {
    if (since !== this.revision) return
    this.changed ??= new AbortController()
    const wake = AbortSignal.any([signal, this.changed.signal])
    try {
      await sleep(timeoutMs, undefined, { signal: wake, ref: false })
    } catch (error) {
      if (!wake.aborted) throw error
    }
    signal.throwIfAborted()
  }
}
