import { createECDH, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Agent, fetch as undiciFetch } from 'undici'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type CordisLikeContext,
  createPinnedLookup,
  createVapidAuthHeader,
  DEFAULT_FOREGROUND_GRACE_MS,
  decryptWebPushPayload,
  encryptWebPushPayload,
  loadOrCreateVapidKeys,
  MAX_PUSH_PAYLOAD_BYTES,
  isProxyAllowedPushHost,
  type PushFetch,
  type PushProxyFetch,
  SessionPushObserver,
  SubscriptionStore,
  validatePushEndpoint,
  verifyVapidJwt,
  WebPushEngine,
  type WebPushNotificationPayload,
  WebPushService,
} from '../src/push/index.js'
import { PUSH_FOREGROUND_GRACE_MS, PUSH_HEARTBEAT_INTERVAL_MS } from '../src/shared/push-timing.js'
import { unifiedWorkerScript } from '../src/pwa-paths.js'

interface TestClientSubscription {
  endpoint: string
  keys: { p256dh: string; auth: string }
  uaPrivateKey: Buffer
}

function createClientSubscription(
  endpoint = 'https://fcm.googleapis.com/fcm/send/test-token-1',
): TestClientSubscription {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const p256dh = ecdh.getPublicKey(undefined, 'uncompressed').toString('base64url')
  const auth = randomBytes(16).toString('base64url')
  return {
    endpoint,
    keys: { p256dh, auth },
    uaPrivateKey: ecdh.getPrivateKey(),
  }
}

class MockCordisContext implements CordisLikeContext {
  private readonly listeners = new Map<string, Array<(...args: any[]) => any>>()

  on(name: string, listener: (...args: any[]) => any, options?: boolean | { prepend?: boolean }): () => void {
    const list = this.listeners.get(name) ?? []
    const prepend = typeof options === 'boolean' ? options : Boolean(options?.prepend)
    if (prepend) list.unshift(listener)
    else list.push(listener)
    this.listeners.set(name, list)
    return () => {
      const current = this.listeners.get(name)
      if (!current) return
      const idx = current.indexOf(listener)
      if (idx >= 0) current.splice(idx, 1)
    }
  }

  async waterfall<T>(name: string, payload: unknown, fallback: () => Promise<T>): Promise<T> {
    const list = [...(this.listeners.get(name) ?? [])]
    const invoke = async (index: number): Promise<T> => {
      const fn = list[index]
      if (!fn) return fallback()
      return fn(payload, () => invoke(index + 1)) as Promise<T>
    }
    return invoke(0)
  }

  emit(name: string, ...args: unknown[]): void {
    for (const fn of [...(this.listeners.get(name) ?? [])]) {
      fn(...args)
    }
  }
}

interface RecordedPush {
  url: string
  headers: Record<string, string>
  payload: WebPushNotificationPayload
}

function createDecryptingFetch(
  clientsByEndpoint: Map<string, TestClientSubscription>,
  statusByEndpoint?: Map<string, number>,
): { fetchImpl: PushFetch; deliveries: RecordedPush[] } {
  const deliveries: RecordedPush[] = []
  const fetchImpl: PushFetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.href
    const headers = (init?.headers ?? {}) as Record<string, string>
    const client = clientsByEndpoint.get(url)
    if (!client) {
      return new Response('Unknown endpoint', { status: 404 })
    }
    const rawBody = init?.body as Uint8Array
    const decrypted = decryptWebPushPayload(rawBody, client.uaPrivateKey, client.keys.auth)
    const payload = JSON.parse(decrypted.toString('utf8')) as WebPushNotificationPayload
    deliveries.push({ url, headers, payload })
    const status = statusByEndpoint?.get(url) ?? 201
    return new Response(status >= 200 && status < 300 ? '' : 'error', { status })
  }
  return { fetchImpl, deliveries }
}

describe('Web Push crypto, VAPID, and SSRF validation', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'dsh-carry-push-'))
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('generates persistent P-256 VAPID keys and reloads identically', () => {
    const file = join(tempDir, 'vapid.json')
    const first = loadOrCreateVapidKeys(file)
    const rawPub = Buffer.from(first.publicKey, 'base64url')
    expect(rawPub.length).toBe(65)
    expect(rawPub[0]).toBe(0x04)

    const second = loadOrCreateVapidKeys(file)
    expect(second.publicKey).toBe(first.publicKey)
    expect(second.privateKey.asymmetricKeyType).toBe('ec')
    expect(second.privateKey.asymmetricKeyDetails?.namedCurve).toBe('prime256v1')

    // Rejects tampered public key mismatch
    const stored = JSON.parse(readFileSync(file, 'utf8')) as { publicKey: string }
    stored.publicKey = Buffer.alloc(65, 4).toString('base64url')
    writeFileSync(file, JSON.stringify(stored))
    expect(() => loadOrCreateVapidKeys(file)).toThrow(/Invalid VAPID key file/)
  })

  it('signs RFC 8292 ES256 VAPID JWT verifiable with the persisted public key', () => {
    const vapid = loadOrCreateVapidKeys(join(tempDir, 'vapid.json'))
    const nowSec = 1_750_000_000
    const authHeader = createVapidAuthHeader(
      'https://web.push.apple.com/Q1234567890',
      'https://github.com/winlin926/dsh-carry',
      vapid,
      nowSec,
    )
    expect(authHeader.startsWith('vapid t=')).toBe(true)
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(authHeader)
    expect(match).not.toBeNull()
    const [, jwt, pubKey] = match!
    expect(pubKey).toBe(vapid.publicKey)

    const verified = verifyVapidJwt(jwt!, pubKey!)
    expect(verified.header).toEqual({ typ: 'JWT', alg: 'ES256' })
    expect(verified.payload).toEqual({
      aud: 'https://web.push.apple.com',
      exp: nowSec + 12 * 3600,
      sub: 'https://github.com/winlin926/dsh-carry',
    })
  })

  it('encrypts and round-trip decrypts RFC 8291 aes128gcm payloads with real P-256 ECDH keys', () => {
    const client = createClientSubscription()
    const plaintext = JSON.stringify({
      kind: 'approval',
      tag: 'dsh-approval:call-42',
      title: 'DSH 等待操作确认',
      body: 'bash：执行构建命令 pnpm test',
      url: '/',
    })
    const encrypted = encryptWebPushPayload(plaintext, client.keys.p256dh, client.keys.auth)

    // Verify RFC 8188 aes128gcm binary header layout: salt(16) || rs(4) || idlen(1) || asPublic(65)
    expect(encrypted.readUInt32BE(16)).toBe(4096)
    expect(encrypted[20]).toBe(65)
    expect(encrypted[21]).toBe(0x04)

    const decrypted = decryptWebPushPayload(encrypted, client.uaPrivateKey, client.keys.auth)
    expect(decrypted.toString('utf8')).toBe(plaintext)

    // Tampering with ciphertext must fail GCM tag verification
    const tampered = Buffer.from(encrypted)
    tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff
    expect(() => decryptWebPushPayload(tampered, client.uaPrivateKey, client.keys.auth)).toThrow()

    // Enforces maximum payload size
    expect(() =>
      encryptWebPushPayload('a'.repeat(MAX_PUSH_PAYLOAD_BYTES + 1), client.keys.p256dh, client.keys.auth),
    ).toThrow(/exceeds maximum size/)
  })

  it('validates push endpoints against SSRF and insecure transports', () => {
    expect(validatePushEndpoint('https://fcm.googleapis.com/fcm/send/abc').origin).toBe('https://fcm.googleapis.com')
    expect(validatePushEndpoint('https://web.push.apple.com/Q1234').origin).toBe('https://web.push.apple.com')
    expect(validatePushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc').origin).toBe(
      'https://updates.push.services.mozilla.com',
    )
    expect(validatePushEndpoint('https://fcm.googleapis.com:443/fcm/send/abc').port).toBe('')

    const blocked = [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com:8443/fcm/send/abc',
      'https://web.push.apple.com:444/Q1234',
      'https://127.0.0.1/push',
      'https://192.168.1.1/push',
      'https://10.0.0.5/push',
      'https://172.16.0.1/push',
      'https://169.254.169.254/latest/meta-data/',
      'https://0.0.0.0/push',
      'https://localhost/push',
      'https://sub.localhost/push',
      'https://my-mac.local/push',
      'https://[::1]/push',
      'https://[fc00::1]/push',
      'https://[fe80::1]/push',
      'https://user:pass@fcm.googleapis.com/fcm/send/abc',
      'https://intranet/push',
    ]
    for (const url of blocked) {
      expect(() => validatePushEndpoint(url), `expected ${url} to be blocked`).toThrow()
    }
  })
})

describe('SessionPushObserver & WebPushService', () => {
  let tempDir: string

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    tempDir = mkdtempSync(join(tmpdir(), 'dsh-carry-observer-'))
  })

  afterEach(() => {
    vi.useRealTimers()
    rmSync(tempDir, { recursive: true, force: true })
  })

  function setup(statusByEndpoint?: Map<string, number>) {
    const client = createClientSubscription('https://fcm.googleapis.com/fcm/send/phone-1')
    const clients = new Map([[client.endpoint, client]])
    const { fetchImpl, deliveries } = createDecryptingFetch(clients, statusByEndpoint)
    const ctx = new MockCordisContext()
    const service = new WebPushService({
      context: ctx,
      storageDir: tempDir,
      fetchImpl,
      lookup: async () => [{ address: '142.250.190.78', family: 4 }],
      approvalDelayMs: 3_000,
      longTaskThresholdMs: 15_000,
      foregroundGraceMs: 10_000,
    })
    service.subscribe('phone-1', { endpoint: client.endpoint, keys: client.keys })
    service.start()
    return { service, ctx, client, deliveries }
  }

  it('wakes attention reads and cancels pending pushes when remote control is stopped', async () => {
    const { service, ctx, deliveries } = setup()
    const request = new AbortController()
    const first = await service.waitForAttention('phone-1', false, -1, request.signal)
    const waiting = service.waitForAttention('phone-1', false, first.revision, request.signal)
    const approval = Promise.withResolvers<string>()
    const decision = ctx.waterfall('approval/request', { callId: 'pending' }, () => approval.promise)
    expect((await waiting).pendingAttention.approvals).toBe(1)
    service.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(deliveries).toHaveLength(0)
    service.start()
    expect(service.status('phone-1').subscription?.enabled).toBe(true)
    approval.resolve('allow')
    await decision
    expect(service.observer.getPendingAttention().approvals).toBe(0)
    const cancelled = service.waitForAttention('phone-1', false, 0, request.signal)
    request.abort()
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
    service.stop()
  })

  it('still attaches listeners on restart after stopped heartbeats or early observer access', async () => {
    const { service, ctx, deliveries } = setup()
    service.stop()
    expect(service.heartbeat('phone-1', false)).toEqual({ approvals: 0, questions: 0 })
    const idle = await service.waitForAttention('phone-1', false, 0, new AbortController().signal)
    expect(idle).toEqual({ pendingAttention: { approvals: 0, questions: 0 }, revision: 0 })
    // Even if observer is read before start(), start() must still attach to context events.
    expect(service.observer.getPendingAttention().approvals).toBe(0)
    service.start()
    const request = new AbortController()
    const baseline = await service.waitForAttention('phone-1', false, -1, request.signal)
    const waiting = service.waitForAttention('phone-1', false, baseline.revision, request.signal)
    const approval = Promise.withResolvers<string>()
    const decision = ctx.waterfall('approval/request', { callId: 'after-restart' }, () => approval.promise)
    expect((await waiting).pendingAttention.approvals).toBe(1)
    await vi.advanceTimersByTimeAsync(3_100)
    await service.observer.flush()
    expect(deliveries).toHaveLength(1)
    approval.resolve('allow')
    await decision
    service.stop()
  })

  it('suppresses approval push if resolved within 3 seconds', async () => {
    const { service, ctx, deliveries } = setup()
    let resolveApproval!: (value: string) => void
    const pending = new Promise<string>((resolve) => {
      resolveApproval = resolve
    })

    const resultPromise = ctx.waterfall(
      'approval/request',
      { toolName: 'bash', callId: 'call-fast', reason: 'run ls' },
      () => pending,
    )

    expect(service.observer.getPendingAttention().approvals).toBe(1)
    await vi.advanceTimersByTimeAsync(2_500)
    resolveApproval('allowed-once')
    expect(await resultPromise).toBe('allowed-once')
    await vi.advanceTimersByTimeAsync(5_000)
    await service.observer.flush()

    expect(service.observer.getPendingAttention().approvals).toBe(0)
    expect(deliveries).toHaveLength(0)
    service.stop()
  })

  it('sends approval push after 3s and dismisses it when finally resolved', async () => {
    const { service, ctx, deliveries } = setup()
    let resolveApproval!: (value: string) => void
    const pending = new Promise<string>((resolve) => {
      resolveApproval = resolve
    })

    const resultPromise = ctx.waterfall(
      'approval/request',
      { toolName: 'bash', callId: 'call-slow', reason: 'rm -rf dist' },
      () => pending,
    )

    await vi.advanceTimersByTimeAsync(3_100)
    await service.observer.flush()

    expect(deliveries).toHaveLength(1)
    expect(deliveries[0]!.payload).toEqual({
      kind: 'approval',
      tag: 'dsh-approval:call-slow',
      title: 'DSH 等待操作确认',
      body: 'bash：rm -rf dist',
      url: '/',
    })
    expect(deliveries[0]!.headers['Content-Encoding']).toBe('aes128gcm')
    expect(deliveries[0]!.headers.Urgency).toBe('high')
    expect(deliveries[0]!.headers.TTL).toBe('3600')

    // Now user approves on desktop -> phone receives dismiss
    resolveApproval('allowed-once')
    expect(await resultPromise).toBe('allowed-once')
    await service.observer.flush()

    expect(deliveries).toHaveLength(2)
    expect(deliveries[1]!.payload).toEqual({
      kind: 'dismiss',
      tag: 'dsh-approval:call-slow',
    })
    expect(deliveries[1]!.headers.Urgency).toBe('normal')
    expect(deliveries[1]!.headers.TTL).toBe('60')
    service.stop()
  })

  it('does not push approval to a phone actively in the foreground', async () => {
    const { service, ctx, deliveries } = setup()
    service.heartbeat('phone-1', true)

    let resolveApproval!: (value: string) => void
    const pending = new Promise<string>((resolve) => {
      resolveApproval = resolve
    })

    const resultPromise = ctx.waterfall('approval/request', { toolName: 'bash', callId: 'call-fg' }, () => pending)

    await vi.advanceTimersByTimeAsync(3_500)
    await service.observer.flush()
    expect(deliveries).toHaveLength(0)

    resolveApproval('allowed-once')
    await resultPromise
    await service.observer.flush()
    expect(deliveries).toHaveLength(0)
    service.stop()
  })

  it('keeps foreground suppression across heartbeat cycles and delivers after the shared grace window', async () => {
    expect(PUSH_HEARTBEAT_INTERVAL_MS).toBe(30_000)
    expect(PUSH_FOREGROUND_GRACE_MS).toBe(45_000)
    expect(DEFAULT_FOREGROUND_GRACE_MS).toBe(PUSH_FOREGROUND_GRACE_MS)
    const client = createClientSubscription('https://fcm.googleapis.com/fcm/send/phone-cycle')
    const clients = new Map([[client.endpoint, client]])
    const { fetchImpl, deliveries } = createDecryptingFetch(clients)
    const ctx = new MockCordisContext()
    const service = new WebPushService({
      context: ctx,
      storageDir: tempDir,
      fetchImpl,
      lookup: async () => [{ address: '142.250.190.78', family: 4 }],
      approvalDelayMs: 3_000,
    })
    service.subscribe('phone-cycle', { endpoint: client.endpoint, keys: client.keys })
    service.start()
    const waitForApproval = (callId: string) => {
      const pending = Promise.withResolvers<string>()
      const result = ctx.waterfall('approval/request', { toolName: 'bash', callId }, () => pending.promise)
      return { result, resolve: () => pending.resolve('allowed') }
    }

    service.heartbeat('phone-cycle', true) // t=0
    await vi.advanceTimersByTimeAsync(22_000) // t=22s
    const first = waitForApproval('cycle-25s')
    await vi.advanceTimersByTimeAsync(3_100) // t=25.1s
    await service.observer.flush()
    expect(deliveries).toHaveLength(0)
    first.resolve()
    expect(await first.result).toBe('allowed')
    await service.observer.flush()
    expect(deliveries).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(4_900) // t=30s
    service.heartbeat('phone-cycle', true)
    await vi.advanceTimersByTimeAsync(7_000) // t=37s
    const second = waitForApproval('cycle-40s')
    await vi.advanceTimersByTimeAsync(3_100) // t=40.1s
    await service.observer.flush()
    expect(deliveries).toHaveLength(0)
    second.resolve()
    expect(await second.result).toBe('allowed')
    await service.observer.flush()
    expect(deliveries).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(36_900) // t=77s
    const third = waitForApproval('cycle-80s')
    await vi.advanceTimersByTimeAsync(3_100) // t=80.1s: grace since t=30s has expired
    await service.observer.flush()
    expect(deliveries).toHaveLength(1)
    expect(deliveries[0]!.payload.tag).toBe('dsh-approval:cycle-80s')
    third.resolve()
    expect(await third.result).toBe('allowed')
    await service.observer.flush()
    expect(deliveries).toHaveLength(2)
    expect(deliveries[1]!.payload.kind).toBe('dismiss')
    service.stop()
  })

  it('debounces user-questions/request, truncates long body to 80 chars, and dismisses on resolve', async () => {
    const { service, ctx, deliveries } = setup()
    let resolveQuestion!: (value: { answers: [] }) => void
    const pending = new Promise<{ answers: [] }>((resolve) => {
      resolveQuestion = resolve
    })

    const longQuestion = '这是一个非常长的问题文本'.repeat(15)
    const resultPromise = ctx.waterfall(
      'user-questions/request',
      {
        questions: [{ id: 'q1', question: longQuestion }],
        wait: { callId: 'q-call-9' },
      },
      () => pending,
    )

    expect(service.observer.getPendingAttention().questions).toBe(1)
    await vi.advanceTimersByTimeAsync(3_100)
    await service.observer.flush()

    expect(deliveries).toHaveLength(1)
    expect(deliveries[0]!.payload.kind).toBe('question')
    expect(deliveries[0]!.payload.tag).toBe('dsh-question:q-call-9')
    expect(deliveries[0]!.payload.title).toBe('DSH 正在等待你的回答')
    expect(deliveries[0]!.payload.body!.length).toBeLessThanOrEqual(80)
    expect(deliveries[0]!.payload.body!.endsWith('…')).toBe(true)

    resolveQuestion({ answers: [] })
    await resultPromise
    await service.observer.flush()

    expect(service.observer.getPendingAttention().questions).toBe(0)
    expect(deliveries).toHaveLength(2)
    expect(deliveries[1]!.payload).toEqual({
      kind: 'dismiss',
      tag: 'dsh-question:q-call-9',
    })
    service.stop()
  })

  it('handles session/event turn completion thresholds, errors, aborts, and subagent filtering', async () => {
    const { service, ctx, deliveries } = setup()
    const rootSession = { id: 'sess-root', header: { id: 'sess-root' } }

    // 1. Short completed task (< 15s, no explicit background heartbeat) -> no push
    ctx.emit('session/event', rootSession, { type: 'turn/start', time: Date.now(), data: { turn: 1 } })
    await vi.advanceTimersByTimeAsync(5_000)
    ctx.emit('session/event', rootSession, {
      type: 'turn/end',
      time: Date.now(),
      data: { turn: 1, reason: { kind: 'completed' } },
    })
    await service.observer.flush()
    expect(deliveries).toHaveLength(0)

    // 2. Long completed task (>= 15s) -> sends task-complete push
    ctx.emit('session/event', rootSession, { type: 'turn/start', time: Date.now(), data: { turn: 2 } })
    await vi.advanceTimersByTimeAsync(16_000)
    ctx.emit('session/event', rootSession, {
      type: 'turn/end',
      time: Date.now(),
      data: { turn: 2, reason: { kind: 'completed' } },
    })
    await service.observer.flush()
    expect(deliveries).toHaveLength(1)
    expect(deliveries[0]!.payload.kind).toBe('task-complete')
    expect(deliveries[0]!.payload.title).toBe('DSH 任务已完成')

    // 3. Short task (< 15s) when phone explicitly backgrounded -> pushes
    service.heartbeat('phone-1', false)
    ctx.emit('session/event', rootSession, { type: 'turn/start', time: Date.now(), data: { turn: 3 } })
    await vi.advanceTimersByTimeAsync(2_000)
    ctx.emit('session/event', rootSession, {
      type: 'turn/end',
      time: Date.now(),
      data: { turn: 3, reason: { kind: 'completed' } },
    })
    await service.observer.flush()
    expect(deliveries).toHaveLength(2)
    expect(deliveries[1]!.payload.kind).toBe('task-complete')

    // 4. Error / blocked -> immediate push regardless of short duration
    ctx.emit('session/event', rootSession, { type: 'turn/start', time: Date.now(), data: { turn: 4 } })
    await vi.advanceTimersByTimeAsync(500)
    ctx.emit('session/event', rootSession, {
      type: 'turn/end',
      time: Date.now(),
      data: { turn: 4, reason: { kind: 'error', error: { message: 'Upstream 502' } } },
    })
    await service.observer.flush()
    expect(deliveries).toHaveLength(3)
    expect(deliveries[2]!.payload.kind).toBe('task-error')
    expect(deliveries[2]!.payload.title).toBe('DSH 任务执行失败')
    expect(service.observer.getPendingAttention()).toMatchObject({
      lastTurnEndedAt: Date.now(),
      lastTurnEndKind: 'error',
    })
    expect(deliveries[2]!.payload.body).toBe('Upstream 502')

    // 5. Aborted / interrupted / forked -> NO push
    for (const kind of ['aborted', 'interrupted', 'forked'] as const) {
      ctx.emit('session/event', rootSession, { type: 'turn/start', time: Date.now(), data: { turn: 5 } })
      await vi.advanceTimersByTimeAsync(20_000)
      ctx.emit('session/event', rootSession, {
        type: 'turn/end',
        time: Date.now(),
        data: { turn: 5, reason: { kind } },
      })
    }
    await service.observer.flush()
    expect(deliveries).toHaveLength(3)

    // 6. Subagent sessions (origin === 'subagent' OR delegationDepth > 0) -> completely ignored
    const subagentByOrigin = { id: 'sess-sub-1', header: { id: 'sess-sub-1', origin: 'subagent' } }
    const subagentByDepth = { id: 'sess-sub-2', header: { id: 'sess-sub-2', delegationDepth: 1 } }
    for (const sub of [subagentByOrigin, subagentByDepth]) {
      ctx.emit('session/event', sub, { type: 'turn/start', time: Date.now(), data: { turn: 1 } })
      await vi.advanceTimersByTimeAsync(30_000)
      ctx.emit('session/event', sub, {
        type: 'turn/end',
        time: Date.now(),
        data: { turn: 1, reason: { kind: 'completed' } },
      })
      ctx.emit('session/event', sub, {
        type: 'turn/end',
        time: Date.now(),
        data: { turn: 2, reason: { kind: 'error', error: { message: 'sub error' } } },
      })
    }
    await service.observer.flush()
    expect(deliveries).toHaveLength(3)

    service.stop()
  })

  it('automatically removes subscription on 410 Gone from push endpoint', async () => {
    const statusMap = new Map([['https://fcm.googleapis.com/fcm/send/phone-1', 410]])
    const { service, ctx } = setup(statusMap)

    expect(service.store.get('phone-1')).toBeDefined()
    ctx.emit(
      'session/event',
      { id: 'sess-1', header: { id: 'sess-1' } },
      {
        type: 'turn/end',
        time: Date.now(),
        data: { turn: 1, reason: { kind: 'blocked' } },
      },
    )
    await service.observer.flush()

    expect(service.observer.getPendingAttention().lastTurnEndKind).toBe('blocked')
    expect(service.store.get('phone-1')).toBeUndefined()
    // Verify persisted deletion across store reload
    const reloaded = new SubscriptionStore(join(tempDir, 'push-subscriptions.json'))
    expect(reloaded.get('phone-1')).toBeUndefined()
    service.stop()
  })

  it('supports PushBridge lifecycle methods including device revocation', () => {
    const clientA = createClientSubscription('https://fcm.googleapis.com/fcm/send/a')
    const clientB = createClientSubscription('https://web.push.apple.com/b')
    const service = new WebPushService({ storageDir: tempDir })

    const sA = service.subscribe('dev-a', { endpoint: clientA.endpoint, keys: clientA.keys })
    expect(sA.supported).toBe(true)
    expect(sA.vapidPublicKey).toBe(service.vapid.publicKey)
    expect(sA.subscription).toEqual({ enabled: true, approvals: true, taskComplete: true })
    expect(service.status('dev-a', true).secureContextRequired).toBe(false)
    expect(service.status('dev-a', false).secureContextRequired).toBe(true)

    service.subscribe('dev-b', { endpoint: clientB.endpoint, keys: clientB.keys })
    const updated = service.updatePreferences('dev-a', { taskComplete: false })
    expect(updated.subscription).toEqual({ enabled: true, approvals: true, taskComplete: false })

    service.onDeviceRevoked('dev-a')
    expect(service.status('dev-a').subscription).toBeUndefined()
    expect(service.status('dev-b').subscription).toBeDefined()

    service.onDeviceRevoked('dev-b')
    expect(service.status('dev-b').subscription).toBeUndefined()
    service.stop()
  })

  it('keeps subscription memory identical to the persisted state when a write fails', () => {
    const file = join(tempDir, 'push-subscriptions.json')
    const store = new SubscriptionStore(file)
    const payload = (name: string) => {
      const client = createClientSubscription(`https://fcm.googleapis.com/fcm/send/${name}`)
      return { endpoint: client.endpoint, keys: client.keys }
    }
    const now = 1_750_000_000_000
    store.subscribe('dev-a', payload('a'), now)
    store.subscribe('dev-b', payload('b'), now)
    store.subscribe('dev-c', payload('c'), now)
    store.recordHeartbeat('dev-a', true, now)
    store.recordHeartbeat('dev-b', false, now)
    const persistedBefore = readFileSync(file, 'utf8')
    const snapshot = () => ({
      a: store.get('dev-a'),
      b: store.get('dev-b'),
      c: store.get('dev-c'),
      missing: store.get('dev-new'),
      foregroundA: store.isForeground('dev-a', now + 1_000),
      backgroundB: store.isForeground('dev-b', now + 1_000),
      size: store.size,
    })
    const before = snapshot()
    expect(before.a?.endpoint).toContain('/a')
    expect(before.foregroundA).toBe(true)

    // Occupy the destination path with a directory so every atomic rename fails.
    rmSync(file, { force: true })
    mkdirSync(file)
    expect(() => store.subscribe('dev-new', payload('new'), now + 1)).toThrow()
    expect(snapshot()).toEqual(before)
    expect(() => store.unsubscribe('dev-a')).toThrow()
    expect(snapshot()).toEqual(before)
    expect(() => store.updatePreferences('dev-b', { taskComplete: false }, now + 1)).toThrow()
    expect(snapshot()).toEqual(before)
    expect(() => store.removeMany(['dev-b', 'dev-c'])).toThrow()
    expect(snapshot()).toEqual(before)

    // The previous persisted file is still the single source of truth for a reload.
    rmSync(file, { recursive: true, force: true })
    writeFileSync(file, persistedBefore)
    const reloaded = new SubscriptionStore(file)
    expect(reloaded.get('dev-a')).toEqual(before.a)
    expect(reloaded.get('dev-b')).toEqual(before.b)
    expect(reloaded.get('dev-c')).toEqual(before.c)
    expect(reloaded.get('dev-new')).toBeUndefined()
  })

  it('isolates errors inside observer without disrupting waterfall or host', async () => {
    const vapid = loadOrCreateVapidKeys(join(tempDir, 'vapid.json'))
    const store = new SubscriptionStore(join(tempDir, 'push-subscriptions.json'))
    const engine = new WebPushEngine({ vapid })
    const observer = new SessionPushObserver({ store, engine })

    // Broken context that throws on register
    const brokenCtx: CordisLikeContext = {
      on() {
        throw new Error('Unsupported event')
      },
    }
    const detach = observer.attach(brokenCtx)
    expect(() => detach()).not.toThrow()
    observer.dispose()
  })
})

describe('Unified Service Worker (PWA + Preview + Web Push)', () => {
  it('executes push, dismiss, and notificationclick handlers cleanly in a mock SW scope', async () => {
    const listeners = new Map<string, (event: any) => void>()
    const shown: Array<{ title: string; options: Record<string, unknown> }> = []
    const closedNotifications: string[] = []
    const focusedClients: string[] = []
    const openedUrls: string[] = []

    const mockSelf = {
      location: { origin: 'https://dsh.example.com' },
      skipWaiting: () => Promise.resolve(),
      addEventListener: (name: string, fn: (event: any) => void) => listeners.set(name, fn),
      registration: {
        showNotification: (title: string, options: Record<string, unknown>) => {
          shown.push({ title, options })
          return Promise.resolve()
        },
        getNotifications: ({ tag }: { tag: string }) =>
          Promise.resolve([
            {
              tag,
              close: () => closedNotifications.push(tag),
            },
          ]),
      },
      clients: {
        claim: () => Promise.resolve(),
        matchAll: async () =>
          focusedClients.length === 0
            ? [
                {
                  url: 'https://dsh.example.com/',
                  focus: async () => {
                    focusedClients.push('https://dsh.example.com/')
                  },
                },
              ]
            : [],
        openWindow: async (url: string) => {
          openedUrls.push(url)
        },
      },
    }

    const runner = new Function('self', unifiedWorkerScript())
    runner(mockSelf)

    // 1. Standard notification push
    const waitPromises: Array<Promise<unknown>> = []
    listeners.get('push')!({
      data: {
        json: () => ({
          kind: 'approval',
          tag: 'dsh-approval:1',
          title: 'DSH 等待操作确认',
          body: 'bash：pnpm test',
          url: '/',
        }),
      },
      waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
    })
    await Promise.all(waitPromises.splice(0))
    expect(shown).toHaveLength(1)
    expect(shown[0]!.title).toBe('DSH 等待操作确认')
    expect(shown[0]!.options.tag).toBe('dsh-approval:1')
    expect(shown[0]!.options.renotify).toBe(true)
    expect(shown[0]!.options.icon).toMatch(/^\/rc\/icon-512\.png\?v=.+/)
    expect(shown[0]!.options.badge).toMatch(/^\/rc\/notification-badge\.png\?v=.+/)

    // 2. Dismiss push
    listeners.get('push')!({
      data: {
        json: () => ({ kind: 'dismiss', tag: 'dsh-approval:1' }),
      },
      waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
    })
    await Promise.all(waitPromises.splice(0))
    expect(closedNotifications).toEqual(['dsh-approval:1'])

    // 3. notificationclick focuses existing same-origin window first
    let clickedClosed = false
    listeners.get('notificationclick')!({
      notification: {
        data: { url: '/' },
        close: () => {
          clickedClosed = true
        },
      },
      waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
    })
    await Promise.all(waitPromises.splice(0))
    expect(clickedClosed).toBe(true)
    expect(focusedClients).toEqual(['https://dsh.example.com/'])
    expect(openedUrls).toHaveLength(0)

    // 4. notificationclick opens window when no existing window is open
    listeners.get('notificationclick')!({
      notification: {
        data: { url: '/chat' },
        close: () => undefined,
      },
      waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
    })
    await Promise.all(waitPromises.splice(0))
    expect(openedUrls).toEqual(['https://dsh.example.com/chat'])
  })
})
describe('Web Push send-time SSRF protection', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'dsh-carry-push-'))
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  const blockedAddresses = [
    '127.0.0.1',
    '::1',
    '10.0.0.5',
    '172.16.5.4',
    '192.168.1.20',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::',
    '100.64.0.1',
    '198.18.0.1',
    '224.0.0.1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:10.1.2.3',
    '0:0:0:0:0:ffff:127.0.0.1',
    '2001::1',
    '2002:0a00:0001::1',
    'fd00::1',
    'fe80::1',
    'fe80::1%eth0',
  ]

  it('refuses hostnames that resolve to private, loopback, link-local or reserved addresses', async () => {
    const vapid = loadOrCreateVapidKeys(join(tempDir, 'vapid.json'))
    const client = createClientSubscription('https://push.example.com/send/a')
    for (const address of blockedAddresses) {
      const fetchImpl = vi.fn(async () => new Response('', { status: 201 }))
      const engine = new WebPushEngine({
        vapid,
        fetchImpl,
        lookup: async () => [{ address, family: address.includes(':') ? 6 : 4 }],
      })
      const result = await engine.send({ endpoint: client.endpoint, keys: client.keys }, { hello: 'world' })
      expect(result.ok, address).toBe(false)
      expect(result.error, address).toMatch(/non-public/)
      expect(fetchImpl, address).not.toHaveBeenCalled()
    }
  })

  it('refuses the hostname when any resolved address is private', async () => {
    const vapid = loadOrCreateVapidKeys(join(tempDir, 'vapid.json'))
    const client = createClientSubscription('https://push.example.com/send/a')
    const fetchImpl = vi.fn(async () => new Response('', { status: 201 }))
    const engine = new WebPushEngine({
      vapid,
      fetchImpl,
      lookup: async () => [
        { address: '142.250.190.78', family: 4 },
        { address: '169.254.169.254', family: 4 },
      ],
    })
    const result = await engine.send({ endpoint: client.endpoint, keys: client.keys }, { hello: 'world' })
    expect(result.ok).toBe(false)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('sends with redirect mode error and reports redirect failures without throwing', async () => {
    const vapid = loadOrCreateVapidKeys(join(tempDir, 'vapid.json'))
    const client = createClientSubscription('https://push.example.com/send/a')
    let redirectMode: RequestRedirect | undefined
    const fetchImpl: PushFetch = async (_input, init) => {
      redirectMode = init?.redirect
      throw new TypeError('unexpected redirect')
    }
    const engine = new WebPushEngine({
      vapid,
      fetchImpl,
      lookup: async () => [{ address: '142.250.190.78', family: 4 }],
    })
    const result = await engine.send({ endpoint: client.endpoint, keys: client.keys }, { hello: 'world' })
    expect(redirectMode).toBe('error')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('redirect')
  })

  it('pins the validated addresses into the direct transport and its socket lookup', async () => {
    const vapid = loadOrCreateVapidKeys(join(tempDir, 'vapid.json'))
    const client = createClientSubscription('https://rebind.example.com/send/a')
    const lookup = vi.fn(async () => [{ address: '142.250.190.78', family: 4 }])
    let pinned: readonly { address: string; family: number }[] | undefined
    const fetchImpl: PushFetch = async (_input, _init, addresses) => {
      pinned = addresses
      return new Response(null, { status: 201 })
    }
    const engine = new WebPushEngine({ vapid, fetchImpl, lookup })
    const result = await engine.send({ endpoint: client.endpoint, keys: client.keys }, { hello: 'world' })
    expect(result).toMatchObject({ ok: true, status: 201 })
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(pinned).toEqual([{ address: '142.250.190.78', family: 4 }])

    const pinnedLookup = createPinnedLookup([{ address: '142.250.190.78', family: 4 }]) as unknown as (
      hostname: string,
      options: { all?: boolean; family?: number },
      callback: (error: unknown, address: unknown, family?: number) => void,
    ) => void
    const one = await new Promise<{ address: unknown; family: unknown }>((resolve, reject) => {
      pinnedLookup('rebind.example.com', { family: 4 }, (error, address, family) =>
        error ? reject(error) : resolve({ address, family }),
      )
    })
    expect(one).toEqual({ address: '142.250.190.78', family: 4 })
    const all = await new Promise<unknown>((resolve, reject) => {
      pinnedLookup('rebind.example.com', { all: true }, (error, addresses) =>
        error ? reject(error) : resolve(addresses),
      )
    })
    expect(all).toEqual([{ address: '142.250.190.78', family: 4 }])
  })

  it('rejects arbitrary endpoint domains when an outbound proxy is configured', async () => {
    const vapid = loadOrCreateVapidKeys(join(tempDir, 'vapid.json'))
    const client = createClientSubscription('https://attacker.example/send/a')
    const proxyFetch = vi.fn(async () => new Response(null, { status: 201 }))
    const directFetch = vi.fn(async () => new Response(null, { status: 201 }))
    const engine = new WebPushEngine({
      vapid,
      fetchImpl: directFetch,
      proxyFetchImpl: proxyFetch,
      resolveProxy: async () => 'http://127.0.0.1:7890',
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    })
    const result = await engine.send({ endpoint: client.endpoint, keys: client.keys }, { hello: 'world' })
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/proxy/i)
    expect(proxyFetch).not.toHaveBeenCalled()
    expect(directFetch).not.toHaveBeenCalled()
    expect(isProxyAllowedPushHost('fcm.googleapis.com')).toBe(true)
    expect(isProxyAllowedPushHost('wns2-par02p.notify.windows.com')).toBe(true)
    expect(isProxyAllowedPushHost('attacker.example')).toBe(false)
  })

  it('uses the proxy transport only for allowlisted push providers', async () => {
    const vapid = loadOrCreateVapidKeys(join(tempDir, 'vapid.json'))
    const client = createClientSubscription('https://fcm.googleapis.com/fcm/send/a')
    const lookup = vi.fn(async () => [{ address: '142.250.190.78', family: 4 }])
    const proxyFetch: PushProxyFetch = vi.fn(async (_input, _init, proxyUrl) => {
      expect(proxyUrl).toBe('http://127.0.0.1:7890')
      return new Response(null, { status: 201 })
    })
    const directFetch = vi.fn(async () => new Response(null, { status: 500 }))
    const engine = new WebPushEngine({
      vapid,
      fetchImpl: directFetch,
      proxyFetchImpl: proxyFetch,
      resolveProxy: async () => 'http://127.0.0.1:7890',
      lookup,
    })
    const result = await engine.send({ endpoint: client.endpoint, keys: client.keys }, { hello: 'world' })
    expect(result).toMatchObject({ ok: true, status: 201 })
    expect(proxyFetch).toHaveBeenCalledTimes(1)
    expect(directFetch).not.toHaveBeenCalled()
    expect(lookup).not.toHaveBeenCalled()
  })

  it('cancels the response body on 2xx and 404/410 proxy responses to avoid leaking pooled sockets', async () => {
    const vapid = loadOrCreateVapidKeys(join(tempDir, 'vapid.json'))
    const client = createClientSubscription('https://fcm.googleapis.com/fcm/send/cancel-body')
    for (const status of [201, 410]) {
      const cancel = vi.fn(async () => {})
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('body'))
        },
        cancel,
      })
      const engine = new WebPushEngine({
        vapid,
        proxyFetchImpl: async () => new Response(body, { status }),
        resolveProxy: async () => 'http://127.0.0.1:7890',
      })
      const result = await engine.send({ endpoint: client.endpoint, keys: client.keys }, { hello: 'world' })
      expect(result.status).toBe(status)
      expect(result.ok).toBe(status === 201)
      expect(result.gone).toBe(status === 410)
      expect(cancel).toHaveBeenCalledTimes(1)
    }
  })

  it('delivers proxied push without local DNS even under DNS poisoning or proxy-only networks', async () => {
    const vapid = loadOrCreateVapidKeys(join(tempDir, 'vapid.json'))
    const client = createClientSubscription('https://fcm.googleapis.com/fcm/send/poisoned')

    // Case 1: local DNS is poisoned to loopback / private benchmark space.
    const poisonedLookup = vi.fn(async () => [{ address: '127.0.0.1', family: 4 }])
    const proxyFetch1: PushProxyFetch = vi.fn(async () => new Response(null, { status: 201 }))
    const engine1 = new WebPushEngine({
      vapid,
      proxyFetchImpl: proxyFetch1,
      resolveProxy: async () => 'http://127.0.0.1:7897',
      lookup: poisonedLookup,
    })
    expect(await engine1.send({ endpoint: client.endpoint, keys: client.keys }, { ok: 1 })).toMatchObject({
      ok: true,
      status: 201,
    })
    expect(poisonedLookup).not.toHaveBeenCalled()
    expect(proxyFetch1).toHaveBeenCalledTimes(1)

    // Case 2: proxy-only intranet where local DNS cannot resolve external domains at all.
    const failingLookup = vi.fn(async () => {
      throw Object.assign(new Error('getaddrinfo ENOTFOUND fcm.googleapis.com'), { code: 'ENOTFOUND' })
    })
    const proxyFetch2: PushProxyFetch = vi.fn(async () => new Response(null, { status: 201 }))
    const engine2 = new WebPushEngine({
      vapid,
      proxyFetchImpl: proxyFetch2,
      resolveProxy: async () => 'http://127.0.0.1:7897',
      lookup: failingLookup,
    })
    expect(await engine2.send({ endpoint: client.endpoint, keys: client.keys }, { ok: 2 })).toMatchObject({
      ok: true,
      status: 201,
    })
    expect(failingLookup).not.toHaveBeenCalled()
    expect(proxyFetch2).toHaveBeenCalledTimes(1)

    // Case 3: literal IPs, localhost, and non-allowlisted hosts are still refused without DNS lookup.
    for (const badEndpoint of ['https://127.0.0.1/send', 'https://localhost/send', 'https://attacker.example/send']) {
      const proxyFetchBad = vi.fn(async () => new Response(null, { status: 201 }))
      const lookupBad = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }])
      const engineBad = new WebPushEngine({
        vapid,
        proxyFetchImpl: proxyFetchBad,
        resolveProxy: async () => 'http://127.0.0.1:7897',
        lookup: lookupBad,
      })
      const badClient = createClientSubscription(badEndpoint)
      const res = await engineBad.send({ endpoint: badClient.endpoint, keys: badClient.keys }, { ok: 0 })
      expect(res.ok, badEndpoint).toBe(false)
      expect(lookupBad, badEndpoint).not.toHaveBeenCalled()
      expect(proxyFetchBad, badEndpoint).not.toHaveBeenCalled()
    }
    expect(isProxyAllowedPushHost('.push.apple.com')).toBe(false)
    expect(isProxyAllowedPushHost('127.0.0.1')).toBe(false)
  })

  it('pins the actual socket lookup to validated addresses while preserving the Host header', async () => {
    let seenHost = ''
    const server = createServer((req, res) => {
      seenHost = req.headers.host ?? ''
      res.end('pinned')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as { port: number }).port
    try {
      const agent = new Agent({
        connect: {
          lookup: createPinnedLookup([
            { address: '127.0.0.1', family: 4 },
          ]) as unknown as import('node:net').LookupFunction,
        },
      })
      try {
        const response = await undiciFetch(`http://rebind.invalid:${port}/push`, {
          dispatcher: agent,
        } as unknown as import('undici').RequestInit)
        expect(await response.text()).toBe('pinned')
        expect(seenHost).toBe(`rebind.invalid:${port}`)
      } finally {
        await agent.close()
      }
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
