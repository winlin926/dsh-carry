import { NODE_API, type HostRegistrationResult } from '../../../../src/remote/node-api.js'
import { HOST_ID_PATTERN } from '../../../../src/remote/node-api.js'
import { hostRegistrationSchema } from '../../contract.js'
import { ApiError, rateLimited } from '../../errors.js'
import { createToken, deriveHostIdentity, hashToken, verifyHostRegistrationProof } from '../../identity.js'
import type { AppServices } from '../../services.js'
import type { Router } from '../router.js'
import { baseHeaders, readJsonBody, sendJson } from '../util.js'

/**
 * Host lifecycle: registration returns an opaque credential (only its hash is
 * stored) and device relationships are scoped to the caller's cookie. There is
 * no registration token: `POST /v1/hosts` is open, rate limited, and grants no
 * access beyond the newly created Host's own credential.
 */
export function registerHostRoutes(router: Router, services: AppServices): void {
  const { config, nodeIdentity, repos, auth, limiter, tunnelProxy, tunnel, logger } = services

  router.add('POST', NODE_API.hosts.pattern, async (ctx) => {
    const decision = limiter.take('host-registration', ctx.ip, config.limits.hostRegistration)
    if (!decision.allowed) throw rateLimited(decision.retryAfterMs)
    const body = await readJsonBody(ctx.req)
    const parsed = hostRegistrationSchema.safeParse(body)
    if (!parsed.success) {
      throw ApiError.badRequest('INVALID_REQUEST', parsed.error.issues[0]?.message ?? 'Invalid Host registration body.')
    }
    const { deviceId, name, identityKey, clientVersion, proof } = parsed.data
    // Throws 400 INVALID_IDENTITY_KEY when the DER is not a valid SPKI public key.
    const identity = deriveHostIdentity(identityKey)
    if (proof === undefined) {
      throw new ApiError(
        426,
        'CLIENT_UPGRADE_REQUIRED',
        'This relay requires signed host registration. Please update the DSH Carry desktop plugin and retry.',
      )
    }
    if (!verifyHostRegistrationProof({ deviceId, name, identityKey, clientVersion, proof })) {
      throw ApiError.unauthorized('HOST_PROOF_INVALID', 'The host registration proof is not valid.')
    }
    // A host-id-shaped deviceId belongs to the identity-key namespace: only its own derived Host id may be used.
    // Legacy ULID/UUID device ids stay accepted for older plugins, but can never occupy another Host's id.
    if (HOST_ID_PATTERN.test(deviceId) && deviceId !== identity.hostId) {
      throw ApiError.badRequest('HOST_DEVICE_ID_MISMATCH', 'deviceId must equal the Host id derived from identityKey.')
    }
    const existing = repos.findHostByDeviceId(deviceId)
    if (existing) throw ApiError.conflict('HOST_ALREADY_REGISTERED', 'This device id is already registered.')
    if (repos.findHostByIdentityKey(identityKey)) {
      throw ApiError.conflict('IDENTITY_IN_USE', 'This identity key is already registered.')
    }
    const credential = createToken(48)
    try {
      repos.insertHost({
        hostId: identity.hostId,
        deviceId,
        name,
        identityKey,
        fingerprint: identity.fingerprint,
        clientVersion,
        credentialHash: hashToken(credential.token),
        createdAt: Date.now(),
      })
    } catch {
      throw ApiError.conflict('HOST_ALREADY_REGISTERED', 'This Host is already registered.')
    }
    logger.info({ event: 'host.registered', hostId: identity.hostId, deviceId })
    sendJson(
      ctx.res,
      201,
      {
        credential: credential.token,
        host: { hostId: identity.hostId, deviceId, name, fingerprint: identity.fingerprint },
      } satisfies HostRegistrationResult,
      { head: ctx.head },
    )
  })

  router.add('GET', NODE_API.hosts.pattern, (ctx) => {
    const context = auth.requireSession(ctx.req, ctx.res)
    const rows = repos.listRelationshipsForDevice(context.device.device_id)
    const bound = context.session.bound_host_id
    const currentHostId =
      bound && rows.some((row) => row.host_id === bound) ? bound : rows.length === 1 ? (rows[0]?.host_id ?? null) : null
    const hosts = rows.flatMap((relationship) => {
      const host = repos.findHostById(relationship.host_id)
      if (!host) return []
      return [
        {
          hostId: host.host_id,
          deviceId: host.device_id,
          name: host.name,
          fingerprint: host.fingerprint,
          pairedAt: relationship.created_at,
          status: 'active' as const,
          online: tunnel.isHostOnline(host.host_id),
          current: host.host_id === currentHostId,
        },
      ]
    })
    sendJson(
      ctx.res,
      200,
      {
        hosts,
        deviceId: context.device.device_id,
        currentHostId,
        node: {
          name: config.nodeName,
          fingerprint: nodeIdentity.fingerprint,
          version: config.nodeVersion,
        },
      },
      { head: ctx.head },
    )
  })

  router.add('POST', NODE_API.hostSelect.pattern, (ctx) => {
    const context = auth.requireSession(ctx.req, ctx.res)
    const hostId = ctx.params.hostId ?? ''
    const host = repos.findHostById(hostId)
    if (!host) throw ApiError.notFound('HOST_NOT_FOUND', 'The Host is not registered on this node.')
    const relationship = repos.findRelationship(hostId, context.device.device_id)
    if (!relationship || relationship.revoked_at !== null) {
      throw ApiError.forbidden('RELATIONSHIP_NOT_FOUND', 'There is no active pairing with this Host.')
    }
    const previousHostId = context.session.bound_host_id
    repos.updateSessionHost(context.session.credential_hash, hostId)
    if (previousHostId && previousHostId !== hostId) {
      tunnelProxy.closeDeviceOnHost(previousHostId, context.device.device_id)
    }
    logger.info({ event: 'session.host.selected', hostId, previousHostId, deviceId: context.device.device_id })
    sendJson(ctx.res, 200, { ok: true, hostId, redirect: '/' }, { head: ctx.head })
  })

  router.add('DELETE', NODE_API.hostDevice.pattern, async (ctx) => {
    const context = auth.requireSession(ctx.req, ctx.res)
    const hostId = ctx.params.hostId ?? ''
    const deviceId = ctx.params.deviceId ?? ''
    if (deviceId !== context.device.device_id) {
      throw ApiError.forbidden('FORBIDDEN', 'A device may only revoke its own relationship.')
    }
    const host = repos.findHostById(hostId)
    if (!host) throw ApiError.notFound('HOST_NOT_FOUND', 'The Host is not registered on this node.')
    repos.transaction(() => {
      const relationship = repos.findRelationship(hostId, deviceId)
      if (!relationship || relationship.revoked_at !== null) {
        throw ApiError.notFound('RELATIONSHIP_NOT_FOUND', 'There is no active pairing with this Host.')
      }
      repos.revokeRelationship(hostId, deviceId, Date.now())
      repos.deleteSessionsForHostDevice(hostId, deviceId)
    })
    tunnelProxy.closeDeviceOnHost(hostId, deviceId)
    if (tunnel.supportsDirect(hostId)) tunnel.sendHostFrame(hostId, { t: 'pair.revoked', clientDeviceId: deviceId })
    logger.info({ event: 'relationship.revoked', hostId, deviceId })
    sendJson(ctx.res, 200, { ok: true, hostId, deviceId }, { head: ctx.head })
  })

  // A Host may delete its own registration. This is the counterpart of "remove this computer" in the
  // plugin: without it the node would keep the row and reject a later registration of the same host.
  router.add('DELETE', NODE_API.host.pattern, async (ctx) => {
    const caller = auth.authenticateHostRequest(ctx.req)
    const hostId = ctx.params.hostId ?? ''
    const target = repos.findHostById(hostId)
    if (!target) throw ApiError.notFound('HOST_NOT_FOUND', 'The Host is not registered on this node.')
    if (caller.host_id !== hostId) throw ApiError.forbidden('FORBIDDEN', 'A Host may only unregister itself.')
    const deleted = repos.deleteHost(hostId)
    tunnel.disconnectHost(hostId, 'host unregistered')
    logger.info({ event: 'host.unregistered', hostId, ...deleted })
    ctx.res.writeHead(204, baseHeaders())
    ctx.res.end()
  })
}
