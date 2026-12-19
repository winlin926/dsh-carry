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

it('requires a second confirmation before adopting a new protocol-2 key for a protocol-1 record', async () => {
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
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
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

    const first = (await handleConfirmPublicNodeIdentity(deps, { id: added.id })) as {
      ok: boolean
      node: Record<string, unknown>
    }
    expect(first).toMatchObject({ ok: true })
    expect(first.node).toMatchObject({
      protocol: 1,
      node: null,
      hostId: 'B'.repeat(43),
      fingerprint: 'b'.repeat(32),
      identityChange: { to: node },
      lastCheckOk: false,
      lastCheckError: '节点身份已变化，需要重新确认。',
    })
    expect(reconcile).toHaveBeenCalledTimes(1)
    expect(store.list()[0]).toMatchObject({ protocol: 1, identityChange: { to: node } })

    const second = (await handleConfirmPublicNodeIdentity(deps, { id: added.id })) as {
      ok: boolean
      node: Record<string, unknown>
    }
    expect(second).toMatchObject({ ok: true })
    expect(second.node).toMatchObject({
      protocol: 2,
      node,
      hostId: null,
      fingerprint: null,
      identityChange: null,
      lastCheckOk: true,
      lastCheckError: null,
    })
    expect(reconcile).toHaveBeenCalledTimes(2)
    expect(store.list()[0]).toMatchObject({ protocol: 2, node, identityChange: null })
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
