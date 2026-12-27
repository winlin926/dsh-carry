import { LocalizedManageError } from '../shared/manage-contract.js'
import { createOutboundProxy } from '../outbound-proxy.js'
import type { PublicNodeConfig, PublicNodeRecord } from '../public-node-config.js'
import { detectPublicNode, type PublicNodeDetection, type PublicNodeErrorCode } from '../public-node.js'
import { DOWNGRADE_CHECK, IDENTITY_CHANGE_CHECK, IDENTITY_CHANGE_ERROR } from './types.js'

const discoveryErrors: Record<PublicNodeErrorCode, string> = {
  'bad-url': 'Enter a valid server URL.',
  'not-https': 'The server must use HTTPS.',
  unreachable: 'Cannot reach the server. Check the address and network.',
  redirect: 'Use the final server address without redirects.',
  'bad-tls': 'Check the server certificate and domain.',
  'bad-identity': 'The server did not provide a valid identity. Check its address and version.',
  'bad-protocol': 'The server uses an incompatible protocol. Check its version.',
  'bad-kind': 'This server type is not supported.',
  'bad-capability': 'The server does not support the required features.',
  'bad-response': 'Invalid server response. Check the server address and version.',
}

function nodeFailure(code: PublicNodeErrorCode | 'duplicate' | 'identity-change' | 'downgrade', message: string) {
  const en =
    code === 'duplicate'
      ? 'This server has already been added.'
      : code === 'identity-change'
        ? 'The server identity changed. Check its fingerprint before continuing.'
        : code === 'downgrade'
          ? 'The server protocol changed. Verify the server identity before reconnecting.'
          : discoveryErrors[code]
  return { ok: false, code, message, localized: { zh: message, en } }
}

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
  if (!url) throw new LocalizedManageError('INVALID_INPUT', '请填写自建服务器地址。', 'Enter the server address.')
  const detected = await detectWithProxy(deps, url)
  if (!detected.ok) return nodeFailure(detected.code, detected.message)
  if (store.list().some((record) => record.url === detected.node.url))
    return nodeFailure('duplicate', '该自建服务器已存在。')
  const record = store.add(detected.node)
  deps.clearUnregisterNoticeIfOrigin(record.url)
  return { ok: true, node: record }
}

export async function handleCheckPublicNode(deps: PublicNodeDeps, input: Record<string, unknown>, confirm = false) {
  const store = deps.nodeStore()
  const id = String(input.id ?? '')
  // Confirmation is durable even when the follow-up check fails or finds another key.
  const record = confirm ? store.confirmIdentity(id) : store.get(id)
  if (!record)
    throw new LocalizedManageError(
      'INVALID_INPUT',
      '自建服务器不存在。',
      'This server was removed. Select another server.',
    )
  const result = await detectWithProxy(deps, record.url)
  const node = store.recordProbe(id, result)
  if (confirm || node.lastCheckOk || (!record.identityChange && node.identityChange)) await deps.reconcile()
  if (confirm || node.lastCheckOk) return { ok: true, node }
  if (!result.ok) return nodeFailure(result.code, result.message)
  if (node.node && result.node.protocol === 1) return nodeFailure('downgrade', DOWNGRADE_CHECK)
  return nodeFailure('identity-change', record.identityChange ? IDENTITY_CHANGE_ERROR : IDENTITY_CHANGE_CHECK)
}

export async function handleSetCurrentPublicNode(
  deps: PublicNodeDeps,
  input: Record<string, unknown>,
): Promise<PublicNodeRecord> {
  const store = deps.nodeStore()
  const id = String(input.id ?? '')
  const record = store.get(id)
  if (!record)
    throw new LocalizedManageError(
      'INVALID_INPUT',
      '自建服务器不存在。',
      'This server was removed. Select another server.',
    )
  // An unconfirmed identity change means the node the user chose may not be the node at that
  // address any more; it cannot become the current node.
  if (record.identityChange !== null)
    throw new LocalizedManageError(
      'INVALID_INPUT',
      IDENTITY_CHANGE_ERROR,
      'The server identity changed. Check its fingerprint before continuing.',
    )
  const { enabledPublic, busy } = deps.isPublicActiveAndBusy()
  if (busy)
    throw new LocalizedManageError(
      'INVALID_INPUT',
      '请等待当前连接操作完成。',
      'Wait for the current connection change to finish.',
    )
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
  if (deps.isPublicActiveAndBusy().busy)
    throw new LocalizedManageError(
      'INVALID_INPUT',
      '请等待当前连接操作完成。',
      'Wait for the current connection change to finish.',
    )
  const record = store.get(id)
  const selected = store.current === id
  const removed = store.remove(id)
  if (!removed)
    throw new LocalizedManageError(
      'INVALID_INPUT',
      '自建服务器不存在。',
      'This server was removed. Select another server.',
    )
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
