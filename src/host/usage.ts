import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { writeFileAtomicSync } from '../shared/atomic-file.js'

type Channel = 'browser' | 'app'
type Daily = { day: string; nonce: string }
export const USAGE_REMIND_AFTER_MS = 7 * 24 * 60 * 60 * 1000
const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)

export class Usage {
  private choice?: boolean
  private remindAfter?: number
  private declinedVersion?: string
  private daily?: Daily
  private local = { day: today(), browser: false, app: false }
  private pending = new Set<AbortController>()
  private sent = new Set<string>()
  private retryAfter = 0

  constructor(
    private file: string,
    private origin = process.env.DSH_CARRY_STATS_ORIGIN || '',
    private version = '',
  ) {
    if (!origin || !/^https:\/\/[a-z0-9.-]+$/i.test(origin)) {
      this.origin = ''
      return
    }
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'))
      if (data.origin !== origin || typeof data.choice !== 'boolean') return
      this.choice = data.choice
      if (!this.choice) {
        if (typeof data.remindAfter === 'number' && Number.isFinite(data.remindAfter)) {
          this.remindAfter = data.remindAfter
        }
        if (typeof data.version === 'string' && data.version) {
          this.declinedVersion = data.version
        }
      }
      const row = data.daily
      if (this.choice && row?.day === today() && typeof row.nonce === 'string' && /^[a-f0-9-]{36}$/.test(row.nonce))
        this.daily = { day: today(), nonce: row.nonce }
    } catch {
      /* Missing or damaged settings never imply consent. */
    }
  }

  shouldPrompt(): boolean {
    if (!this.origin || this.choice === true) return false
    if (this.choice === undefined) return true
    if (this.version && this.declinedVersion && this.declinedVersion !== this.version) return true
    return this.remindAfter !== undefined && Date.now() >= this.remindAfter
  }

  status() {
    return {
      origin: this.origin,
      choice: this.choice,
      prompt: this.shouldPrompt(),
      browser: this.local.day === today() && this.local.browser,
      app: this.local.day === today() && this.local.app,
    }
  }

  choose(enabled: boolean) {
    if (!this.origin) return
    if (this.choice === enabled && (enabled || !this.shouldPrompt())) return
    this.dispose()
    this.choice = undefined
    this.remindAfter = undefined
    this.declinedVersion = undefined
    this.daily = undefined
    this.sent.clear()
    this.retryAfter = 0
    const remindAfter = enabled ? undefined : Date.now() + USAGE_REMIND_AFTER_MS
    const declinedVersion = enabled ? undefined : this.version || undefined
    writeFileAtomicSync(
      this.file,
      JSON.stringify(
        enabled
          ? { origin: this.origin, choice: true }
          : {
              origin: this.origin,
              choice: false,
              remindAfter,
              ...(declinedVersion ? { version: declinedVersion } : {}),
            },
      ),
    )
    this.choice = enabled
    this.remindAfter = remindAfter
    this.declinedVersion = declinedVersion
  }

  dispose() {
    for (const controller of this.pending) controller.abort()
    this.pending.clear()
  }

  record(channel: Channel) {
    const day = today()
    if (this.local.day !== day) this.local = { day, browser: false, app: false }
    this.local[channel] = true
    if (!this.choice || Date.now() < this.retryAfter) return
    const daily = this.daily?.day === day ? this.daily : { day, nonce: randomUUID() }
    if (daily !== this.daily) this.sent.clear()
    const key = day + channel
    if (this.sent.has(key)) return
    if (daily !== this.daily) {
      try {
        writeFileAtomicSync(this.file, JSON.stringify({ origin: this.origin, choice: true, daily }))
      } catch {
        return
      }
      this.daily = daily
    }
    this.sent.add(key)
    const controller = new AbortController()
    this.pending.add(controller)
    void fetch(`${this.origin}/v1/usage`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ day, nonce: daily.nonce, channel }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]),
    })
      .then((response) => {
        if (response.status !== 204) throw Error('Unavailable')
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          this.sent.delete(key)
          this.retryAfter = Date.now() + 60000
        }
      })
      .finally(() => this.pending.delete(controller))
  }
}
