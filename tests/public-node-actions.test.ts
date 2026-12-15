import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { handleConfirmPublicNodeIdentity, type PublicNodeDeps } from '../src/host/public-node-actions.js'
import { identityOfPublicKey } from '../src/host-identity.js'
import { PublicNodeConfig } from '../src/public-node-config.js'

afterEach(() => {
  vi.restoreAllMocks()
})

it('confirms an upgraded protocol-1 record as protocol-2 and reconciles', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'dsh-rc-node-actions-'))
  try {
    const store = new PublicNodeConfig({ file: join(folder, 'public-nodes.json') })
    const added = store.add({
      url: 'https://node.example.com',
      kind: 'gateway',
      name: '旧节点',
      version: '0.5.1',
      protocol: 1,
      capabilities: ['pairing'],
      hostId: 'A'.repeat(43),
      fingerprint: 'a'.repeat(32),
      pending: false,
    })
    store.markIdentityChange(added.id, { id: 'B'.repeat(43), fingerprint: 'b'.repeat(32) })
    const der = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' })
    const derived = identityOfPublicKey(der)
    const node = { id: derived.hostId, fingerprint: derived.fingerprint, publicKey: der.toString('base64url') }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        protocol: 2,
        kind: 'gateway',
        name: '新节点',
        version: '2.0.0',
        capabilities: ['pairing'],
        node,
        hostId: node.id,
        fingerprint: node.fingerprint,
      }),
    )
    const reconcile = vi.fn(async () => {})
    const deps = { nodeStore: () => store, reconcile } as unknown as PublicNodeDeps

    const confirmed = (await handleConfirmPublicNodeIdentity(deps, { id: added.id })) as {
      ok: boolean
      node: Record<string, unknown>
    }
    expect(confirmed).toMatchObject({ ok: true })
    expect(confirmed.node).toMatchObject({
      protocol: 2,
      node,
      hostId: null,
      fingerprint: null,
      identityChange: null,
      lastCheckOk: true,
      lastCheckError: null,
    })
    expect(reconcile).toHaveBeenCalledTimes(1)
    expect(store.list()[0]).toMatchObject({ protocol: 2, node, identityChange: null })
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
