import { listenLoopback, tempDir as makeTempDir } from './fixtures/resources.js'
import { loopbackOrigin } from '../src/upstream-http.js'
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MANAGE_PATH } from '../src/gateway.js'
import { identityOfPublicKey } from '../src/host-identity.js'
import { HostController } from '../src/host/controller.js'
import type { KeepAwakeController, KeepAwakeStatus } from '../src/host/keep-awake.js'
import { createManageHandler } from '../src/host/manage.js'
import { probePublicRoutes } from '../src/host/route-probe.js'
import type { PushBridge } from '../src/host/types.js'
import { PUBLIC_PORT } from '../src/public-access.js'
import { PUBLIC_NODE_CAPABILITIES, PUBLIC_NODE_PROTOCOL_V2 } from '../src/public-node.js'
import { LocalizedManageError, type PushSubscriptionPayload } from '../src/shared/manage-contract.js'

const cleanups: Array<() => Promise<unknown> | unknown> = []
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

async function createTestHarness() {
  const storage = makeTempDir('dsh-rc-perms-')

  const upstream = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><html><body>ok</body></html>')
  })
  const upstreamPort = await listenLoopback(upstream)

  const keyPair = generateKeyPairSync('ed25519')
  const der = keyPair.publicKey.export({ format: 'der', type: 'spki' })
  const derived = identityOfPublicKey(der)
  const hostIdentity = {
    ...derived,
    publicKey: der.toString('base64url'),
    privateKey: keyPair.privateKey,
  }

  const awakeCalls: boolean[] = []
  let awakeActive = false
  const fakeKeepAwake = {
    status: (): KeepAwakeStatus => ({ supported: true, active: awakeActive }),
    sync: async (shouldInhibit: boolean): Promise<KeepAwakeStatus> => {
      awakeCalls.push(shouldInhibit)
      awakeActive = shouldInhibit
      return { supported: true, active: awakeActive }
    },
    dispose: async () => {
      awakeActive = false
    },
  } as unknown as KeepAwakeController

  let controller!: HostController
  const manage = createManageHandler(() => controller)
  controller = new HostController({
    storage,
    legacyStorage: join(storage, 'legacy'),
    config: {},
    hostIdentity,
    discovery: {
      protocol: PUBLIC_NODE_PROTOCOL_V2,
      kind: 'gateway',
      name: 'DeepSeek Harness',
      version: '0.11.1',
      capabilities: [...PUBLIC_NODE_CAPABILITIES],
      node: { id: hostIdentity.hostId, fingerprint: hostIdentity.fingerprint, publicKey: hostIdentity.publicKey },
      hostId: hostIdentity.hostId,
      fingerprint: hostIdentity.fingerprint,
    },
    nodeVersion: '0.11.1',
    connection: {
      createPeer: () => ({ principal: { kind: 'owner' }, dispose: () => {} }),
    } as never,
    authentication: { register: () => () => {} },
    upstreamOrigin: loopbackOrigin(upstreamPort),
    onManage: manage,
    keepAwake: fakeKeepAwake,
  })
  await controller.init()
  cleanups.push(async () => {
    controller.markDisposed()
    await controller.stop()
    controller.disposeResources()
  })

  const pushCalls = {
    subscribes: [] as Array<{ deviceId: string; payload: PushSubscriptionPayload }>,
    unsubscribes: [] as string[],
    prefs: [] as Array<{ deviceId: string; patch: { enabled?: boolean; approvals?: boolean; taskComplete?: boolean } }>,
    heartbeats: [] as Array<{ deviceId: string; visible: boolean }>,
    revoked: [] as string[],
  }
  const bridge: PushBridge = {
    status: (deviceId, isSecureContext) => ({
      supported: true,
      secureContextRequired: !isSecureContext,
      vapidPublicKey: 'test-vapid-key',
      subscription: deviceId ? { enabled: true, approvals: true, taskComplete: true } : undefined,
    }),
    subscribe: (deviceId, payload) => {
      pushCalls.subscribes.push({ deviceId, payload })
      return bridge.status(deviceId)
    },
    unsubscribe: (deviceId) => {
      pushCalls.unsubscribes.push(deviceId)
      return bridge.status(deviceId)
    },
    updatePreferences: (deviceId, patch) => {
      pushCalls.prefs.push({ deviceId, patch })
      return bridge.status(deviceId)
    },
    heartbeat: (deviceId, visible) => {
      pushCalls.heartbeats.push({ deviceId, visible })
      return { approvals: 0, questions: 0 }
    },
    onDeviceRevoked: (deviceId) => pushCalls.revoked.push(deviceId),
    start() {},
    stop() {},
    waitForAttention: async (id, visible) => ({ pendingAttention: bridge.heartbeat(id, visible), revision: 1 }),
  }
  controller.setPushBridge(bridge)

  await controller.start()
  const status = (await manage({ action: 'status' }, true)) as {
    gatewayPort: number
    links: Array<{ base: string; url: string }>
    node: { fingerprint: string }
  }
  const base = `http://127.0.0.1:${status.gatewayPort}`

  async function pairPhone(ua: string) {
    const current = (await manage({ action: 'status' }, true)) as {
      links: Array<{ url: string }>
      node: { fingerprint: string }
    }
    const token = new URLSearchParams(new URL(current.links[0]!.url).hash.slice(1)).get('pair')!
    const reqRes = await fetch(`${base}/rc/pair/request`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json', 'user-agent': ua },
      body: JSON.stringify({ token }),
    })
    const pending = (await reqRes.json()) as { id: string; key: string }
    const s = (await manage({ action: 'status' }, true)) as {
      requests: Array<{ id: string; name: string }>
      node: { fingerprint: string }
    }
    const match = s.requests.find((r) => r.id === pending.id)!
    await manage({ action: 'approve', id: pending.id, name: match.name, fingerprint: s.node.fingerprint }, true)
    const claimRes = await fetch(`${base}/rc/pair/claim`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ id: pending.id, key: pending.key }),
    })
    const cookie = claimRes.headers.get('set-cookie')!.split(';')[0]!
    const deviceId = cookie.split('=')[1]!.split('.')[0]!
    return {
      deviceId,
      cookie,
      call: async (payload: Record<string, unknown>) => {
        const res = await fetch(`${base}${MANAGE_PATH}`, {
          method: 'POST',
          headers: { origin: base, cookie, 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
        return { status: res.status, body: (await res.json()) as Record<string, unknown> }
      },
    }
  }

  return { controller, manage, base, pairPhone, pushCalls, awakeCalls, storage, bridge }
}

describe('manage action permission matrix (local vs remote)', () => {
  it('excludes waiting notifications from online devices and aborts the wait on revocation', async () => {
    const { manage, pairPhone, bridge } = await createTestHarness()
    const phone = await pairPhone('Android')
    const started = Promise.withResolvers<AbortSignal>()
    bridge.waitForAttention = async (_id, _visible, _since, signal) => {
      started.resolve(signal!)
      return new Promise((_resolve, reject) =>
        signal!.addEventListener('abort', () => reject(signal!.reason), { once: true }),
      )
    }
    const closed = expect(phone.call({ action: 'pushHeartbeat', visible: false, since: 0 })).rejects.toThrow()
    const signal = await started.promise
    const status = await manage({ action: 'status' }, true)
    expect(status).toMatchObject({ devices: [{ id: phone.deviceId, online: false }] })
    await manage({ action: 'revoke', id: phone.deviceId }, true)
    await closed
    await vi.waitFor(() => expect(signal.aborted).toBe(true))
  })

  it('wakes local pairing requests on changes, cancels on disconnect and sleeps while off', async () => {
    const { controller, manage, pairPhone } = await createTestHarness()
    const request = new AbortController()
    const read = (since?: number) => controller.requestsStatus(true, since, request.signal)
    const before = await read()
    const pending = read(before.revision)
    const phone = await pairPhone('Android')
    expect((await pending).requests).toHaveLength(1)
    const current = await read()
    expect(current.requests).toHaveLength(0)
    const sleeping = read(current.revision)
    request.abort()
    await expect(sleeping).rejects.toMatchObject({ name: 'AbortError' })
    expect((await phone.call({ action: 'pushHeartbeat', visible: false, since: -1 })).body).toMatchObject({
      revision: 1,
    })
    await manage({ action: 'stop' }, true)
    expect((await read(current.revision)).enabled).toBe(false)
  })

  it('limits mobile status to the caller and wakes a waiting panel on a desktop change', async () => {
    const { manage, pairPhone } = await createTestHarness()
    const phone = await pairPhone('Android')
    const other = await pairPhone('iPhone')
    const input = { action: 'status', mobile: true }
    const { body } = await phone.call({ ...input, currentDeviceId: other.deviceId })
    expect(body.devices).toMatchObject([{ id: phone.deviceId }])
    expect(body.panelRevision).toEqual(expect.any(Number))
    expect(body).not.toHaveProperty('publicNodes')
    expect(JSON.stringify(body)).not.toContain(other.deviceId)
    const legacy = await phone.call({ action: 'status' })
    expect(legacy.body.devices).toHaveLength(2)
    expect(legacy.body).not.toHaveProperty('panelRevision')
    const pending = phone.call({ ...input, since: body.panelRevision })
    await manage({ action: 'keepAwake', enabled: true }, true)
    const updated = (await pending).body
    expect(updated.keepAwake).toBe(true)
    expect(updated.panelRevision).not.toBe(body.panelRevision)
    const renamed = await phone.call({ action: 'renameSelf', name: 'My phone', mobile: true })
    expect(renamed.body.devices).toMatchObject([{ id: phone.deviceId, name: 'My phone' }])
  })

  it('locks start, stop, switch, refresh, revoke, rename, and revokeAll to local-only (403)', async () => {
    const { manage, pairPhone } = await createTestHarness()
    const phoneA = await pairPhone('iPhone')
    const phoneB = await pairPhone('Android')

    const localOnlyCases: Array<Record<string, unknown>> = [
      { action: 'start' },
      { action: 'stop' },
      { action: 'switch' },
      { action: 'refresh' },
      { action: 'revoke', id: phoneB.deviceId },
      { action: 'rename', id: phoneB.deviceId, name: 'Hacked' },
      { action: 'revokeAll' },
      { action: 'approve', id: 'req-1' },
      { action: 'reject', id: 'req-1' },
      { action: 'quickPublicStart' },
      { action: 'quickPublicStart', provider: 'tailscale' },
      { action: 'quickPublicStop' },
      { action: 'activatePublicDomain', publicUrl: 'https://evil.example.com' },
      { action: 'disablePublicAccess' },
      { action: 'probeRoutes' },
      { action: 'checkPublicUrl' },
      { action: 'certificate' },
      { action: 'addPublicNode', url: 'https://node.example.com' },
    ]

    for (const payload of localOnlyCases) {
      const res = await phoneA.call(payload)
      expect(res.status, `remote ${payload.action} must return 403`).toBe(403)
      expect(res.body).toMatchObject({
        code: 'LOCAL_ONLY',
        error: expect.any(String),
        localized: { zh: expect.any(String), en: expect.any(String) },
      })
    }

    // Local caller succeeds on rename, refresh, revoke, revokeAll.
    await expect(manage({ action: 'rename', id: phoneB.deviceId, name: 'Work Phone' }, true)).resolves.toMatchObject({
      local: true,
    })
    await expect(manage({ action: 'refresh' }, true)).resolves.toMatchObject({ local: true })
    await expect(manage({ action: 'revoke', id: phoneB.deviceId }, true)).resolves.toEqual({ revoked: true })
    await expect(manage({ action: 'revokeAll' }, true)).resolves.toEqual({ revoked: true })
    const afterAll = (await manage({ action: 'status' }, true)) as { devices: unknown[] }
    expect(afterAll.devices).toHaveLength(0)
  })

  it('allows remote preferences ONLY for line and rejects proxy/proxyMode/autoStart/mode/publicUrl/hostAlias with 403', async () => {
    const { manage, pairPhone } = await createTestHarness()
    const phone = await pairPhone('iPhone')

    const allowed = await phone.call({ action: 'preferences', line: 'public' })
    expect(allowed.status).toBe(200)
    expect(allowed.body.line).toBe('public')

    const forbiddenCases: Array<Record<string, unknown>> = [
      { action: 'preferences', proxy: 'http://evil.proxy:8080' },
      { action: 'preferences', proxyMode: 'manual' },
      { action: 'preferences', autoStart: true },
      { action: 'preferences', enabled: true },
      { action: 'preferences', keepAwake: true },
      { action: 'preferences', mode: 'public' },
      { action: 'preferences', publicUrl: 'https://evil.example.com' },
      { action: 'preferences', hostAlias: 'Spoofed Host' },
      { action: 'preferences', line: 'lan', proxy: 'http://127.0.0.1:7890' },
    ]

    for (const payload of forbiddenCases) {
      const res = await phone.call(payload)
      expect(res.status, `remote preferences ${JSON.stringify(payload)} must return 403`).toBe(403)
      expect(res.body).toMatchObject({
        code: 'FORBIDDEN_PREFERENCE',
        localized: { zh: expect.any(String), en: expect.any(String) },
      })
    }

    // Verify none of the forbidden preferences mutated host state.
    const localStatus = (await manage({ action: 'status' }, true)) as Record<string, unknown>
    expect(localStatus.line).toBe('public')
    expect(localStatus.proxyConfigured).toBe(false)
    expect(localStatus.proxyMode).toBe('off')
    expect(localStatus.autoStart).toBeUndefined()
    expect(localStatus.keepAwake).toBe(false)
    expect(localStatus.mode).toBe('lan')
    expect(localStatus.publicUrl).toBeNull()
  })

  it('syncs keepAwake bidirectionally between desktop and authorized phones while blocking unauthorized callers', async () => {
    const { manage, base, pairPhone, awakeCalls } = await createTestHarness()
    const phoneA = await pairPhone('iPhone')
    const phoneB = await pairPhone('Android')

    // Unpaired HTTP request without device cookie is rejected by gateway (401/403).
    const unauthHttp = await fetch(`${base}${MANAGE_PATH}`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'keepAwake', enabled: true }),
    })
    expect([401, 403]).toContain(unauthHttp.status)

    // Remote manage call without callerDeviceId is rejected (403).
    await expect(manage({ action: 'keepAwake', enabled: true }, false)).rejects.toMatchObject({
      code: 'CALLER_DEVICE_REQUIRED',
      status: 403,
    })

    // Non-boolean input is rejected (400).
    const invalid = await phoneA.call({ action: 'keepAwake', enabled: 'yes' })
    expect(invalid.status).toBe(400)
    expect(invalid.body.code).toBe('INVALID_INPUT')

    // Authorized phoneA toggles keepAwake ON -> host activates inhibitor and desktop + phoneB see it.
    const onFromPhone = await phoneA.call({ action: 'keepAwake', enabled: true })
    expect(onFromPhone.status).toBe(200)
    expect(onFromPhone.body).toMatchObject({
      keepAwake: true,
      keepAwakeState: { supported: true, active: true },
    })
    expect(awakeCalls).toEqual([true])

    const desktopAfterPhone = (await manage({ action: 'status' }, true)) as Record<string, unknown>
    expect(desktopAfterPhone).toMatchObject({
      keepAwake: true,
      keepAwakeState: { supported: true, active: true },
    })
    const phoneBAfterPhone = await phoneB.call({ action: 'status' })
    expect(phoneBAfterPhone.body).toMatchObject({
      keepAwake: true,
      keepAwakeState: { supported: true, active: true },
    })

    // Desktop toggles keepAwake OFF -> phoneA sees updated host source-of-truth state.
    const offFromDesktop = (await manage({ action: 'keepAwake', enabled: false }, true)) as Record<string, unknown>
    expect(offFromDesktop).toMatchObject({
      keepAwake: false,
      keepAwakeState: { supported: true, active: false },
    })
    expect(awakeCalls).toEqual([true, false])

    const phoneAAfterDesktop = await phoneA.call({ action: 'status' })
    expect(phoneAAfterDesktop.body).toMatchObject({
      keepAwake: false,
      keepAwakeState: { supported: true, active: false },
    })
  })

  it('restricts unpairSelf and renameSelf strictly to callerDeviceId and requires callerDeviceId', async () => {
    const { manage, pairPhone, pushCalls } = await createTestHarness()
    const phoneA = await pairPhone('iPhone')
    const phoneB = await pairPhone('Android')

    // Missing callerDeviceId is rejected with CALLER_DEVICE_REQUIRED (403).
    await expect(manage({ action: 'unpairSelf' }, false)).rejects.toMatchObject({
      code: 'CALLER_DEVICE_REQUIRED',
      status: 403,
    })
    await expect(manage({ action: 'renameSelf', name: 'X' }, false)).rejects.toMatchObject({
      code: 'CALLER_DEVICE_REQUIRED',
      status: 403,
    })

    // renameSelf renames ONLY phoneA even if another id is passed in input.
    const renamed = await phoneA.call({ action: 'renameSelf', id: phoneB.deviceId, name: 'My iPhone' })
    expect(renamed.status).toBe(200)
    expect(renamed.body.currentDeviceId).toBe(phoneA.deviceId)
    const devicesAfterRename = renamed.body.devices as Array<{ id: string; name: string }>
    expect(devicesAfterRename.find((d) => d.id === phoneA.deviceId)?.name).toBe('My iPhone')
    expect(devicesAfterRename.find((d) => d.id === phoneB.deviceId)?.name).not.toBe('My iPhone')

    // unpairSelf persists phoneA's revocation before answering, leaving phoneB untouched.
    const unpaired = await phoneA.call({ action: 'unpairSelf', id: phoneB.deviceId })
    expect(unpaired.status).toBe(200)
    expect(unpaired.body).toEqual({ revoked: true })

    const s = (await manage({ action: 'status' }, true)) as { devices: Array<{ id: string }> }
    expect(s.devices.map((d) => d.id)).toEqual([phoneB.deviceId])
    await vi.waitFor(() => expect(pushCalls.revoked).toContain(phoneA.deviceId))
    expect(pushCalls.revoked).not.toContain(phoneB.deviceId)
    expect((await phoneA.call({ action: 'status' })).status).toBe(403)
    expect((await phoneB.call({ action: 'status' })).status).toBe(200)
  })

  it('leaves the device paired and returns an error when unpairSelf cannot persist', async () => {
    const { manage, pairPhone, storage } = await createTestHarness()
    const phoneA = await pairPhone('iPhone')
    const phoneB = await pairPhone('Android')
    const devicesFile = join(storage, 'devices.json')
    rmSync(devicesFile, { force: true })
    mkdirSync(devicesFile)
    const failed = await phoneA.call({ action: 'unpairSelf' })
    expect(failed.status).toBe(400)
    expect(failed.body.error).toEqual(expect.any(String))
    const after = (await manage({ action: 'status' }, true)) as { devices: Array<{ id: string }> }
    expect(after.devices.map((d) => d.id).sort()).toEqual([phoneA.deviceId, phoneB.deviceId].sort())
    expect((await phoneA.call({ action: 'status' })).status).toBe(200)
  })

  it('scopes pushSubscribe, pushPreferences, pushHeartbeat, and pushUnsubscribe strictly to callerDeviceId', async () => {
    const { manage, pairPhone, pushCalls } = await createTestHarness()
    const phone = await pairPhone('iPhone')

    // Missing callerDeviceId rejected.
    await expect(manage({ action: 'pushHeartbeat', visible: true }, false)).rejects.toBeInstanceOf(LocalizedManageError)

    // Invalid subscription payload rejected with 400.
    const badSub = await phone.call({ action: 'pushSubscribe', subscription: { endpoint: '' } })
    expect(badSub.status).toBe(400)
    expect(badSub.body.code).toBe('INVALID_INPUT')

    // Valid push actions pass callerDeviceId to PushBridge.
    const subPayload: PushSubscriptionPayload = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/example-token',
      keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
      approvals: true,
      taskComplete: false,
    }
    const subRes = await phone.call({ action: 'pushSubscribe', subscription: subPayload })
    expect(subRes.status).toBe(200)
    expect(subRes.body.push).toMatchObject({ supported: true, vapidPublicKey: 'test-vapid-key' })
    expect(pushCalls.subscribes).toEqual([{ deviceId: phone.deviceId, payload: subPayload }])

    const prefRes = await phone.call({ action: 'pushPreferences', enabled: true, approvals: false, taskComplete: true })
    expect(prefRes.status).toBe(200)
    expect(pushCalls.prefs).toEqual([
      { deviceId: phone.deviceId, patch: { enabled: true, approvals: false, taskComplete: true } },
    ])

    const hbRes = await phone.call({ action: 'pushHeartbeat', visible: false })
    expect(hbRes.status).toBe(200)
    expect(hbRes.body).toEqual({ ok: true, pendingAttention: { approvals: 0, questions: 0 } })
    expect(pushCalls.heartbeats).toEqual([{ deviceId: phone.deviceId, visible: false }])

    const unsubRes = await phone.call({ action: 'pushUnsubscribe' })
    expect(unsubRes.status).toBe(200)
    expect(pushCalls.unsubscribes).toEqual([phone.deviceId])
  })

  it('supports multiple saved custom domains, parallel probing, and per-profile custom publicPort (local-only)', async () => {
    const { manage, pairPhone } = await createTestHarness()
    const phone = await pairPhone('iPhone')

    // Remote phones cannot mutate publicPort or manage custom domains.
    expect((await phone.call({ action: 'preferences', publicPort: 43129 })).status).toBe(403)
    expect((await phone.call({ action: 'addCustomDomain', publicUrl: 'https://frp.example.com' })).status).toBe(403)
    expect((await phone.call({ action: 'removeCustomDomain', publicUrl: 'https://frp.example.com' })).status).toBe(403)

    // Invalid ports are rejected; valid custom port persists and resets cleanly.
    await expect(manage({ action: 'preferences', publicPort: 80 }, true)).rejects.toThrow(/1024–65535/)
    await expect(manage({ action: 'preferences', publicPort: 70000 }, true)).rejects.toThrow(/1024–65535/)

    const customPortStatus = (await manage({ action: 'preferences', publicPort: 43199 }, true)) as {
      publicPort: number
      customPublicPort: number | null
    }
    expect(customPortStatus.publicPort).toBe(43199)
    expect(customPortStatus.customPublicPort).toBe(43199)

    // Multiple custom domains can be added, activated on the custom port, and removed cleanly.
    await manage({ action: 'addCustomDomain', publicUrl: 'https://frp.example.com/' }, true)
    await manage({ action: 'addCustomDomain', publicUrl: 'https://zn.example.com' }, true)
    const afterAdd = (await manage({ action: 'status' }, true)) as { savedPublicDomains: string[] }
    expect(afterAdd.savedPublicDomains).toEqual(['https://frp.example.com', 'https://zn.example.com'])

    const activated = (await manage({ action: 'activatePublicDomain', publicUrl: 'https://zn.example.com' }, true)) as {
      publicUrl: string
      gatewayPort: number
      publicPort: number
      activePublicChannel: string | null
    }
    expect(activated.publicUrl).toBe('https://zn.example.com')
    expect(activated.gatewayPort).toBe(43199)
    expect(activated.activePublicChannel).toBe('domain')

    // Changing publicPort while custom domain gateway is active relaunches on the new port.
    const relaunched = (await manage({ action: 'preferences', publicPort: 43200 }, true)) as {
      publicPort: number
      gatewayPort: number
    }
    expect(relaunched.publicPort).toBe(43200)
    expect(relaunched.gatewayPort).toBe(43200)

    // Removing the active domain falls back cleanly to LAN and removes it from saved list.
    const afterRemove = (await manage({ action: 'removeCustomDomain', publicUrl: 'https://zn.example.com' }, true)) as {
      savedPublicDomains: string[]
      activeMode: string
      activePublicChannel: string | null
    }
    expect(afterRemove.savedPublicDomains).toEqual(['https://frp.example.com'])
    expect(afterRemove.activeMode).toBe('lan')
    expect(afterRemove.activePublicChannel).toBeNull()

    // Resetting publicPort returns to default PUBLIC_PORT.
    const resetStatus = (await manage({ action: 'preferences', publicPort: null }, true)) as {
      publicPort: number
      customPublicPort: number | null
    }
    expect(resetStatus.publicPort).toBe(PUBLIC_PORT)
    expect(resetStatus.customPublicPort).toBeNull()

    // Parallel route probing tests every saved custom domain and picks the fastest reachable one.
    const identity = { id: 'a'.repeat(43), fingerprint: 'b'.repeat(32) }
    const snapshot = await probePublicRoutes({
      identity,
      quickProvider: null,
      savedDomains: ['https://slow.example.com', 'https://fast.example.com', 'https://down.example.com'],
      fetch: async (url) => {
        if (url.includes('down.example.com')) throw new Error('ECONNREFUSED')
        if (url.includes('slow.example.com')) await new Promise((r) => setTimeout(r, 40))
        return Response.json({
          protocol: 1,
          kind: 'gateway',
          name: 'PC',
          version: '1',
          capabilities: ['pairing'],
          hostId: identity.id,
          fingerprint: identity.fingerprint,
        })
      },
    })
    expect(snapshot.domainResults?.['https://fast.example.com']?.ok).toBe(true)
    expect(snapshot.domainResults?.['https://slow.example.com']?.ok).toBe(true)
    expect(snapshot.domainResults?.['https://down.example.com']?.ok).toBe(false)
    expect(snapshot.bestDomain).toBe('https://fast.example.com')
    expect(snapshot.bestId).toBe('domain')
  })

  it('allows paired devices and local callers to browse and create host directories while rejecting unpaired callers', async () => {
    const { manage, pairPhone } = await createTestHarness()
    const tempDir = makeTempDir('dsh-rc-dir-perm-')
    mkdirSync(join(tempDir, 'existing-sub'))

    // Unpaired remote call (no callerDeviceId) must be refused with CALLER_DEVICE_REQUIRED.
    await expect(manage({ action: 'listHostDirectories', path: tempDir }, false, undefined)).rejects.toMatchObject({
      code: 'CALLER_DEVICE_REQUIRED',
      status: 403,
    })
    await expect(
      manage({ action: 'createHostDirectory', path: tempDir, name: 'new-sub' }, false, undefined),
    ).rejects.toMatchObject({
      code: 'CALLER_DEVICE_REQUIRED',
      status: 403,
    })

    // Local call succeeds.
    const localList = (await manage({ action: 'listHostDirectories', path: tempDir }, true)) as {
      path: string
      entries: Array<{ name: string }>
    }
    expect(localList.path).toBe(tempDir)
    expect(localList.entries.map((entry) => entry.name)).toEqual(['existing-sub'])

    // Paired remote device call succeeds through the real gateway.
    const phone = await pairPhone('Phone Picker')
    const listed = await phone.call({ action: 'listHostDirectories', path: tempDir })
    expect(listed.status).toBe(200)
    expect((listed.body as { entries: Array<{ name: string }> }).entries.map((e) => e.name)).toEqual(['existing-sub'])

    const created = await phone.call({ action: 'createHostDirectory', path: tempDir, name: 'from-phone' })
    expect(created.status).toBe(200)
    expect((created.body as { name: string; path: string }).name).toBe('from-phone')

    // Invalid payload types are rejected with 400.
    const badList = await phone.call({ action: 'listHostDirectories', path: 123 })
    expect(badList.status).toBe(400)
    const badCreate = await phone.call({ action: 'createHostDirectory', path: tempDir })
    expect(badCreate.status).toBe(400)
  })

  it('cleans up push subscriptions once via onDeviceRevoked when ephemeral pairings are cleared', async () => {
    const { controller, pushCalls } = await createTestHarness()
    const { pairing } = controller as unknown as { pairing: HostController['pairing'] }
    const claim = pairing.request(pairing.issue().token, 'Ephemeral Phone', undefined, undefined, 'public', true, true)
    pairing.approve(claim.id)
    const credential = pairing.claim(claim.id, claim.key).credential!
    const ephemeralId = credential.split('.')[0]!

    expect(pairing.clearEphemeral()).toBe(1)
    expect(pushCalls.revoked).toEqual([ephemeralId])
  })
})
