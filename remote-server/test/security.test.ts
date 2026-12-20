import './fresh-dist.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import {
  api,
  hostRegistration,
  makeClaimProof,
  privateKeyForIdentity,
  rawRequest,
  registerHost,
  startNode,
} from './helpers.ts'

test('cross-origin writes are rejected and same-origin writes pass', async () => {
  const node = await startNode()
  try {
    const registration = hostRegistration()
    const foreign = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: registration,
      origin: 'https://evil.example',
    })
    assert.equal(foreign.status, 403)
    assert.equal(foreign.json.error.code, 'CROSS_ORIGIN_REJECTED')

    const sameOrigin = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration(),
      origin: node.baseUrl,
    })
    assert.equal(sameOrigin.status, 201)

    const readOnly = await api(node.baseUrl, 'GET', '/healthz', { origin: 'https://evil.example' })
    assert.equal(readOnly.status, 200, 'cross-origin reads are not blocked, they simply expose no CORS headers')
    assert.equal(readOnly.headers.get('access-control-allow-origin'), null)
  } finally {
    await node.stop()
  }
})

test('ALLOWED_ORIGINS extends the set of accepted write origins', async () => {
  const node = await startNode({ ALLOWED_ORIGINS: 'https://app.example, https://alt.example' })
  try {
    const allowed = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration(),
      origin: 'https://app.example',
    })
    assert.equal(allowed.status, 201)
    const denied = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration(),
      origin: 'https://other.example',
    })
    assert.equal(denied.status, 403)
  } finally {
    await node.stop()
  }
})

test('PUBLIC_ORIGIN pins the canonical origin and the device cookie origin', async () => {
  const publicOrigin = 'https://relay.example'
  const node = await startNode({ PUBLIC_ORIGIN: publicOrigin })
  try {
    const mismatch = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration(),
      origin: 'https://elsewhere.example',
    })
    assert.equal(mismatch.status, 403)

    const host = await registerHost(node, hostRegistration())
    const ticket = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })
    assert.equal(ticket.status, 201)
    const PairingService = (await import('../dist/remote-server/src/pairing.js')).PairingService
    const service = new PairingService(
      node.app.services.repos,
      node.app.config,
      node.app.services.sessions,
      node.app.services.pairingKey,
      Date.now,
    )
    service.attach({
      isHostOnline: () => true,
      sendToHost: () => true,
    })
    const hostRow = node.app.services.repos.findHostByDeviceId(host.registration.deviceId)
    const client = {
      deviceId: randomUUID(),
      name: '手机',
      platform: 'ios',
      identityKey: hostRegistration().identityKey as string,
    }
    const claim = service.claim({
      ticket: ticket.json.ticket,
      proof: makeClaimProof(
        ticket.json.ticket,
        client,
        privateKeyForIdentity(client.identityKey)!,
        node.app.services.pairingKey.publicKey,
      ),
      client,
    })
    service.clientConfirm(claim.requestId, claim.pairingToken, publicOrigin)
    service.hostDecision(hostRow, claim.requestId, true)
    const poll = service.poll(claim.requestId, claim.pairingToken, publicOrigin)
    assert.ok(poll.cookie)
    const session = node.app.services.sessions.resolve(poll.cookie.token, publicOrigin)
    assert.ok(session, 'the cookie is bound to the canonical public origin')
    assert.equal(session.session.bound_origin, publicOrigin)
    assert.equal(node.app.services.sessions.resolve(poll.cookie.token, 'https://other.example'), null)
  } finally {
    await node.stop()
  }
})

test('X-Forwarded-* is trusted only when TRUST_PROXY is enabled', async () => {
  const plain = await startNode()
  try {
    const forwarded = await rawRequest(plain.app.server.address().port, {
      method: 'POST',
      path: '/v1/hosts',
      headers: {
        'content-type': 'application/json',
        host: 'public.example',
        origin: 'https://public.example',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'public.example',
      },
      body: JSON.stringify(hostRegistration()),
    })
    assert.equal(forwarded.status, 403, 'forwarded headers must be ignored without TRUST_PROXY')
  } finally {
    await plain.stop()
  }

  const proxied = await startNode({ TRUST_PROXY: '1' })
  try {
    const forwarded = await rawRequest(proxied.app.server.address().port, {
      method: 'POST',
      path: '/v1/hosts',
      headers: {
        'content-type': 'application/json',
        host: '127.0.0.1',
        origin: 'https://public.example',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'public.example',
      },
      body: JSON.stringify(hostRegistration()),
    })
    assert.equal(forwarded.status, 201, 'the canonical origin must come from X-Forwarded-* when trusted')
  } finally {
    await proxied.stop()
  }
})

test('damaged cookies and hostile headers never produce 500s', async () => {
  const node = await startNode()
  try {
    const malformed = await api(node.baseUrl, 'GET', '/v1/hosts', {
      cookie: 'dsh_session=%E0%A4%A',
    })
    assert.equal(malformed.status, 401)
    assert.equal(malformed.json.error.code, 'AUTH_REQUIRED')

    const duplicate = await api(node.baseUrl, 'GET', '/v1/hosts', {
      cookie: 'dsh_session=abc; dsh_session=def',
    })
    assert.equal(duplicate.status, 401)

    const huge = await api(node.baseUrl, 'GET', '/v1/hosts', {
      cookie: `dsh_session=${'A'.repeat(9_000)}`,
    })
    assert.equal(huge.status, 401)

    const noBearer = await api(node.baseUrl, 'DELETE', '/v1/hosts/x/devices/y', {
      headers: { authorization: 'Basic abc' },
    })
    assert.equal(noBearer.status, 401)
    assert.equal(noBearer.json.error.code, 'AUTH_REQUIRED')

    const badToken = await api(node.baseUrl, 'POST', '/v1/pairings', {
      headers: { authorization: 'Bearer not-a-valid-token' },
    })
    assert.equal(badToken.status, 401)

    const wrongMethod = await api(node.baseUrl, 'DELETE', '/.well-known/dsh-remote')
    assert.equal(wrongMethod.status, 405)
    assert.equal(wrongMethod.json.error.code, 'METHOD_NOT_ALLOWED')

    const notFound = await api(node.baseUrl, 'GET', '/v1/definitely-not-here')
    assert.equal(notFound.status, 404)
    assert.equal(notFound.json.error.code, 'NOT_FOUND')

    const healthz = await api(node.baseUrl, 'GET', '/healthz')
    assert.equal(healthz.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(healthz.headers.get('referrer-policy'), 'no-referrer')
    assert.equal(healthz.headers.get('x-frame-options'), 'DENY')

    const landing = await api(node.baseUrl, 'GET', '/')
    assert.equal(landing.status, 200)
    assert.match(String(landing.headers.get('content-security-policy')), /default-src 'none'/u)
    assert.match(String(landing.headers.get('content-security-policy')), /script-src 'unsafe-inline'/u)
  } finally {
    await node.stop()
  }
})

test('default WEB_DIR resolves from the module location even when the process starts in another directory', async () => {
  const previous = process.cwd()
  const temp = await mkdtemp(join(tmpdir(), 'dsh-relay-cwd-'))
  let node: Awaited<ReturnType<typeof startNode>> | undefined
  try {
    process.chdir(temp)
    node = await startNode()
    assert.equal(node.app.config.webDir, resolve(import.meta.dirname, '..', 'web'))
    const page = await api(node.baseUrl, 'GET', '/pair')
    assert.equal(page.status, 200)
    assert.match(page.text, /--accent:/u)
    assert.doesNotMatch(page.text, /此服务器只提供配对与转发 API/u)
  } finally {
    process.chdir(previous)
    await node?.stop()
    await rm(temp, { recursive: true, force: true })
  }
})

test('RateLimiter enforces a hard entry cap and sweeps stale buckets by time', async () => {
  const { RateLimiter } = await import('../dist/remote-server/src/rate-limit.js')
  const limiter = new RateLimiter()
  const rule = { ratePerSecond: 0, burst: 1 }
  const now = 1_700_000_000_000
  for (let index = 0; index < 20_001; index += 1) limiter.take('bucket', 'key-' + index, rule, now)
  const buckets = (limiter as any).buckets as Map<string, unknown>
  assert.ok(buckets.size <= 20_000, 'bucket map must stay within the hard entry cap')
  assert.equal(buckets.has('bucket\0key-0'), false, 'the oldest bucket is evicted at the cap')
  assert.equal(buckets.has('bucket\0key-20000'), true)

  const timed = new RateLimiter()
  timed.take('bucket', 'old', rule, now)
  timed.take('bucket', 'fresh', rule, now + 10 * 60_000 + 1)
  const timedBuckets = (timed as any).buckets as Map<string, unknown>
  assert.equal(timedBuckets.has('bucket\0old'), false, 'stale entries are swept without waiting for the cap')
  assert.equal(timedBuckets.has('bucket\0fresh'), true)
})

test('clientIp uses the rightmost X-Forwarded-For entry and rejects invalid input', async () => {
  const node = await startNode({ TRUST_PROXY: '1' })
  try {
    const { clientIp } = await import('../dist/remote-server/src/security.js')
    const makeReq = (forwarded: string) => ({
      headers: { 'x-forwarded-for': forwarded },
      socket: { remoteAddress: '127.0.0.1' },
    })
    assert.equal(clientIp(makeReq('203.0.113.9, 198.51.100.7') as any, node.app.config), '198.51.100.7')
    assert.equal(clientIp(makeReq('203.0.113.9, not-an-ip') as any, node.app.config), '127.0.0.1')
  } finally {
    await node.stop()
  }
})

test('JSON body reading times out a stalled request and destroys the stream', async () => {
  const { PassThrough } = await import('node:stream')
  const { JSON_BODY_TIMEOUT_MS, readJsonBody } = await import('../dist/remote-server/src/http/util.js')
  assert.equal(JSON_BODY_TIMEOUT_MS, 15_000)
  const req = Object.assign(new PassThrough(), {
    headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
  })
  const started = Date.now()
  await assert.rejects(readJsonBody(req as any, 1024, 50), (error: any) => {
    assert.equal(error.status, 408)
    assert.equal(error.code, 'REQUEST_TIMEOUT')
    assert.equal(error.message, 'Request body timed out.')
    return true
  })
  assert.equal(req.destroyed, true, 'timed out requests must be destroyed to release the socket')
  assert.ok(Date.now() - started < 2_000, 'short timeout must reject promptly without hanging')
})
