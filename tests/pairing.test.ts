import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash, createHmac, generateKeyPairSync, sign, webcrypto } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { discoveryReply } from '../src/gateway/lan-discovery.js'
import { IDLE_MS, PairingService, deviceName } from '../src/pairing.js'
import { pairingPage } from '../src/pages.js'
const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})
function fixture(onRevoke?: (id: string) => void) {
  const folder = mkdtempSync(join(tmpdir(), 'dsh-rc-pair-'))
  folders.push(folder)
  let now = 1000000
  const file = join(folder, 'devices.json'),
    service = new PairingService({ file, now: () => now, onRevoke })
  return {
    service,
    file,
    advance: (ms: number) => {
      now += ms
    },
    now: () => now,
  }
}
function approved(service: PairingService) {
  const qr = service.issue(),
    claim = service.request(qr.token, 'Android')
  service.approve(claim.id)
  return service.claim(claim.id, claim.key).credential!
}
describe('pairing admission and durable revocation', () => {
  it('answers anonymous LAN discovery only for the exact version and nonce', () => {
    const request = 'dsh-carry/1 ' + 'c'.repeat(32)
    const fingerprint = 'f'.repeat(32)
    expect(discoveryReply(request, fingerprint, 51999)).toBe(`${request} ${fingerprint} 51999`)
    for (const invalid of ['', request.slice(1), request + ' extra', request.replace('/1', '/2')]) {
      expect(discoveryReply(invalid, fingerprint, 51999)).toBeUndefined()
    }
  })

  it('proves a moved LAN address only with a live local authorization', () => {
    const { service, advance } = fixture()
    const pair = (via: 'public' | 'lan') => {
      const claim = service.request(service.issue().token, 'Android', '192.168.1.24:43128', undefined, via, true)
      service.approve(claim.id)
      return service.claim(claim.id, claim.key).credential!
    }
    const moved = 'http://192.168.2.41:51999'
    const nonce = '1'.repeat(32)
    const lan = pair('lan')
    const id = lan.split('.')[0]!
    const expected = (credential: string) => {
      const [device, secret] = credential.split('.')
      return createHmac('sha256', createHash('sha256').update(secret!).digest())
        .update(`dsh-lan-v1\n${device}\n${moved}\n${nonce}`)
        .digest('base64url')
    }
    expect(service.lanProof(id, nonce, moved)).toBe(expected(lan))
    expect(service.lanProof(id, nonce, 'http://192.168.1.24:43128')).not.toBe(expected(lan))
    const publicId = pair('public').split('.')[0]!
    expect(service.lanProof(publicId, nonce, moved)).toBeUndefined()
    const scoped = service.issueLanCredential(publicId)!
    expect(service.lanProof(publicId, nonce, moved)).toBe(expected(scoped))
    service.revoke(id)
    expect(service.lanProof(id, nonce, moved)).toBeUndefined()
    advance(IDLE_MS + 1)
    expect(service.lanProof(publicId, nonce, moved)).toBeUndefined()
  })

  it('binds relayed authorization to its node and preserves local revocation across restart', () => {
    const { service, file, now } = fixture()
    const peer = { id: '01JABCDEF0123456789ABCDEFG', name: 'Android Edge' }
    const a = service.admitRelay('relay-a', peer)!
    const b = service.admitRelay('relay-b', peer)!
    expect(a).not.toBe(b)
    expect(service.admitRelay('relay-a', peer)).toBe(a)
    service.revoke(a)
    const reopened = new PairingService({ file, now })
    expect(reopened.admitRelay('relay-a', peer)).toBeUndefined()
    expect(reopened.admitRelay('relay-b', peer)).toBe(b)
    reopened.confirmRelay('relay-a', peer.id)
    expect(reopened.admitRelay('relay-a', peer)).toBe(a)
    reopened.revokeAll()
    expect(reopened.admitRelay('relay-a', peer)).toBeUndefined()
    expect(reopened.admitRelay('relay-b', peer)).toBeUndefined()
  })

  it('requires local approval and an independent claim key', () => {
    const { service } = fixture(),
      qr = service.issue(),
      one = service.request(qr.token, 'Android'),
      two = service.request(qr.token, 'iPhone')
    expect(service.claim(one.id, one.key)).toEqual({ state: 'pending', credential: undefined })
    expect(() => service.claim(one.id, two.key)).toThrow()
    service.approve(one.id)
    const credential = service.claim(one.id, one.key).credential!
    expect(service.authenticate(credential)?.name).toBe('Android')
    expect(service.claim(two.id, two.key).state).toBe('pending')
    expect(service.claim(one.id, one.key)).toEqual({ state: 'approved', credential })
    expect(() => service.claim(one.id, two.key)).toThrow()
  })
  it('returns the same pending claim when a browser safely retries the same ticket request', () => {
    const { service } = fixture(),
      qr = service.issue(),
      first = service.request(qr.token, 'Android', undefined, undefined, 'lan', false, false, 'retry-key-0001'),
      retry = service.request(qr.token, 'Android', undefined, undefined, 'lan', false, false, 'retry-key-0001'),
      other = service.request(qr.token, 'Android', undefined, undefined, 'lan', false, false, 'retry-key-0002')
    expect(retry).toEqual(first)
    expect(other.id).not.toBe(first.id)
    expect(service.requests()).toHaveLength(2)
    service.approve(first.id)
    const recovered = service.request(qr.token, 'Android', undefined, undefined, 'lan', false, false, 'retry-key-0001')
    expect(recovered).toEqual(first)
    expect(service.claim(recovered.id, recovered.key).state).toBe('approved')
    expect(service.requests()).toHaveLength(1)
  })
  it('invalidates old QR and pending requests on refresh, and expires tokens', () => {
    const { service, advance } = fixture(),
      qr = service.issue(),
      request = service.request(qr.token, '')
    service.issue()
    expect(() => service.request(qr.token, '')).toThrow()
    expect(() => service.approve(request.id)).toThrow()
    const fresh = service.issue()
    advance(300001)
    expect(() => service.request(fresh.token, '')).toThrow()
  })
  it('counts the claims a ticket refresh would strand', () => {
    const { service } = fixture(),
      claim = service.request(service.issue().token, '')
    expect(service.outstanding()).toBe(1)
    service.reject(claim.id)
    expect(service.outstanding()).toBe(0)
    const accepted = service.request(service.issue().token, '')
    service.approve(accepted.id)
    expect(service.outstanding()).toBe(1) // approved, credential not collected yet
    service.claim(accepted.id, accepted.key)
    expect(service.outstanding()).toBe(0)
  })
  it('rejects requests without granting a credential', () => {
    const { service } = fixture(),
      claim = service.request(service.issue().token, '')
    service.reject(claim.id)
    expect(service.claim(claim.id, claim.key)).toEqual({ state: 'rejected', credential: undefined })
    expect(service.list()).toEqual([])
  })
  it('persists only hashes and remembers devices across a restart', () => {
    const { service, file, now } = fixture(),
      credential = approved(service)
    expect(readFileSync(file, 'utf8')).not.toContain(credential.split('.')[1])
    const restarted = new PairingService({ file, now })
    expect(restarted.authenticate(credential)).toBeDefined()
    restarted.revoke(restarted.list()[0]!.id)
    expect(new PairingService({ file, now }).authenticate(credential)).toBeUndefined()
  })
  it('keeps authorization on stop but not on revoke-all', () => {
    const { service } = fixture(),
      credential = approved(service)
    service.invalidate()
    expect(service.authenticate(credential)).toBeDefined()
    service.revokeAll()
    expect(service.authenticate(credential)).toBeUndefined()
  })
  it('expires idle devices and notifies active carriers', () => {
    const revoked: string[] = [],
      { service, advance } = fixture((id) => revoked.push(id)),
      credential = approved(service)
    advance(IDLE_MS - 1000)
    expect(service.authenticate(credential)).toBeDefined()
    advance(IDLE_MS + 1)
    expect(service.authenticate(credential)).toBeUndefined()
    expect(revoked).toHaveLength(1)
  })
  it('cannot recover an approved credential after its device is revoked', () => {
    const { service } = fixture(),
      claim = service.request(service.issue().token, '')
    service.approve(claim.id)
    service.revoke(service.list()[0]!.id)
    expect(() => service.claim(claim.id, claim.key)).toThrow()
  })
  it.each(['refresh', 'expire', 'stop', 'revokeAll'])('invalidates a collected claim on %s', (action) => {
    const { service, advance } = fixture(),
      claim = service.request(service.issue().token, '')
    service.approve(claim.id)
    const first = service.claim(claim.id, claim.key)
    expect(service.claim(claim.id, claim.key)).toEqual(first)
    if (action === 'refresh') service.issue()
    else if (action === 'expire') advance(300001)
    else if (action === 'stop') service.invalidate()
    else service.revokeAll()
    expect(() => service.claim(claim.id, claim.key)).toThrow()
  })
})

it('names a device by model or system and browser', () => {
  expect(
    deviceName(
      'Mozilla/5.0 (Linux; Android 14; V2309A Build/UP1A.231005.007) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    ),
  ).toBe('V2309A · Chrome')
  expect(
    deviceName(
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 EdgA/126.0',
    ),
  ).toBe('Android · Edge')
  expect(
    deviceName(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    ),
  ).toBe('iPhone · Safari')
  expect(deviceName('')).toBe('远程设备')
  // The model a browser reports on request wins over the reduced User-Agent.
  expect(
    deviceName(
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36',
      'V2309A<b>;',
    ),
  ).toBe('V2309Ab · Chrome')
})
it('records the pairing address and renames authorized devices', () => {
  const { service } = fixture()
  const pair = (host: string) => {
    const claim = service.request(service.issue().token, 'Android', host)
    service.approve(claim.id)
    return service.claim(claim.id, claim.key).credential!
  }
  const lan = pair('192.168.1.23:5173'),
    tunnel = pair('Old-Name.trycloudflare.com')
  expect(service.list().map((device) => device.host)).toEqual(['192.168.1.23:5173', 'old-name.trycloudflare.com'])
  service.rename(lan.split('.')[0]!, '  我的手机  ')
  expect(service.list()[0]!.name).toBe('我的手机')
  expect(() => service.rename(lan.split('.')[0]!, ' ')).toThrow()
  service.prune((device) => !!device.host?.endsWith('.trycloudflare.com'))
  expect(service.authenticate(tunnel)).toBeUndefined()
  expect(service.authenticate(lan)?.name).toBe('我的手机')
})

function openPairing(
  page: string,
  fetch: (path: string, input: { body: string }) => Promise<Response>,
  hash = '#pair=scan-token',
  phoneTime = Date.now(),
  session = new Map<string, string>(),
  extra: Record<string, unknown> = {},
) {
  const element = () => ({
    textContent: '',
    hidden: true,
    disabled: true,
    lang: '',
    onclick: undefined as (() => Promise<void> | void) | undefined,
  })
  const elements = {
    confirm: element(),
    state: element(),
    detail: element(),
    identity: element(),
    enter: element(),
    language: element(),
    'target-fingerprint': element(),
  }
  if (!page.includes('id="confirm"')) Object.assign(elements, { confirm: null, 'target-fingerprint': null })
  const visibility = new Map<string, () => void>()
  const document = {
    hidden: false,
    title: '',
    documentElement: { lang: '' },
    querySelectorAll: () => [],
    getElementById: (id: keyof typeof elements) => elements[id] ?? null,
    addEventListener: (name: string, listener: () => void) => {
      visibility.set(name, listener)
    },
  }
  const stored = new Map<string, string>()
  const location = {
    hash,
    pathname: '/pair',
    search: '',
    replaced: '',
    replace(path: string) {
      this.replaced = path
    },
  }
  const timers = new Map<number, () => void>()
  let sequence = 0
  const ready = runInNewContext(page.match(/<script>([\s\S]*?)<\/script>/)![1]!, {
    document,
    location,
    history: {
      replaceState: () => {
        location.hash = ''
      },
    },
    localStorage: {
      getItem: (key: string) => stored.get(key),
      setItem: (key: string, value: string) => stored.set(key, value),
    },
    sessionStorage: {
      getItem: (key: string) => session.get(key) ?? null,
      setItem: (key: string, value: string) => session.set(key, value),
      removeItem: (key: string) => {
        session.delete(key)
      },
    },
    URLSearchParams,
    atob,
    crypto: webcrypto,
    navigator: {},
    AbortSignal,
    Date: { now: () => phoneTime },
    fetch,
    setTimeout: (callback: () => void) => {
      timers.set(++sequence, callback)
      return sequence
    },
    clearTimeout: (id: number) => {
      timers.delete(id)
    },
    ...extra,
  }) as Promise<void>
  function setHidden(hidden: boolean) {
    document.hidden = hidden
    visibility.get('visibilitychange')?.()
  }
  return { elements, document, location, stored, sessionStored: session, timers, ready, setHidden }
}

const unpaired = () => Response.json({ code: 'unpaired' }, { status: 403 })

it('keeps the QR ticket across a reload after preflight fails, then removes it on submission', async () => {
  const page = pairingPage()
  const offline = openPairing(page, async (path) => {
    expect(path).toBe('/api/dsh-remote-connect/manage')
    throw new Error('offline')
  })
  await offline.ready
  expect(offline.location.hash).toBe('#pair=scan-token')
  const submitted: unknown[] = []
  const retry = openPairing(
    page,
    async (path, input) => {
      if (path.endsWith('/manage')) return unpaired()
      submitted.push(JSON.parse(input.body))
      return Response.json({ code: 'qr_invalid' }, { status: 400 })
    },
    offline.location.hash,
  )
  await retry.ready
  expect(submitted).toEqual([
    expect.objectContaining({
      token: 'scan-token',
      model: '',
      retryKey: expect.stringMatching(/^[A-Za-z0-9_-]{8,128}$/),
    }),
  ])
  expect(retry.location.hash).toBe('')
})

it('submits only the native bootstrap key for a unified LAN pairing', async () => {
  const submitted: unknown[] = []
  const page = openPairing(
    pairingPage(),
    async (path, input) => {
      if (path.endsWith('/manage')) return unpaired()
      submitted.push(JSON.parse(input.body))
      return Response.json({ code: 'qr_invalid' }, { status: 400 })
    },
    '#pair=scan-token&bootstrap=1&publicBootstrapKey=ignored',
    Date.now(),
    new Map(),
    {
      window: { dshCarryNative: { getPairingBootstrapKey: () => 'native-key' } },
    },
  )
  await page.ready
  expect(submitted).toEqual([expect.objectContaining({ publicBootstrapKey: 'native-key' })])
})

it('prefers the native bridge device name for model and falls back to high-entropy values', async () => {
  const submitted: unknown[] = []
  const reply = async (path: string, input: { body: string }) => {
    if (path.endsWith('/manage')) return unpaired()
    submitted.push(JSON.parse(input.body))
    return Response.json({ code: 'qr_invalid' }, { status: 400 })
  }
  const native = openPairing(pairingPage(), reply, '#pair=scan-token', Date.now(), new Map(), {
    window: { dshCarryNative: { getDeviceName: () => 'vivo X100 Pro' } },
    navigator: { userAgentData: { getHighEntropyValues: async () => ({ model: 'Pixel 9' }) } },
  })
  await native.ready
  expect(submitted).toEqual([expect.objectContaining({ model: 'vivo X100 Pro' })])

  const fallback = openPairing(pairingPage(), reply, '#pair=scan-token', Date.now(), new Map(), {
    navigator: { userAgentData: { getHighEntropyValues: async () => ({ model: 'Pixel 9' }) } },
  })
  await fallback.ready
  expect(submitted[1]).toMatchObject({ model: 'Pixel 9' })

  for (const getDeviceName of [
    () => '',
    () => {
      throw new Error('bridge unavailable')
    },
  ]) {
    submitted.length = 0
    const empty = openPairing(pairingPage(), reply, '#pair=scan-token', Date.now(), new Map(), {
      window: { dshCarryNative: { getDeviceName } },
      navigator: { userAgentData: { getHighEntropyValues: async () => ({ model: 'Pixel 9' }) } },
    })
    await empty.ready
    expect(submitted).toEqual([expect.objectContaining({ model: 'Pixel 9' })])
  }
})

it('restores a pending claim after a reload without a hash token and completes pairing', async () => {
  const page = pairingPage({
    name: 'DSH',
    kind: 'gateway',
    fingerprint: 'a'.repeat(32),
    fingerprintGroups: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-0000-1111',
    protocol: 2,
  })
  const now = 1_700_000_000_000
  const session = new Map<string, string>()
  const first = openPairing(
    page,
    async (path, input) => {
      if (path.endsWith('/manage')) return unpaired()
      if (path.endsWith('/request')) {
        expect(JSON.parse(input.body)).toMatchObject({
          token: 'scan-token',
          model: '',
          fingerprint: 'a'.repeat(32),
          retryKey: expect.stringMatching(/^[A-Za-z0-9_-]{8,128}$/),
        })
        return Response.json({ id: 'pending-reload', key: 'claim-key', expiresAt: now + 300_000 })
      }
      return Response.json({ state: 'pending' })
    },
    '#pair=scan-token',
    now,
    session,
  )
  await first.ready
  expect(first.elements.confirm.disabled).toBe(false)
  await first.elements.confirm.onclick!()
  expect([...session]).toEqual([
    ['dsh-rc-pending-claim', JSON.stringify({ id: 'pending-reload', key: 'claim-key', expiresAt: now + 300_000 })],
  ])

  // Reload in the same tab: no hash token remains, only sessionStorage survives.
  const paths: string[] = []
  const claims: unknown[] = []
  const reloaded = openPairing(
    page,
    async (path, input) => {
      paths.push(path)
      if (path.endsWith('/manage')) return unpaired()
      if (path.endsWith('/request')) throw new Error('the stored claim must be reused')
      if (path.endsWith('/claim')) {
        claims.push(JSON.parse(input.body))
        return Response.json({ state: 'approved' })
      }
      throw new Error('unexpected path')
    },
    '',
    now,
    session,
  )
  await reloaded.ready
  expect(paths).toEqual(['/rc/pair/claim'])
  expect(claims).toEqual([{ id: 'pending-reload', key: 'claim-key' }])
  expect(reloaded.elements.confirm.hidden).toBe(true)
  expect(reloaded.elements.state.textContent).toBe('已连接')
  expect(reloaded.location.replaced).toBe('/')
  expect(session.has('dsh-rc-pending-claim')).toBe(false)
})

it('clears expired or corrupt stored claims and prefers a fresh QR token over a cached claim', async () => {
  const page = pairingPage()
  const now = 1_700_000_000_000
  const expired = new Map([
    ['dsh-rc-pending-claim', JSON.stringify({ id: 'old-claim', key: 'old-key', expiresAt: now })],
  ])
  const paths: string[] = []
  const view = openPairing(
    page,
    async (path) => {
      paths.push(path)
      if (path.endsWith('/manage')) return unpaired()
      throw new Error('must not claim an expired request')
    },
    '',
    now,
    expired,
  )
  await view.ready
  expect(paths).toEqual(['/api/dsh-remote-connect/manage'])
  expect(view.elements.state.textContent).toContain('二维码已失效')
  expect(expired.has('dsh-rc-pending-claim')).toBe(false)

  const corrupt = new Map([['dsh-rc-pending-claim', '{not-json']])
  const corruptView = openPairing(
    page,
    async (path) => {
      if (path.endsWith('/manage')) return unpaired()
      throw new Error('must not claim corrupt data')
    },
    '',
    now,
    corrupt,
  )
  await corruptView.ready
  expect(corrupt.has('dsh-rc-pending-claim')).toBe(false)

  const session = new Map([
    ['dsh-rc-pending-claim', JSON.stringify({ id: 'stale-claim', key: 'stale-key', expiresAt: now + 300_000 })],
  ])
  const submitted: Array<{ token: string }> = []
  const claims: unknown[] = []
  const fresh = openPairing(
    page,
    async (path, input) => {
      if (path.endsWith('/manage')) return unpaired()
      if (path.endsWith('/request')) {
        submitted.push(JSON.parse(input.body))
        return Response.json({ id: 'fresh-claim', key: 'fresh-key', expiresAt: now + 300_000 })
      }
      claims.push(JSON.parse(input.body))
      return Response.json({ state: 'pending' })
    },
    '#pair=new-token',
    now,
    session,
  )
  await fresh.ready
  expect(submitted.map((item) => item.token)).toEqual(['new-token'])
  expect(claims).toEqual([{ id: 'fresh-claim', key: 'fresh-key' }])
  expect(JSON.parse(session.get('dsh-rc-pending-claim')!)).toEqual({
    id: 'fresh-claim',
    key: 'fresh-key',
    expiresAt: now + 300_000,
  })
})

it.each([
  ['rejected', () => Response.json({ state: 'rejected' })],
  ['expired', () => Response.json({ code: 'claim_invalid' }, { status: 400 })],
] as const)('clears the stored claim when pairing ends in %s', async (_outcome, reply) => {
  const now = 1_700_000_000_000
  const session = new Map([
    ['dsh-rc-pending-claim', JSON.stringify({ id: 'pending-terminal', key: 'claim-key', expiresAt: now + 300_000 })],
  ])
  const view = openPairing(
    pairingPage(),
    async (path) => {
      if (path.endsWith('/manage')) return unpaired()
      if (path.endsWith('/claim')) return reply()
      throw new Error('unexpected path')
    },
    '',
    now,
    session,
  )
  await view.ready
  expect(session.has('dsh-rc-pending-claim')).toBe(false)
  expect(view.elements.enter.hidden).toBe(true)
  expect(view.elements.state.textContent).not.toBe('')
  expect(view.elements.detail.textContent).not.toContain('权限')
  view.elements.language.onclick!()
  expect(view.elements.detail.textContent).not.toContain('permissions')
})

it.each(['valid', 'wrong key', 'missing token'] as const)('handles public confirmation with %s', async (scenario) => {
  const { publicKey } = generateKeyPairSync('ed25519')
  const der = publicKey.export({ type: 'spki', format: 'der' })
  const fingerprint = createHash('sha256').update(der).digest('hex').slice(0, 32)
  const page = pairingPage({
    name: 'DSH',
    kind: 'gateway',
    fingerprint,
    fingerprintGroups: fingerprint,
    publicKey: der.toString('base64url'),
    protocol: 2,
  })
  expect(page).toContain('id="confirm" disabled')
  const requests: unknown[] = []
  const hash = scenario === 'missing token' ? '' : `#pair=scan-token${scenario === 'wrong key' ? '&key=YWJj' : ''}`
  const view = openPairing(
    page,
    async (path, input) => {
      if (path.endsWith('/manage')) return unpaired()
      requests.push(JSON.parse(input.body))
      return Response.json(
        path.endsWith('/request')
          ? { id: 'pending', key: 'claim-key', expiresAt: Date.now() + 300000 }
          : { state: 'approved' },
      )
    },
    hash,
  )
  await view.ready
  const { confirm, state, detail, identity } = view.elements
  expect(view.location.hash).toBe(hash)
  expect(requests).toEqual([])
  expect(confirm.disabled).toBe(scenario !== 'valid')
  if (scenario === 'valid') {
    expect(identity.hidden).toBe(false)
    expect(confirm.hidden).toBe(false)
    expect(state.textContent).toBe('核对安全指纹')
    expect(view.elements['target-fingerprint'].textContent.split('\n')).toHaveLength(2)
    await confirm.onclick!()
    expect(view.location.hash).toBe('')
    expect(identity.hidden).toBe(true)
    expect(state.textContent).toBe('已连接')
    expect(requests).toHaveLength(2)
    expect(requests[0]).toMatchObject({ token: 'scan-token', model: '', fingerprint })
    expect((requests[0] as { retryKey?: string }).retryKey).toMatch(/^[A-Za-z0-9_-]{8,128}$/)
    expect(requests[1]).toEqual({ id: 'pending', key: 'claim-key' })
    expect(view.location.replaced).toBe('/')
  } else if (scenario === 'wrong key') {
    expect(confirm.onclick).toBeUndefined()
    expect(state.textContent).toBe('安全指纹不一致')
    expect(identity.hidden).toBe(true)
    expect(confirm.hidden).toBe(true)
  } else {
    expect(confirm.hidden).toBe(true)
    expect(state.textContent).toBe('二维码已失效')
    expect(detail.textContent).toContain('新二维码')
  }
})

it.each(['request', 'claim'] as const)(
  'keeps the ticket and retry key after a failed %s without losing pairing',
  async (failed) => {
    const requests: string[] = []
    const retryKeys: string[] = []
    const claims: unknown[] = []
    let interrupted = false
    const view = openPairing(pairingPage(), async (path, input) => {
      if (path.endsWith('/manage')) return unpaired()
      const data = JSON.parse(input.body)
      if (path.endsWith('/request')) {
        requests.push(data.token)
        retryKeys.push(data.retryKey)
      } else claims.push(data)
      if (path.endsWith('/' + failed) && !interrupted) {
        interrupted = true
        throw new Error('offline')
      }
      return Response.json(
        path.endsWith('/request')
          ? { id: 'pending-device', key: 'claim-key', expiresAt: Date.now() + 300000 }
          : { state: 'approved' },
      )
    })
    await view.ready
    const { enter, state } = view.elements
    expect(view.location.hash).toBe('')
    expect(state.textContent).toBe('暂时无法连接')
    expect(view.elements.detail.textContent).toContain('请留在此页')
    expect(enter.hidden).toBe(false)
    await enter.onclick!()
    expect(view.location.replaced).toBe('/')
    expect(requests).toEqual(failed === 'request' ? ['scan-token', 'scan-token'] : ['scan-token'])
    if (failed === 'request') {
      expect(retryKeys).toHaveLength(2)
      expect(retryKeys[0]).toMatch(/^[A-Za-z0-9_-]{8,128}$/)
      expect(retryKeys[1]).toBe(retryKeys[0])
    }
    const claim = { id: 'pending-device', key: 'claim-key' }
    expect(claims).toEqual(failed === 'request' ? [claim] : [claim, claim])
  },
)

it.each([
  [400, 'qr_invalid', '二维码已失效', false],
  [429, undefined, '未收到配对结果', false],
  [429, 'pairing_busy', '配对请求过多', true],
] as const)('handles an initial pairing refusal (%s, %s)', async (status, code, message, retry) => {
  let requests = 0
  const view = openPairing(pairingPage(), async (path) => {
    if (path.endsWith('/manage')) return unpaired()
    expect(path).toBe('/rc/pair/request')
    requests++
    return Response.json({ code }, { status })
  })
  await view.ready
  expect(view.elements.state.textContent).toContain(message)
  expect(view.elements.enter.hidden).toBe(!retry)
  view.setHidden(true)
  view.setHidden(false)
  expect(requests).toBe(1)
  await view.elements.enter.onclick!()
  expect(requests).toBe(retry ? 2 : 1)
})

it('pauses while hidden and resumes the same claim once, keeping the language choice', async () => {
  const polls: unknown[] = []
  const approval = Promise.withResolvers<Response>()
  const view = openPairing(pairingPage(), async (path, input) => {
    if (path.endsWith('/manage')) return unpaired()
    if (path.endsWith('/request'))
      return Response.json({ id: 'pending', key: 'claim-key', expiresAt: Date.now() + 300000 })
    polls.push(JSON.parse(input.body))
    return polls.length === 1 ? Response.json({ state: 'pending' }) : approval.promise
  })
  await view.ready
  expect(view.timers.size).toBe(1)
  view.setHidden(true)
  expect(view.timers.size).toBe(0)
  view.elements.language.onclick!()
  await view.elements.enter.onclick!()
  expect(view.document.documentElement.lang).toBe('en')
  expect(view.elements.state.textContent).toContain('Approve on Your Computer')
  expect(view.elements.detail.textContent).toContain('same permissions')
  expect([...view.stored]).toEqual([['dsh-rc-language', 'en']])
  expect(polls).toHaveLength(1)
  view.setHidden(false)
  view.setHidden(false)
  await view.elements.enter.onclick!()
  expect(polls).toEqual(Array.from({ length: 2 }, () => ({ id: 'pending', key: 'claim-key' })))
  approval.resolve(Response.json({ state: 'approved' }))
  await expect.poll(() => view.location.replaced).toBe('/')
})

it.each([-120_000, 120_000])('uses the gateway expiry decision with a phone clock offset of %i ms', async (offset) => {
  let polls = 0
  const now = Date.now()
  const view = openPairing(
    pairingPage(undefined, 'en'),
    async (path) => {
      if (path.endsWith('/manage')) return unpaired()
      if (path.endsWith('/request')) return Response.json({ id: 'pending', key: 'claim-key', expiresAt: now + 60_000 })
      polls++
      return polls === 1
        ? Response.json({ state: 'pending' })
        : Response.json({ code: 'claim_invalid' }, { status: 400 })
    },
    undefined,
    now + offset,
  )
  await view.ready
  expect(polls).toBe(1)
  expect(view.timers.size).toBe(1)
  view.setHidden(true)
  view.setHidden(false)
  await expect.poll(() => view.elements.state.textContent).toBe('Pairing Request No Longer Valid')
  expect(view.elements.enter.hidden).toBe(true)
  expect(view.timers.size).toBe(0)
  expect(polls).toBe(2)
})

it('reopens an already authorized device without submitting another pairing', async () => {
  const paths: string[] = []
  const view = openPairing(
    pairingPage(),
    async (path) => {
      paths.push(path)
      return Response.json({ requests: [] })
    },
    '',
  )
  await view.ready
  expect(paths).toEqual(['/api/dsh-remote-connect/manage'])
  expect(view.location.replaced).toBe('/')
})

it('marks only historical public-entry authorizations for repair, exactly once', () => {
  const now = 1000000,
    folder = mkdtempSync(join(tmpdir(), 'dsh-rc-legacy-'))
  folders.push(folder)
  const file = join(folder, 'devices.json'),
    secret = 'legacy-secret'
  const hash = createHash('sha256').update(secret).digest('hex')
  const record = (id: string, name: string, host: string) => ({
    id,
    name,
    createdAt: now - 1000,
    lastSeenAt: now - 1000,
    hash,
    host,
  })
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      devices: [
        record('lan-device', '我的手机', '192.168.1.23:5173'),
        record('public-device', '旧公网手机', 'old-name.trycloudflare.com'),
        record('other-device', '其他设备', 'other.example.com'),
      ],
    }),
  )
  const service = new PairingService({ file, now: () => now })
  expect(service.migratePublicDevices(['https://old-name.trycloudflare.com'])).toEqual({
    marked: 1,
    already: 0,
    devices: 3,
  })
  const listed = service.list()
  // The device name and every record stay readable; only the historical public entry is flagged.
  expect(listed.find((device) => device.id === 'public-device')).toMatchObject({
    name: '旧公网手机',
    requiresRepair: true,
  })
  expect(listed.find((device) => device.id === 'lan-device')?.requiresRepair).toBeUndefined()
  expect(listed.find((device) => device.id === 'other-device')?.requiresRepair).toBeUndefined()
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  expect(stored.version).toBe(1)
  expect(stored.devices).toHaveLength(3)
  expect(stored.devices.find((device: { id: string }) => device.id === 'public-device')?.name).toBe('旧公网手机')
  // The old public cookie no longer authenticates; the LAN authorization keeps working.
  expect(service.authenticate(`public-device.${secret}`)).toBeUndefined()
  expect(service.authenticate(`lan-device.${secret}`)?.name).toBe('我的手机')
  // A restart sees the flag on disk, and a second migration changes nothing.
  const restarted = new PairingService({ file, now: () => now }),
    before = readFileSync(file, 'utf8')
  expect(restarted.migratePublicDevices(['https://old-name.trycloudflare.com'])).toEqual({
    marked: 0,
    already: 1,
    devices: 3,
  })
  expect(readFileSync(file, 'utf8')).toBe(before)
  expect(restarted.authenticate(`public-device.${secret}`)).toBeUndefined()
})

it('cannot approve a public pairing until the browser confirms this host', () => {
  const { service } = fixture()
  const unconfirmed = service.request(service.issue().token, 'Android', 'dsh.example.com', undefined, 'public', false)
  expect(service.requests()).toEqual([
    expect.objectContaining({ id: unconfirmed.id, via: 'public', nodeConfirmed: false }),
  ])
  expect(() => service.approve(unconfirmed.id)).toThrow('请先在浏览器中确认安全指纹')
  expect(service.requests()).toHaveLength(1)
  // A LAN request needs no browser confirmation, and a public one may carry it.
  const lan = service.request(service.issue().token, 'Android', '192.168.1.23:5173')
  expect(service.requests()[0]).toMatchObject({ id: lan.id, via: 'lan', nodeConfirmed: true })
  service.approve(lan.id)
  expect(service.claim(lan.id, lan.key).state).toBe('approved')
  const confirmed = service.request(service.issue().token, 'iPhone', 'dsh.example.com', undefined, 'public', true)
  expect(service.requests()[0]).toMatchObject({ id: confirmed.id, via: 'public', nodeConfirmed: true })
  service.approve(confirmed.id)
  expect(service.claim(confirmed.id, confirmed.key).state).toBe('approved')
  expect(service.list().map((device) => device.via)).toEqual(['lan', 'public'])
})

it('records a refused confirmation so the panel can show the reason', () => {
  const { service } = fixture()
  expect(service.failure()).toBeUndefined()
  service.reportFailure('旧公网手机', '主机指纹与配对页不一致，本次配对已拒绝。')
  expect(service.failure()).toMatchObject({ name: '旧公网手机', reason: '主机指纹与配对页不一致，本次配对已拒绝。' })
  service.issue()
  expect(service.failure()).toBeUndefined()
})

it('counts only durable devices toward MAX_DEVICES, ignoring ephemeral and relay devices', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-rc-pairing-cap-'))
  try {
    const online = new Set<string>()
    const tracked = new PairingService({ file: join(dir, 'devices.json'), isOnline: (id) => online.has(id) })
    // Admit 10 relay devices and 10 ephemeral devices first.
    for (let i = 0; i < 10; i++) {
      tracked.admitRelay('https://relay.example', { id: `relay-client-${i}`, name: `Relay ${i}` })
      const claim = tracked.request(
        tracked.issue().token,
        `Temp ${i}`,
        'temp.trycloudflare.com',
        undefined,
        'public',
        true,
        true,
      )
      tracked.approve(claim.id)
      tracked.claim(claim.id, claim.key)
    }
    // All 32 durable slots must still be available without evicting any durable device.
    for (let i = 0; i < 32; i++) {
      const claim = tracked.request(tracked.issue().token, `Phone ${i}`, '192.168.1.2:43128', undefined, 'lan')
      tracked.approve(claim.id)
      const cred = tracked.claim(claim.id, claim.key).credential!
      online.add(cred.split('.')[0]!)
    }
    const durable = tracked.list().filter((d) => !d.ephemeral && !d.id.startsWith('relay-'))
    expect(durable).toHaveLength(32)
    // A 33rd durable device fails when all 32 durable devices are online.
    const overflow = tracked.request(tracked.issue().token, 'Phone 33', '192.168.1.2:43128', undefined, 'lan')
    expect(() => tracked.approve(overflow.id)).toThrow(/32/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('tolerates transient disk-write failures in touch() and records relay origin host in admitRelay()', () => {
  let now = 1_000_000
  const folder = mkdtempSync(join(tmpdir(), 'dsh-rc-touch-'))
  folders.push(folder)
  const file = join(folder, 'devices.json')
  const service = new PairingService({ file, now: () => now })

  // admitRelay records the relay origin host so origin-based pruning cleans up relay-* devices.
  const relayId = service.admitRelay(
    'node-scope-1',
    { id: 'client_device_0123456789', name: 'My Phone' },
    'https://relay.example.com',
  )
  expect(relayId).toMatch(/^relay-/)
  const listed = service.list()
  expect(listed.find((d) => d.id === relayId)?.host).toBe('relay.example.com')

  // Replace the devices file with a directory so save() fails inside touch() after 60s.
  now += 120_000
  rmSync(file, { force: true })
  mkdirSync(file)
  const authed = service.authenticateDevice(relayId!)
  expect(authed?.id).toBe(relayId)
  expect(authed?.lastSeenAt).toBe(1_000_000)

  // Restore writable path and verify pruning by origin removes the relay-* device.
  rmSync(file, { recursive: true, force: true })
  service.prune((d) => d.host === 'relay.example.com')
  expect(service.list()).toHaveLength(0)
})

it('fires onRevokeAll even with zero recorded devices and skips it when persistence fails', () => {
  const folder = mkdtempSync(join(tmpdir(), 'dsh-rc-revoke-all-'))
  folders.push(folder)
  const file = join(folder, 'devices.json')
  const onRevokeAll = vi.fn()
  const service = new PairingService({ file, onRevokeAll })

  // Even when devices is empty (e.g., newly paired relay device without prior HTTP traffic), revokeAll notifies.
  service.revokeAll()
  expect(onRevokeAll).toHaveBeenCalledTimes(1)

  // If persisting fails, onRevokeAll must NOT fire.
  rmSync(file, { force: true })
  mkdirSync(file)
  expect(() => service.revokeAll()).toThrow()
  expect(onRevokeAll).toHaveBeenCalledTimes(1)
})

function bootstrapKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  return { privateKey, spki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') }
}

describe('independent LAN and public credentials', () => {
  it('rejects malformed bootstrap keys, redeems a signed key once, and revokes both credentials', () => {
    const { service, file, now } = fixture(),
      key = bootstrapKey(),
      qr = service.issue()
    expect(() =>
      service.request(qr.token, 'Android', undefined, undefined, 'lan', false, false, undefined, 'x'.repeat(124)),
    ).toThrow()
    expect(() =>
      service.request(qr.token, 'Android', undefined, undefined, 'public', true, false, undefined, key.spki),
    ).toThrow()
    const claim = service.request(qr.token, 'Android', undefined, undefined, 'lan', false, false, undefined, key.spki)
    service.approve(claim.id)
    const lanCredential = service.claim(claim.id, claim.key).credential!,
      id = lanCredential.split('.')[0]!
    expect(service.authenticate(lanCredential)).toBeUndefined()
    expect(service.authenticateScoped(lanCredential)).toBeUndefined()
    expect(service.authenticateScoped(lanCredential, { allowLanScoped: true })).toMatchObject({
      device: { id },
      scope: 'lan',
    })
    const listed = service.list()
    expect(listed).toHaveLength(1)
    for (const field of ['hash', 'lanHash', 'publicBootstrapKey', 'relayClientId'])
      expect(listed[0]).not.toHaveProperty(field)
    const stored = JSON.parse(readFileSync(file, 'utf8')).devices[0]
    expect(stored.publicBootstrapKey).toBe(key.spki)
    expect(stored.hash).toMatch(/^[a-f0-9]{64}$/)
    expect(stored.lanHash).toMatch(/^[a-f0-9]{64}$/)
    expect(readFileSync(file, 'utf8')).not.toContain(lanCredential.split('.')[1])

    const message = `v1\nfingerprint\nhttps://dsh.example\n${id}\n${now()}\nnonce-1234`
    const signature = sign('sha256', Buffer.from(message), key.privateKey).toString('base64')
    expect(
      service.redeemPublicCredential(
        id,
        { timestamp: now(), nonce: 'bad', signature: Buffer.from('bad').toString('base64') },
        message,
      ),
    ).toBeUndefined()
    expect(
      service.redeemPublicCredential(id, { timestamp: now() - 6 * 60_000, nonce: 'expired', signature }, message),
    ).toBeUndefined()
    expect(
      service.redeemPublicCredential(id, { timestamp: now(), nonce: 'wrong', signature }, message + 'x'),
    ).toBeUndefined()
    const publicCredential = service.redeemPublicCredential(
      id,
      { timestamp: now(), nonce: 'nonce-1234', signature },
      message,
    )!
    expect(publicCredential.startsWith(`${id}.`)).toBe(true)
    expect(service.authenticate(publicCredential)?.id).toBe(id)
    expect(service.authenticateScoped(publicCredential, { allowLanScoped: true })?.scope).toBe('primary')
    // Redeemed key is consumed; no second public credential can be minted from it.
    expect(
      service.redeemPublicCredential(id, { timestamp: now(), nonce: 'nonce-5678', signature }, message),
    ).toBeUndefined()
    expect(JSON.parse(readFileSync(file, 'utf8')).devices[0].publicBootstrapKey).toBeUndefined()

    const reopened = new PairingService({ file, now })
    expect(reopened.authenticate(publicCredential)?.id).toBe(id)
    expect(reopened.authenticateScoped(lanCredential, { allowLanScoped: true })?.scope).toBe('lan')
    reopened.revoke(id)
    expect(reopened.wasRevoked(publicCredential)).toBe(true)
    expect(reopened.wasRevoked(lanCredential)).toBe(true)
    expect(reopened.authenticate(publicCredential)).toBeUndefined()
    expect(reopened.authenticateScoped(lanCredential, { allowLanScoped: true })).toBeUndefined()
  })

  it('issues an independent LAN credential for existing devices and stays compatible with old records', () => {
    const { file, now } = fixture(),
      secret = 'old-secret',
      oldCredential = 'old-device.' + secret
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        devices: [
          {
            id: 'old-device',
            name: '我的手机',
            createdAt: now(),
            lastSeenAt: now(),
            hash: createHash('sha256').update(secret).digest('hex'),
          },
        ],
      }),
    )
    const reopened = new PairingService({ file, now })
    expect(reopened.authenticate(oldCredential)?.name).toBe('我的手机')
    const lanCredential = reopened.issueLanCredential('old-device')!
    expect(lanCredential.startsWith('old-device.')).toBe(true)
    expect(reopened.authenticate(oldCredential)?.id).toBe('old-device')
    expect(reopened.authenticate(lanCredential)).toBeUndefined()
    expect(reopened.authenticateScoped(lanCredential, { allowLanScoped: true })?.scope).toBe('lan')
    const rotated = reopened.issueLanCredential('old-device')!
    expect(reopened.authenticateScoped(lanCredential, { allowLanScoped: true })).toBeUndefined()
    expect(reopened.authenticateScoped(rotated, { allowLanScoped: true })?.scope).toBe('lan')
    expect(new PairingService({ file, now }).authenticateScoped(rotated, { allowLanScoped: true })?.scope).toBe('lan')
    reopened.revoke('old-device')
    expect(reopened.wasRevoked(oldCredential)).toBe(true)
    expect(reopened.wasRevoked(rotated)).toBe(true)
  })
})
