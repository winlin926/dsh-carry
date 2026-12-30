import './fresh-dist.ts'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createHash, createHmac, createPublicKey, diffieHellman, generateKeyPairSync } from 'node:crypto'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { ApiError } from '#dist/remote-server/src/errors.js'
import {
  api,
  claimBodyFor,
  completePairing,
  hostIdentityFromKey,
  hostRegistration,
  keyPairIdentity,
  makeClaimProof,
  parseSetCookie,
  privateKeyForIdentity,
  randomDeviceId,
  randomIdentityKey,
  randomToken,
  registerHost,
  startNode,
  TestHost,
  verificationCodeFor,
} from './helpers.ts'

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

test('pairing needs the phone decision and the desktop decision before a cookie is issued', async () => {
  const node = await startNode()
  const host = await registerHost(node, hostRegistration())
  const hostClient = await TestHost.connect(node, host)
  try {
    const ticketResponse = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })
    assert.equal(ticketResponse.status, 201)
    const ticket = ticketResponse.json.ticket
    assert.match(ticket, /^[A-Za-z0-9_-]{43}$/u)
    assert.ok(ticketResponse.json.expiresAt > Date.now())
    assert.ok(ticketResponse.json.expiresAt - Date.now() <= 5 * 60_000 + 1_000, 'tickets live at most 5 minutes')
    assert.equal(ticketResponse.json.host.hostId, host.host.hostId)

    const client = {
      deviceId: randomDeviceId(),
      name: '测试手机',
      platform: 'ios',
      identityKey: randomIdentityKey(),
    }
    const claim = await api(node.baseUrl, 'POST', '/v1/pairings/claim', { body: claimBodyFor(node, ticket, client) })
    assert.equal(claim.status, 201)
    assert.match(claim.json.requestId, /^[0-9a-f-]{36}$/u)
    assert.match(claim.json.pairingToken, /^[A-Za-z0-9_-]{43}$/u)
    assert.equal(claim.json.host.name, host.registration.name)
    assert.equal(claim.json.host.hostId, host.host.hostId)
    assert.equal(claim.json.host.fingerprint, host.host.fingerprint)
    const expectedCode = verificationCodeFor(ticket, host.registration.identityKey, client.identityKey)
    assert.equal(claim.json.verificationCode, expectedCode)

    const pairRequest = await hostClient.nextOfType('pair.request')
    assert.equal(pairRequest.frame.requestId, claim.json.requestId)
    assert.equal(pairRequest.frame.verificationCode, expectedCode)
    assert.match(pairRequest.frame.verificationCode, /^\d{8}$/u)
    assert.equal(pairRequest.frame.clientDeviceId, client.deviceId)
    assert.equal(pairRequest.frame.clientIdentityKey, client.identityKey)

    const phoneDecision = await api(node.baseUrl, 'POST', `/v1/pairings/${claim.json.requestId}/confirm`, {
      headers: { 'x-pairing-token': claim.json.pairingToken },
    })
    assert.equal(phoneDecision.status, 200)
    assert.equal(phoneDecision.json.state, 'client_approved')
    assert.equal(phoneDecision.json.complete, false)
    assert.equal(phoneDecision.setCookies.length, 0, 'one decision must not issue a device cookie')

    const beforeDesktop = await api(node.baseUrl, 'GET', `/v1/pairings/${claim.json.requestId}`, {
      headers: { 'x-pairing-token': claim.json.pairingToken },
    })
    assert.equal(beforeDesktop.json.state, 'client_approved')
    assert.equal(beforeDesktop.setCookies.length, 0)

    hostClient.send({ t: 'pair.approve', requestId: claim.json.requestId })
    const completeFrame = await hostClient.nextOfType('pair.complete')
    assert.equal(completeFrame.frame.requestId, claim.json.requestId)
    assert.equal(completeFrame.frame.clientDeviceId, client.deviceId)
    assert.equal(completeFrame.frame.clientIdentityKey, client.identityKey)

    const done = await api(node.baseUrl, 'GET', `/v1/pairings/${claim.json.requestId}`, {
      headers: { 'x-pairing-token': claim.json.pairingToken },
    })
    assert.equal(done.status, 200)
    assert.equal(done.json.complete, true)
    assert.equal(done.json.state, 'complete')
    assert.equal(done.setCookies.length, 1)
    const cookie = parseSetCookie(done.setCookies[0]!)
    assert.equal(cookie.name, 'dsh_session')
    assert.match(cookie.value, /^[A-Za-z0-9_-]{43}$/u)
    assert.equal(cookie.path, '/')
    assert.equal(cookie.secure, true, 'device cookies must be Secure')
    assert.equal(cookie.httpOnly, true, 'device cookies must be HttpOnly')
    assert.equal(cookie.sameSite, 'Lax')
    assert.ok(cookie.maxAge !== null && cookie.maxAge >= 2_590_000 && cookie.maxAge <= 2_592_000)

    const replay = await api(node.baseUrl, 'GET', `/v1/pairings/${claim.json.requestId}`, {
      headers: { 'x-pairing-token': claim.json.pairingToken },
    })
    assert.equal(replay.setCookies.length, 0, 'the device cookie is issued exactly once')

    const list = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: done.setCookies[0]!.split(';')[0] })
    assert.equal(list.status, 200)
    assert.equal(list.json.hosts.length, 1)
    assert.equal(list.json.hosts[0].hostId, host.host.hostId)
    assert.equal(list.json.hosts[0].status, 'active')

    const sessionRow: any = node.app.db
      .prepare('SELECT * FROM device_sessions WHERE device_id = ?')
      .get(client.deviceId)
    assert.equal(sessionRow.credential_hash, sha256Hex(cookie.value), 'only the session token hash is stored')
    assert.notEqual(sessionRow.credential_hash, cookie.value)
    assert.equal(sessionRow.bound_origin, node.baseUrl)
    assert.equal(sessionRow.bound_host_id, host.host.hostId)

    const relationship: any = node.app.db
      .prepare('SELECT * FROM relationships WHERE client_device_id = ?')
      .get(client.deviceId)
    assert.equal(relationship.host_id, host.host.hostId)
    assert.equal(relationship.client_identity_key, client.identityKey)
    assert.equal(relationship.revoked_at, null)
  } finally {
    hostClient.close()
    await node.stop()
  }
})

test('desktop approval first still waits for the phone decision', async () => {
  const node = await startNode()
  const host = await registerHost(node, hostRegistration())
  const hostClient = await TestHost.connect(node, host)
  try {
    const ticketResponse = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })
    const client = { deviceId: randomDeviceId(), name: '手机', platform: 'android', identityKey: randomIdentityKey() }
    const claim = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: claimBodyFor(node, ticketResponse.json.ticket, client),
    })
    await hostClient.nextOfType('pair.request')

    hostClient.send({ t: 'pair.approve', requestId: claim.json.requestId })
    const waiting = await api(node.baseUrl, 'GET', `/v1/pairings/${claim.json.requestId}`, {
      headers: { 'x-pairing-token': claim.json.pairingToken },
    })
    assert.equal(waiting.json.state, 'host_approved')
    assert.equal(waiting.json.complete, false)
    assert.equal(waiting.setCookies.length, 0)

    const confirmed = await api(node.baseUrl, 'POST', `/v1/pairings/${claim.json.requestId}/confirm`, {
      headers: { 'x-pairing-token': claim.json.pairingToken },
    })
    assert.equal(confirmed.status, 200)
    assert.equal(confirmed.json.complete, true)
    assert.equal(confirmed.setCookies.length, 1)
    assert.equal(parseSetCookie(confirmed.setCookies[0]!).name, 'dsh_session')
    const completeFrame = await hostClient.nextOfType('pair.complete')
    assert.equal(completeFrame.frame.requestId, claim.json.requestId)
    assert.equal(completeFrame.frame.clientDeviceId, client.deviceId)
    assert.equal(completeFrame.frame.clientIdentityKey, client.identityKey)
  } finally {
    hostClient.close()
    await node.stop()
  }
})

test('pairing tickets are single use and pairing tokens are enforced', async () => {
  const node = await startNode()
  const host = await registerHost(node, hostRegistration())
  const hostClient = await TestHost.connect(node, host)
  try {
    const ticketResponse = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })
    const client = { deviceId: randomDeviceId(), name: '手机', platform: 'ios', identityKey: randomIdentityKey() }
    const claimBody = claimBodyFor(node, ticketResponse.json.ticket, client)
    const claim = await api(node.baseUrl, 'POST', '/v1/pairings/claim', { body: claimBody })
    assert.equal(claim.status, 201)
    await hostClient.nextOfType('pair.request')

    const replayClaim = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: claimBody,
    })
    assert.equal(replayClaim.status, 409)
    assert.equal(replayClaim.json.error.code, 'TICKET_USED')

    const wrongToken = await api(node.baseUrl, 'GET', `/v1/pairings/${claim.json.requestId}`, {
      headers: { 'x-pairing-token': randomToken() },
    })
    assert.equal(wrongToken.status, 401)
    assert.equal(wrongToken.json.error.code, 'PAIRING_TOKEN_INVALID')

    const missingToken = await api(node.baseUrl, 'POST', `/v1/pairings/${claim.json.requestId}/confirm`)
    assert.equal(missingToken.status, 401)
    assert.equal(missingToken.json.error.code, 'PAIRING_TOKEN_REQUIRED')

    const unknownRequest = await api(node.baseUrl, 'GET', '/v1/pairings/00000000-0000-4000-8000-000000000000', {
      headers: { 'x-pairing-token': claim.json.pairingToken },
    })
    assert.equal(unknownRequest.status, 404)
    assert.equal(unknownRequest.json.error.code, 'PAIRING_NOT_FOUND')
  } finally {
    hostClient.close()
    await node.stop()
  }
})

test('expired tickets and expired pairing requests are rejected', async () => {
  const node = await startNode()
  const host = await registerHost(node, hostRegistration())
  try {
    const PairingService = (await import('#dist/remote-server/src/pairing.js')).PairingService
    let now = Date.now()
    const service = new PairingService(
      node.app.services.repos,
      node.app.config,
      node.app.services.sessions,
      node.app.services.pairingKey,
      () => now,
    )
    service.attach({
      isHostOnline: () => true,
      sendToHost: () => true,
    })
    const hostRow = node.app.services.repos.findHostByDeviceId(host.registration.deviceId)
    const client = { deviceId: randomDeviceId(), name: '手机', platform: 'ios', identityKey: randomIdentityKey() }
    const clientPrivateKey = privateKeyForIdentity(client.identityKey)!
    const proofFor = (ticket: string): string =>
      makeClaimProof(ticket, client, clientPrivateKey, node.app.services.pairingKey.publicKey)

    const expiredTicket = service.createTicket(hostRow, {})
    now += 6 * 60_000
    assert.throws(
      () => service.claim({ ticket: expiredTicket.ticket, proof: proofFor(expiredTicket.ticket), client }),
      (error: unknown) => error instanceof ApiError && error.status === 410 && error.code === 'TICKET_EXPIRED',
    )

    const freshTicket = service.createTicket(hostRow, {})
    const claim = service.claim({ ticket: freshTicket.ticket, proof: proofFor(freshTicket.ticket), client })
    now += 6 * 60_000
    for (const check of [
      () => service.poll(claim.requestId, claim.pairingToken, node.baseUrl),
      () => service.clientConfirm(claim.requestId, claim.pairingToken, node.baseUrl),
      () => service.clientReject(claim.requestId, claim.pairingToken),
    ]) {
      assert.throws(
        check,
        (error: unknown) => error instanceof ApiError && error.status === 410 && error.code === 'PAIRING_EXPIRED',
      )
    }
  } finally {
    await node.stop()
  }
})

test('ticket expiry is clamped to five minutes even when the Host asks for longer', async () => {
  const node = await startNode()
  const host = await registerHost(node, hostRegistration())
  try {
    const before = Date.now()
    const ticket = await api(node.baseUrl, 'POST', '/v1/pairings', {
      token: host.credential,
      body: { expiresAt: before + 60 * 60_000 },
    })
    assert.equal(ticket.status, 201)
    assert.ok(ticket.json.expiresAt <= before + 5 * 60_000 + 1_000)
    assert.ok(ticket.json.expiresAt >= before + 4 * 60_000)

    const invalid = await api(node.baseUrl, 'POST', '/v1/pairings', {
      token: host.credential,
      body: { ticket: 'short' },
    })
    assert.equal(invalid.status, 400)
    assert.equal(invalid.json.error.code, 'INVALID_REQUEST')

    const past = await api(node.baseUrl, 'POST', '/v1/pairings', {
      token: host.credential,
      body: { expiresAt: before - 1_000 },
    })
    assert.equal(past.status, 400)
    assert.equal(past.json.error.code, 'INVALID_TICKET')

    const unauthenticated = await api(node.baseUrl, 'POST', '/v1/pairings')
    assert.equal(unauthenticated.status, 401)
  } finally {
    await node.stop()
  }
})

test('a ticket cannot be claimed while the Host is offline', async () => {
  const node = await startNode()
  const host = await registerHost(node, hostRegistration())
  try {
    const ticket = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })
    assert.equal(ticket.status, 201)
    const client = { deviceId: randomDeviceId(), name: '手机', platform: 'ios', identityKey: randomIdentityKey() }
    const claim = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: claimBodyFor(node, ticket.json.ticket, client),
    })
    assert.equal(claim.status, 409)
    assert.equal(claim.json.error.code, 'HOST_OFFLINE')
  } finally {
    await node.stop()
  }
})

test('rejections issue no cookie and are visible to both sides', async () => {
  const node = await startNode()
  const host = await registerHost(node, hostRegistration())
  const hostClient = await TestHost.connect(node, host)
  try {
    const ticketA = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })
    const clientA = { deviceId: randomDeviceId(), name: '手机A', platform: 'ios', identityKey: randomIdentityKey() }
    const claimA = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: claimBodyFor(node, ticketA.json.ticket, clientA),
    })
    await hostClient.nextOfType('pair.request')
    hostClient.send({ t: 'pair.reject', requestId: claimA.json.requestId })
    await hostClient.nextOfType('pair.reject')
    const rejected = await api(node.baseUrl, 'GET', `/v1/pairings/${claimA.json.requestId}`, {
      headers: { 'x-pairing-token': claimA.json.pairingToken },
    })
    assert.equal(rejected.json.state, 'rejected')
    assert.equal(rejected.setCookies.length, 0)
    const lateConfirm = await api(node.baseUrl, 'POST', `/v1/pairings/${claimA.json.requestId}/confirm`, {
      headers: { 'x-pairing-token': claimA.json.pairingToken },
    })
    assert.equal(lateConfirm.status, 410)
    assert.equal(lateConfirm.json.error.code, 'PAIRING_REJECTED')

    const ticketB = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })
    const clientB = { deviceId: randomDeviceId(), name: '手机B', platform: 'ios', identityKey: randomIdentityKey() }
    const claimB = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: claimBodyFor(node, ticketB.json.ticket, clientB),
    })
    await hostClient.nextOfType('pair.request')
    const phoneReject = await api(node.baseUrl, 'POST', `/v1/pairings/${claimB.json.requestId}/reject`, {
      headers: { 'x-pairing-token': claimB.json.pairingToken },
    })
    assert.equal(phoneReject.status, 200)
    assert.equal(phoneReject.json.state, 'rejected')
    hostClient.send({ t: 'pair.approve', requestId: claimB.json.requestId })
    const stillRejected = await api(node.baseUrl, 'GET', `/v1/pairings/${claimB.json.requestId}`, {
      headers: { 'x-pairing-token': claimB.json.pairingToken },
    })
    assert.equal(stillRejected.json.state, 'rejected')
    assert.equal(stillRejected.setCookies.length, 0)
  } finally {
    hostClient.close()
    await node.stop()
  }
})

test('phone rejection notifies the Host once and skips complete or already rejected requests', async () => {
  const node = await startNode()
  const host = await registerHost(node, hostRegistration())
  const hostClient = await TestHost.connect(node, host)
  try {
    const claimAs = async (name: string) => {
      const ticket = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })
      const client = { deviceId: randomDeviceId(), name, platform: 'ios', identityKey: randomIdentityKey() }
      const claim = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
        body: claimBodyFor(node, ticket.json.ticket, client),
      })
      assert.equal(claim.status, 201)
      const pairRequest = await hostClient.nextOfType('pair.request')
      assert.equal(pairRequest.frame.requestId, claim.json.requestId)
      return claim.json
    }
    const reject = (claim: any) =>
      api(node.baseUrl, 'POST', `/v1/pairings/${claim.requestId}/reject`, {
        headers: { 'x-pairing-token': claim.pairingToken },
      })

    const first = await claimAs('手机A')
    const phoneReject = await reject(first)
    assert.equal(phoneReject.status, 200)
    assert.equal(phoneReject.json.state, 'rejected')
    const rejectFrame = await hostClient.nextOfType('pair.reject')
    assert.equal(rejectFrame.frame.requestId, first.requestId)

    // A second rejection of the same request must not send another Host frame.
    const repeated = await reject(first)
    assert.equal(repeated.status, 200)
    assert.equal(repeated.json.state, 'rejected')
    await assert.rejects(hostClient.nextOfType('pair.reject', 250), /timed out/u)

    // A completed pairing has no pending prompt left to close.
    const second = await claimAs('手机B')
    const confirm = await api(node.baseUrl, 'POST', `/v1/pairings/${second.requestId}/confirm`, {
      headers: { 'x-pairing-token': second.pairingToken },
    })
    assert.equal(confirm.status, 200)
    hostClient.send({ t: 'pair.approve', requestId: second.requestId })
    await hostClient.nextOfType('pair.complete')
    const lateReject = await reject(second)
    assert.equal(lateReject.status, 200)
    assert.equal(lateReject.json.state, 'complete')
    await assert.rejects(hostClient.nextOfType('pair.reject', 250), /timed out/u)
  } finally {
    hostClient.close()
    await node.stop()
  }
})

test('claim accepts 43-64 character device names and rejects blank or overlong names', async () => {
  const node = await startNode()
  const host = await registerHost(node, hostRegistration())
  const hostClient = await TestHost.connect(node, host)
  try {
    const claimName = async (name: string) => {
      const ticket = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })
      const client = { deviceId: randomDeviceId(), name, platform: 'web', identityKey: randomIdentityKey() }
      const claim = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
        body: claimBodyFor(node, ticket.json.ticket, client),
      })
      if (claim.status === 201) await hostClient.nextOfType('pair.request')
      return claim
    }

    for (const name of ['中'.repeat(43), '中'.repeat(64), '😀'.repeat(64)]) {
      const accepted = await claimName(name)
      assert.equal(accepted.status, 201, `expected ${[...name].length}-character name to be accepted`)
      assert.equal(accepted.json.host.hostId, host.host.hostId)
    }

    for (const name of ['中'.repeat(65), '   ']) {
      const refused = await claimName(name)
      assert.equal(refused.status, 400)
      assert.equal(refused.json.error.code, 'INVALID_REQUEST')
    }
  } finally {
    hostClient.close()
    await node.stop()
  }
})

test('replays unexpired pending pairing requests after the Host tunnel reconnects', async () => {
  const node = await startNode()
  const host = await registerHost(node, hostRegistration())
  const clients: TestHost[] = []
  try {
    const first = await TestHost.connect(node, host)
    clients.push(first)
    const ticket = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })
    assert.equal(ticket.status, 201)
    const client = {
      deviceId: randomDeviceId(),
      name: '重连手机',
      platform: 'ios',
      identityKey: randomIdentityKey(),
    }
    const claim = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: claimBodyFor(node, ticket.json.ticket, client),
    })
    assert.equal(claim.status, 201)
    const original = await first.nextOfType('pair.request')
    assert.equal(original.frame.requestId, claim.json.requestId)
    first.close()
    await first.waitOffline()

    const second = await TestHost.connect(node, host)
    clients.push(second)
    const replay = await second.nextOfType('pair.request')
    assert.equal(replay.frame.requestId, claim.json.requestId)
    assert.equal(replay.frame.clientDeviceId, client.deviceId)
    assert.equal(replay.frame.clientName, client.name)
    assert.equal(replay.frame.expiresAt, claim.json.expiresAt)

    // The phone has confirmed but the desktop still has not decided: the request still needs the Host.
    const confirmed = await api(node.baseUrl, 'POST', `/v1/pairings/${claim.json.requestId}/confirm`, {
      headers: { 'x-pairing-token': claim.json.pairingToken },
    })
    assert.equal(confirmed.status, 200)
    assert.equal(confirmed.json.state, 'client_approved')
    second.close()
    await second.waitOffline()
    const third = await TestHost.connect(node, host)
    clients.push(third)
    assert.equal((await third.nextOfType('pair.request')).frame.requestId, claim.json.requestId)

    // Expired requests are not replayed.
    node.app.db
      .prepare('UPDATE pairing_requests SET expires_at = ? WHERE request_id = ?')
      .run(Date.now() - 1_000, claim.json.requestId)
    third.close()
    await third.waitOffline()
    const afterExpiry = await TestHost.connect(node, host)
    clients.push(afterExpiry)
    await assert.rejects(afterExpiry.nextOfType('pair.request', 250), /timed out/u)
  } finally {
    for (const client of clients) client.close()
    await node.stop()
  }
})

test('reusing a paired device id with another identity key fails closed', async () => {
  const node = await startNode()
  const paired = await completePairing(node)
  try {
    const ticket = await api(node.baseUrl, 'POST', '/v1/pairings', { token: paired.host.credential })
    const impostor = {
      deviceId: paired.client.deviceId,
      name: '另一台手机',
      platform: 'android',
      identityKey: randomIdentityKey(),
    }
    const claim = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: claimBodyFor(node, ticket.json.ticket, impostor),
    })
    assert.equal(claim.status, 409)
    assert.equal(claim.json.error.code, 'DEVICE_IDENTITY_MISMATCH')
    assert.equal(claim.setCookies.length, 0)
  } finally {
    paired.hostClient.close()
    await node.stop()
  }
})

async function fetchPairingPage(): Promise<string> {
  const node = await startNode({ WEB_DIR: fileURLToPath(new URL('../web', import.meta.url)) })
  try {
    const page = await api(node.baseUrl, 'GET', '/pair')
    assert.equal(page.status, 200)
    return page.text
  } finally {
    await node.stop()
  }
}

test('the pairing page never renders the eight-digit comparison code', async () => {
  const html = await fetchPairingPage()
  assert.match(html, /<style>[\s\S]*?\.fingerprint\s*\{/u)
  // The transport field is v1 compatibility only; the phone page must not show it.
  assert.doesNotMatch(html, /verificationCode/u)
  assert.doesNotMatch(html, /id="code"/u)
  assert.doesNotMatch(html, /8 位验证码/u)
  assert.doesNotMatch(html, /\b\d{8}\b/u, 'no eight-digit numeric run may appear in the page')

  // The trust anchor is computed locally from the QR key parameter.
  assert.match(html, /确认指纹一致/u)
  assert.match(html, /核对安全指纹/u)
  assert.match(html, /hostIdentityKey/u)
  assert.match(html, /crypto\.subtle\.digest\('SHA-256'/u)
  assert.match(html, /fromB64url/u)
})

test('the relay page retries the config read and follows server pairing status even with a skewed clock', async () => {
  const html = await fetchPairingPage()
  const script = /<script>([\s\S]*?)<\/script>/u.exec(html)?.[1]
  assert.ok(script)
  const key = randomIdentityKey()
  const host = { ...hostIdentityFromKey(key), name: 'Test computer' }
  const ticket = randomToken()
  const relay = generateKeyPairSync('x25519')
  const relayPublicKey = relay.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
  const claimPath = '/v1/pairings/claim'
  const statusPath = '/v1/pairings/test-request'
  const confirmPath = `${statusPath}/confirm`

  for (const outcome of ['claim-lost', 'complete', 'expired', 'rejected'] as const) {
    const now = 1_000_000
    const expiresAt = now + 5_000
    let timerId = 0
    const timers = new Set<number>()
    const elements = new Map<
      string,
      { textContent: string; disabled: boolean; hidden: boolean; onclick?: () => void }
    >()
    const get = (id: string) => {
      if (!elements.has(id)) elements.set(id, { textContent: '', disabled: false, hidden: false })
      return elements.get(id)!
    }
    const document = Object.assign(new EventTarget(), {
      documentElement: { lang: '' },
      hidden: false,
      getElementById: get,
      querySelectorAll: () => [],
    })
    const window = new EventTarget()
    const location = {
      hash: `#v=1&ticket=${ticket}&key=${key}`,
      pathname: '/pair',
      search: '',
      replace: (path: string) => {
        opened = path
      },
    }
    const calls: string[] = []
    const storage = new Map<string, string>()
    let opened = ''
    await runInNewContext(script, {
      document,
      window,
      location,
      URLSearchParams,
      AbortController,
      crypto,
      atob,
      btoa,
      TextEncoder,
      navigator: { language: 'en-US' },
      history: {
        replaceState: () => {
          location.hash = ''
        },
      },
      localStorage: {
        getItem: (storageKey: string) => storage.get(storageKey) ?? null,
        setItem: (storageKey: string, value: string) => {
          storage.set(storageKey, value)
        },
      },
      Date: class extends Date {
        static now() {
          return now + (outcome === 'expired' ? -120_000 : 120_000)
        }
      },
      setTimeout: () => {
        timers.add(++timerId)
        return timerId
      },
      clearTimeout: (id: number) => timers.delete(id),
      fetch: async (path: string, options: RequestInit) => {
        calls.push(path)
        if (path === '/v1/config') {
          if (calls.length === 1) throw new TypeError('network interrupted')
          return Response.json({ name: 'Test relay', kind: 'service', pairingKey: relayPublicKey })
        }
        if (path === claimPath) {
          assert.equal(location.hash, '')
          const body = JSON.parse(String(options.body))
          assert.equal(body.ticket, ticket)
          const stored = JSON.parse(storage.get('dsh-pairing-identity') ?? 'null')
          assert.ok(stored && typeof stored.privateKey === 'string')
          assert.equal(body.client.deviceId, stored.deviceId)
          assert.equal(body.client.identityKey, stored.identityKey)
          const clientPublic = createPublicKey({
            key: Buffer.from(stored.identityKey, 'base64url'),
            format: 'der',
            type: 'spki',
          })
          const shared = diffieHellman({ privateKey: relay.privateKey, publicKey: clientPublic })
          const transcript = Buffer.from(
            `DSH-RELAY-PAIR-PROOF\0v=1\0${ticket}\0${stored.deviceId}\0${stored.identityKey}`,
            'utf8',
          )
          const expected = createHmac('sha256', shared).update(transcript).digest().toString('base64url')
          assert.equal(body.proof, expected)
          if (outcome === 'claim-lost') throw new TypeError('claim response lost')
          return Response.json({ requestId: 'test-request', pairingToken: randomToken(), host, expiresAt })
        }
        if (path === confirmPath) throw new TypeError('network interrupted')
        if (path === statusPath) {
          if (outcome === 'expired') return Response.json({ error: { code: 'PAIRING_EXPIRED' } }, { status: 410 })
          return Response.json({ requestId: 'test-request', state: outcome, complete: outcome === 'complete' })
        }
        if (path === '/v1/hosts') return Response.json({ hosts: [host] })
        throw new Error(`Unexpected request ${path}`)
      },
    })
    const flush = () => new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(location.hash, `#v=1&ticket=${ticket}&key=${key}`)
    assert.deepEqual(calls, ['/v1/config'])
    assert.equal(get('retry').hidden, false)
    await get('retry').onclick?.()
    assert.equal(location.hash, '')
    assert.deepEqual(calls, ['/v1/config', '/v1/config', claimPath])
    assert.equal(get('retry').hidden, true)
    if (outcome === 'claim-lost') {
      assert.match(get('status').textContent, /No Pairing Result/u)
      assert.equal(get('retry').onclick, null)
      window.dispatchEvent(new Event('online'))
      document.dispatchEvent(new Event('visibilitychange'))
      await flush()
      assert.deepEqual(calls, ['/v1/config', '/v1/config', claimPath])
      continue
    }
    assert.equal(document.documentElement.lang, 'en')
    assert.equal(get('confirm-name').textContent, 'Test computer')
    assert.equal(get('node-name').textContent, 'Test relay')
    assert.equal(get('trust').hidden, false)
    assert.equal(get('host-fp').textContent.replace(/[-\n]/g, '').toLowerCase(), host.fingerprint)
    assert.equal(get('approve').disabled, false)
    assert.equal(timers.size, 1)

    get('language').onclick?.()
    assert.equal(document.documentElement.lang, 'zh-CN')
    get('approve').onclick?.()
    await flush()
    assert.equal(get('retry').hidden, false)
    assert.match(get('status').textContent, /暂时无法获取结果/u)

    document.hidden = true
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('online'))
    assert.deepEqual(calls, ['/v1/config', '/v1/config', claimPath, confirmPath])
    assert.equal(timers.size, 0)

    document.hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    await flush()
    assert.deepEqual(calls, [
      '/v1/config',
      '/v1/config',
      claimPath,
      confirmPath,
      statusPath,
      ...(outcome === 'complete' ? ['/v1/hosts'] : []),
    ])
    assert.equal(opened, outcome === 'complete' ? '/' : '')
    assert.equal(get('approve').disabled, true)
    assert.equal(get('retry').hidden, true)
    assert.equal(get('trust').hidden, true)
    assert.equal(get('confirm').hidden, true)
    assert.equal(get('actions').hidden, true)
    if (outcome === 'expired') assert.match(get('status').textContent, /已失效/u)
    if (outcome === 'rejected') assert.match(get('status').textContent, /已被拒绝/u)
    assert.equal(timers.size, 0)
  }
})

test('pairing.js ulid() encodes the timestamp across all 10 Crockford characters', () => {
  const source = readFileSync(new URL('../web/pairing.js', import.meta.url), 'utf8')
  const match = source.match(/function ulid\(\) \{[\s\S]*?\n\}/)
  assert.ok(match, 'ulid() function must exist in pairing.js')
  const makeUlid = new Function('CROCKFORD', 'Date', 'crypto', `${match[0]}; return ulid()`) as (
    alphabet: string,
    dateCtor: { now: () => number },
    cryptoObj: { getRandomValues: (arr: Uint8Array) => Uint8Array },
  ) => string
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  const zeroRand = { getRandomValues: (arr: Uint8Array) => arr.fill(0) }
  const first = makeUlid(alphabet, { now: () => 1_700_000_000_000 }, zeroRand)
  const second = makeUlid(alphabet, { now: () => 1_700_000_000_001 }, zeroRand)
  assert.match(first, /^[0-9A-HJKMNP-TV-Z]{26}$/)
  assert.notEqual(new Set(first.slice(0, 10)).size, 1, 'timestamp prefix must not repeat one character')
  assert.ok(second.slice(0, 10) > first.slice(0, 10), 'ULID timestamp prefix must be monotonically increasing')
})

test('pairing accepts browser X25519 SPKI client keys and renews expiring sessions with SameSite=Lax', async () => {
  const node = await startNode()
  try {
    const x25519Key = keyPairIdentity('x25519')
    const paired = await completePairing(node, {
      clientOverrides: { ...x25519Key },
    })
    assert.equal(paired.cookieParts.sameSite, 'Lax')

    // Backdate expires_at so remaining lifetime is 10 days (< 20-day renewal threshold).
    const tenDaysFromNow = Date.now() + 10 * 86_400_000
    node.app.db
      .prepare('UPDATE device_sessions SET expires_at = ? WHERE device_id = ?')
      .run(tenDaysFromNow, paired.client.deviceId)

    const refreshed = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: paired.cookie })
    assert.equal(refreshed.status, 200)
    assert.equal(refreshed.setCookies.length, 1, 'expiring session must emit a renewed Set-Cookie')
    const renewedCookie = parseSetCookie(refreshed.setCookies[0]!)
    assert.equal(renewedCookie.name, 'dsh_session')
    assert.equal(renewedCookie.value, paired.sessionToken)
    assert.equal(renewedCookie.sameSite, 'Lax')
    assert.equal(renewedCookie.httpOnly, true)
    assert.equal(renewedCookie.secure, true)
    assert.ok(renewedCookie.maxAge !== null && renewedCookie.maxAge >= 2_590_000)

    const updatedRow: any = node.app.db
      .prepare('SELECT expires_at FROM device_sessions WHERE device_id = ?')
      .get(paired.client.deviceId)
    assert.ok(updatedRow.expires_at > tenDaysFromNow + 15 * 86_400_000)

    // Expired sessions are removed by sweepPairing().
    node.app.db
      .prepare('UPDATE device_sessions SET expires_at = ? WHERE device_id = ?')
      .run(Date.now() - 1_000, paired.client.deviceId)
    const swept = node.app.services.pairing.sweep()
    assert.ok(swept >= 1, 'sweepPairing must purge expired device_sessions')
    const remaining = node.app.db
      .prepare('SELECT COUNT(*) AS count FROM device_sessions WHERE device_id = ?')
      .get(paired.client.deviceId) as { count: number }
    assert.equal(remaining.count, 0)
  } finally {
    await node.stop()
  }
})

test('pairing.js auto-detects readable device name from userAgent and syncs dsh-rc-language', async () => {
  const html = await fetchPairingPage()
  const script = /<script>([\s\S]*?)<\/script>/u.exec(html)?.[1]
  assert.ok(script)
  const storage = new Map<string, string>()
  const elements = new Map<string, any>()
  const get = (id: string) => {
    if (!elements.has(id)) {
      elements.set(id, {
        textContent: '',
        value: '',
        disabled: false,
        hidden: false,
        addEventListener: () => {},
      })
    }
    return elements.get(id)
  }
  const document = Object.assign(new EventTarget(), {
    documentElement: { lang: '' },
    hidden: false,
    getElementById: get,
    querySelectorAll: () => [],
  })
  await runInNewContext(script, {
    document,
    window: new EventTarget(),
    location: { hash: '', pathname: '/pair', search: '', replace: () => {} },
    URLSearchParams,
    AbortController,
    crypto,
    atob,
    btoa,
    navigator: {
      language: 'zh-CN',
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    },
    history: { replaceState: () => {} },
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
    fetch: async () =>
      Response.json({
        name: 'Test relay',
        kind: 'service',
        pairingKey: generateKeyPairSync('x25519')
          .publicKey.export({ format: 'der', type: 'spki' })
          .toString('base64url'),
      }),
  })
  assert.equal(get('device-name').value, 'iPhone · Safari')
  get('device-name').value = 'My phone'
  get('device-name').oninput()
  get('language').onclick?.()
  assert.equal(storage.get('dsh-pairing-device-name'), 'My phone')
  assert.equal(get('device-name').value, 'My phone')
  assert.equal(storage.get('dsh-rc-language'), 'en')
  assert.equal(document.documentElement.lang, 'en')
})

test('pairing.js defaultDeviceName prefers the native bridge and DshCarry UA without a Firefox suffix', async () => {
  const html = await fetchPairingPage()
  const script = /<script>([\s\S]*?)<\/script>/u.exec(html)?.[1]
  assert.ok(script)
  const run = (options: { userAgent?: string; native?: unknown }) => {
    const storage = new Map<string, string>()
    const elements = new Map<string, any>()
    const get = (id: string) => {
      if (!elements.has(id)) {
        elements.set(id, {
          textContent: '',
          value: '',
          disabled: false,
          hidden: false,
          addEventListener: () => {},
        })
      }
      return elements.get(id)
    }
    const document = Object.assign(new EventTarget(), {
      documentElement: { lang: '' },
      hidden: false,
      getElementById: get,
      querySelectorAll: () => [],
    })
    const sandbox: any = {
      document,
      window: Object.assign(new EventTarget(), options.native === undefined ? {} : { dshCarryNative: options.native }),
      location: { hash: '', pathname: '/pair', search: '', replace: () => {} },
      URLSearchParams,
      AbortController,
      crypto,
      atob,
      btoa,
      navigator: { language: 'zh-CN', userAgent: options.userAgent ?? '' },
      history: { replaceState: () => {} },
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
      setTimeout: () => 1,
      clearTimeout: () => {},
      fetch: async () =>
        Response.json({
          name: 'Test relay',
          kind: 'service',
          pairingKey: generateKeyPairSync('x25519')
            .publicKey.export({ format: 'der', type: 'spki' })
            .toString('base64url'),
        }),
    }
    runInNewContext(`${script}\n;globalThis.__pairingTest = { defaultDeviceName }`, sandbox)
    return { name: sandbox.__pairingTest.defaultDeviceName(), input: get('device-name').value }
  }
  const firefoxAppUa = 'Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0 DshCarry/1.2.3'
  const bridge = run({ userAgent: firefoxAppUa, native: { getDeviceName: () => 'vivo X100 Pro' } })
  assert.equal(bridge.name, 'vivo X100 Pro')
  assert.equal(bridge.input, 'vivo X100 Pro')
  assert.equal(run({ userAgent: firefoxAppUa }).name, 'Android App')
  assert.equal(run({ userAgent: firefoxAppUa, native: { getDeviceName: () => 'K' } }).name, 'Android App')
  assert.equal(run({ userAgent: firefoxAppUa, native: { getDeviceName: () => '' } }).name, 'Android App')
  assert.equal(
    run({
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; 23127PN0CC Build/UKQ1.230804.001) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36 DshCarry/1.0',
    }).name,
    '23127PN0CC',
  )
  assert.equal(
    run({ userAgent: 'Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0' }).name,
    'Android · Firefox',
  )
  assert.equal(
    run({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    }).name,
    'iPhone · Safari',
  )
})

test('claim requires a valid possession proof and never consumes the ticket on failure', async () => {
  const node = await startNode()
  const host = await registerHost(node, hostRegistration())
  const hostClient = await TestHost.connect(node, host)
  try {
    const ticketResponse = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })
    const ticket = ticketResponse.json.ticket
    const client = { deviceId: randomDeviceId(), name: '手机', platform: 'ios', identityKey: randomIdentityKey() }

    const missing = await api(node.baseUrl, 'POST', '/v1/pairings/claim', { body: { ticket, client } })
    assert.equal(missing.status, 400)
    assert.equal(missing.json.error.code, 'INVALID_REQUEST')

    const forged = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: { ticket, proof: randomToken(), client },
    })
    assert.equal(forged.status, 401)
    assert.equal(forged.json.error.code, 'PAIRING_PROOF_INVALID')

    const attacker = keyPairIdentity('ed25519')
    const victim = { ...client }
    const stolen = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: {
        ticket,
        proof: makeClaimProof(ticket, victim, attacker.privateKey, node.app.services.pairingKey.publicKey),
        client: victim,
      },
    })
    assert.equal(stolen.status, 401)
    assert.equal(stolen.json.error.code, 'PAIRING_PROOF_INVALID')
    assert.equal(hostClient.count('pair.request'), 0)
    const rows = node.app.db.prepare('SELECT COUNT(*) AS count FROM pairing_requests').get() as { count: number }
    assert.equal(rows.count, 0)
    const ticketRow: any = node.app.db.prepare('SELECT request_id FROM pairing_tickets').get()
    assert.equal(ticketRow.request_id, null)

    const invalidIdentity = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: { ticket, proof: randomToken(), client: { ...client, identityKey: 'A'.repeat(59) } },
    })
    assert.equal(invalidIdentity.status, 400)
    assert.equal(invalidIdentity.json.error.code, 'INVALID_IDENTITY_KEY')

    const validEd = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: claimBodyFor(node, ticket, client),
    })
    assert.equal(validEd.status, 201)
    await hostClient.nextOfType('pair.request')

    const ticket2 = (await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })).json.ticket
    const x25519 = keyPairIdentity('x25519')
    const client2 = { deviceId: randomDeviceId(), name: '手机2', platform: 'ios', identityKey: x25519.identityKey }
    const validX = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
      body: claimBodyFor(node, ticket2, client2, x25519.privateKey),
    })
    assert.equal(validX.status, 201)
    await hostClient.nextOfType('pair.request')
  } finally {
    hostClient.close()
    await node.stop()
  }
})

test('an explicit duplicate pairing ticket is rejected with 409 TICKET_CONFLICT', async () => {
  const node = await startNode()
  try {
    const host = await registerHost(node, hostRegistration())
    const ticket = randomToken()
    const first = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential, body: { ticket } })
    assert.equal(first.status, 201)
    const second = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential, body: { ticket } })
    assert.equal(second.status, 409)
    assert.equal(second.json.error.code, 'TICKET_CONFLICT')
  } finally {
    await node.stop()
  }
})

test('sweepPairing purges terminal pairing rows after retention and deletes their used tickets', async () => {
  const node = await startNode()
  try {
    const paired = await completePairing(node)
    try {
      const { TERMINAL_PAIRING_RETENTION_MS } = await import('#dist/remote-server/src/repositories.js')
      const now = Date.now()
      const oldTimestamp = now - TERMINAL_PAIRING_RETENTION_MS - 1
      node.app.db
        .prepare('UPDATE pairing_requests SET completed_at = ? WHERE request_id = ?')
        .run(oldTimestamp, paired.claim.requestId)
      const completedRow: any = node.app.db
        .prepare('SELECT ticket_hash FROM pairing_requests WHERE request_id = ?')
        .get(paired.claim.requestId)
      assert.ok(completedRow)

      const insertRow = async (
        requestId: string,
        state: 'complete' | 'rejected',
        completedAt: number | null,
        expiresAt: number,
      ) => {
        const ticket = await api(node.baseUrl, 'POST', '/v1/pairings', { token: paired.host.credential })
        assert.equal(ticket.status, 201)
        const ticketHash = sha256Hex(ticket.json.ticket)
        node.app.services.repos.insertPairingRequest({
          requestId,
          hostId: paired.hostId,
          ticketHash,
          clientDeviceId: paired.client.deviceId,
          clientName: '手机',
          clientPlatform: 'ios',
          clientIdentityKey: paired.client.identityKey,
          claimTokenHash: sha256Hex(randomToken()),
          expiresAt,
          createdAt: expiresAt,
        })
        node.app.db
          .prepare('UPDATE pairing_tickets SET request_id = ? WHERE ticket_hash = ?')
          .run(requestId, ticketHash)
        node.app.db
          .prepare('UPDATE pairing_requests SET state = ?, completed_at = ?, expires_at = ? WHERE request_id = ?')
          .run(state, completedAt, expiresAt, requestId)
        return ticketHash
      }

      const oldRejectedHash = await insertRow('old-rejected', 'rejected', null, oldTimestamp)
      const freshCompletedHash = await insertRow('fresh-complete', 'complete', now, now + 60_000)
      const freshRejectedHash = await insertRow('fresh-rejected', 'rejected', null, now + 60_000)

      node.app.services.repos.sweepPairing(now)

      const requestCount = (id: string): number =>
        (
          node.app.db.prepare('SELECT COUNT(*) AS count FROM pairing_requests WHERE request_id = ?').get(id) as {
            count: number
          }
        ).count
      const ticketCount = (hash: string): number =>
        (
          node.app.db.prepare('SELECT COUNT(*) AS count FROM pairing_tickets WHERE ticket_hash = ?').get(hash) as {
            count: number
          }
        ).count

      assert.equal(requestCount(paired.claim.requestId), 0, 'old completed request swept')
      assert.equal(ticketCount(completedRow.ticket_hash), 0, 'used ticket swept with its request')
      assert.equal(requestCount('old-rejected'), 0, 'old rejected request swept')
      assert.equal(ticketCount(oldRejectedHash), 0, 'rejected request ticket swept')
      assert.equal(requestCount('fresh-complete'), 1, 'recent terminal request retained')
      assert.equal(ticketCount(freshCompletedHash), 1, 'recent used ticket retained')
      assert.equal(requestCount('fresh-rejected'), 1)
      assert.equal(ticketCount(freshRejectedHash), 1)
    } finally {
      paired.hostClient.close()
    }
  } finally {
    await node.stop()
  }
})

test('pairing.js regenerates a legacy identity without a private key and keeps the new identity', async () => {
  const html = await fetchPairingPage()
  const script = /<script>([\s\S]*?)<\/script>/u.exec(html)?.[1]
  assert.ok(script)
  const storage = new Map<string, string>([
    ['dsh-pairing-identity', JSON.stringify({ deviceId: 'legacy-device', identityKey: 'legacy-key' })],
  ])
  const elements = new Map<string, any>()
  const get = (id: string) => {
    if (!elements.has(id)) {
      elements.set(id, {
        textContent: '',
        value: '',
        disabled: false,
        hidden: false,
        className: '',
        lang: '',
        dataset: {},
        addEventListener: () => {},
      })
    }
    return elements.get(id)
  }
  const configFetch = async () =>
    Response.json({
      name: 'Test relay',
      kind: 'service',
      pairingKey: generateKeyPairSync('x25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    })
  const sandbox: any = {
    document: Object.assign(new EventTarget(), {
      documentElement: { lang: '' },
      hidden: false,
      getElementById: get,
      querySelectorAll: () => [],
    }),
    window: new EventTarget(),
    location: { hash: '', pathname: '/pair', search: '', replace: () => {} },
    URLSearchParams,
    AbortController,
    crypto,
    atob,
    btoa,
    TextEncoder,
    navigator: { language: 'en', userAgent: '', maxTouchPoints: 0 },
    history: { replaceState: () => {} },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value)
      },
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
    fetch: configFetch,
  }
  runInNewContext(`${script}\n;globalThis.__pairingTest = { loadIdentity }`, sandbox)
  await new Promise((resolve) => setImmediate(resolve))
  const identity = await sandbox.__pairingTest.loadIdentity()
  assert.notEqual(identity.deviceId, 'legacy-device', 'a legacy identity without the private key must be replaced')
  assert.equal(typeof identity.privateKey, 'string')
  assert.ok(identity.privateKey.length > 0)
  assert.equal(typeof identity.identityKey, 'string')
  assert.ok(identity.identityKey.length > 0)
  const stored = JSON.parse(storage.get('dsh-pairing-identity')!)
  assert.equal(stored.deviceId, identity.deviceId)
  assert.equal(stored.identityKey, identity.identityKey)
  assert.equal(stored.privateKey, identity.privateKey)
  const again = await sandbox.__pairingTest.loadIdentity()
  assert.equal(again.deviceId, identity.deviceId, 'the regenerated identity must be reused')
  assert.equal(again.identityKey, identity.identityKey)
  assert.equal(again.privateKey, identity.privateKey)
})

test('pairing.js rejects an invalid device name before clearing the QR hash and maps INVALID_REQUEST clearly', async () => {
  const html = await fetchPairingPage()
  const script = /<script>([\s\S]*?)<\/script>/u.exec(html)?.[1]
  assert.ok(script)
  const hostKey = randomIdentityKey()
  const ticket = randomToken()
  const relay = generateKeyPairSync('x25519')
  const relayPublicKey = relay.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
  const keys = generateKeyPairSync('x25519')
  const identity = {
    deviceId: '01JABCDEF0123456789ABCDEFG',
    identityKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    privateKey: keys.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
  }
  const storage = new Map<string, string>([
    ['dsh-pairing-identity', JSON.stringify(identity)],
    ['dsh-pairing-device-name', '中'.repeat(65)],
  ])
  const elements = new Map<string, any>()
  const get = (id: string) => {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        textContent: '',
        value: '',
        disabled: false,
        hidden: false,
        className: '',
        lang: '',
        dataset: {},
        addEventListener: () => {},
      })
    }
    return elements.get(id)
  }
  const originalHash = `#v=1&ticket=${ticket}&key=${hostKey}`
  const location = { hash: originalHash, pathname: '/pair', search: '', replace: () => {} }
  let cleared = 0
  const calls: Array<{ path: string; body?: any }> = []
  const fetchMock = async (path: string, init: any = {}) => {
    calls.push({ path, body: init.body ? JSON.parse(String(init.body)) : undefined })
    if (path === '/v1/config') return Response.json({ name: 'Test relay', kind: 'service', pairingKey: relayPublicKey })
    if (path === '/v1/pairings/claim')
      return Response.json({ error: { code: 'INVALID_REQUEST', message: 'bad name' } }, { status: 400 })
    throw new Error(`Unexpected request ${path}`)
  }
  const sandbox: any = {
    document: Object.assign(new EventTarget(), {
      documentElement: { lang: '' },
      hidden: false,
      getElementById: get,
      querySelectorAll: () => [],
    }),
    window: new EventTarget(),
    location,
    URLSearchParams,
    AbortController,
    crypto,
    atob,
    btoa,
    TextEncoder,
    navigator: { language: 'zh-CN', userAgent: '', maxTouchPoints: 0 },
    history: {
      replaceState: () => {
        cleared += 1
        location.hash = ''
      },
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value)
      },
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
    fetch: fetchMock,
  }
  runInNewContext(`${script}\n;globalThis.__pairingTest = { connect, deviceNameIssue, resultMessage, copy }`, sandbox)
  const waitFor = async (predicate: () => boolean) => {
    for (let attempt = 0; attempt < 200 && !predicate(); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    assert.equal(predicate(), true, 'timed out waiting for the pairing page state')
  }
  const claimCalls = () => calls.filter((call) => call.path === '/v1/pairings/claim')

  await waitFor(() => get('status').textContent.includes('64'))
  assert.equal(claimCalls().length, 0, 'an overlong name must be rejected before claim')
  assert.equal(location.hash, originalHash, 'the QR hash must survive client-side validation failure')
  assert.equal(cleared, 0)
  assert.equal(get('retry').hidden, false)
  assert.equal(get('idle').hidden, false)
  assert.equal(get('confirm').hidden, true)
  assert.equal(get('status').textContent, '设备名称不能超过 64 个字符。')

  get('device-name').value = '中'.repeat(64)
  get('retry').onclick?.()
  await waitFor(() => claimCalls().length === 1)
  await waitFor(() => get('status').textContent.includes('无效'))
  assert.equal(cleared, 1, 'the QR hash is cleared only after client validation passes')
  assert.equal(location.hash, '')
  assert.equal(claimCalls()[0]!.body.client.name, '中'.repeat(64))
  assert.equal(get('status').textContent, '配对请求无效')
  assert.doesNotMatch(get('status').textContent, /未收到配对结果/u)
  assert.equal(sandbox.__pairingTest.deviceNameIssue(''), 'deviceNameEmpty')
  assert.equal(sandbox.__pairingTest.deviceNameIssue('中'.repeat(64)), null)
  assert.equal(sandbox.__pairingTest.deviceNameIssue('中'.repeat(65)), 'deviceNameTooLong')
  assert.equal(sandbox.__pairingTest.resultMessage({ code: 'INVALID_REQUEST' }), 'invalidRequest')
  assert.match(sandbox.__pairingTest.copy.deviceNameEmpty[1], /Enter a device name/u)
  assert.match(sandbox.__pairingTest.copy.deviceNameTooLong[1], /at most 64 characters/u)
  assert.match(sandbox.__pairingTest.copy.invalidRequest[1], /Invalid Pairing Request/u)

  // Clearing the name is a client-side input error too: keep the hash for correction and do not claim.
  const clearedBeforeBlank = cleared
  location.hash = originalHash
  get('device-name').value = '   '
  await sandbox.__pairingTest.connect({ ticket, hostIdentityKey: hostKey })
  assert.equal(get('status').textContent, '请输入设备名称。')
  assert.equal(location.hash, originalHash)
  assert.equal(cleared, clearedBeforeBlank)
  assert.equal(claimCalls().length, 1)
})

test('pairing.js gives an actionable browser update hint when X25519 is unavailable', async () => {
  const html = await fetchPairingPage()
  const script = /<script>([\s\S]*?)<\/script>/u.exec(html)?.[1]
  assert.ok(script)
  const relayPublicKey = generateKeyPairSync('x25519')
    .publicKey.export({ format: 'der', type: 'spki' })
    .toString('base64url')
  const elements = new Map<string, any>()
  const get = (id: string) => {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        textContent: '',
        value: '',
        disabled: false,
        hidden: false,
        className: '',
        lang: '',
        dataset: {},
        addEventListener: () => {},
      })
    }
    return elements.get(id)
  }
  const sandbox: any = {
    document: Object.assign(new EventTarget(), {
      documentElement: { lang: '' },
      hidden: false,
      getElementById: get,
      querySelectorAll: () => [],
    }),
    window: new EventTarget(),
    location: { hash: '', pathname: '/pair', search: '', replace: () => {} },
    URLSearchParams,
    AbortController,
    crypto: {
      getRandomValues: (bytes: Uint8Array) => crypto.getRandomValues(bytes),
      subtle: {
        generateKey: async () => {
          throw new TypeError('Unsupported algorithm')
        },
      },
    },
    atob,
    btoa,
    TextEncoder,
    navigator: { language: 'zh-CN', userAgent: '', maxTouchPoints: 0 },
    history: { replaceState: () => {} },
    localStorage: { getItem: () => null, setItem: () => {} },
    setTimeout: () => 1,
    clearTimeout: () => {},
    fetch: async (path: string) => {
      if (path === '/v1/config')
        return Response.json({ name: 'Test relay', kind: 'service', pairingKey: relayPublicKey })
      throw new Error(`Unexpected request ${path}`)
    },
  }
  runInNewContext(`${script}\n;globalThis.__pairingTest = { connect, loadIdentity, copy }`, sandbox)
  let failure: any
  try {
    await sandbox.__pairingTest.loadIdentity()
  } catch (error) {
    failure = error
  }
  assert.ok(failure, 'loadIdentity must fail when X25519 is unavailable')
  assert.equal(failure.code, 'X25519_UNAVAILABLE')
  assert.match(sandbox.__pairingTest.copy.update[1], /Update your browser/u)

  for (const subtle of [sandbox.crypto.subtle, undefined]) {
    sandbox.crypto.subtle = subtle
    await sandbox.__pairingTest.connect({ ticket: randomToken(), hostIdentityKey: randomIdentityKey() })
    assert.equal(get('status').textContent, '浏览器不支持配对')
    assert.match(get('detail').textContent, /更新浏览器/u)
    assert.equal(get('confirm').hidden, true)
  }
})

test('retried Host decisions receive terminal acknowledgements after an acknowledgement was lost', async () => {
  const node = await startNode()
  try {
    const paired = await completePairing(node)
    try {
      paired.hostClient.send({ t: 'pair.approve', requestId: paired.claim.requestId })
      const complete = await paired.hostClient.nextOfType('pair.complete')
      assert.equal(complete.frame.requestId, paired.claim.requestId)
    } finally {
      paired.hostClient.close()
    }

    const host = await registerHost(node, hostRegistration())
    const hostClient = await TestHost.connect(node, host)
    try {
      const ticket = await api(node.baseUrl, 'POST', '/v1/pairings', { token: host.credential })
      const client = { deviceId: randomDeviceId(), name: '重试手机', platform: 'ios', identityKey: randomIdentityKey() }
      const claim = await api(node.baseUrl, 'POST', '/v1/pairings/claim', {
        body: claimBodyFor(node, ticket.json.ticket, client),
      })
      await hostClient.nextOfType('pair.request')
      hostClient.send({ t: 'pair.reject', requestId: claim.json.requestId })
      assert.equal((await hostClient.nextOfType('pair.reject')).frame.requestId, claim.json.requestId)
      hostClient.send({ t: 'pair.reject', requestId: claim.json.requestId })
      assert.equal((await hostClient.nextOfType('pair.reject')).frame.requestId, claim.json.requestId)
    } finally {
      hostClient.close()
    }
  } finally {
    await node.stop()
  }
})
