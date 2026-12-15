import { readFileSync } from 'node:fs'
import { writeFileAtomicSync } from '../shared/atomic-file.js'
import type { PushSubscriptionPayload, PushSubscriptionPreferences } from '../shared/manage-contract.js'
import { PUSH_FOREGROUND_GRACE_MS } from '../shared/push-timing.js'
import { validatePushEndpoint, validateSubscriptionKeys } from './web-push-crypto.js'

const SUBSCRIPTIONS_FILE_VERSION = 1
export const DEFAULT_FOREGROUND_GRACE_MS = PUSH_FOREGROUND_GRACE_MS

export interface StoredPushSubscription extends PushSubscriptionPreferences {
  endpoint: string
  keys: {
    p256dh: string
    auth: string
  }
  updatedAt: number
}

export interface PushDeliveryTarget {
  deviceId: string
  subscription: StoredPushSubscription
  /** True when the device explicitly reported `visible: false` (backgrounded). */
  explicitlyBackgrounded: boolean
}

interface StoredSubscriptionsFile {
  version: 1
  subscriptions: Record<string, StoredPushSubscription>
}

function isValidStoredEntry(entry: unknown): entry is StoredPushSubscription {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
  const record = entry as Record<string, unknown>
  if (
    typeof record.endpoint !== 'string' ||
    typeof record.enabled !== 'boolean' ||
    typeof record.approvals !== 'boolean' ||
    typeof record.taskComplete !== 'boolean' ||
    typeof record.updatedAt !== 'number' ||
    !Number.isFinite(record.updatedAt)
  ) {
    return false
  }
  const keys = record.keys as Record<string, unknown> | undefined
  if (!keys || typeof keys !== 'object' || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') {
    return false
  }
  try {
    validatePushEndpoint(record.endpoint)
    validateSubscriptionKeys(keys.p256dh, keys.auth)
    return true
  } catch {
    return false
  }
}

export class SubscriptionStore {
  private readonly file: string
  private readonly subscriptions = new Map<string, StoredPushSubscription>()
  private readonly lastForegroundAt = new Map<string, number>()
  private readonly explicitlyBackgrounded = new Set<string>()

  constructor(file: string) {
    this.file = file
    this.load()
  }

  get size(): number {
    return this.subscriptions.size
  }

  private load(): void {
    let raw: string
    try {
      raw = readFileSync(this.file, 'utf8')
    } catch {
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
    const record = parsed as Record<string, unknown>
    const map = record.subscriptions
    if (!map || typeof map !== 'object' || Array.isArray(map)) return
    for (const [deviceId, value] of Object.entries(map as Record<string, unknown>)) {
      if (!deviceId || !isValidStoredEntry(value)) continue
      this.subscriptions.set(deviceId, {
        endpoint: value.endpoint,
        keys: { p256dh: value.keys.p256dh, auth: value.keys.auth },
        enabled: value.enabled,
        approvals: value.approvals,
        taskComplete: value.taskComplete,
        updatedAt: value.updatedAt,
      })
    }
  }

  private save(subscriptions: Map<string, StoredPushSubscription> = this.subscriptions): void {
    const payload: StoredSubscriptionsFile = {
      version: SUBSCRIPTIONS_FILE_VERSION,
      subscriptions: Object.fromEntries(subscriptions.entries()),
    }
    writeFileAtomicSync(this.file, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
  }

  subscribe(deviceId: string, payload: PushSubscriptionPayload, now = Date.now()): StoredPushSubscription {
    const id = deviceId.trim()
    if (!id) {
      throw new Error('Device id is required for push subscription.')
    }
    const url = validatePushEndpoint(payload.endpoint)
    if (!payload.keys || typeof payload.keys !== 'object') {
      throw new Error('Push subscription keys are required.')
    }
    validateSubscriptionKeys(payload.keys.p256dh, payload.keys.auth)

    const existing = this.subscriptions.get(id)
    const entry: StoredPushSubscription = {
      endpoint: url.href,
      keys: {
        p256dh: payload.keys.p256dh,
        auth: payload.keys.auth,
      },
      enabled: true,
      approvals: typeof payload.approvals === 'boolean' ? payload.approvals : (existing?.approvals ?? true),
      taskComplete: typeof payload.taskComplete === 'boolean' ? payload.taskComplete : (existing?.taskComplete ?? true),
      updatedAt: now,
    }
    // Persist first: a failed write must leave memory identical to the file on disk.
    const next = new Map(this.subscriptions)
    next.set(id, entry)
    this.save(next)
    this.subscriptions.set(id, entry)
    return { ...entry, keys: { ...entry.keys } }
  }

  unsubscribe(deviceId: string): boolean {
    const id = deviceId.trim()
    if (!this.subscriptions.has(id)) {
      this.lastForegroundAt.delete(id)
      this.explicitlyBackgrounded.delete(id)
      return false
    }
    const next = new Map(this.subscriptions)
    next.delete(id)
    this.save(next)
    this.subscriptions.delete(id)
    this.lastForegroundAt.delete(id)
    this.explicitlyBackgrounded.delete(id)
    return true
  }

  remove(deviceId: string): boolean {
    return this.unsubscribe(deviceId)
  }

  removeMany(deviceIds: Iterable<string>): number {
    const ids = new Set<string>()
    for (const rawId of deviceIds) {
      const id = rawId.trim()
      if (id) ids.add(id)
    }
    const removed = [...ids].filter((id) => this.subscriptions.has(id))
    if (removed.length > 0) {
      const next = new Map(this.subscriptions)
      for (const id of removed) next.delete(id)
      this.save(next)
      for (const id of removed) this.subscriptions.delete(id)
    }
    for (const id of ids) {
      this.lastForegroundAt.delete(id)
      this.explicitlyBackgrounded.delete(id)
    }
    return removed.length
  }

  updatePreferences(
    deviceId: string,
    patch: Partial<PushSubscriptionPreferences>,
    now = Date.now(),
  ): StoredPushSubscription | undefined {
    const id = deviceId.trim()
    const existing = this.subscriptions.get(id)
    if (!existing) return undefined
    const updated: StoredPushSubscription = {
      ...existing,
      keys: { ...existing.keys },
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : existing.enabled,
      approvals: typeof patch.approvals === 'boolean' ? patch.approvals : existing.approvals,
      taskComplete: typeof patch.taskComplete === 'boolean' ? patch.taskComplete : existing.taskComplete,
      updatedAt: now,
    }
    const next = new Map(this.subscriptions)
    next.set(id, updated)
    this.save(next)
    this.subscriptions.set(id, updated)
    return { ...updated, keys: { ...updated.keys } }
  }

  get(deviceId: string): StoredPushSubscription | undefined {
    const entry = this.subscriptions.get(deviceId.trim())
    return entry ? { ...entry, keys: { ...entry.keys } } : undefined
  }

  getPreferences(deviceId: string): PushSubscriptionPreferences | undefined {
    const entry = this.subscriptions.get(deviceId.trim())
    if (!entry) return undefined
    return {
      enabled: entry.enabled,
      approvals: entry.approvals,
      taskComplete: entry.taskComplete,
    }
  }

  recordHeartbeat(deviceId: string, visible: boolean, now = Date.now()): void {
    const id = deviceId.trim()
    if (!id) return
    if (visible) {
      this.lastForegroundAt.set(id, now)
      this.explicitlyBackgrounded.delete(id)
    } else {
      this.lastForegroundAt.set(id, 0)
      this.explicitlyBackgrounded.add(id)
    }
  }

  isForeground(deviceId: string, now = Date.now(), foregroundGraceMs = DEFAULT_FOREGROUND_GRACE_MS): boolean {
    const last = this.lastForegroundAt.get(deviceId.trim()) ?? 0
    return last > 0 && now - last <= foregroundGraceMs
  }

  listTargets(
    kind: 'approvals' | 'taskComplete',
    now = Date.now(),
    foregroundGraceMs = DEFAULT_FOREGROUND_GRACE_MS,
  ): PushDeliveryTarget[] {
    const targets: PushDeliveryTarget[] = []
    for (const [deviceId, subscription] of this.subscriptions.entries()) {
      if (!subscription.enabled || !subscription[kind]) continue
      if (this.isForeground(deviceId, now, foregroundGraceMs)) continue
      targets.push({
        deviceId,
        subscription: { ...subscription, keys: { ...subscription.keys } },
        explicitlyBackgrounded: this.explicitlyBackgrounded.has(deviceId),
      })
    }
    return targets
  }
}
