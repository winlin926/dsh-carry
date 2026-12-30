import { ChangeSignal } from '../host/changes.js'
import type { PushPendingAttention } from '../shared/manage-contract.js'
import { DEFAULT_FOREGROUND_GRACE_MS, type PushDeliveryTarget, type SubscriptionStore } from './subscription-store.js'
import type { WebPushEngine, WebPushSendOptions } from './web-push-crypto.js'

export const DEFAULT_APPROVAL_DELAY_MS = 3_000
export const DEFAULT_LONG_TASK_THRESHOLD_MS = 15_000
const MAX_BODY_CHARS = 80

export interface CordisLikeContext {
  on?: (...args: any[]) => unknown
}

export interface WebPushNotificationPayload {
  kind: 'approval' | 'question' | 'task-complete' | 'task-error' | 'dismiss'
  tag: string
  title?: string
  body?: string
  url?: string
}

interface ApprovalRequestLike {
  toolName?: unknown
  callId?: unknown
  reason?: unknown
}

interface QuestionItemLike {
  id?: unknown
  question?: unknown
  header?: unknown
  title?: unknown
}

interface UserQuestionsRequestLike {
  questions?: readonly QuestionItemLike[]
  wait?: {
    callId?: unknown
  }
}

interface SessionHeaderLike {
  id?: unknown
  origin?: unknown
  delegationDepth?: unknown
}

interface SessionLike {
  id?: unknown
  header?: SessionHeaderLike
}

interface SessionEventLike {
  type?: unknown
  time?: unknown
  data?: {
    turn?: unknown
    reason?: {
      kind?: unknown
      error?: {
        message?: unknown
      }
    }
  }
}

export interface SessionPushObserverOptions {
  store: SubscriptionStore
  engine: WebPushEngine
  approvalDelayMs?: number
  longTaskThresholdMs?: number
  foregroundGraceMs?: number
  now?: () => number
  onError?: (error: unknown) => void
}

function truncateText(value: string, maxChars = MAX_BODY_CHARS): string {
  const normalized = value.replace(/\s+/g, ' ').trim()
  if (normalized.length <= maxChars) return normalized
  return `${normalized.slice(0, Math.max(0, maxChars - 1))}…`
}

function isSubagentSession(session: SessionLike | undefined): boolean {
  const header = session?.header
  if (!header || typeof header !== 'object') return false
  if (header.origin === 'subagent') return true
  if (typeof header.delegationDepth === 'number' && header.delegationDepth > 0) return true
  return false
}

function extractApprovalBody(req: ApprovalRequestLike | undefined): string {
  const toolName = typeof req?.toolName === 'string' ? req.toolName.trim() : ''
  const reason = typeof req?.reason === 'string' ? req.reason.trim() : ''
  if (toolName && reason) return truncateText(`${toolName}：${reason}`)
  if (toolName) return truncateText(`工具 ${toolName} 需要确认`)
  if (reason) return truncateText(reason)
  return '请在 DSH 中确认工具调用'
}

function extractQuestionBody(req: UserQuestionsRequestLike | undefined): string {
  const first = Array.isArray(req?.questions) ? req.questions[0] : undefined
  if (first && typeof first === 'object') {
    const text =
      (typeof first.question === 'string' && first.question.trim()) ||
      (typeof first.title === 'string' && first.title.trim()) ||
      (typeof first.header === 'string' && first.header.trim()) ||
      ''
    if (text) return truncateText(text)
  }
  return '请打开 DSH 回答 AI 的提问'
}

export class SessionPushObserver {
  readonly changes = new ChangeSignal()
  private readonly lifetime = new AbortController()
  private readonly store: SubscriptionStore
  private readonly engine: WebPushEngine
  private readonly approvalDelayMs: number
  private readonly longTaskThresholdMs: number
  private readonly foregroundGraceMs: number
  private readonly now: () => number
  private readonly onError?: (error: unknown) => void

  private readonly turnStartedAt = new Map<string, number>()
  private readonly activeTimers = new Set<ReturnType<typeof setTimeout>>()
  private readonly inflight = new Set<Promise<unknown>>()
  private readonly attachedDisposers = new Set<() => void>()

  private pendingApprovals = 0
  private pendingQuestions = 0
  private lastTurn: Pick<PushPendingAttention, 'lastTurnEndedAt' | 'lastTurnEndKind'> = {}
  private seq = 0
  private disposed = false

  constructor(options: SessionPushObserverOptions) {
    this.store = options.store
    this.engine = options.engine
    this.approvalDelayMs = Math.max(0, options.approvalDelayMs ?? DEFAULT_APPROVAL_DELAY_MS)
    this.longTaskThresholdMs = Math.max(0, options.longTaskThresholdMs ?? DEFAULT_LONG_TASK_THRESHOLD_MS)
    this.foregroundGraceMs = Math.max(0, options.foregroundGraceMs ?? DEFAULT_FOREGROUND_GRACE_MS)
    this.now = options.now ?? (() => Date.now())
    this.onError = options.onError
  }

  getPendingAttention(): PushPendingAttention {
    return {
      approvals: this.pendingApprovals,
      questions: this.pendingQuestions,
      ...this.lastTurn,
    }
  }

  /** Wait for all currently in-flight push/dismiss requests to finish. */
  async flush(): Promise<void> {
    while (this.inflight.size > 0) {
      await Promise.allSettled([...this.inflight])
    }
  }

  attach(ctx: CordisLikeContext | undefined): () => void {
    if (!ctx || typeof ctx.on !== 'function' || this.disposed) {
      return () => undefined
    }

    const disposers: Array<() => void> = []
    const register = (event: string, listener: (...args: any[]) => any, options?: { prepend?: boolean }): void => {
      try {
        const dispose = options ? ctx.on?.(event, listener, options) : ctx.on?.(event, listener)
        if (typeof dispose === 'function') {
          disposers.push(dispose as () => void)
        }
      } catch (error) {
        this.reportError(error)
      }
    }

    register(
      'approval/request',
      async (req: ApprovalRequestLike, next: () => Promise<unknown>) => this.handleApprovalRequest(req, next),
      { prepend: true },
    )
    register(
      'user-questions/request',
      async (req: UserQuestionsRequestLike, next: () => Promise<unknown>) => this.handleUserQuestionsRequest(req, next),
      { prepend: true },
    )
    register('session/event', (session: SessionLike, event: SessionEventLike) => {
      this.handleSessionEvent(session, event)
    })
    register('session/disposed', (session: SessionLike) => {
      try {
        const sessionId = this.sessionIdOf(session)
        if (sessionId) this.turnStartedAt.delete(sessionId)
      } catch (error) {
        this.reportError(error)
      }
    })

    let detached = false
    const detach = () => {
      if (detached) return
      detached = true
      this.attachedDisposers.delete(detach)
      for (const dispose of disposers) {
        try {
          dispose()
        } catch (error) {
          this.reportError(error)
        }
      }
    }
    this.attachedDisposers.add(detach)
    return detach
  }

  dispose(): void {
    this.disposed = true
    this.lifetime.abort()
    this.changes.notify()
    for (const timer of this.activeTimers) {
      clearTimeout(timer)
    }
    this.activeTimers.clear()
    for (const detach of [...this.attachedDisposers]) {
      detach()
    }
    this.attachedDisposers.clear()
    this.turnStartedAt.clear()
  }

  private async handleApprovalRequest(
    req: ApprovalRequestLike | undefined,
    next: () => Promise<unknown>,
  ): Promise<unknown> {
    if (typeof next !== 'function') return undefined

    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let sentPromise: Promise<string[]> | undefined
    let tag = ''
    let counted = false

    try {
      this.pendingApprovals += 1
      this.changes.notify()
      counted = true
      const id = typeof req?.callId === 'string' && req.callId.trim() ? req.callId.trim() : this.nextId()
      tag = `dsh-approval:${id}`
      const body = extractApprovalBody(req)
      timer = this.schedule(this.approvalDelayMs, () => {
        if (settled || this.disposed) return
        const targets = this.store.listTargets('approvals', this.now(), this.foregroundGraceMs)
        if (targets.length === 0) return
        sentPromise = this.track(
          this.deliverToTargets(
            targets,
            { kind: 'approval', tag, title: 'DSH 等待操作确认', body, url: '/' },
            { ttl: 3600, urgency: 'high' },
          ),
        )
      })
    } catch (error) {
      this.reportError(error)
    }

    try {
      return await next()
    } finally {
      settled = true
      try {
        if (counted) {
          this.pendingApprovals = Math.max(0, this.pendingApprovals - 1)
          this.changes.notify()
        }
        if (timer) {
          clearTimeout(timer)
          this.activeTimers.delete(timer)
        }
        if (sentPromise && tag && !this.disposed) {
          const dismissTag = tag
          this.track(
            sentPromise
              .then((deliveredIds) => this.sendDismiss(deliveredIds, dismissTag))
              .catch((error) => this.reportError(error)),
          )
        }
      } catch (error) {
        this.reportError(error)
      }
    }
  }

  private async handleUserQuestionsRequest(
    req: UserQuestionsRequestLike | undefined,
    next: () => Promise<unknown>,
  ): Promise<unknown> {
    if (typeof next !== 'function') return undefined

    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let sentPromise: Promise<string[]> | undefined
    let tag = ''
    let counted = false

    try {
      this.pendingQuestions += 1
      this.changes.notify()
      counted = true
      const callId = req?.wait?.callId
      const id = typeof callId === 'string' && callId.trim() ? callId.trim() : this.nextId()
      tag = `dsh-question:${id}`
      const body = extractQuestionBody(req)
      timer = this.schedule(this.approvalDelayMs, () => {
        if (settled || this.disposed) return
        const targets = this.store.listTargets('approvals', this.now(), this.foregroundGraceMs)
        if (targets.length === 0) return
        sentPromise = this.track(
          this.deliverToTargets(
            targets,
            { kind: 'question', tag, title: 'DSH 正在等待你的回答', body, url: '/' },
            { ttl: 3600, urgency: 'high' },
          ),
        )
      })
    } catch (error) {
      this.reportError(error)
    }

    try {
      return await next()
    } finally {
      settled = true
      try {
        if (counted) {
          this.pendingQuestions = Math.max(0, this.pendingQuestions - 1)
          this.changes.notify()
        }
        if (timer) {
          clearTimeout(timer)
          this.activeTimers.delete(timer)
        }
        if (sentPromise && tag && !this.disposed) {
          const dismissTag = tag
          this.track(
            sentPromise
              .then((deliveredIds) => this.sendDismiss(deliveredIds, dismissTag))
              .catch((error) => this.reportError(error)),
          )
        }
      } catch (error) {
        this.reportError(error)
      }
    }
  }

  private handleSessionEvent(session: SessionLike | undefined, event: SessionEventLike | undefined): void {
    if (this.disposed) return
    try {
      if (isSubagentSession(session)) return
      if (!event || typeof event !== 'object') return

      const sessionId = this.sessionIdOf(session) || 'default'
      if (event.type === 'turn/start') {
        const ts = typeof event.time === 'number' && Number.isFinite(event.time) ? event.time : this.now()
        if (this.turnStartedAt.size >= 512) {
          const cutoff = ts - 24 * 60 * 60 * 1000
          for (const [id, started] of this.turnStartedAt) {
            if (started < cutoff) this.turnStartedAt.delete(id)
          }
          if (this.turnStartedAt.size >= 512) {
            const oldest = this.turnStartedAt.keys().next().value
            if (oldest !== undefined) this.turnStartedAt.delete(oldest)
          }
        }
        this.turnStartedAt.set(sessionId, ts)
        return
      }

      if (event.type !== 'turn/end') return

      const endTs = typeof event.time === 'number' && Number.isFinite(event.time) ? event.time : this.now()
      const startTs = this.turnStartedAt.get(sessionId)
      this.turnStartedAt.delete(sessionId)
      const elapsedMs = typeof startTs === 'number' ? Math.max(0, endTs - startTs) : 0
      const reason = event.data?.reason
      const kind = typeof reason?.kind === 'string' ? reason.kind : ''

      if (kind !== 'completed' && kind !== 'max-tokens' && kind !== 'error' && kind !== 'blocked') return
      const now = this.now()
      const failed = kind === 'error' || kind === 'blocked'
      this.lastTurn = {
        lastTurnEndedAt: Math.max(now, (this.lastTurn.lastTurnEndedAt ?? -1) + 1),
        lastTurnEndKind: failed ? kind : 'completed',
      }
      this.changes.notify()
      const eligible = this.store
        .listTargets('taskComplete', now, this.foregroundGraceMs)
        .filter((target) => failed || elapsedMs >= this.longTaskThresholdMs || target.explicitlyBackgrounded)
      if (!eligible.length) return
      const rawErr = typeof reason?.error?.message === 'string' ? reason.error.message.trim() : ''
      const title = kind === 'blocked' ? 'DSH 任务被阻断' : failed ? 'DSH 任务执行失败' : 'DSH 任务已完成'
      const body = failed
        ? rawErr
          ? truncateText(rawErr)
          : '请打开查看详情'
        : kind === 'max-tokens'
          ? '已达到输出上限，请打开查看结果'
          : '可以打开手机查看执行结果'
      this.track(
        this.deliverToTargets(
          eligible,
          { kind: failed ? 'task-error' : 'task-complete', tag: `dsh-turn:${sessionId}`, title, body, url: '/' },
          { ttl: 3600, urgency: 'high' },
        ),
      )
    } catch (error) {
      this.reportError(error)
    }
  }

  private nextId(): string {
    this.seq += 1
    return String(this.seq)
  }

  private sessionIdOf(session: SessionLike | undefined): string {
    if (typeof session?.id === 'string' && session.id.trim()) return session.id.trim()
    if (typeof session?.header?.id === 'string' && session.header.id.trim()) return session.header.id.trim()
    return ''
  }

  private schedule(delayMs: number, fn: () => void): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      this.activeTimers.delete(timer)
      try {
        fn()
      } catch (error) {
        this.reportError(error)
      }
    }, delayMs)
    timer.unref?.()
    this.activeTimers.add(timer)
    return timer
  }

  private track<T>(promise: Promise<T>): Promise<T> {
    this.inflight.add(promise)
    const cleanup = () => {
      this.inflight.delete(promise)
    }
    promise.then(cleanup, cleanup)
    return promise
  }

  private async sendDismiss(deviceIds: string[], tag: string): Promise<void> {
    if (this.disposed || deviceIds.length === 0) return
    const targets: PushDeliveryTarget[] = []
    for (const deviceId of deviceIds) {
      const subscription = this.store.get(deviceId)
      if (!subscription?.enabled) continue
      targets.push({ deviceId, subscription, explicitlyBackgrounded: false })
    }
    if (targets.length === 0) return
    await this.deliverToTargets(targets, { kind: 'dismiss', tag }, { ttl: 60, urgency: 'normal' })
  }

  private async deliverToTargets(
    targets: PushDeliveryTarget[],
    payload: WebPushNotificationPayload,
    sendOptions: WebPushSendOptions,
  ): Promise<string[]> {
    const goneDeviceIds: string[] = []
    const deliveredDeviceIds: string[] = []

    await Promise.all(
      targets.map(async (target) => {
        try {
          const result = await this.engine.send(target.subscription, payload, {
            ...sendOptions,
            signal: this.lifetime.signal,
          })
          if (this.disposed) return
          if (result.ok) {
            deliveredDeviceIds.push(target.deviceId)
          } else if (result.gone) {
            goneDeviceIds.push(target.deviceId)
          } else if (result.error) {
            this.reportError(new Error(result.error))
          }
        } catch (error) {
          this.reportError(error)
        }
      }),
    )

    if (goneDeviceIds.length > 0) {
      try {
        this.store.removeMany(goneDeviceIds)
      } catch (error) {
        this.reportError(error)
      }
    }
    return deliveredDeviceIds
  }

  private reportError(error: unknown): void {
    try {
      this.onError?.(error)
    } catch {
      /* never propagate observer errors */
    }
  }
}
