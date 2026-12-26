import { createOutboundProxy } from '../outbound-proxy.js'
import type { PublicNodeConfig, PublicNodeRecord } from '../public-node-config.js'
import { PUBLIC_NODE_PROTOCOL_V2, detectPublicNode, type PublicNodeDetection } from '../public-node.js'
import { DOWNGRADE_CHECK, IDENTITY_CHANGE_CHECK, IDENTITY_CHANGE_ERROR } from './types.js'

export interface PublicNodeDeps {
  nodeStore: () => PublicNodeConfig
  resolveProxy?: () => Promise<string | undefined>
  reconcile: () => Promise<void>
  clearUnregisterNoticeIfOrigin: (origin: string) => void
  onSelectGatewayDomain: (url: string) => Promise<void>
  onSwitchToServiceNode: () => Promise<void>
  onRemoveGatewayNode: (origin: string, selected?: boolean) => Promise<void>
  onRemoveServiceNode: (origin: string, selected?: boolean) => Promise<void>
  onForgetNonServiceNode: (origin: string) => Promise<void>
  onPruneDevicesForOrigin: (origin: string) => void
  onRestartPublicGateway: () => Promise<void>
  isPublicActiveAndBusy: () => { enabledPublic: boolean; busy: boolean }
}

async function detectWithProxy(deps: PublicNodeDeps, url: string): Promise<PublicNodeDetection> {
  const address = await deps.resolveProxy?.()
  if (!address) return detectPublicNode(url)
  const proxy = createOutboundProxy(address)
  try {
    return await detectPublicNode(url, { fetch: (target, init) => proxy.fetch(target, init) })
  } finally {
    await proxy.close().catch(() => undefined)
  }
}

export async function handleAddPublicNode(deps: PublicNodeDeps, input: Record<string, unknown>): Promise<unknown> {
  const store = deps.nodeStore()
  const url = typeof input.url === 'string' ? input.url.trim() : ''
  if (!url) throw new Error('请填写自建服务器地址。')
  const detected = await detectWithProxy(deps, url)
  if (!detected.ok) return { ok: false, message: detected.message }
  // A protocol-2 service node may advertise a placeholder identity until this Host registers
  // there, so this only records what the node published; ServiceNode asserts the real hostId
  // during registration. The record is written only after a successful probe.
  if (store.list().some((record) => record.url === detected.node.url))
    return { ok: false, message: '该自建服务器已存在。' }
  const record = store.add({
    url: detected.node.url,
    kind: detected.node.kind,
    name: detected.node.name,
    version: detected.node.version,
    protocol: detected.node.protocol,
    capabilities: detected.node.capabilities,
    node: detected.node.node,
    hostId: detected.node.hostId,
    fingerprint: detected.node.fingerprint,
    pending: false,
  })
  deps.clearUnregisterNoticeIfOrigin(record.url)
  return { ok: true, node: record }
}

export async function handleCheckPublicNode(deps: PublicNodeDeps, input: Record<string, unknown>): Promise<unknown> {
  const store = deps.nodeStore()
  const id = String(input.id ?? '')
  const record = store.list().find((item) => item.id === id)
  if (!record) throw new Error('自建服务器不存在。')
  const detected = await detectWithProxy(deps, record.url)
  const checkedAt = Date.now()
  if (!detected.ok) {
    store.update(id, { lastCheckAt: checkedAt, lastCheckOk: false, lastCheckError: detected.message })
    return { ok: false, message: detected.message }
  }
  const found = detected.node
  // Rule 5: a confirmed protocol-2 node never falls back to the flat protocol-1 shape in silence.
  if (found.protocol !== PUBLIC_NODE_PROTOCOL_V2) {
    if (record.node !== null) {
      store.update(id, { lastCheckAt: checkedAt, lastCheckOk: false, lastCheckError: DOWNGRADE_CHECK })
      return { ok: false, message: DOWNGRADE_CHECK }
    }
    if (record.identityChange !== null) {
      store.update(id, { lastCheckAt: checkedAt, lastCheckOk: false, lastCheckError: IDENTITY_CHANGE_CHECK })
      return { ok: false, message: IDENTITY_CHANGE_ERROR }
    }
    const flat =
      found.hostId !== null && found.fingerprint !== null ? { id: found.hostId, fingerprint: found.fingerprint } : null
    if (!flat) return { ok: false, message: '节点身份无效：协议 1 的发现文档缺少 hostId 或 fingerprint。' }
    // A recorded flat identity is never overwritten by a different one: record the change and block.
    if (
      (record.hostId !== null && record.hostId !== flat.id) ||
      (record.fingerprint !== null && record.fingerprint !== flat.fingerprint)
    ) {
      store.markIdentityChange(id, flat)
      store.update(id, { lastCheckAt: checkedAt, lastCheckOk: false, lastCheckError: IDENTITY_CHANGE_CHECK })
      await deps.reconcile()
      return { ok: false, message: IDENTITY_CHANGE_CHECK }
    }
    const node = store.update(id, {
      url: found.url,
      kind: found.kind,
      name: found.name,
      version: found.version,
      protocol: 1,
      capabilities: found.capabilities,
      hostId: flat.id,
      fingerprint: flat.fingerprint,
      lastCheckAt: checkedAt,
      lastCheckOk: true,
      lastCheckError: null,
      pending: false,
    })
    await deps.reconcile()
    return { ok: true, node }
  }
  const identity = found.node
  if (!identity) return { ok: false, message: '节点身份无效：协议 2 的发现文档缺少 node 身份对象。' }
  // Already waiting for a user decision: never rotate the recorded identity on our own.
  if (record.identityChange !== null) {
    store.update(id, { lastCheckAt: checkedAt, lastCheckOk: false, lastCheckError: IDENTITY_CHANGE_CHECK })
    return { ok: false, message: IDENTITY_CHANGE_ERROR }
  }
  // Rule 3: a different identity is recorded beside the old one and blocks the node until confirmed.
  if (record.node !== null && record.node.id !== identity.id) {
    store.markIdentityChange(id, identity)
    store.update(id, { lastCheckAt: checkedAt, lastCheckOk: false, lastCheckError: IDENTITY_CHANGE_CHECK })
    await deps.reconcile()
    return { ok: false, message: IDENTITY_CHANGE_CHECK }
  }
  // Rule 2: a protocol-2 answer may only replace a flat protocol-1 identity when the two
  // identity values match; otherwise it is a new key that needs explicit confirmation.
  if (record.node === null) {
    const sameFlat =
      record.protocol === 1 && record.hostId === identity.id && record.fingerprint === identity.fingerprint
    if (record.protocol === 1 && !sameFlat) {
      store.markIdentityChange(id, identity)
      store.update(id, { lastCheckAt: checkedAt, lastCheckOk: false, lastCheckError: IDENTITY_CHANGE_CHECK })
      await deps.reconcile()
      return { ok: false, message: IDENTITY_CHANGE_CHECK }
    }
    store.adoptIdentity(id, identity)
  }
  const node = store.update(id, {
    url: found.url,
    kind: found.kind,
    name: found.name,
    version: found.version,
    protocol: 2,
    capabilities: found.capabilities,
    hostId: null,
    fingerprint: null,
    lastCheckAt: checkedAt,
    lastCheckOk: true,
    lastCheckError: null,
    pending: false,
  })
  await deps.reconcile()
  return { ok: true, node }
}

export async function handleConfirmPublicNodeIdentity(
  deps: PublicNodeDeps,
  input: Record<string, unknown>,
): Promise<unknown> {
  const store = deps.nodeStore()
  const id = String(input.id ?? '')
  const confirmed = store.confirmIdentity(id)
  // Confirmation is already durable, so every outcome below must sync the running tunnel to the record.
  const finish = async (node: PublicNodeRecord) => {
    await deps.reconcile()
    return { ok: true, node }
  }
  // Re-probe once so the panel shows a fresh state. The confirmation already happened, so a
  // failed probe only lands in the check fields and never undoes it.
  const detected = await detectWithProxy(deps, confirmed.url)
  const checkedAt = Date.now()
  if (!detected.ok) {
    return finish(store.update(id, { lastCheckAt: checkedAt, lastCheckOk: false, lastCheckError: detected.message }))
  }
  const found = detected.node
  if (found.protocol !== PUBLIC_NODE_PROTOCOL_V2) {
    if (confirmed.node === null) {
      const flat =
        found.hostId !== null && found.fingerprint !== null
          ? { id: found.hostId, fingerprint: found.fingerprint }
          : null
      if (!flat || confirmed.hostId !== flat.id || confirmed.fingerprint !== flat.fingerprint) {
        if (flat) store.markIdentityChange(id, flat)
        return finish(
          store.update(id, {
            lastCheckAt: checkedAt,
            lastCheckOk: false,
            lastCheckError: IDENTITY_CHANGE_CHECK,
          }),
        )
      }
      return finish(
        store.update(id, {
          url: found.url,
          kind: found.kind,
          name: found.name,
          version: found.version,
          protocol: 1,
          capabilities: found.capabilities,
          hostId: flat.id,
          fingerprint: flat.fingerprint,
          lastCheckAt: checkedAt,
          lastCheckOk: true,
          lastCheckError: null,
          pending: false,
        }),
      )
    }
    return finish(store.update(id, { lastCheckAt: checkedAt, lastCheckOk: false, lastCheckError: DOWNGRADE_CHECK }))
  }
  const identity = found.node
  if (!identity) return finish(confirmed)
  // The node changed again between confirmation and the probe: record the new change instead of
  // pretending the confirmed identity still matches.
  if (confirmed.node !== null && identity.id !== confirmed.node.id) {
    store.markIdentityChange(id, identity)
    return finish(
      store.update(id, {
        lastCheckAt: checkedAt,
        lastCheckOk: false,
        lastCheckError: IDENTITY_CHANGE_CHECK,
      }),
    )
  }
  // A protocol-1 confirmation does not authorize an unrelated protocol-2 key observed right
  // after it. Matching flat values may upgrade in place; a different identity is a new change.
  if (confirmed.node === null) {
    const sameFlat =
      confirmed.protocol === 1 && confirmed.hostId === identity.id && confirmed.fingerprint === identity.fingerprint
    if (!sameFlat) {
      store.markIdentityChange(id, identity)
      return finish(
        store.update(id, {
          lastCheckAt: checkedAt,
          lastCheckOk: false,
          lastCheckError: IDENTITY_CHANGE_CHECK,
        }),
      )
    }
    store.adoptIdentity(id, identity)
  }
  const node = store.update(id, {
    url: found.url,
    kind: found.kind,
    name: found.name,
    version: found.version,
    protocol: 2,
    capabilities: found.capabilities,
    hostId: null,
    fingerprint: null,
    lastCheckAt: checkedAt,
    lastCheckOk: true,
    lastCheckError: null,
    pending: false,
  })
  return finish(node)
}

export async function handleSetCurrentPublicNode(
  deps: PublicNodeDeps,
  input: Record<string, unknown>,
): Promise<PublicNodeRecord> {
  const store = deps.nodeStore()
  const id = String(input.id ?? '')
  const record = store.list().find((item) => item.id === id)
  if (!record) throw new Error('自建服务器不存在。')
  // An unconfirmed identity change means the node the user chose may not be the node at that
  // address any more; it cannot become the current node.
  if (record.identityChange !== null) throw new Error(IDENTITY_CHANGE_ERROR)
  const { enabledPublic, busy } = deps.isPublicActiveAndBusy()
  if (busy) throw new Error('请等待当前连接操作完成。')
  // A gateway node's public entry still rides on the saved domain; a service node's entry is the
  // tunnel itself and leaves PublicAccess alone (clearing any domain owned by a saved gateway node).
  if (record.kind === 'gateway') await deps.onSelectGatewayDomain(record.url)
  else if (record.kind === 'service') await deps.onSwitchToServiceNode()
  store.setCurrent(id)
  if (enabledPublic) await deps.onRestartPublicGateway()
  return record
}

export async function handleRemovePublicNode(
  deps: PublicNodeDeps,
  input: Record<string, unknown>,
): Promise<{ origin: string }> {
  const store = deps.nodeStore()
  const id = String(input.id ?? '')
  if (deps.isPublicActiveAndBusy().busy) throw new Error('请等待当前连接操作完成。')
  const record = store.list().find((item) => item.id === id)
  const selected = store.current === id
  const removed = store.remove(id)
  if (!removed) throw new Error('自建服务器不存在。')
  try {
    if (record?.kind === 'service') await deps.onRemoveServiceNode(removed.origin, selected)
    else {
      try {
        if (record?.kind === 'gateway') await deps.onRemoveGatewayNode(removed.origin, selected)
      } finally {
        await deps.onForgetNonServiceNode(removed.origin)
      }
    }
  } finally {
    deps.onPruneDevicesForOrigin(removed.origin)
    await deps.reconcile()
  }
  return removed
}
