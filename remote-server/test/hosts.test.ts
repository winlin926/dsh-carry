import './fresh-dist.ts'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import WebSocket from 'ws'
import { encodeTunnelFrame, type TunnelHelloFrame } from '#dist/src/remote/tunnel-protocol.js'
import { Database } from '#dist/remote-server/src/db.js'
import {
  api,
  completePairing,
  hostIdentityFromKey,
  hostRegistration,
  keyPairIdentity,
  makeHostRegistrationProof,
  randomDeviceId,
  randomIdentityKey,
  registerHost,
  startNode,
  TestHost,
} from './helpers.ts'

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

test('a Host row deleted out-of-process loses its live tunnel and forwarded access on the next heartbeat or frame', async () => {
  const node = await startNode()
  const paired = await completePairing(node)
  const fresh = await registerHost(node, hostRegistration())
  const frameClient = await TestHost.connect(node, fresh)
  try {
    // Heartbeat path: an operator deleted this Host directly from SQLite while it was online.
    node.app.db.prepare('DELETE FROM hosts WHERE host_id = ?').run(paired.hostId)
    ;(node.app.services.tunnel as any).heartbeatTick()
    const closed = await paired.hostClient.waitClose()
    assert.equal(closed.code, 4001)
    assert.equal(closed.reason, 'host deleted')
    assert.equal(node.app.services.tunnel.isHostOnline(paired.hostId), false)
    const forwarded = await api(node.baseUrl, 'GET', '/api/private', { cookie: paired.cookie })
    assert.ok(
      [401, 503].includes(forwarded.status),
      `deleted Host must not receive requests (HTTP ${forwarded.status})`,
    )

    // Frame path: the Host sends any frame after deletion and is disconnected before it is processed.
    node.app.db.prepare('DELETE FROM hosts WHERE host_id = ?').run(fresh.host.hostId)
    frameClient.send({ t: 'ping', at: Date.now() })
    const frameClosed = await frameClient.waitClose()
    assert.equal(frameClosed.code, 4001)
    assert.equal(frameClosed.reason, 'host deleted')
    assert.equal(node.app.services.tunnel.isHostOnline(fresh.host.hostId), false)
  } finally {
    frameClient.close()
    paired.hostClient.close()
    await node.stop()
  }
})

test('a phone GET after an out-of-process Host row deletion never reaches the Host tunnel and disconnects it', async () => {
  const node = await startNode()
  const paired = await completePairing(node)
  try {
    // A raw SQLite connection has foreign keys off, so only the Host row disappears and the phone session stays.
    const raw = new DatabaseSync(join(node.dataDir, 'remote-server.sqlite'), { enableForeignKeyConstraints: false })
    try {
      raw.exec('PRAGMA busy_timeout = 5000')
      raw.prepare('DELETE FROM hosts WHERE host_id = ?').run(paired.hostId)
    } finally {
      raw.close()
    }
    assert.equal(node.app.services.tunnel.isHostOnline(paired.hostId), true)

    // No heartbeat and no Host-originated frame: the phone's plain GET must be stopped in sendHostFrame.
    const responsePromise = api(node.baseUrl, 'GET', '/api/private', { cookie: paired.cookie })
    const closed = await paired.hostClient.waitClose()
    assert.equal(closed.code, 4001)
    assert.equal(closed.reason, 'host deleted')
    const response = await responsePromise
    assert.notEqual(response.status, 200)
    assert.equal(paired.hostClient.count('http.request'), 0, 'the GET must not reach the Host tunnel')
    assert.equal(node.app.services.tunnel.isHostOnline(paired.hostId), false)
  } finally {
    paired.hostClient.close()
    await node.stop()
  }
})

test('host registration returns a one-time credential and persists only its hash', async () => {
  const node = await startNode()
  try {
    const identityKey = randomIdentityKey()
    const registration = hostRegistration({ identityKey })
    const result = await api(node.baseUrl, 'POST', '/v1/hosts', { body: registration })
    assert.equal(result.status, 201)
    assert.match(result.json.credential, /^[A-Za-z0-9_-]{64}$/u)
    const expected = hostIdentityFromKey(identityKey)
    assert.deepEqual(result.json.host, {
      hostId: expected.hostId,
      deviceId: registration.deviceId,
      name: registration.name,
      fingerprint: expected.fingerprint,
    })
    assert.equal(result.text.includes('credential'), true)
    assert.equal(/identityKey/u.test(result.text), false, 'registration response must not echo the identity key')

    const row: any = node.app.db.prepare('SELECT * FROM hosts WHERE device_id = ?').get(registration.deviceId)
    assert.ok(row, 'host row must be persisted')
    assert.equal(row.credential_hash, sha256Hex(result.json.credential))
    assert.notEqual(row.credential_hash, result.json.credential)
    assert.equal(row.identity_key, identityKey)

    const migrations: any[] = node.app.db.prepare('SELECT version, name FROM schema_migrations').all()
    assert.ok(migrations.some((entry) => entry.version === 1))

    const plaintextLeak = node.app.db
      .prepare('SELECT COUNT(*) AS hits FROM hosts WHERE credential_hash = ? OR credential_hash LIKE ?')
      .get(result.json.credential, `%${result.json.credential}%`) as any
    assert.equal(plaintextLeak.hits, 0, 'the plaintext credential must never be stored')
  } finally {
    await node.stop()
  }
})

test('host registration reports a storage failure without suggesting a pairing reset', async () => {
  const node = await startNode()
  try {
    node.app.db.prepare('PRAGMA query_only = ON').run()
    const result = await api(node.baseUrl, 'POST', '/v1/hosts', { body: hostRegistration() })
    assert.equal(result.status, 500)
    assert.equal(result.json.error.code, 'INTERNAL')
  } finally {
    node.app.db.prepare('PRAGMA query_only = OFF').run()
    await node.stop()
  }
})

test('re-registering a device id or identity key fails closed', async () => {
  const node = await startNode()
  try {
    const registration = hostRegistration()
    await registerHost(node, registration)

    const sameDevice = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration({ deviceId: registration.deviceId }),
    })
    assert.equal(sameDevice.status, 409)
    assert.equal(sameDevice.json.error.code, 'HOST_ALREADY_REGISTERED')

    const sameIdentity = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration({ identityKey: registration.identityKey }),
    })
    assert.equal(sameIdentity.status, 409)
    assert.equal(sameIdentity.json.error.code, 'IDENTITY_IN_USE')

    const retry = await api(node.baseUrl, 'POST', '/v1/hosts', { body: registration })
    assert.equal(retry.status, 409, 'a Host credential is never re-issued for the same identity')
  } finally {
    await node.stop()
  }
})

test('host registration rejects hostile bodies with 4xx responses', async () => {
  const node = await startNode()
  try {
    const cases: Array<{
      name: string
      body?: unknown
      rawBody?: string
      contentType?: string
      headers?: Record<string, string>
      status: number
      code?: string
    }> = [
      {
        name: 'missing identityKey',
        body: { deviceId: randomDeviceId(), name: 'h', clientVersion: '1' },
        status: 400,
        code: 'INVALID_REQUEST',
      },
      { name: 'bad identityKey', body: hostRegistration({ identityKey: 'not-a-key' }), status: 400 },
      {
        name: 'short identityKey',
        body: hostRegistration({ identityKey: randomIdentityKey().slice(0, 39) }),
        status: 400,
      },
      {
        name: 'identityKey is not SPKI DER',
        body: hostRegistration({ identityKey: 'A'.repeat(59) }),
        status: 400,
        code: 'INVALID_IDENTITY_KEY',
      },
      { name: 'empty name', body: hostRegistration({ name: '' }), status: 400 },
      { name: 'overlong name', body: hostRegistration({ name: 'x'.repeat(200) }), status: 400 },
      { name: 'unknown field', body: { ...hostRegistration(), isAdmin: true }, status: 400 },
      {
        name: 'malformed json',
        rawBody: '{not json',
        contentType: 'application/json',
        status: 400,
        code: 'INVALID_JSON',
      },
      {
        name: 'wrong content type',
        rawBody: JSON.stringify(hostRegistration()),
        contentType: 'text/plain',
        status: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
      },
      {
        name: 'oversized body',
        body: hostRegistration({ name: 'x'.repeat(70_000) }),
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
      },
    ]
    for (const item of cases) {
      const result = await api(node.baseUrl, 'POST', '/v1/hosts', {
        body: item.body,
        rawBody: item.rawBody,
        contentType: item.contentType ?? (item.rawBody ? 'application/json' : undefined),
        headers: item.headers,
      })
      assert.ok(result.status < 500, `${item.name} must not cause a 500 (got ${result.status})`)
      assert.equal(result.status, item.status, `${item.name}: ${result.text}`)
      if (item.code) assert.equal(result.json.error.code, item.code)
    }
  } finally {
    await node.stop()
  }
})

test('host registration rejects non-Ed25519 SPKI keys (e.g. X25519)', async () => {
  const node = await startNode()
  try {
    const x25519Key = generateKeyPairSync('x25519')
      .publicKey.export({ format: 'der', type: 'spki' })
      .toString('base64url')
    const rejected = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration({ identityKey: x25519Key }),
    })
    assert.equal(rejected.status, 400)
    assert.equal(rejected.json.error.code, 'INVALID_IDENTITY_KEY')
  } finally {
    await node.stop()
  }
})

test('writes from a foreign origin are rejected', async () => {
  const node = await startNode()
  try {
    const rejected = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration(),
      origin: 'https://evil.example',
    })
    assert.equal(rejected.status, 403)
    assert.equal(rejected.json.error.code, 'CROSS_ORIGIN_REJECTED')

    const allowed = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration(),
      origin: node.baseUrl,
    })
    assert.equal(allowed.status, 201)
  } finally {
    await node.stop()
  }
})

test('host registration enforces Ed25519 PoP with clear upgrade errors and keeps existing tunnels working', async () => {
  const node = await startNode()
  try {
    // Old desktop plugin omitting `proof`: clear 426 CLIENT_UPGRADE_REQUIRED telling user to update desktop plugin.
    const unsigned = hostRegistration({ proof: undefined })
    const missingProof = await api(node.baseUrl, 'POST', '/v1/hosts', { body: unsigned })
    assert.equal(missingProof.status, 426)
    assert.equal(missingProof.json.error.code, 'CLIENT_UPGRADE_REQUIRED')
    assert.match(missingProof.json.error.message, /update.*desktop plugin/iu)
    assert.doesNotMatch(missingProof.json.error.message, /delete|clear pairing|phone/iu)

    // Tampered or wrong-key proof: 401 HOST_PROOF_INVALID.
    const victim = keyPairIdentity('ed25519')
    const attacker = keyPairIdentity('ed25519')
    const forgedFields = {
      deviceId: randomDeviceId(),
      name: 'Spoofed Host',
      identityKey: victim.identityKey,
      clientVersion: '1.4.0',
    }
    const wrongKey = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: { ...forgedFields, proof: makeHostRegistrationProof(forgedFields, attacker.privateKey) },
    })
    assert.equal(wrongKey.status, 401)
    assert.equal(wrongKey.json.error.code, 'HOST_PROOF_INVALID')

    const emptyProof = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration({ proof: '' }),
    })
    assert.equal(emptyProof.status, 401)
    assert.equal(emptyProof.json.error.code, 'HOST_PROOF_INVALID')

    // Legitimate owner registers with valid PoP, and an attacker still cannot probe/hijack with wrong proof.
    const registered = await registerHost(node, hostRegistration({ identityKey: victim.identityKey }))
    assert.equal(registered.host.hostId, hostIdentityFromKey(victim.identityKey).hostId)

    const hijackAttempt = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: {
        deviceId: randomDeviceId(),
        name: 'Hijack',
        identityKey: victim.identityKey,
        clientVersion: '1.4.0',
        proof: makeHostRegistrationProof(forgedFields, attacker.privateKey),
      },
    })
    assert.equal(hijackAttempt.status, 401)
    assert.equal(hijackAttempt.json.error.code, 'HOST_PROOF_INVALID')

    // Existing valid credential connects to /v1/tunnel directly without re-registering.
    const hostClient = await TestHost.connect(node, registered)
    assert.equal(node.app.services.tunnel.isHostOnline(registered.host.hostId), true)
    hostClient.close()
    await hostClient.waitOffline()
  } finally {
    await node.stop()
  }
})

test('host registration needs no registration token and ignores a stray token header', async () => {
  const node = await startNode()
  try {
    const plain = await api(node.baseUrl, 'POST', '/v1/hosts', { body: hostRegistration() })
    assert.equal(plain.status, 201, 'open, rate-limited registration must work without any token')
    assert.match(plain.json.credential, /^[A-Za-z0-9_-]{64}$/u)

    const stray = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration(),
      headers: { 'x-host-registration-token': 'no-longer-a-gate' },
    })
    assert.equal(stray.status, 201, 'the removed registration token must not gate or break registration')
  } finally {
    await node.stop()
  }
})

test('host registration binds host-id-shaped device ids to the identity key and still accepts legacy ids', async () => {
  const node = await startNode()
  try {
    const victim = keyPairIdentity('ed25519')
    const attacker = keyPairIdentity('ed25519')
    const victimHostId = hostIdentityFromKey(victim.identityKey).hostId
    const attackerHostId = hostIdentityFromKey(attacker.identityKey).hostId
    assert.notEqual(victimHostId, attackerHostId)

    // A valid attacker PoP over the victim's derived host id must not reserve the victim's namespace.
    const borrowed = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: hostRegistration({ deviceId: victimHostId, identityKey: attacker.identityKey, name: 'Squatter' }),
    })
    assert.equal(borrowed.status, 400)
    assert.equal(borrowed.json.error.code, 'HOST_DEVICE_ID_MISMATCH')
    assert.equal(node.app.services.repos.findHostByDeviceId(victimHostId), undefined)
    assert.equal(node.app.services.repos.findHostByIdentityKey(attacker.identityKey), undefined)

    // Missing proof still reports the upgrade-required 426 and a wrong signature still reports 401.
    const unsigned = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: { deviceId: victimHostId, name: 'Victim', identityKey: victim.identityKey, clientVersion: '1.5.0' },
    })
    assert.equal(unsigned.status, 426)
    assert.equal(unsigned.json.error.code, 'CLIENT_UPGRADE_REQUIRED')
    const forgedFields = {
      deviceId: victimHostId,
      name: 'Victim',
      identityKey: victim.identityKey,
      clientVersion: '1.5.0',
    }
    const wrongProof = await api(node.baseUrl, 'POST', '/v1/hosts', {
      body: { ...forgedFields, proof: makeHostRegistrationProof(forgedFields, attacker.privateKey) },
    })
    assert.equal(wrongProof.status, 401)
    assert.equal(wrongProof.json.error.code, 'HOST_PROOF_INVALID')

    // The victim can still register with its own derived id, and its credential reconnects normally.
    const registered = await registerHost(
      node,
      hostRegistration({ deviceId: victimHostId, identityKey: victim.identityKey }),
    )
    assert.equal(registered.host.hostId, victimHostId)
    assert.equal(registered.host.deviceId, victimHostId)
    const hostClient = await TestHost.connect(node, registered)
    assert.equal(node.app.services.tunnel.isHostOnline(victimHostId), true)
    hostClient.close()
    await hostClient.waitOffline()

    // The attacker may only register its own derived host id.
    const own = await registerHost(
      node,
      hostRegistration({ deviceId: attackerHostId, identityKey: attacker.identityKey }),
    )
    assert.equal(own.host.hostId, attackerHostId)

    // Older plugins using a UUID device id remain compatible and keep their own device id.
    const legacyRegistration = hostRegistration()
    const legacy = await registerHost(node, legacyRegistration)
    assert.equal(legacy.host.hostId, hostIdentityFromKey(String(legacyRegistration.identityKey)).hostId)
    assert.equal(legacy.host.deviceId, legacyRegistration.deviceId)
  } finally {
    await node.stop()
  }
})

test('two registered Hosts are isolated from each other', async () => {
  const node = await startNode()
  const sockets: WebSocket[] = []
  try {
    const a = await completePairing(node)
    const b = await completePairing(node)
    assert.notEqual(a.hostId, b.hostId)

    // Device view: each cookie only lists its own Host relationship.
    const aHosts = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: a.cookie })
    const bHosts = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: b.cookie })
    assert.deepEqual(
      aHosts.json.hosts.map((host: any) => host.hostId),
      [a.hostId],
    )
    assert.deepEqual(
      bHosts.json.hosts.map((host: any) => host.hostId),
      [b.hostId],
    )

    // Device A cannot revoke a relationship it does not own.
    const crossRevoke = await api(node.baseUrl, 'DELETE', `/v1/hosts/${b.hostId}/devices/${a.client.deviceId}`, {
      cookie: a.cookie,
    })
    assert.equal(crossRevoke.status, 404)
    assert.equal(crossRevoke.json.error.code, 'RELATIONSHIP_NOT_FOUND')
    assert.ok(
      node.app.db
        .prepare('SELECT 1 FROM relationships WHERE host_id = ? AND client_device_id = ?')
        .get(b.hostId, b.client.deviceId),
    )

    // Host A cannot unregister Host B.
    const crossUnregister = await api(node.baseUrl, 'DELETE', `/v1/hosts/${b.hostId}`, { token: a.host.credential })
    assert.equal(crossUnregister.status, 403)
    assert.equal(crossUnregister.json.error.code, 'FORBIDDEN')
    assert.ok(node.app.db.prepare('SELECT 1 FROM hosts WHERE host_id = ?').get(b.hostId), 'Host B must survive')

    // Tunnel: Host A may not open a tunnel that claims Host B's id.
    b.hostClient.close()
    await b.hostClient.waitOffline()
    const ws = new WebSocket(`${node.baseUrl.replace(/^http/u, 'ws')}/v1/tunnel`, {
      headers: { authorization: `Bearer ${a.host.credential}` },
    })
    sockets.push(ws)
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve())
      ws.once('error', (error: Error) => reject(error))
    })
    const closed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code as number)))
    ws.send(
      encodeTunnelFrame({
        t: 'hello',
        hostId: b.hostId,
        version: 'test',
        tunnelProtocol: 2,
        capabilities: ['http', 'ws', 'assets'],
      } as TunnelHelloFrame),
    )
    assert.equal(await closed, 4001, 'a tunnel hello with a foreign hostId must be rejected')
    assert.equal(node.app.services.tunnel.isHostOnline(b.hostId), false)
  } finally {
    for (const socket of sockets) socket.close()
    await node.stop()
  }
})

test('GET /v1/hosts requires a valid device cookie', async () => {
  const node = await startNode()
  try {
    const anonymous = await api(node.baseUrl, 'GET', '/v1/hosts')
    assert.equal(anonymous.status, 401)
    assert.equal(anonymous.json.error.code, 'AUTH_REQUIRED')

    const bogus = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: 'dsh_session=not-a-real-session-token' })
    assert.equal(bogus.status, 401)
    assert.equal(bogus.json.error.code, 'AUTH_REQUIRED')

    const malformed = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: 'dsh_session=%E0%A4%A' })
    assert.equal(malformed.status, 401, 'malformed cookies must not crash the request')
  } finally {
    await node.stop()
  }
})

test('host registration is rate limited', async () => {
  const node = await startNode()
  try {
    const statuses: number[] = []
    for (let index = 0; index < 12; index += 1) {
      const result = await api(node.baseUrl, 'POST', '/v1/hosts', { body: hostRegistration() })
      statuses.push(result.status)
      if (result.status === 429) {
        assert.equal(result.json.error.code, 'RATE_LIMITED')
        assert.ok(Number(result.headers.get('retry-after')) >= 1)
      }
    }
    assert.ok(statuses.includes(429), `expected a 429 in ${statuses.join(',')}`)
    assert.ok(statuses.filter((status) => status === 201).length <= 10)
  } finally {
    await node.stop()
  }
})

test('DELETE /v1/hosts/:hostId unregisters the caller and purges its data', async () => {
  const node = await startNode()
  try {
    const paired = await completePairing(node)
    const hostId = paired.host.host.hostId

    const before: any = node.app.db
      .prepare(
        'SELECT (SELECT COUNT(*) FROM relationships) relationships, (SELECT COUNT(*) FROM device_sessions) sessions',
      )
      .get()
    assert.ok(Number(before.relationships) >= 1, 'pairing must leave a relationship behind')
    assert.ok(Number(before.sessions) >= 1, 'pairing must leave a session behind')

    const removed = await api(node.baseUrl, 'DELETE', `/v1/hosts/${hostId}`, { token: paired.host.credential })
    assert.equal(removed.status, 204)

    const counts: any = node.app.db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM hosts) hosts, (SELECT COUNT(*) FROM devices) devices,
                (SELECT COUNT(*) FROM relationships) relationships, (SELECT COUNT(*) FROM device_sessions) sessions,
                (SELECT COUNT(*) FROM pairing_tickets) tickets, (SELECT COUNT(*) FROM pairing_requests) requests,
                (SELECT COUNT(*) FROM assets) assets`,
      )
      .get()
    for (const table of ['hosts', 'devices', 'relationships', 'sessions', 'tickets', 'requests', 'assets'] as const) {
      assert.equal(Number(counts[table]), 0, `${table} must be empty after the host unregisters`)
    }
  } finally {
    await node.stop()
  }
})

test('a host may only unregister itself', async () => {
  const node = await startNode()
  try {
    const first = await registerHost(node, hostRegistration())
    const second = await registerHost(node, hostRegistration())
    const foreign = await api(node.baseUrl, 'DELETE', `/v1/hosts/${first.host.hostId}`, { token: second.credential })
    assert.equal(foreign.status, 403)
    assert.equal(foreign.json.error.code, 'FORBIDDEN')
    assert.ok(
      node.app.db.prepare('SELECT 1 FROM hosts WHERE host_id = ?').get(first.host.hostId),
      'the target host must survive',
    )
  } finally {
    await node.stop()
  }
})

test('unregistering an unknown host answers 404', async () => {
  const node = await startNode()
  try {
    const host = await registerHost(node, hostRegistration())
    const missing = await api(node.baseUrl, 'DELETE', `/v1/hosts/${'B'.repeat(43)}`, { token: host.credential })
    assert.equal(missing.status, 404)
    assert.equal(missing.json.error.code, 'HOST_NOT_FOUND')
  } finally {
    await node.stop()
  }
})

test('unregistering requires a Host credential, not a device session', async () => {
  const node = await startNode()
  try {
    const paired = await completePairing(node)
    const path = `/v1/hosts/${paired.host.host.hostId}`
    const anonymous = await api(node.baseUrl, 'DELETE', path)
    assert.equal(anonymous.status, 401)
    assert.equal(anonymous.json.error.code, 'AUTH_REQUIRED')

    const cookieOnly = await api(node.baseUrl, 'DELETE', path, { cookie: paired.cookie })
    assert.equal(cookieOnly.status, 401)
    assert.equal(cookieOnly.json.error.code, 'AUTH_REQUIRED')
  } finally {
    await node.stop()
  }
})

test('the same identity may register again after unregistering', async () => {
  const node = await startNode()
  try {
    const identityKey = randomIdentityKey()
    const registration = hostRegistration({ identityKey })
    const first = await api(node.baseUrl, 'POST', '/v1/hosts', { body: registration })
    assert.equal(first.status, 201)

    const removed = await api(node.baseUrl, 'DELETE', `/v1/hosts/${first.json.host.hostId}`, {
      token: first.json.credential,
    })
    assert.equal(removed.status, 204)

    const again = await api(node.baseUrl, 'POST', '/v1/hosts', { body: registration })
    assert.equal(again.status, 201, 'a deleted registration must not block the same identity')
    assert.equal(again.json.host.hostId, first.json.host.hostId)
    assert.notEqual(again.json.credential, first.json.credential)
  } finally {
    await node.stop()
  }
})

test('unregistering a host disconnects its active tunnel and keeps the device session for other hosts', async () => {
  const node = await startNode()
  try {
    const phoneKey = randomIdentityKey()
    const phoneDeviceId = randomDeviceId()
    const a = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    const b = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    const ws = new WebSocket(`${node.baseUrl.replace('http:', 'ws:')}/v1/tunnel`, {
      headers: { authorization: `Bearer ${a.host.credential}` },
    })
    try {
      await new Promise<void>((resolve, reject) => {
        ws.once('open', resolve)
        ws.once('error', reject)
      })
      const hello: TunnelHelloFrame = {
        t: 'hello',
        hostId: a.hostId,
        version: '1.0.0',
        tunnelProtocol: 2,
        capabilities: ['http', 'ws', 'direct'],
      }
      ws.send(encodeTunnelFrame(hello))
      await new Promise((resolve) => setTimeout(resolve, 40))

      const tunnelClosed = new Promise<number>((resolve) => ws.once('close', (code) => resolve(code)))
      const removed = await api(node.baseUrl, 'DELETE', `/v1/hosts/${a.hostId}`, {
        token: a.host.credential,
      })
      assert.equal(removed.status, 204)
      const closeCode = await tunnelClosed
      assert.equal(closeCode, 4001)
      assert.equal(ws.readyState, WebSocket.CLOSED)

      // Because the phone still has an active relationship with Host B, its session survives (unbound from Host A).
      const checkA = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: a.cookie })
      assert.equal(checkA.status, 200)
      assert.deepEqual(
        checkA.json.hosts.map((row: { hostId: string }) => row.hostId),
        [b.hostId],
      )
      const checkB = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: b.cookie })
      assert.equal(checkB.status, 200)
      assert.deepEqual(
        checkB.json.hosts.map((row: { hostId: string }) => row.hostId),
        [b.hostId],
      )

      // Once the last remaining Host B is also unregistered, both sessions are deleted.
      const removedB = await api(node.baseUrl, 'DELETE', `/v1/hosts/${b.hostId}`, {
        token: b.host.credential,
      })
      assert.equal(removedB.status, 204)
      assert.equal((await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: a.cookie })).status, 401)
      assert.equal((await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: b.cookie })).status, 401)
    } finally {
      ws.terminate()
    }
  } finally {
    await node.stop()
  }
})

test('GET /hosts serves the self-contained multi-host switcher page and is never proxied to a Host', async () => {
  const node = await startNode()
  try {
    const paired = await completePairing(node)
    const anon = await api(node.baseUrl, 'GET', '/hosts')
    assert.equal(anon.status, 200)
    assert.match(anon.headers.get('content-type') ?? '', /^text\/html/u)
    assert.equal(anon.headers.get('cache-control'), 'no-store')
    assert.ok(anon.text.includes('<style>'), 'hosts.css must be inlined')
    assert.ok(anon.text.includes('<script>'), 'hosts.js must be inlined')
    assert.equal(anon.text.includes('<!-- hosts.css -->'), false)
    assert.equal(anon.text.includes('<!-- hosts.js -->'), false)
    assert.equal(anon.text.includes('hub-footer'), false)
    assert.equal(anon.text.includes('infoTipWrap'), false)

    // Even with a paired device session cookie, /hosts is served by the relay node itself.
    const authed = await api(node.baseUrl, 'GET', '/hosts', { cookie: paired.cookie })
    assert.equal(authed.status, 200)
    assert.ok(authed.text.includes('我的电脑'))
  } finally {
    await node.stop()
  }
})

test('GET /v1/hosts reports live online/current flags, currentHostId and node metadata', async () => {
  const node = await startNode()
  try {
    const phoneKey = randomIdentityKey()
    const phoneDeviceId = randomDeviceId()
    const a = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    const b = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })

    // Disconnect Host B so only Host A is online.
    node.app.services.tunnel.disconnectHost(b.hostId, 'test offline')
    const wsA = new WebSocket(`${node.baseUrl.replace('http:', 'ws:')}/v1/tunnel`, {
      headers: { authorization: `Bearer ${a.host.credential}` },
    })
    try {
      await new Promise<void>((resolve, reject) => {
        wsA.once('open', resolve)
        wsA.once('error', reject)
      })
      const hello: TunnelHelloFrame = {
        t: 'hello',
        hostId: a.hostId,
        version: '1.0.0',
        tunnelProtocol: 2,
        capabilities: ['http', 'ws', 'direct'],
      }
      wsA.send(encodeTunnelFrame(hello))
      await new Promise((resolve) => setTimeout(resolve, 40))

      const res = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: a.cookie })
      assert.equal(res.status, 200)
      assert.equal(res.json.deviceId, phoneDeviceId)
      assert.equal(res.json.currentHostId, a.hostId)
      assert.equal(res.json.node.fingerprint, node.app.nodeIdentity.fingerprint)
      assert.equal(res.json.node.version, node.app.config.nodeVersion)

      const byId = new Map<string, any>(res.json.hosts.map((h: any) => [h.hostId, h]))
      assert.equal(byId.get(a.hostId).online, true)
      assert.equal(byId.get(a.hostId).current, true)
      assert.equal(byId.get(b.hostId).online, false)
      assert.equal(byId.get(b.hostId).current, false)
    } finally {
      wsA.terminate()
    }
  } finally {
    await node.stop()
  }
})

test('POST /v1/hosts/:hostId/select validates pairing, updates bound_host_id, and rejects foreign/unpaired hosts', async () => {
  const node = await startNode()
  try {
    const phoneKey = randomIdentityKey()
    const phoneDeviceId = randomDeviceId()
    const a = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    const b = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    const stranger = await registerHost(node, hostRegistration({ name: 'Stranger' }))

    // Unpaired host -> 403
    const denied = await api(node.baseUrl, 'POST', `/v1/hosts/${stranger.host.hostId}/select`, {
      cookie: a.cookie,
      body: {},
    })
    assert.equal(denied.status, 403)
    assert.equal(denied.json.error.code, 'RELATIONSHIP_NOT_FOUND')

    // Unknown host -> 404
    const missing = await api(node.baseUrl, 'POST', `/v1/hosts/${'C'.repeat(43)}/select`, {
      cookie: a.cookie,
      body: {},
    })
    assert.equal(missing.status, 404)
    assert.equal(missing.json.error.code, 'HOST_NOT_FOUND')

    // Cross-origin -> 403
    const crossOrigin = await api(node.baseUrl, 'POST', `/v1/hosts/${b.hostId}/select`, {
      cookie: a.cookie,
      origin: 'https://evil.example',
      body: {},
    })
    assert.equal(crossOrigin.status, 403)

    // Valid switch from A -> B
    const switched = await api(node.baseUrl, 'POST', `/v1/hosts/${b.hostId}/select`, {
      cookie: a.cookie,
      body: {},
    })
    assert.equal(switched.status, 200)
    assert.deepEqual(switched.json, { ok: true, hostId: b.hostId, redirect: '/' })

    const after = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: a.cookie })
    assert.equal(after.json.currentHostId, b.hostId)
    const rowB = after.json.hosts.find((h: any) => h.hostId === b.hostId)
    const rowA = after.json.hosts.find((h: any) => h.hostId === a.hostId)
    assert.equal(rowB.current, true)
    assert.equal(rowA.current, false)
  } finally {
    await node.stop()
  }
})

test('revoking the currently bound host preserves a single browser cookie when other hosts remain', async () => {
  const node = await startNode()
  try {
    const phoneKey = randomIdentityKey()
    const phoneDeviceId = randomDeviceId()
    const a = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    const b = await completePairing(node, {
      clientOverrides: { deviceId: phoneDeviceId, identityKey: phoneKey },
    })
    // Simulate a single browser holding ONLY ONE cookie (b.cookie, bound to Host B).
    const cookieTokenA = a.cookie.split('=')[1] ?? ''
    node.app.services.sessions.revokeToken(cookieTokenA)

    const revokedB = await api(node.baseUrl, 'DELETE', `/v1/hosts/${b.hostId}/devices/${phoneDeviceId}`, {
      cookie: b.cookie,
    })
    assert.equal(revokedB.status, 200)

    // The exact same single cookie must still work for GET /v1/hosts and retain Host A.
    const remaining = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: b.cookie })
    assert.equal(remaining.status, 200)
    assert.deepEqual(
      remaining.json.hosts.map((h: { hostId: string }) => h.hostId),
      [a.hostId],
    )
    assert.equal(remaining.json.currentHostId, a.hostId)

    // Revoking the final remaining host deletes the session so the cookie becomes 401.
    const revokedA = await api(node.baseUrl, 'DELETE', `/v1/hosts/${a.hostId}/devices/${phoneDeviceId}`, {
      cookie: b.cookie,
    })
    assert.equal(revokedA.status, 200)
    const afterAll = await api(node.baseUrl, 'GET', '/v1/hosts', { cookie: b.cookie })
    assert.equal(afterAll.status, 401)
  } finally {
    await node.stop()
  }
})

test('hosts.js tolerates blocked localStorage, unlocks revoke buttons, and keeps 401 unpaired state', async () => {
  const hostsJsPath = resolve(dirname(fileURLToPath(import.meta.url)), '../web/hosts.js')
  const source = readFileSync(hostsJsPath, 'utf8')

  const makeEl = () => {
    const listeners = new Map<string, Array<(ev: any) => void>>()
    const classes = new Set<string>()
    return {
      textContent: '',
      innerHTML: '',
      hidden: false,
      className: '',
      classList: {
        add: (c: string) => classes.add(c),
        remove: (c: string) => classes.delete(c),
        contains: (c: string) => classes.has(c),
      },
      addEventListener: (type: string, fn: (ev: any) => void) => {
        const list = listeners.get(type) ?? []
        list.push(fn)
        listeners.set(type, list)
      },
      dispatch: (type: string, ev: any = {}) => {
        for (const fn of listeners.get(type) ?? []) fn(ev)
      },
    }
  }

  const ids = [
    'nodeOrigin',
    'onlineSummary',
    'onlineSummaryText',
    'btnTheme',
    'hostCount',
    'btnAddHost',
    'btnManage',
    'hostList',
    'addModal',
    'btnCloseAdd',
    'revokeModal',
    'revokeModalText',
    'btnCancelRevoke',
    'btnConfirmRevoke',
    'toast',
  ]
  const elements = new Map(ids.map((id) => [id, makeEl()]))

  let currentHosts = [
    { hostId: 'host-a', name: 'Home PC', fingerprint: '1111222233334444', online: true, current: true },
    { hostId: 'host-b', name: 'Office Mac', fingerprint: '5555666677778888', online: true, current: false },
  ]
  let failNextRevoke = true
  let selectStatus = 401

  const fetchMock = async (path: string, init: any = {}) => {
    if (path === '/v1/hosts') {
      return {
        status: 200,
        ok: true,
        json: async () => ({ deviceId: 'dev-1', currentHostId: currentHosts[0]?.hostId ?? null, hosts: currentHosts }),
      }
    }
    if (init.method === 'DELETE' && path.startsWith('/v1/hosts/')) {
      if (failNextRevoke) {
        failNextRevoke = false
        return { status: 500, ok: false, json: async () => ({ error: { message: 'boom' } }) }
      }
      currentHosts = currentHosts.filter((h) => !path.includes(h.hostId))
      return { status: 200, ok: true, json: async () => ({ ok: true }) }
    }
    if (init.method === 'POST' && path.endsWith('/select')) {
      return { status: selectStatus, ok: selectStatus === 200, json: async () => ({}) }
    }
    return { status: 404, ok: false, json: async () => ({}) }
  }

  const sandbox: any = {
    document: {
      getElementById: (id: string) => elements.get(id) ?? makeEl(),
      documentElement: {
        attrs: new Map<string, string>(),
        getAttribute(k: string) {
          return this.attrs.get(k) ?? null
        },
        setAttribute(k: string, v: string) {
          this.attrs.set(k, v)
        },
      },
    },
    window: { matchMedia: () => ({ matches: false }) },
    localStorage: {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('SecurityError')
      },
    },
    location: { host: 'relay.example.com', origin: 'https://relay.example.com', assign: () => {} },
    fetch: fetchMock,
    AbortController,
    setTimeout,
    clearTimeout,
  }

  // Must not throw even when localStorage.getItem throws.
  vm.runInNewContext(source, sandbox)
  await new Promise((r) => setTimeout(r, 20))

  // Enter manage mode and trigger a failing revoke -> buttons must NOT stay disabled.
  elements.get('btnManage')!.dispatch('click')
  elements.get('hostList')!.dispatch('click', {
    target: {
      closest: (sel: string) => (sel === '[data-revoke]' ? { getAttribute: () => 'host-b' } : null),
    },
  })
  elements.get('btnConfirmRevoke')!.dispatch('click')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(elements.get('hostList')!.innerHTML.includes('disabled'), false, 'failed revoke must unlock buttons')

  // Trigger a successful revoke (2 -> 1 host) -> remaining revoke button must NOT be disabled.
  elements.get('hostList')!.dispatch('click', {
    target: {
      closest: (sel: string) => (sel === '[data-revoke]' ? { getAttribute: () => 'host-b' } : null),
    },
  })
  elements.get('btnConfirmRevoke')!.dispatch('click')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(elements.get('hostList')!.innerHTML.includes('Home PC'), true)
  assert.equal(elements.get('hostList')!.innerHTML.includes('disabled'), false, 'successful revoke must unlock buttons')

  // Exit manage mode and click an online host when select returns 401 -> unpaired guide must NOT be overwritten.
  elements.get('btnManage')!.dispatch('click')
  selectStatus = 401
  elements.get('hostList')!.dispatch('click', {
    target: {
      closest: (sel: string) => (sel === '[data-enter]' ? { getAttribute: () => 'host-a' } : null),
    },
  })
  await new Promise((r) => setTimeout(r, 20))
  assert.ok(
    elements.get('hostList')!.innerHTML.includes('当前浏览器尚未配对电脑'),
    '401 selectHost must preserve unpaired guidance',
  )
})

function hostsPageSource(): string {
  const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../web/hosts.js'), 'utf8')
  return (
    source +
    '\n;globalThis.__hostsTest = { apiJson, openModal, closeModal, loadHosts, getState: () => ({ busy, unpairedState, polling: pollTimer !== null, activeModalId: activeModal ? activeModal.id : null, pendingRevokeId }) }'
  )
}

function hostsPageElement(id = '') {
  const listeners = new Map<string, Array<(ev: any) => void>>()
  const classes = new Set<string>()
  return {
    id,
    textContent: '',
    innerHTML: '',
    hidden: false,
    className: '',
    lang: '',
    value: '',
    dataset: {},
    classList: {
      add: (c: string) => classes.add(c),
      remove: (c: string) => classes.delete(c),
      contains: (c: string) => classes.has(c),
    },
    addEventListener: (type: string, fn: (ev: any) => void) => {
      const list = listeners.get(type) ?? []
      list.push(fn)
      listeners.set(type, list)
    },
    dispatch: (type: string, ev: any = {}) => {
      for (const fn of listeners.get(type) ?? []) fn(ev)
    },
  }
}

function hostsPageDocument(get: (id: string) => any, extra: Record<string, unknown> = {}) {
  const attrs = new Map<string, string>()
  return {
    documentElement: {
      lang: '',
      getAttribute: (key: string) => attrs.get(key) ?? null,
      setAttribute: (key: string, value: string) => {
        attrs.set(key, value)
      },
    },
    hidden: false,
    getElementById: get,
    querySelectorAll: () => [],
    ...extra,
  }
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

test('hosts.js apiJson aborts a stalled request after 10s and loadHosts reschedules polling', async () => {
  const source = hostsPageSource()
  const timers = new Map<number, { fn: () => void; ms: number }>()
  let timerId = 0
  const fakeSetTimeout = (fn: () => void, ms: number) => {
    const id = ++timerId
    timers.set(id, { fn, ms })
    return id
  }
  const fakeClearTimeout = (id: number) => {
    timers.delete(id)
  }
  const elements = new Map<string, any>()
  const get = (id: string) => {
    if (!elements.has(id)) elements.set(id, hostsPageElement(id))
    return elements.get(id)!
  }
  let calls = 0
  let stalledSignal: AbortSignal | undefined
  const fetchMock = async (_path: string, init: any = {}) => {
    calls += 1
    if (calls === 1) {
      return {
        status: 200,
        ok: true,
        json: async () => ({ deviceId: 'dev-1', currentHostId: null, hosts: [] }),
      }
    }
    stalledSignal = init.signal
    return new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')))
    })
  }
  const sandbox: any = {
    document: hostsPageDocument(get),
    window: { matchMedia: () => ({ matches: false }) },
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { host: 'relay.example.com', origin: 'https://relay.example.com', assign: () => {} },
    navigator: { language: 'zh-CN' },
    fetch: fetchMock,
    AbortController,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
  }
  vm.runInNewContext(source, sandbox)
  await flushMicrotasks()
  assert.equal(calls, 1)

  const loading = sandbox.__hostsTest.loadHosts()
  await flushMicrotasks()
  assert.equal(calls, 2)
  const stalledTimer = [...timers.entries()].find(([, timer]) => timer.ms === 10_000)
  assert.ok(stalledTimer, 'apiJson must install a 10s timeout')
  stalledTimer[1].fn()
  await loading
  await flushMicrotasks()
  assert.equal(stalledSignal?.aborted, true)
  assert.match(get('hostList').innerHTML, /无法连接到自建服务器|Unable to reach the self-hosted server/u)
  assert.equal(
    [...timers.values()].some((timer) => timer.ms === 5_000),
    true,
    'a failed load must reschedule polling',
  )
})

test('hosts.js probes the relay on visibilitychange even after entering the unpaired state', async () => {
  const source = hostsPageSource()
  let hostsStatus = 401
  let hostFetches = 0
  const fetchMock = async (path: string) => {
    if (path === '/v1/hosts') {
      hostFetches += 1
      if (hostsStatus === 401)
        return { status: 401, ok: false, json: async () => ({ error: { code: 'AUTH_REQUIRED' } }) }
      return {
        status: 200,
        ok: true,
        json: async () => ({
          deviceId: 'dev-1',
          currentHostId: 'host-a',
          hosts: [{ hostId: 'host-a', name: 'Home PC', fingerprint: '1111222233334444', online: true, current: true }],
        }),
      }
    }
    return { status: 404, ok: false, json: async () => ({}) }
  }
  const elements = new Map<string, any>()
  const get = (id: string) => {
    if (!elements.has(id)) elements.set(id, hostsPageElement(id))
    return elements.get(id)!
  }
  const document = Object.assign(new EventTarget(), hostsPageDocument(get))
  const sandbox: any = {
    document,
    window: { matchMedia: () => ({ matches: false }) },
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { host: 'relay.example.com', origin: 'https://relay.example.com', assign: () => {} },
    navigator: { language: 'zh-CN' },
    fetch: fetchMock,
    AbortController,
    setTimeout: () => 1,
    clearTimeout: () => {},
  }
  vm.runInNewContext(source, sandbox)
  await flushMicrotasks()
  assert.equal(sandbox.__hostsTest.getState().unpairedState, true)
  assert.equal(sandbox.__hostsTest.getState().polling, false)

  hostsStatus = 200
  document.dispatchEvent(new Event('visibilitychange'))
  await flushMicrotasks()
  await flushMicrotasks()
  const state = sandbox.__hostsTest.getState()
  assert.equal(state.unpairedState, false, 'a successful probe must leave the unpaired state')
  assert.equal(state.polling, true, 'polling must resume after the browser pairs in another tab')
  assert.ok(hostFetches >= 2)
  assert.match(get('hostList').innerHTML, /Home PC/u)
})

test('hosts.js restores open details and keyboard focus after a polling re-render', async () => {
  const source = hostsPageSource()
  const elements = new Map<string, any>()
  const get = (id: string) => {
    if (!elements.has(id)) elements.set(id, hostsPageElement(id))
    return elements.get(id)!
  }
  const hostList = get('hostList')
  hostList.contains = () => true
  let online = true
  const fetchMock = async () => ({
    status: 200,
    ok: true,
    json: async () => ({
      deviceId: 'dev-1',
      currentHostId: 'host-a',
      hosts: [{ hostId: 'host-a', name: 'Home PC', fingerprint: '1111222233334444', online, current: true }],
    }),
  })
  const detailsOpenCalls: string[] = []
  const detailsEl = {
    setAttribute: (name: string, value: string) => {
      detailsOpenCalls.push(name + '=' + value)
    },
  }
  let summaryFocused = false
  const summaryEl = {
    focus: () => {
      summaryFocused = true
    },
  }
  const rowEl = { querySelector: (selector: string) => (selector === 'summary' ? summaryEl : null) }
  const openDetails = {
    closest: (selector: string) => (selector === '[data-row-id]' ? { getAttribute: () => 'host-a' } : null),
  }
  const activeSummary = {
    id: '',
    closest: (selector: string) => (selector === '[data-row-id]' ? { getAttribute: () => 'host-a' } : null),
    matches: (selector: string) => selector === 'summary',
  }
  const document: any = hostsPageDocument(get, {
    body: {},
    activeElement: activeSummary,
    querySelectorAll: (selector: string) => (selector === '#hostList details[open]' ? [openDetails] : []),
    querySelector: (selector: string) => {
      if (selector.endsWith(' details')) return detailsEl
      if (selector === '#hostList [data-row-id="host-a"]') return rowEl
      return null
    },
  })
  const sandbox: any = {
    document,
    window: { matchMedia: () => ({ matches: false }) },
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { host: 'relay.example.com', origin: 'https://relay.example.com', assign: () => {} },
    navigator: { language: 'zh-CN' },
    fetch: fetchMock,
    AbortController,
    setTimeout: () => 1,
    clearTimeout: () => {},
  }
  vm.runInNewContext(source, sandbox)
  await flushMicrotasks()
  detailsOpenCalls.length = 0
  summaryFocused = false

  online = false
  await sandbox.__hostsTest.loadHosts()
  assert.match(hostList.innerHTML, /Home PC/u)
  assert.deepEqual(detailsOpenCalls, ['open='], 'open details must be restored by host id')
  assert.equal(summaryFocused, true, 'keyboard focus must return to the same row summary')
})

test('hosts.js modals trap Tab, close on Escape, restore focus and mark the background inert', async () => {
  const source = hostsPageSource()
  let active: any = null
  const makeButton = (id: string) => {
    const button: any = {
      id,
      focused: false,
      focus: () => {
        button.focused = true
        active = button
      },
      addEventListener: () => {},
    }
    return button
  }
  const btnCloseAdd = makeButton('btnCloseAdd')
  const btnCancel = makeButton('btnCancelRevoke')
  const btnConfirm = makeButton('btnConfirmRevoke')
  const trigger = makeButton('btnManage')
  const makeModal = (id: string, buttons: any[]) => {
    const classes = new Set<string>()
    const listeners = new Map<string, (event: any) => void>()
    return {
      id,
      classList: {
        add: (c: string) => classes.add(c),
        remove: (c: string) => classes.delete(c),
        contains: (c: string) => classes.has(c),
      },
      addEventListener: (type: string, fn: (event: any) => void) => {
        listeners.set(type, fn)
      },
      querySelectorAll: () => buttons,
      dispatch: (type: string, event: any) => listeners.get(type)?.(event),
    }
  }
  const addModal = makeModal('addModal', [btnCloseAdd])
  const revokeModal = makeModal('revokeModal', [btnCancel, btnConfirm])
  const makeBackground = () => {
    const attrs = new Map<string, string>()
    return {
      inert: false,
      attrs,
      setAttribute: (key: string, value: string) => attrs.set(key, value),
      removeAttribute: (key: string) => attrs.delete(key),
      hasAttribute: (key: string) => attrs.has(key),
      getAttribute: (key: string) => attrs.get(key) ?? null,
    }
  }
  const mainShell = makeBackground()
  const toast = makeBackground()
  const elements = new Map<string, any>()
  const get = (id: string) => {
    if (id === 'addModal') return addModal
    if (id === 'revokeModal') return revokeModal
    if (id === 'btnCloseAdd') return btnCloseAdd
    if (id === 'btnCancelRevoke') return btnCancel
    if (id === 'btnConfirmRevoke') return btnConfirm
    if (id === 'btnManage') return trigger
    if (!elements.has(id)) elements.set(id, hostsPageElement(id))
    return elements.get(id)!
  }
  const document: any = hostsPageDocument(get, {
    body: {},
    querySelectorAll: (selector: string) => (selector === '.hub-shell, .toast' ? [mainShell, toast] : []),
  })
  Object.defineProperty(document, 'activeElement', {
    get: () => active,
    set: (value: any) => {
      active = value
    },
  })
  const sandbox: any = {
    document,
    window: { matchMedia: () => ({ matches: false }) },
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { host: 'relay.example.com', origin: 'https://relay.example.com', assign: () => {} },
    navigator: { language: 'zh-CN' },
    fetch: async () => ({ status: 401, ok: false, json: async () => ({}) }),
    AbortController,
    setTimeout: () => 1,
    clearTimeout: () => {},
  }
  vm.runInNewContext(source, sandbox)
  await flushMicrotasks()

  sandbox.__hostsTest.openModal(revokeModal, trigger)
  assert.equal(active, btnCancel, 'opening a modal focuses its first button')
  assert.equal(revokeModal.classList.contains('open'), true)
  assert.equal(mainShell.inert, true)
  assert.equal(mainShell.getAttribute('inert'), '')
  assert.equal(mainShell.getAttribute('aria-hidden'), 'true')
  assert.equal(toast.getAttribute('aria-hidden'), 'true')

  let prevented = 0
  active = btnConfirm
  revokeModal.dispatch('keydown', {
    key: 'Tab',
    shiftKey: false,
    preventDefault: () => {
      prevented += 1
    },
  })
  assert.equal(active, btnCancel, 'Tab on the last button wraps to the first')
  assert.equal(prevented, 1)

  active = btnCancel
  revokeModal.dispatch('keydown', {
    key: 'Tab',
    shiftKey: true,
    preventDefault: () => {
      prevented += 1
    },
  })
  assert.equal(active, btnConfirm, 'Shift+Tab on the first button wraps to the last')
  assert.equal(prevented, 2)

  revokeModal.dispatch('keydown', { key: 'Escape', preventDefault: () => {}, stopPropagation: () => {} })
  assert.equal(revokeModal.classList.contains('open'), false, 'Escape closes the modal')
  assert.equal(trigger.focused, true, 'closing restores focus to the trigger')
  assert.equal(mainShell.inert, false)
  assert.equal(mainShell.hasAttribute('inert'), false)
  assert.equal(mainShell.hasAttribute('aria-hidden'), false)
  assert.equal(toast.hasAttribute('aria-hidden'), false)
  assert.equal(sandbox.__hostsTest.getState().activeModalId, null)

  sandbox.__hostsTest.openModal(addModal, trigger)
  assert.equal(active, btnCloseAdd)
  sandbox.__hostsTest.closeModal(addModal)
  assert.equal(trigger.focused, true)
})

test('Escape from the revoke confirmation clears pendingRevokeId and lets silent polling continue', async () => {
  const source = hostsPageSource()
  const makeButton = (id: string) => ({ id, addEventListener: () => {}, focus: () => {} })
  const btnCancel = makeButton('btnCancelRevoke')
  const btnConfirm = makeButton('btnConfirmRevoke')
  const trigger = makeButton('btnManage')
  const makeModal = (id: string, buttons: any[]) => {
    const classes = new Set<string>()
    const listeners = new Map<string, (event: any) => void>()
    return {
      id,
      classList: {
        add: (name: string) => classes.add(name),
        remove: (name: string) => classes.delete(name),
        contains: (name: string) => classes.has(name),
      },
      addEventListener: (type: string, fn: (event: any) => void) => {
        listeners.set(type, fn)
      },
      querySelectorAll: () => buttons,
      dispatch: (type: string, event: any) => listeners.get(type)?.(event),
    }
  }
  const revokeModal = makeModal('revokeModal', [btnCancel, btnConfirm])
  const addModal = makeModal('addModal', [])
  const elements = new Map<string, any>()
  const get = (id: string) => {
    if (id === 'revokeModal') return revokeModal
    if (id === 'addModal') return addModal
    if (id === 'btnCancelRevoke') return btnCancel
    if (id === 'btnConfirmRevoke') return btnConfirm
    if (id === 'btnManage') return trigger
    if (!elements.has(id)) elements.set(id, hostsPageElement(id))
    return elements.get(id)!
  }
  let fetchCalls = 0
  const fetchMock = async () => {
    fetchCalls += 1
    return {
      status: 200,
      ok: true,
      json: async () => ({
        deviceId: 'dev-1',
        currentHostId: 'host-a',
        hosts: [{ hostId: 'host-a', name: 'Home PC', fingerprint: '1111222233334444', online: true, current: true }],
      }),
    }
  }
  const document: any = hostsPageDocument(get, { body: {} })
  const sandbox: any = {
    document,
    window: { matchMedia: () => ({ matches: false }) },
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { host: 'relay.example.com', origin: 'https://relay.example.com', assign: () => {} },
    navigator: { language: 'zh-CN' },
    fetch: fetchMock,
    AbortController,
    setTimeout: () => 1,
    clearTimeout: () => {},
  }
  vm.runInNewContext(source, sandbox)
  await flushMicrotasks()
  assert.equal(fetchCalls, 1)

  get('hostList').dispatch('click', {
    target: {
      closest: (selector: string) =>
        selector === '[data-revoke]'
          ? { getAttribute: (name: string) => (name === 'data-revoke' ? 'host-a' : null) }
          : null,
    },
  })
  assert.equal(sandbox.__hostsTest.getState().pendingRevokeId, 'host-a')
  assert.equal(revokeModal.classList.contains('open'), true)

  revokeModal.dispatch('keydown', { key: 'Escape', preventDefault: () => {}, stopPropagation: () => {} })
  assert.equal(sandbox.__hostsTest.getState().pendingRevokeId, null)
  assert.equal(revokeModal.classList.contains('open'), false)
  assert.equal(trigger.focus !== undefined, true)

  await sandbox.__hostsTest.loadHosts({ silent: true })
  assert.equal(fetchCalls, 2, 'silent polling must continue after Escape closes the revoke modal')
})

test('hosts.css makes the hidden attribute win over inline-flex buttons', () => {
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../web/hosts.css'), 'utf8')
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/u)
})

const V1_HOSTS = `CREATE TABLE hosts (
  host_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  identity_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  client_version TEXT NOT NULL,
  credential_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER
)`

async function makeLegacyDatabase(boundHostId: boolean): Promise<{ dir: string; path: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-relay-migrate-'))
  const path = join(dir, 'remote-server.sqlite')
  const sqlite = new DatabaseSync(path)
  sqlite.exec(
    'CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)',
  )
  sqlite.exec(V1_HOSTS)
  sqlite.exec(`CREATE TABLE devices (
    device_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    platform TEXT NOT NULL,
    identity_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER
  )`)
  sqlite.exec(`CREATE TABLE device_sessions (
    credential_hash TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
    bound_origin TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER,
    expires_at INTEGER NOT NULL${boundHostId ? ', bound_host_id TEXT REFERENCES hosts(host_id) ON DELETE CASCADE' : ''}
  )`)
  sqlite
    .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, ?, ?)')
    .run('initial', Date.now())
  sqlite.close()
  return { dir, path }
}

test('a v1 database upgrades to v2 and gains the bound_host_id column', async () => {
  const fixture = await makeLegacyDatabase(false)
  try {
    const db = new Database(fixture.path)
    try {
      const columns = db.sqlite.prepare('PRAGMA table_info(device_sessions)').all() as Array<{ name: string }>
      assert.equal(
        columns.some((column) => column.name === 'bound_host_id'),
        true,
      )
      const versions = db.sqlite
        .prepare('SELECT version, name FROM schema_migrations ORDER BY version')
        .all() as Array<{ version: number; name: string }>
      assert.deepEqual(
        versions.map((row) => ({ version: Number(row.version), name: row.name })),
        [
          { version: 1, name: 'initial' },
          { version: 2, name: 'bind-sessions-to-host' },
        ],
      )
    } finally {
      db.close()
    }
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})

test('migration v2 is idempotent when the column exists but its version row is missing', async () => {
  const fixture = await makeLegacyDatabase(true)
  try {
    const first = new Database(fixture.path)
    try {
      const columns = first.sqlite.prepare('PRAGMA table_info(device_sessions)').all() as Array<{ name: string }>
      assert.equal(columns.filter((column) => column.name === 'bound_host_id').length, 1)
      const marker = first.sqlite.prepare('SELECT version, name FROM schema_migrations WHERE version = 2').get() as
        | { version: number; name: string }
        | undefined
      assert.equal(marker?.name, 'bind-sessions-to-host')
    } finally {
      first.close()
    }
    const second = new Database(fixture.path)
    try {
      const columns = second.sqlite.prepare('PRAGMA table_info(device_sessions)').all() as Array<{ name: string }>
      assert.equal(columns.filter((column) => column.name === 'bound_host_id').length, 1)
      const count = second.sqlite
        .prepare('SELECT COUNT(*) AS count FROM schema_migrations WHERE version = 2')
        .get() as { count: number }
      assert.equal(Number(count.count), 1)
    } finally {
      second.close()
    }
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})
