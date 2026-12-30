import { expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import * as Plugin from '../src/index.js'
import { MANAGE_PATH } from '../src/gateway.js'
import { Gateway } from '../src/gateway.js'
import { LanDiscovery } from '../src/host/discovery.js'
import { PUBLIC_PORT, PublicAccess, type PublicUrlCheck } from '../src/public-access.js'
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { hostname, networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import QRCode from 'qrcode'

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, networkInterfaces: vi.fn(actual.networkInterfaces) }
})

const OWNER = { principal: { kind: 'owner' } } as Connection.PeerScope

it('creates a private HTTP adapter for a carrier-only Host and handles trusted Desktop Fetch', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'dsh-rc-host-')),
    previous = process.env.DSH_HOME
  process.env.DSH_HOME = folder
  const ctx = new Context()
  let record: unknown
  const removeCredentials = ctx.provide('credentials', {
    modifyRecord: async (_key: unknown, update: (value: unknown) => Promise<unknown>) => {
      const next = await update(record)
      if (next !== undefined) record = next
      return record
    },
  })
  try {
    await ctx.plugin(Connection, {})
    expect(ctx.get('webServer')).toBeUndefined()
    await ctx.plugin(Plugin, {})
    let result: Response | undefined
    for (let attempt = 0; attempt < 100; attempt++) {
      if (ctx.get('webServer')?.port) {
        result = await ctx.connection.createSharedFetchHandler('/api').fetch(
          new Request('http://desktop.internal' + MANAGE_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'status' }),
          }),
          OWNER,
        )
        if (result.status === 200) break
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(result?.status).toBe(200)
    expect(await result!.json()).toMatchObject({ local: true, enabled: false, keepAwake: false })
    expect(ctx.get('webServer')?.host).toBe('127.0.0.1')
    const port = ctx.get('webServer')!.port
    expect((await fetch(`http://127.0.0.1:${port}${MANAGE_PATH}`, { method: 'POST' })).status).toBe(401)
  } finally {
    ctx.registry.delete(Plugin)
    ctx.registry.delete(Connection)
    await new Promise((resolve) => setTimeout(resolve, 30))
    await removeCredentials()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(folder, { recursive: true, force: true })
  }
})

async function withHost(
  run: (command: (action: string, fields?: Record<string, unknown>) => Promise<any>, ctx: Context) => Promise<void>,
  config: Plugin.Config = {},
  prepare?: (folder: string) => void,
) {
  const folder = mkdtempSync(join(tmpdir(), 'dsh-rc-switch-')),
    previous = process.env.DSH_HOME
  process.env.DSH_HOME = folder
  const ctx = new Context()
  let record: unknown
  const remove = ctx.provide('credentials', {
    modifyRecord: async (_key: unknown, update: (value: unknown) => Promise<unknown>) => {
      const next = await update(record)
      if (next !== undefined) record = next
      return record
    },
  })
  try {
    if (prepare) {
      mkdirSync(join(folder, 'dsh-remote-connect', 'default'), { recursive: true })
      prepare(folder)
    }
    await ctx.plugin(Connection, {})
    await ctx.plugin(Plugin, { certificateDir: join(folder, 'certificates'), ...config })
    const command = async (action: string, fields: Record<string, unknown> = {}) => {
      const response = await ctx.connection.createSharedFetchHandler('/api').fetch(
        new Request('http://desktop.internal' + MANAGE_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action, ...fields }),
        }),
        OWNER,
      )
      const data = await response.json()
      return { ...data, status: response.status }
    }
    await vi.waitFor(async () => expect((await command('status')).status).toBe(200))
    await run(command, ctx)
  } finally {
    ctx.registry.delete(Plugin)
    ctx.registry.delete(Connection)
    await new Promise((resolve) => setTimeout(resolve, 100))
    await remove()
    vi.restoreAllMocks()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(folder, { recursive: true, force: true })
  }
}

it('ignores the retired phone-interface preference without restarting the live gateway', async () =>
  withHost(async (command) => {
    expect((await command('status')).ui).toBeUndefined()
    await command('preferences', { mode: 'lan' })
    const started = await command('start')
    const saved = await command('preferences', { ui: 'native' })
    expect(saved).toMatchObject({ gatewayPort: started.gatewayPort, enabled: true })
    expect(saved.ui).toBeUndefined()
    expect(saved.links).toEqual(started.links)
  }))

it('sorts authorized devices by online, recent activity, then recent pairing', async () =>
  withHost(
    async (command) => {
      await command('preferences', { mode: 'lan' })
      await command('start')
      vi.spyOn(Gateway.prototype, 'onlineIds').mockReturnValue(['c', 'e'])
      const devices = (await command('status')).devices as Array<{ id: string; online: boolean }>
      expect(devices.map(({ id }) => id)).toEqual(['e', 'c', 'd', 'b', 'a'])
      expect(devices.map(({ online }) => online)).toEqual([true, true, false, false, false])
    },
    {},
    (folder) => {
      const now = Date.now()
      const devices = [
        { id: 'a', name: 'A', createdAt: now - 10 * 86400_000, lastSeenAt: now - 5 * 86400_000 },
        { id: 'b', name: 'B', createdAt: now - 30 * 86400_000, lastSeenAt: now - 86400_000 },
        { id: 'c', name: 'C', createdAt: now - 40 * 86400_000, lastSeenAt: now - 2 * 3600_000 },
        { id: 'd', name: 'D', createdAt: now - 2 * 86400_000, lastSeenAt: now - 86400_000 },
        { id: 'e', name: 'E', createdAt: now - 3 * 86400_000, lastSeenAt: now - 30 * 60_000 },
      ].map((row) => ({ ...row, hash: '0'.repeat(64) }))
      writeFileSync(
        join(folder, 'dsh-remote-connect', 'default', 'devices.json'),
        JSON.stringify({ version: 1, devices }),
      )
    },
  ))

it('keeps the running LAN entry and QR while saving a different mode or proxy', async () =>
  withHost(async (command) => {
    await command('preferences', { mode: 'lan' })
    const started = await command('start')
    const selected = await command('preferences', { mode: 'public', proxy: 'http://127.0.0.1:7890' })
    expect(selected).toMatchObject({
      enabled: true,
      mode: 'public',
      activeMode: 'lan',
      gatewayPort: started.gatewayPort,
    })
    expect(selected.links).toEqual(started.links)
    expect(selected.qr).toBe(started.qr)
    const failed = await command('preferences', { mode: 'nonsense' })
    expect(failed.status).toBe(400)
    expect((await command('status')).links).toEqual(started.links)
  }))

it('keeps a waiting pairing request when the QR is refreshed', async () =>
  withHost(async (command) => {
    await command('preferences', { mode: 'lan' })
    const state = await command('start')
    const base = `http://127.0.0.1:${state.gatewayPort}`
    const request = await (
      await fetch(base + '/rc/pair/request', {
        method: 'POST',
        headers: { origin: base, 'content-type': 'application/json' },
        body: JSON.stringify({ token: new URLSearchParams(new URL(state.links[0].url).hash.slice(1)).get('pair')! }),
      })
    ).json()
    expect((await command('refresh')).status).toBe(400)
    expect((await command('status')).requests).toHaveLength(1)
    await command('reject', { id: request.id })
    expect((await command('refresh')).status).toBe(200)
  }))

it('keeps a configured public domain as the QR entry while a failed probe is only a warning', async () =>
  withHost(async (command) => {
    let reachable = true
    vi.spyOn(PublicAccess.prototype, 'checkDomain').mockImplementation(async function (this: PublicAccess) {
      const result: PublicUrlCheck = reachable
        ? { at: Date.now(), reachable: true, status: 200, failure: null, error: null }
        : { at: Date.now(), reachable: false, status: null, failure: 'unreachable', error: 'QA tunnel unavailable' }
      this.lastCheck = result
      return result
    })
    await command('preferences', { mode: 'public', publicUrl: 'https://qa.example.com' })
    const started = await command('start')
    expect(started).toMatchObject({ entry: 'public', line: 'lan', links: [{ base: 'https://qa.example.com' }] })
    const preferred = await command('preferences', { line: 'public' })
    expect(preferred).toMatchObject({
      entry: 'public',
      line: 'public',
      gatewayPort: started.gatewayPort,
      qr: started.qr,
    })
    reachable = false
    const fallback = await command('checkPublicUrl')
    expect(fallback).toMatchObject({
      entry: 'public',
      gatewayPort: started.gatewayPort,
      links: [{ base: 'https://qa.example.com' }],
      publicUrlCheck: { reachable: false },
    })
    expect(fallback.links[0]?.url).toMatch(/^https:\/\/qa\.example\.com\/pair#pair=/)
    expect(new URL(fallback.links[0].url).hash).toBe(new URL(started.links[0].url).hash)
  }))

it('explicitly switches entries, invalidates the old entry, and can retry a failed switch', async () =>
  withHost(async (command) => {
    await command('preferences', { mode: 'lan' })
    const lan = await command('start')
    await command('preferences', { mode: 'public', publicUrl: 'https://dsh.example.com' })
    const publicEntry = await command('switch')
    expect(publicEntry).toMatchObject({ activeMode: 'public', phase: 'ready', mode: 'public' })
    // Public mode always uses the frpc target port, not the temporary LAN port.
    expect(publicEntry.gatewayPort).toBe(PUBLIC_PORT)
    expect(publicEntry.publicPort).toBe(PUBLIC_PORT)
    expect(publicEntry.links[0].base).toBe('https://dsh.example.com')
    expect(publicEntry.entry).toBe('public')
    expect(
      await fetch(`http://127.0.0.1:${lan.gatewayPort}/`).then(
        (response) => response.status,
        () => 0,
      ),
    ).not.toBe(200)
    await command('preferences', { mode: 'lan' })
    const switched = await command('switch')
    expect(switched).toMatchObject({ activeMode: 'lan', enabled: true, phase: 'ready' })
    expect(switched.links[0].url).not.toBe(lan.links[0].url)
    vi.spyOn(Gateway.prototype, 'listen').mockRejectedValueOnce(new Error('test address unavailable'))
    await command('preferences', { mode: 'public' })
    expect((await command('switch')).status).toBe(400)
    expect(await command('status')).toMatchObject({ enabled: false, phase: 'error', error: 'test address unavailable' })
    expect((await command('start')).activeMode).toBe('public')
  }))

it('clears the previous start failure when the connection is stopped', async () =>
  withHost(async (command) => {
    vi.spyOn(Gateway.prototype, 'listen').mockRejectedValueOnce(new Error('test address unavailable'))
    const failed = await command('start')
    expect(failed.status).toBe(400)
    expect(await command('status')).toMatchObject({ enabled: false, phase: 'error', error: 'test address unavailable' })

    const stopped = await command('stop')
    expect(stopped).toMatchObject({ status: 200, stopped: true })
    const status = await command('status')
    expect(status).toMatchObject({ enabled: false, phase: 'off' })
    expect(status.error).toBeUndefined()
  }))

it('observes Cordis session events only while the remote gateway is enabled', async () =>
  withHost(async (command, ctx) => {
    const finish = () =>
      ctx.events.emit('session/event', { id: 'chat' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
    const attention = async () => (await command('status')).push.pendingAttention
    finish()
    expect(await attention()).toBeUndefined()
    for (let cycle = 0; cycle < 2; cycle++) {
      expect((await command('start')).enabled).toBe(true)
      expect((await attention()).lastTurnEndedAt).toBeUndefined()
      finish()
      expect((await attention()).lastTurnEndKind).toBe('completed')
      await command('stop')
      finish()
      expect(await attention()).toBeUndefined()
    }
  }))

it('keeps remote control available when the Web Push key file is corrupt', async () =>
  withHost(
    async (command) => {
      const status = await command('status')
      expect(status.status).toBe(200)
      expect(status.push).toBeUndefined()
      const started = await command('start')
      expect(started.status).toBe(200)
      expect(started.enabled).toBe(true)
    },
    {},
    (folder) => {
      writeFileSync(join(folder, 'dsh-remote-connect', 'default', 'vapid.json'), '{not-json')
    },
  ))

it('confirms the public node on both ends before issuing a device cookie', async () =>
  withHost(async (command) => {
    await command('preferences', { mode: 'public', publicUrl: 'https://dsh.example.com' })
    const state = await command('start')
    expect(state.node).toMatchObject({
      kind: 'gateway',
      protocol: 2,
      fingerprint: expect.stringMatching(/^[a-f0-9]{32}$/),
      fingerprintGroups: expect.stringMatching(/^([A-F0-9]{4}-){7}[A-F0-9]{4}$/),
    })
    const send = (path: string, body: unknown, headers: Record<string, string> = {}, method = 'POST') =>
      new Promise<{ status: number; body: any; text: string; cookie: string }>((resolve, reject) => {
        const req = request(
          {
            hostname: '127.0.0.1',
            port: state.gatewayPort,
            path,
            method,
            headers: {
              host: 'dsh.example.com',
              origin: 'https://dsh.example.com',
              'content-type': 'application/json',
              ...headers,
            },
          },
          (res) => {
            let text = ''
            res.on('data', (chunk) => (text += chunk))
            res.on('end', () =>
              resolve({
                status: res.statusCode ?? 0,
                body: text.startsWith('{') ? JSON.parse(text) : {},
                text,
                cookie: res.headers['set-cookie']?.[0] ?? '',
              }),
            )
          },
        )
        req.on('error', reject)
        req.end(method === 'GET' ? undefined : JSON.stringify(body))
      })
    // The phone compares the same computer name and fingerprint as the desktop.
    const page = await send('/pair', undefined, { accept: 'text/html' }, 'GET')
    expect(page.status).toBe(200)
    for (const text of ['确认指纹一致', state.node.fingerprintGroups, '>外网<', hostname(), '核对安全指纹'])
      expect(page.text).toContain(text)
    const discovery = await send('/.well-known/dsh-remote', undefined, {}, 'GET')
    expect(discovery.status).toBe(200)
    expect(discovery.body).toMatchObject({
      protocol: 2,
      kind: 'gateway',
      name: hostname(),
      node: {
        id: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        fingerprint: state.node.fingerprint,
        publicKey: expect.stringMatching(/^[A-Za-z0-9_-]{40,120}$/),
      },
    })
    // The flat fields stay as compatibility aliases for clients up to 0.5.0; they repeat the node identity.
    expect(discovery.body.hostId).toBe(discovery.body.node.id)
    expect(discovery.body.fingerprint).toBe(state.node.fingerprint)
    const token = new URLSearchParams(new URL(state.links[0].url).hash.slice(1)).get('pair')
    // A page that did not confirm this host's fingerprint cannot even ask for a ticket.
    const mismatched = await send('/rc/pair/request', { token, fingerprint: '0'.repeat(32) })
    expect(mismatched.status).toBe(403)
    expect(mismatched.body.code).toBe('fingerprint_mismatch')
    expect((await command('status')).pairingFailure.reason).toContain('指纹')
    const pairRequest = await send('/rc/pair/request', { token, fingerprint: state.node.fingerprint })
    expect(pairRequest.status).toBe(200)
    const pending = (await command('status')).requests[0]
    expect(pending).toMatchObject({ id: pairRequest.body.id, via: 'public', nodeConfirmed: true, name: '远程设备' })
    // The computer confirms the same device name and the same fingerprint; anything else is refused.
    const wrongName = await command('approve', {
      id: pairRequest.body.id,
      name: '另一台设备',
      fingerprint: state.node.fingerprint,
    })
    expect(wrongName.status).toBe(400)
    expect((await command('status')).requests).toHaveLength(0)
    expect((await command('status')).pairingFailure.reason).toContain('设备名')
    const second = await send('/rc/pair/request', { token, fingerprint: state.node.fingerprint })
    const wrongFingerprint = await command('approve', {
      id: second.body.id,
      name: '远程设备',
      fingerprint: 'f'.repeat(32),
    })
    expect(wrongFingerprint.status).toBe(400)
    expect((await command('status')).pairingFailure.reason).toContain('指纹')
    const third = await send('/rc/pair/request', { token, fingerprint: state.node.fingerprint })
    expect(
      (await command('approve', { id: third.body.id, name: '远程设备', fingerprint: state.node.fingerprint })).status,
    ).toBe(200)
    const claim = await send('/rc/pair/claim', { id: third.body.id, key: third.body.key })
    expect(claim.status).toBe(200)
    expect(claim.cookie).toContain('dsh_rc_https_443=')
    expect(claim.cookie).toContain('; Secure')
    expect((await command('status')).devices).toHaveLength(1)
    const cookie = claim.cookie.split(';')[0]!
    const opened = await send('/rc/boot.js', undefined, { cookie }, 'GET')
    expect(opened.status).toBe(200)
    // Workspace-file links from messages: served to the paired device, refused to an unpaired one.
    const raw = (path: string, headers: Record<string, string>) =>
      new Promise<{ status: number; body: string; location: string }>((resolve, reject) => {
        const req = request(
          {
            hostname: '127.0.0.1',
            port: state.gatewayPort,
            path,
            method: 'GET',
            headers: { host: 'dsh.example.com', ...headers },
          },
          (res) => {
            let text = ''
            res.on('data', (chunk) => (text += chunk))
            res.on('end', () =>
              resolve({ status: res.statusCode ?? 0, body: text, location: String(res.headers.location ?? '') }),
            )
          },
        )
        req.on('error', reject)
        req.end()
      })
    const preview = join(tmpdir(), `dsh-rc-preview-${Date.now()}.html`)
    writeFileSync(preview, '<p>preview-ok</p>')
    try {
      expect((await raw('/rc/workspace-file?p=' + encodeURIComponent(preview), {})).status).toBe(403)
      const redirected = await raw('/rc/workspace-file?p=' + encodeURIComponent(preview), { cookie })
      expect(redirected.status).toBe(303)
      const served = await raw(redirected.location, { origin: 'null' })
      expect(served.status).toBe(200)
      expect(served.body).toContain('preview-ok')
      expect(served.body).toContain('<p>preview-ok</p>')
      expect(
        (await raw('/rc/workspace-file?p=' + encodeURIComponent('C:/data/../secrets.txt'), { cookie })).status,
      ).toBe(400)
    } finally {
      rmSync(preview, { force: true })
    }
  }))

it('does not resurrect an entry after closing during an asynchronous listen', async () =>
  withHost(async (command) => {
    const listen = Gateway.prototype.listen
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(Gateway.prototype, 'listen').mockImplementationOnce(async function (this: Gateway, host, port) {
      await gate
      return listen.call(this, host, port)
    })
    await command('preferences', { mode: 'lan' })
    const starting = command('start')
    await vi.waitFor(async () => expect((await command('status')).busy).toBe(true))
    expect((await command('start')).status).toBe(400)
    const stopping = command('stop')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect((await command('status')).busy).toBe(true)
    release()
    await starting
    await stopping
    expect(await command('status')).toMatchObject({
      enabled: false,
      busy: false,
      phase: 'off',
      gatewayPort: 0,
      links: [],
    })
  }))

it('keeps stop busy and rejects a concurrent start until a delayed gateway close completes', async () =>
  withHost(async (command) => {
    await command('preferences', { mode: 'lan' })
    const started = await command('start')
    expect(started).toMatchObject({ status: 200, enabled: true, phase: 'ready' })
    const realClose = Gateway.prototype.close
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let closeEntered!: () => void
    const closing = new Promise<void>((resolve) => {
      closeEntered = resolve
    })
    vi.spyOn(Gateway.prototype, 'close').mockImplementationOnce(async function (this: Gateway) {
      closeEntered()
      await gate
      return realClose.call(this)
    })

    const stopping = command('stop')
    await closing
    expect(await command('status')).toMatchObject({ busy: true })
    const rejected = await command('start')
    expect(rejected).toMatchObject({ status: 400, error: '连接操作正在进行，请稍后再试。' })
    release()
    await stopping
    expect(await command('status')).toMatchObject({ enabled: false, busy: false, phase: 'off' })

    const restarted = await command('start')
    expect(restarted).toMatchObject({ status: 200, enabled: true, phase: 'ready', activeMode: 'lan', busy: false })
    expect(restarted.gatewayPort).toBeGreaterThan(0)
    expect(await command('status')).toMatchObject({ enabled: true, phase: 'ready', busy: false })
  }))

async function remoteClient(command: (action: string, fields?: Record<string, unknown>) => Promise<any>) {
  await command('preferences', { mode: 'lan' })
  const state = await command('start')
  const base = `http://127.0.0.1:${state.gatewayPort}`
  const post = (path: string, data: unknown, cookie = '') =>
    fetch(base + path, {
      method: 'POST',
      headers: { origin: base, cookie, 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
  const request = await (
    await post('/rc/pair/request', {
      token: new URLSearchParams(new URL(state.links[0].url).hash.slice(1)).get('pair')!,
    })
  ).json()
  await approve(command, request.id)
  const claim = await post('/rc/pair/claim', { id: request.id, key: request.key })
  const cookie = claim.headers.get('set-cookie')!.split(';')[0]!
  return {
    state,
    base,
    cookie,
    post: (path: string, data: unknown) => post(path, data, cookie),
    manage: async (action: string, fields: Record<string, unknown> = {}) => {
      const response = await post(MANAGE_PATH, { action, ...fields }, cookie)
      return { status: response.status, ...(await response.json()) }
    },
  }
}

/** The computer-side confirmation: the same device name and the same fingerprint the page showed. */
async function approve(command: (action: string, fields?: Record<string, unknown>) => Promise<any>, id: string) {
  const state = await command('status')
  const pending = state.requests.find((row: { id: string }) => row.id === id)
  expect(pending).toBeDefined()
  const approved = await command('approve', { id, name: pending.name, fingerprint: state.node.fingerprint })
  expect(approved.status).toBe(200)
}

it('enforces the Android minimum advertised by the running plugin after pairing', () =>
  withHost(async (command) => {
    const { base, cookie } = await remoteClient(command)
    const discovery = await fetch(`${base}/.well-known/dsh-remote`)
    expect(await discovery.json()).toMatchObject({ appCompatibility: { minAppVersion: '1.5.0' } })
    const blocked = await fetch(`${base}/api/data`, { headers: { cookie, 'user-agent': 'DshCarry/1.4.0' } })
    expect(blocked.status).toBe(426)
    expect(await blocked.json()).toMatchObject({ code: 'app_update_required', minAppVersion: '1.5.0' })
  }))

it('stores bounded boot diagnostics without credentials or client-controlled metadata', async () =>
  withHost(async (command) => {
    const remote = await remoteClient(command)
    expect(
      (
        await remote.post('/rc/boot-report', {
          time: 'forged',
          device: { id: 'forged' },
          href: 'https://example.test/?token=secret#pair=secret',
          origin: remote.base,
          path: '/?token=secret#pair=secret',
          phase: 'ready',
          result: 'ready',
          durationMs: 123,
          mounted: true,
          errors: ['failed https://example.test/code.js?token=secret#secret cookie=secret', 'dsh_rc_http_43128=secret'],
          resources: [
            {
              origin: remote.base,
              path: '/plugins/code.js?token=secret',
              rev: 'abc123',
              result: 'loaded',
              durationMs: 12,
            },
          ],
        })
      ).status,
    ).toBe(204)
    const file = join(process.env.DSH_HOME!, 'dsh-remote-connect', 'default', 'boot-reports.jsonl')
    const line = readFileSync(file, 'utf8')
    expect(line).not.toContain('secret')
    expect(line).not.toContain('forged')
    expect(JSON.parse(line)).toMatchObject({
      origin: remote.base,
      path: '/',
      phase: 'ready',
      mounted: true,
      resources: [{ path: '/plugins/code.js', rev: 'abc123' }],
    })
  }))

async function freeGatewayPort(): Promise<number> {
  const reserved = createServer()
  await new Promise<void>((resolve, reject) => {
    reserved.once('error', reject)
    reserved.listen(0, '0.0.0.0', resolve)
  })
  const port = (reserved.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => reserved.close((error) => (error ? reject(error) : resolve())))
  return port
}

it('rejects an invalid LAN certificate before replacing a live public entry', async () => {
  const port = await freeGatewayPort()
  await withHost(
    async (command) => {
      await command('preferences', { mode: 'public', publicUrl: 'https://dsh.example.com' })
      const before = await command('start')
      expect(before, before.error).toMatchObject({
        status: 200,
        enabled: true,
        activeMode: 'public',
        gatewayPort: port,
      })
      await command('preferences', { mode: 'lan' })
      expect(await command('switch')).toMatchObject({
        status: 400,
        error: '无法读取局域网 HTTPS 证书或私钥文件。',
      })
      const after = await command('status')
      expect(after).toMatchObject({
        enabled: true,
        activeMode: 'public',
        gatewayPort: before.gatewayPort,
        lanTls: { error: expect.any(String) },
      })
      expect(new URL(after.links[0].url).hash).toBe(new URL(before.links[0].url).hash)
    },
    { gatewayPort: port, lanTls: { hostname: 'lan.example.test', certFile: 'missing.pem', keyFile: 'missing.key' } },
  )
})

it('publishes a fixed HTTPS entry, secures pairing and reloads certificates only locally', async () => {
  const port = await freeGatewayPort()
  const fixtures = join(import.meta.dirname, 'fixtures', 'lan-tls')
  const folder = mkdtempSync(join(tmpdir(), 'dsh-rc-reload-'))
  const certFile = join(folder, 'server.pem'),
    keyFile = join(folder, 'key.pem')
  writeFileSync(certFile, readFileSync(join(fixtures, 'server.pem')))
  writeFileSync(keyFile, readFileSync(join(fixtures, 'key-1.pem')))
  try {
    await withHost(
      async (command) => {
        const state = await command('start'),
          origin = `https://lan.example.test:${port}`
        expect(state).toMatchObject({
          enabled: true,
          activeMode: 'lan',
          gatewayPort: port,
          links: [{ base: origin }],
          lanTls: { origin, expiresAt: expect.any(Number) },
        })
        expect(JSON.stringify(state.lanTls)).not.toMatch(/certFile|keyFile|PRIVATE KEY/)
        const call = (path: string, data?: unknown, cookie = '') =>
          new Promise<{ status: number; body: any; cookie: string }>((resolve, reject) => {
            const req = httpsRequest(
              {
                hostname: '127.0.0.1',
                servername: 'lan.example.test',
                port,
                path,
                method: data ? 'POST' : 'GET',
                ca: readFileSync(join(fixtures, 'server.pem')),
                headers: { host: new URL(origin).host, origin, cookie, 'content-type': 'application/json' },
              },
              (res) => {
                let value = ''
                res.setEncoding('utf8')
                res.on('data', (chunk) => (value += chunk))
                res.on('end', () =>
                  resolve({
                    status: res.statusCode ?? 0,
                    body: value ? JSON.parse(value) : {},
                    cookie: res.headers['set-cookie']?.[0] ?? '',
                  }),
                )
              },
            )
            req.on('error', reject)
            req.end(data ? JSON.stringify(data) : undefined)
          })
        const pending = await call('/rc/pair/request', {
          token: new URLSearchParams(new URL(state.links[0].url).hash.slice(1)).get('pair')!,
        })
        await approve(command, pending.body.id)
        const claim = await call('/rc/pair/claim', { id: pending.body.id, key: pending.body.key })
        expect(claim.cookie).toContain('; Secure')
        expect((await call(MANAGE_PATH, { action: 'reloadLanCertificate' }, claim.cookie.split(';')[0])).status).toBe(
          403,
        )
        expect((await command('reloadLanCertificate')).status).toBe(200)
        writeFileSync(certFile, readFileSync(join(fixtures, 'wrong-host.pem')))
        expect((await command('reloadLanCertificate')).status).toBe(400)
        expect((await command('status')).lanTls.error).toEqual(expect.any(String))
        expect((await call(MANAGE_PATH, { action: 'requests' }, claim.cookie.split(';')[0])).status).toBe(200)
        await command('stop')
        const stopped = await command('status')
        expect(stopped.lanTls.origin).toBeUndefined()
        expect(stopped.lanTls.expiresAt).toBeUndefined()
      },
      { gatewayPort: port, lanTls: { hostname: 'lan.example.test', certFile, keyFile } },
    )
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

it('rejects remote mode switching, stop, and non-line preferences with 403 while allowing line preference', async () =>
  withHost(async (command) => {
    const remote = await remoteClient(command)
    expect((await remote.manage('approve', { id: 'anything' })).status).toBe(403)
    expect((await remote.manage('preferences', { publicUrl: 'https://dsh.example.com' })).status).toBe(403)
    await command('preferences', { publicUrl: 'https://dsh.example.com' })
    expect(await remote.manage('preferences', { mode: 'public' })).toMatchObject({
      status: 403,
      code: 'FORBIDDEN_PREFERENCE',
    })
    expect(await remote.manage('switch')).toMatchObject({ status: 403, code: 'LOCAL_ONLY' })
    expect(await remote.manage('stop')).toMatchObject({ status: 403, code: 'LOCAL_ONLY' })
    expect(await remote.manage('preferences', { line: 'public' })).toMatchObject({ status: 200, line: 'public' })
    expect(await command('status')).toMatchObject({ activeMode: 'lan', enabled: true, line: 'public' })
    expect((await command('status')).devices).toHaveLength(1)
  }))

it('supports custom hostAlias persisted locally and exposes currentDeviceId to remote callers', async () =>
  withHost(async (command) => {
    const remote = await remoteClient(command)
    expect(await remote.manage('preferences', { hostAlias: 'Phone Override' })).toMatchObject({
      status: 403,
      code: 'FORBIDDEN_PREFERENCE',
    })
    const renamed = await command('preferences', { hostAlias: '  Studio Mac  ' })
    expect(renamed).toMatchObject({ status: 200, hostAlias: 'Studio Mac' })
    const remoteStatus = await remote.manage('status')
    expect(remoteStatus).toMatchObject({
      status: 200,
      hostAlias: 'Studio Mac',
      currentDeviceId: remoteStatus.devices[0].id,
    })
  }))

it('advertises the current hostAlias as the discovery and status name', () =>
  withHost(async (command) => {
    const started = await command('start')
    const discoveryUrl = `http://127.0.0.1:${started.gatewayPort}/.well-known/dsh-remote`
    expect((await (await fetch(discoveryUrl)).json()).name).toBe(hostname())

    await command('preferences', { hostAlias: '  winlin 的电脑  ' })
    expect((await (await fetch(discoveryUrl)).json()).name).toBe('winlin 的电脑')
    expect(await command('status')).toMatchObject({
      hostAlias: 'winlin 的电脑',
      node: { name: 'winlin 的电脑' },
    })
  }))

it('validates all preferences before saving a new public domain', async () =>
  withHost(async (command) => {
    await command('preferences', { publicUrl: 'https://first.example.com' })
    const result = await command('preferences', {
      publicUrl: 'https://second.example.com',
      proxy: 'ftp://proxy.example.com',
    })
    expect(result.status).toBe(400)
    expect((await command('status')).publicUrl).toBe('https://first.example.com')
    expect(
      JSON.parse(readFileSync(join(process.env.DSH_HOME!, 'dsh-remote-connect', 'default', 'public-url.json'), 'utf8'))
        .publicUrl,
    ).toBe('https://first.example.com')
  }))

it('rolls back a saved public domain when preference persistence fails', async () =>
  withHost(async (command) => {
    await command('preferences', { mode: 'public', publicUrl: 'https://first.example.com' })
    const before = await command('start')
    await command('stop')
    const file = join(process.env.DSH_HOME!, 'dsh-remote-connect', 'default', 'preferences.json')
    rmSync(file)
    mkdirSync(file)
    expect((await command('preferences', { publicUrl: 'https://second.example.com' })).status).toBe(400)
    expect((await command('status')).publicUrl).toBe('https://first.example.com')
    expect(
      JSON.parse(readFileSync(join(process.env.DSH_HOME!, 'dsh-remote-connect', 'default', 'public-url.json'), 'utf8'))
        .publicUrl,
    ).toBe('https://first.example.com')
    expect(before.publicUrl).toBe('https://first.example.com')
  }))

it('rolls back unsaved preferences and preserves the live entry when atomic persistence fails', async () =>
  withHost(async (command) => {
    await command('preferences', { mode: 'lan' })
    const before = await command('start')
    const file = join(process.env.DSH_HOME!, 'dsh-remote-connect', 'default', 'preferences.json')
    rmSync(file)
    mkdirSync(file)
    expect((await command('preferences', { mode: 'public' })).status).toBe(400)
    const after = await command('status')
    expect(after).toMatchObject({ mode: 'lan', activeMode: 'lan', enabled: true, gatewayPort: before.gatewayPort })
    expect(after.qr).toBe(before.qr)
  }))

it('cancels unfinished startup when the plugin unloads', async () =>
  withHost(async (command, ctx) => {
    const listen = Gateway.prototype.listen
    let release!: () => void,
      opened = 0
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(Gateway.prototype, 'listen').mockImplementationOnce(async function (this: Gateway, host, port) {
      await gate
      opened = await listen.call(this, host, port)
      return opened
    })
    await command('preferences', { mode: 'lan' })
    const starting = command('start')
    await vi.waitFor(async () => expect((await command('status')).busy).toBe(true))
    ctx.registry.delete(Plugin)
    release()
    await starting
    await expect(fetch(`http://127.0.0.1:${opened}/`)).rejects.toThrow()
  }))

it('saves a public domain without implicitly switching modes and resets public mode when cleared', () =>
  withHost(async (command) => {
    await command('preferences', { mode: 'lan' })
    const started = await command('start')
    expect('direct' in started).toBe(false)

    const saved = await command('preferences', { publicUrl: 'https://dsh.example.com' })
    expect(saved).toMatchObject({
      mode: 'lan',
      activeMode: 'lan',
      enabled: true,
      gatewayPort: started.gatewayPort,
      publicUrl: 'https://dsh.example.com',
    })
    expect(saved.links[0]?.url).toBe(started.links[0]?.url)

    await command('stop')
    await command('preferences', { mode: 'public' })
    expect((await command('status')).mode).toBe('public')
    const cleared = await command('preferences', { publicUrl: '' })
    expect(cleared).toMatchObject({ mode: 'lan', publicUrl: null })
  }))

it('omits pairing QR codes, tokenized links, and expiry timestamps from remote status payloads', () =>
  withHost(async (command) => {
    const remote = await remoteClient(command)
    const localStatus = await command('status')
    expect(localStatus.local).toBe(true)
    expect(localStatus.links.length).toBeGreaterThan(0)
    expect(localStatus.qr).toMatch(/^data:image\//)
    expect(localStatus.expiresAt).toEqual(expect.any(Number))

    const remoteStatus = await remote.manage('status')
    expect(remoteStatus.status).toBe(200)
    expect(remoteStatus.local).toBe(false)
    expect(remoteStatus.links).toEqual([])
    expect(remoteStatus.qr).toBeUndefined()
    expect(remoteStatus.expiresAt).toBeUndefined()
    expect('qr' in remoteStatus).toBe(false)
    expect('expiresAt' in remoteStatus).toBe(false)
  }))

it('switches the LAN QR and copy link together, preserves the selection on polling, and resets it on stop', () =>
  withHost(async (command) => {
    const wifi = '192.168.3.11'
    const ethernet = '192.168.4.12'
    const iface = (address: string) => ({
      address,
      family: 'IPv4' as const,
      internal: false,
      netmask: '255.255.255.0',
      mac: '00:00:00:00:00:01',
      cidr: `${address}/24`,
    })
    const adapters = { WiFi: [iface(wifi)], Ethernet: [iface(ethernet)] }
    const interfaces = vi.mocked(networkInterfaces)
    interfaces.mockReturnValue(adapters)
    try {
      const remote = await remoteClient(command)
      const initial = remote.state
      const [first, second] = initial.links
      expect([first.base, second.base]).toEqual([
        `http://${wifi}:${initial.gatewayPort}`,
        `http://${ethernet}:${initial.gatewayPort}`,
      ])
      expect(await remote.manage('selectLanAddress', { base: second.base })).toMatchObject({
        status: 403,
        code: 'LOCAL_ONLY',
      })
      expect(await command('selectLanAddress', { base: 'http://192.168.4.99' })).toMatchObject({ status: 400 })
      expect((await command('status')).links).toEqual(initial.links)
      const switched = await command('selectLanAddress', { base: second.base })
      expect(switched).toMatchObject({ status: 200, links: [second, first], expiresAt: initial.expiresAt })
      expect(switched.qr).toBe(await QRCode.toDataURL(second.url, { width: 260, margin: 2, errorCorrectionLevel: 'M' }))
      expect(switched.qr).not.toBe(initial.qr)
      expect(await command('status')).toMatchObject({ links: switched.links, qr: switched.qr })
      expect((await command('refresh')).links[0].base).toBe(second.base)
      interfaces.mockReturnValue({ WiFi: adapters.WiFi })
      expect((await command('status')).links).toEqual([expect.objectContaining({ base: first.base })])
      expect(await command('selectLanAddress', { base: second.base })).toMatchObject({ status: 400 })
      interfaces.mockReturnValue(adapters)
      await command('stop')
      expect((await command('start')).links[0].base).toBe(first.base)
    } finally {
      interfaces.mockReset()
    }
  }))

it('shares discovery NIC scans until expiry, explicit refresh or a change of gateway', () => {
  const interfaces = vi.mocked(networkInterfaces)
  const now = vi.spyOn(performance, 'now').mockReturnValue(0)
  const discovery = new LanDiscovery()
  const plan = { kind: 'lan', port: 3030 } as const
  const wifi = { address: '192.168.1.2', family: 'IPv4' as const, internal: false, netmask: '', mac: '', cidr: null }
  try {
    interfaces.mockClear().mockReturnValue({ wifi: [wifi] })
    discovery.refresh(plan)
    interfaces.mockReturnValue({})
    expect(discovery.routes(plan)).toEqual([{ type: 'lan', origin: 'http://192.168.1.2:3030' }])
    expect(interfaces).toHaveBeenCalledTimes(1)
    now.mockReturnValue(5000)
    expect(discovery.routes(plan)).toEqual([])
    expect(interfaces).toHaveBeenCalledTimes(2)
    interfaces.mockReturnValue({ wifi: [wifi] })
    expect(discovery.routes({ ...plan, port: 3031 })[0]?.origin).toBe('http://192.168.1.2:3031')
    expect(interfaces).toHaveBeenCalledTimes(3)
    expect(discovery.routes(plan, 'https://local.test')).toEqual([{ type: 'lan', origin: 'https://local.test' }])
    expect(interfaces).toHaveBeenCalledTimes(3)
  } finally {
    now.mockRestore()
    interfaces.mockReset()
  }
})

it('advertises physical LAN addresses without virtual adapter noise as discovery route hints', () =>
  withHost(async (command) => {
    const wifi = '192.168.3.11'
    const iface = (address: string) => ({
      address,
      family: 'IPv4' as const,
      internal: false,
      netmask: '255.255.255.0',
      mac: '00:00:00:00:00:01',
      cidr: `${address}/24`,
    })
    const interfaces = vi.mocked(networkInterfaces)
    interfaces.mockReturnValue({
      WiFi: [iface(wifi)],
      'VMware Network Adapter VMnet8': [iface('192.168.137.1')],
      'vEthernet (WSL (Hyper-V firewall))': [iface('172.22.80.1')],
    })
    try {
      const started = await command('start')
      const response = await fetch(`http://127.0.0.1:${started.gatewayPort}/.well-known/dsh-remote`)
      expect(response.status).toBe(200)
      expect((await response.json()).routes).toEqual([{ type: 'lan', origin: `http://${wifi}:${started.gatewayPort}` }])
    } finally {
      interfaces.mockReset()
    }
  }))

it('treats Windows hotspot/Wi-Fi Direct virtual adapters as virtual and puts preferredLanBase first in discovery', () =>
  withHost(async (command) => {
    const wifi = '192.168.3.11'
    const ethernet = '192.168.4.12'
    const iface = (address: string) => ({
      address,
      family: 'IPv4' as const,
      internal: false,
      netmask: '255.255.255.0',
      mac: '00:00:00:00:00:01',
      cidr: `${address}/24`,
    })
    const interfaces = vi.mocked(networkInterfaces)
    interfaces.mockReturnValue({
      'Local Area Connection* 2': [iface('192.168.137.1')],
      '本地连接* 10': [iface('192.168.137.2')],
      WiFi: [iface(wifi)],
      Ethernet: [iface(ethernet)],
    })
    try {
      const started = await command('start')
      expect(started.links[0].base).toBe(`http://${wifi}:${started.gatewayPort}`)
      const doc1 = await (await fetch(`http://127.0.0.1:${started.gatewayPort}/.well-known/dsh-remote`)).json()
      expect(doc1.routes).toEqual([
        { type: 'lan', origin: `http://${wifi}:${started.gatewayPort}` },
        { type: 'lan', origin: `http://${ethernet}:${started.gatewayPort}` },
      ])

      const ethBase = `http://${ethernet}:${started.gatewayPort}`
      expect((await command('selectLanAddress', { base: ethBase })).status).toBe(200)
      const doc2 = await (await fetch(`http://127.0.0.1:${started.gatewayPort}/.well-known/dsh-remote`)).json()
      expect(doc2.routes[0]).toEqual({ type: 'lan', origin: ethBase })
    } finally {
      interfaces.mockReset()
    }
  }))

it('broadcasts only the HTTPS lanTls origin in discoveryDocument when lanTls is enabled', async () => {
  const port = await freeGatewayPort()
  const fixtures = join(import.meta.dirname, 'fixtures', 'lan-tls')
  const certFile = join(fixtures, 'server.pem')
  const keyFile = join(fixtures, 'key-1.pem')
  await withHost(
    async (command) => {
      const state = await command('start')
      const origin = `https://lan.example.test:${port}`
      expect(state.lanTls).toMatchObject({ origin })
      const discovery = await new Promise<any>((resolve, reject) => {
        const req = httpsRequest(
          {
            hostname: '127.0.0.1',
            servername: 'lan.example.test',
            port,
            path: '/.well-known/dsh-remote',
            method: 'GET',
            ca: readFileSync(certFile),
            headers: { host: new URL(origin).host },
          },
          (res) => {
            let value = ''
            res.setEncoding('utf8')
            res.on('data', (chunk) => (value += chunk))
            res.on('end', () => resolve(JSON.parse(value)))
          },
        )
        req.on('error', reject)
        req.end()
      })
      expect(discovery.routes).toEqual([{ type: 'lan', origin }])
    },
    { gatewayPort: port, lanTls: { hostname: 'lan.example.test', certFile, keyFile } },
  )
})

it('keeps public QR through repeated timeouts, ignores legacy QR toggles, withdraws immediately on confirmed failure, and never swaps mid-pairing', () =>
  withHost(async (command) => {
    const wifi = '192.168.3.11'
    const iface = (address: string) => ({
      address,
      family: 'IPv4' as const,
      internal: false,
      netmask: '255.255.255.0',
      mac: '00:00:00:00:00:01',
      cidr: `${address}/24`,
    })
    const interfaces = vi.mocked(networkInterfaces)
    interfaces.mockReturnValue({ WiFi: [iface(wifi)] })
    let nextCheck: PublicUrlCheck = { at: Date.now(), reachable: true, status: 200, failure: null, error: null }
    vi.spyOn(PublicAccess.prototype, 'checkDomain').mockImplementation(async function (this: PublicAccess) {
      this.lastCheck = nextCheck
      return nextCheck
    })
    try {
      await command('preferences', { mode: 'public', publicUrl: 'https://fixed.example.com' })
      const started = await command('start')
      expect(started).toMatchObject({
        entry: 'public',
        lanAvailable: true,
        links: [{ base: 'https://fixed.example.com' }],
      })
      const initialToken = new URL(started.links[0].url).hash

      // 1. Multiple consecutive temporary unreachable timeouts keep the public URL & QR intact.
      nextCheck = { at: Date.now(), reachable: false, status: null, failure: 'unreachable', error: 'timeout' }
      for (let round = 0; round < 5; round++) {
        const afterTimeout = await command('checkPublicUrl')
        expect(afterTimeout).toMatchObject({
          entry: 'public',
          links: [{ base: 'https://fixed.example.com' }],
          publicUrlCheck: { reachable: false, failure: 'unreachable' },
        })
        expect(new URL(afterTimeout.links[0].url).hash).toBe(initialToken)
      }

      // An older desktop panel cannot accidentally replace the unified QR during a timeout.
      for (const fields of [{}, { base: null }]) {
        const status = await command('selectLanAddress', fields)
        expect(status.entry).toBe('public')
        expect(status.links).toEqual(started.links)
      }
      const fragment = new URLSearchParams(initialToken.slice(1))
      expect(fragment.get('fp')).toBe(started.node.fingerprint)
      expect(fragment.get('lan')).toBe(`http://${wifi}:${started.gatewayPort}`)

      // 3. Confirmed TLS or identity failure immediately withdraws the public QR.
      for (const failure of ['identity', 'tls'] as const) {
        nextCheck = { at: Date.now(), reachable: false, status: null, failure, error: `confirmed ${failure}` }
        const failed = await command('checkPublicUrl')
        expect(failed).toMatchObject({
          entry: 'lan',
          publicUrl: 'https://fixed.example.com',
          links: [{ base: `http://${wifi}:${started.gatewayPort}` }],
          publicUrlCheck: { reachable: false, failure },
        })
      }

      // 4. If user starts pairing with the LAN QR while public recovers, never swap mid-pairing.
      const lanStatus = await command('status')
      const lanToken = new URLSearchParams(new URL(lanStatus.links[0].url).hash.slice(1)).get('pair')!
      const base = `http://127.0.0.1:${started.gatewayPort}`
      const pendingReq = await (
        await fetch(`${base}/rc/pair/request`, {
          method: 'POST',
          headers: { origin: base, 'content-type': 'application/json' },
          body: JSON.stringify({ token: lanToken }),
        })
      ).json()
      nextCheck = { at: Date.now(), reachable: true, status: 200, failure: null, error: null }
      const duringPairing = await command('checkPublicUrl')
      expect(duringPairing).toMatchObject({
        entry: 'lan',
        links: [{ base: `http://${wifi}:${started.gatewayPort}` }],
      })

      // Once pairing finishes, public QR automatically restores.
      await command('reject', { id: pendingReq.id })
      const restored = await command('status')
      expect(restored).toMatchObject({
        entry: 'public',
        links: [{ base: 'https://fixed.example.com' }],
      })

      // 5. Confirmed failure with NO LAN interfaces withdraws QR completely.
      interfaces.mockReturnValue({})
      nextCheck = { at: Date.now(), reachable: false, status: null, failure: 'tls', error: 'cert invalid' }
      const noLan = await command('checkPublicUrl')
      expect(noLan).toMatchObject({ entry: 'lan', lanAvailable: false, links: [] })
      expect(noLan.qr).toBeUndefined()
    } finally {
      interfaces.mockReset()
    }
  }))

it('counts an immediate retry within a single background probe tick as at most one miss and updates routeProbes', () =>
  withHost(async (command) => {
    const calls: Array<{ countMiss?: boolean }> = []
    const realCheckDomain = PublicAccess.prototype.checkDomain
    let observedMisses = 0
    vi.spyOn(PublicAccess.prototype, 'checkDomain').mockImplementation(async function (
      this: PublicAccess,
      signal,
      domain,
      options,
    ) {
      calls.push({ countMiss: options?.countMiss })
      vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('network down'))
      const result = await realCheckDomain.call(this, signal, domain, options)
      observedMisses = this.consecutiveMisses
      return result
    })
    await command('preferences', { mode: 'public', publicUrl: 'https://retry-miss.example.com' })
    await command('start')
    // Wait for the immediate startup probe tick (first attempt + 1 immediate retry) to complete.
    await vi.waitFor(() => expect(calls.length).toBe(2))
    expect(calls).toEqual([{ countMiss: false }, { countMiss: true }])
    expect(observedMisses).toBe(1)
    const after = await command('status')
    expect(after.routeProbes?.domainResults?.['https://retry-miss.example.com']).toMatchObject({ ok: false })
  }))

it('uses DSH 0.4.0+ connection:authentication providers and route-level Peer admission', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'dsh-rc-modern-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = folder
  const ctx = new Context()

  const ownerCookie = 'dsh-owner-session=trusted-owner-token'
  const providers = new Set<{
    authenticate(request: {
      headers: Record<string, string | string[] | undefined>
    }): { signal: AbortSignal; principal: { kind: string } } | undefined
  }>()
  let registeredRoute:
    | {
        kind: string
        path: string
        auth?: string
        handler: (
          req: any,
          res: any,
          peer?: { signal: AbortSignal; principal: { kind: string } },
        ) => Promise<void> | void
      }
    | undefined
  let providerWithdrawn = false
  let peerDisposed = false
  let capturedInternalCookie = ''
  const fetchRoutes = new Map<string, { fetch: (req: Request) => Promise<Response> }>()

  const upstream = createServer((req, res) => {
    let admitted: { signal: AbortSignal; principal: { kind: string } } | undefined
    if (req.headers.cookie?.includes(ownerCookie)) {
      admitted = OWNER
    } else {
      for (const provider of providers) {
        admitted = provider.authenticate({ headers: req.headers })
        if (admitted) break
      }
    }
    if (req.url === MANAGE_PATH) {
      if (!registeredRoute) {
        res.writeHead(404).end()
        return
      }
      void registeredRoute.handler(req, res, admitted)
      return
    }
    if (!admitted) {
      res.writeHead(401).end('unauthorized')
      return
    }
    capturedInternalCookie = String(req.headers.cookie ?? '')
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><html><body><div id="root"></div></body></html>')
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()))
  const upstreamPort = (upstream.address() as { port: number }).port

  const authentication = {
    register: (provider: {
      authenticate(request: {
        headers: Record<string, string | string[] | undefined>
      }): { signal: AbortSignal; principal: { kind: string } } | undefined
    }) => {
      providers.add(provider)
      return async () => {
        providers.delete(provider)
        providerWithdrawn = true
      }
    },
  }
  const stopConnection = ctx.provide('connection', {
    createPeer: (options: { principal: { kind: string } }) => {
      const ac = new AbortController()
      return {
        principal: options.principal,
        signal: ac.signal,
        dispose: async () => {
          ac.abort()
          peerDisposed = true
        },
      }
    },
    fetch: {
      register: (route: { path: string; fetch: (req: Request) => Promise<Response> }) => {
        fetchRoutes.set(route.path, route)
        return async () => {
          fetchRoutes.delete(route.path)
        }
      },
    },
  })
  const stopAuthentication = ctx.provide('connection:authentication', authentication)
  const stopWebServer = ctx.provide('webServer', {
    port: upstreamPort,
    host: '127.0.0.1',
    register: (route: typeof registeredRoute) => {
      registeredRoute = route
      return () => {
        registeredRoute = undefined
      }
    },
  })

  try {
    await ctx.plugin(Plugin, { certificateDir: join(folder, 'certificates') })
    await vi.waitFor(() => expect(registeredRoute).toBeDefined())
    expect(registeredRoute?.auth).toBe('required')
    expect(providers.size).toBe(1)

    const upstreamBase = `http://127.0.0.1:${upstreamPort}`
    expect(
      (
        await fetch(`${upstreamBase}${MANAGE_PATH}`, {
          method: 'POST',
          headers: { origin: upstreamBase, 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'status' }),
        })
      ).status,
    ).toBe(401)

    const localPost = async (action: string, fields: Record<string, unknown> = {}) => {
      const response = await fetch(`${upstreamBase}${MANAGE_PATH}`, {
        method: 'POST',
        headers: {
          origin: upstreamBase,
          cookie: ownerCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action, ...fields }),
      })
      return { status: response.status, ...(await response.json()) }
    }

    const started = await localPost('start')
    expect(started).toMatchObject({ status: 200, enabled: true, local: true })

    const gatewayBase = `http://127.0.0.1:${started.gatewayPort}`
    const reqPair = await (
      await fetch(`${gatewayBase}/rc/pair/request`, {
        method: 'POST',
        headers: { origin: gatewayBase, 'content-type': 'application/json' },
        body: JSON.stringify({ token: new URLSearchParams(new URL(started.links[0].url).hash.slice(1)).get('pair')! }),
      })
    ).json()
    const statusAfterReq = await localPost('status')
    const pending = statusAfterReq.requests.find((row: { id: string }) => row.id === reqPair.id)
    expect(
      (await localPost('approve', { id: reqPair.id, name: pending.name, fingerprint: statusAfterReq.node.fingerprint }))
        .status,
    ).toBe(200)
    const claim = await fetch(`${gatewayBase}/rc/pair/claim`, {
      method: 'POST',
      headers: { origin: gatewayBase, 'content-type': 'application/json' },
      body: JSON.stringify({ id: reqPair.id, key: reqPair.key }),
    })
    const deviceCookie = claim.headers.get('set-cookie')!.split(';')[0]!

    const page = await fetch(`${gatewayBase}/`, { headers: { cookie: deviceCookie } })
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('<div id="root"></div>')
    expect(capturedInternalCookie).toMatch(/^dsh-rc-internal=[A-Za-z0-9_-]{43}$/)

    // Even if a request reaches the Host WebServer directly using the internal gateway cookie, local MANAGE_PATH refuses it.
    expect(
      (
        await fetch(`${upstreamBase}${MANAGE_PATH}`, {
          method: 'POST',
          headers: { origin: upstreamBase, cookie: capturedInternalCookie, 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'status' }),
        })
      ).status,
    ).toBe(403)
  } finally {
    ctx.registry.delete(Plugin)
    await vi.waitFor(() => expect(providerWithdrawn && peerDisposed).toBe(true))
    await stopWebServer()
    await stopAuthentication()
    await stopConnection()
    await new Promise<void>((resolve) => upstream.close(() => resolve()))
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(folder, { recursive: true, force: true })
  }
})

it('migrates legacy autoStart to remembered enabled state and updates preferences on start/stop', async () => {
  await withHost(
    async (command) => {
      await vi.waitFor(async () => expect(await command('status')).toMatchObject({ enabled: true, busy: false }))
      const prefsPath = join(process.env.DSH_HOME!, 'dsh-remote-connect', 'default', 'preferences.json')
      expect(await command('stop')).toMatchObject({ status: 200, stopped: true })
      expect(await command('status')).toMatchObject({ status: 200, enabled: false })
      expect(JSON.parse(readFileSync(prefsPath, 'utf8'))).toMatchObject({ enabled: false, keepAwake: false })
      expect(await command('start')).toMatchObject({ status: 200, enabled: true })
      expect(JSON.parse(readFileSync(prefsPath, 'utf8'))).toMatchObject({ enabled: true })
    },
    {},
    (folder) => {
      writeFileSync(
        join(folder, 'dsh-remote-connect', 'default', 'preferences.json'),
        JSON.stringify({ version: 1, mode: 'lan', autoStart: true }),
      )
    },
  )
})
