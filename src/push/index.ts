import { join } from 'node:path'
import type {
  PushPendingAttention,
  PushStatus,
  PushSubscriptionPayload,
  PushSubscriptionPreferences,
} from '../shared/manage-contract.js'
import { type CordisLikeContext, SessionPushObserver } from './session-observer.js'
import { SubscriptionStore } from './subscription-store.js'
import {
  loadOrCreateVapidKeys,
  type PushFetch,
  type PushLookup,
  type PushProxyFetch,
  type VapidKeys,
  WebPushEngine,
} from './web-push-crypto.js'

export const VAPID_KEYS_FILE = 'vapid.json'
export const PUSH_SUBSCRIPTIONS_FILE = 'push-subscriptions.json'

export interface PushStatusOptions {
  secureContextRequired?: boolean
}

export interface PushBridge {
  status(deviceId?: string, isSecureContext?: boolean | PushStatusOptions): PushStatus
  subscribe(deviceId: string, payload: PushSubscriptionPayload): PushStatus
  unsubscribe(deviceId: string): PushStatus
  updatePreferences(deviceId: string, patch: Partial<PushSubscriptionPreferences>): PushStatus
  heartbeat(deviceId: string, visible: boolean): PushPendingAttention
  onDeviceRevoked(deviceId: string): void
  start(): void
  stop(): void
  waitForAttention(
    deviceId: string,
    visible: boolean,
    since: unknown,
    signal?: AbortSignal,
  ): Promise<{ pendingAttention: PushPendingAttention; revision: number }>
}

export interface WebPushServiceOptions {
  storageDir: string
  context?: CordisLikeContext
  subject?: string
  fetchImpl?: PushFetch
  lookup?: PushLookup
  resolveProxy?: () => Promise<string | undefined>
  proxyFetchImpl?: PushProxyFetch
  approvalDelayMs?: number
  longTaskThresholdMs?: number
  foregroundGraceMs?: number
  now?: () => number
  onError?: (error: unknown) => void
}

export class WebPushService implements PushBridge {
  readonly vapid: VapidKeys
  readonly store: SubscriptionStore
  readonly engine: WebPushEngine
  private current?: SessionPushObserver
  private started = false
  private readonly now: () => number

  constructor(private readonly options: WebPushServiceOptions) {
    this.now = options.now ?? (() => Date.now())
    this.vapid = loadOrCreateVapidKeys(join(options.storageDir, VAPID_KEYS_FILE))
    this.store = new SubscriptionStore(join(options.storageDir, PUSH_SUBSCRIPTIONS_FILE))
    this.engine = new WebPushEngine({
      vapid: this.vapid,
      subject: options.subject,
      fetchImpl: options.fetchImpl,
      lookup: options.lookup,
      resolveProxy: options.resolveProxy,
      proxyFetchImpl: options.proxyFetchImpl,
    })
  }

  get observer() {
    const options = this.options
    this.current ??= new SessionPushObserver({
      store: this.store,
      engine: this.engine,
      approvalDelayMs: options.approvalDelayMs,
      longTaskThresholdMs: options.longTaskThresholdMs,
      foregroundGraceMs: options.foregroundGraceMs,
      now: this.now,
      onError: options.onError,
    })
    return this.current
  }

  status(deviceId?: string, isSecureContext?: boolean | PushStatusOptions): PushStatus {
    const subscription = deviceId ? this.store.getPreferences(deviceId) : undefined
    const secureContextRequired =
      typeof isSecureContext === 'boolean' ? !isSecureContext : (isSecureContext?.secureContextRequired ?? true)
    return {
      supported: true,
      secureContextRequired,
      vapidPublicKey: this.vapid.publicKey,
      ...(subscription ? { subscription } : {}),
      pendingAttention: this.current?.getPendingAttention(),
    }
  }

  subscribe(deviceId: string, payload: PushSubscriptionPayload): PushStatus {
    this.store.subscribe(deviceId, payload, this.now())
    return this.status(deviceId)
  }

  unsubscribe(deviceId: string): PushStatus {
    this.store.unsubscribe(deviceId)
    return this.status(deviceId)
  }

  updatePreferences(deviceId: string, patch: Partial<PushSubscriptionPreferences>): PushStatus {
    this.store.updatePreferences(deviceId, patch, this.now())
    return this.status(deviceId)
  }

  heartbeat(deviceId: string, visible: boolean): PushPendingAttention {
    this.store.recordHeartbeat(deviceId, visible, this.now())
    return this.current?.getPendingAttention() ?? { approvals: 0, questions: 0 }
  }

  onDeviceRevoked(deviceId: string): void {
    this.store.remove(deviceId)
  }

  async waitForAttention(deviceId: string, visible: boolean, since: unknown, signal?: AbortSignal) {
    this.store.recordHeartbeat(deviceId, visible, this.now())
    const observer = this.current
    if (!observer) return { pendingAttention: { approvals: 0, questions: 0 }, revision: 0 }
    if (signal) await observer.changes.wait(since, signal, visible ? 25_000 : 50_000)
    return { pendingAttention: observer.getPendingAttention(), revision: observer.changes.revision }
  }

  start() {
    if (this.started) return
    this.started = true
    this.observer.attach(this.options.context)
  }

  stop() {
    this.started = false
    this.current?.dispose()
    this.current = undefined
  }
}

export {
  createVapidAuthHeader,
  createPinnedLookup,
  decryptWebPushPayload,
  encryptWebPushPayload,
  exportUncompressedP256PublicKey,
  importUncompressedP256PublicKey,
  isProxyAllowedPushHost,
  loadOrCreateVapidKeys,
  MAX_PUSH_PAYLOAD_BYTES,
  validatePushEndpoint,
  validateSubscriptionKeys,
  verifyVapidJwt,
  WebPushEngine,
  type DeterministicEncryptionParams,
  type PushFetch,
  type PushLookup,
  type PushProxyFetch,
  type PushResolvedAddress,
  type VapidKeys,
  type WebPushEngineOptions,
  type WebPushSendOptions,
  type WebPushSendResult,
  type WebPushTarget,
} from './web-push-crypto.js'
export {
  DEFAULT_FOREGROUND_GRACE_MS,
  SubscriptionStore,
  type PushDeliveryTarget,
  type StoredPushSubscription,
} from './subscription-store.js'
export {
  DEFAULT_APPROVAL_DELAY_MS,
  DEFAULT_LONG_TASK_THRESHOLD_MS,
  SessionPushObserver,
  type CordisLikeContext,
  type SessionPushObserverOptions,
  type WebPushNotificationPayload,
} from './session-observer.js'
