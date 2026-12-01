import * as React from 'react'
import { expect, it, vi } from 'vitest'
import { PublicTab } from '../src/client/components/PublicTab.js'
import type { PublicNode, Status } from '../src/client/model.js'
import { isConnectionAction, statusSnapshotKey } from '../src/client/useRemotePanel.js'

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, () => {}],
  useEffect: () => {},
  useCallback: (callback: unknown) => callback,
  useSyncExternalStore: () => undefined,
}))

function findButtons(node: React.ReactNode): Array<{ text: string; pressed?: boolean }> {
  const out: Array<{ text: string; pressed?: boolean }> = []
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement<{ children?: React.ReactNode; 'aria-pressed'?: boolean }>(child)) continue
    if (child.type === 'button') {
      const text = React.Children.toArray(child.props.children)
        .filter((c) => typeof c === 'string')
        .join('')
      out.push({ text, pressed: child.props['aria-pressed'] })
    }
    if (child.props.children) out.push(...findButtons(child.props.children))
  }
  return out
}

const now = 1_800_000_000_000
const status: Status = {
  enabled: true,
  busy: false,
  mode: 'lan',
  autoStart: false,
  proxyConfigured: false,
  publicPort: 443,
  node: { name: 'Desktop', kind: 'gateway', protocol: 2, fingerprint: 'fingerprint', fingerprintGroups: 'FING' },
  repairRequired: 0,
  phase: 'ready',
  gatewayPort: 1234,
  local: true,
  expiresAt: now + 5_000,
  links: [{ base: 'http://192.168.0.3:1234' }],
  requests: [{ id: 'phone', name: 'Phone', via: 'lan', nodeConfirmed: true, expiresAt: now + 5_000 }],
  devices: [],
  lanHint: '',
}

it('uses the same snapshot for identical polls and notices nested changes', () => {
  const next = structuredClone(status)
  expect(statusSnapshotKey(next, now + 2_000)).toBe(statusSnapshotKey(status, now))
  next.requests[0]!.name = 'Renamed phone'
  expect(statusSnapshotKey(next, now + 2_000)).not.toBe(statusSnapshotKey(status, now))
})

it('updates an unchanged status when the pairing ticket or certificate crosses a time boundary', () => {
  expect(statusSnapshotKey(status, now + 5_000)).not.toBe(statusSnapshotKey(status, now + 4_999))

  const withCertificate: Status = {
    ...status,
    certificate: { expiresAt: now + 1_000, selfSigned: false, pending: false, restartRequired: false },
    lanTls: { expiresAt: now + 2_000 + 30 * 24 * 3600_000 },
  }
  expect(statusSnapshotKey(withCertificate, now + 1_000)).not.toBe(statusSnapshotKey(withCertificate, now + 999))
  expect(statusSnapshotKey(withCertificate, now + 2_000)).not.toBe(statusSnapshotKey(withCertificate, now + 1_999))
})

it('only treats connection lifecycle actions as busy for the top status badge', () => {
  for (const action of ['start', 'stop', 'switch', 'quickPublicStart', 'quickPublicStop']) {
    expect(isConnectionAction(action)).toBe(true)
  }
  for (const action of ['', 'rename', 'preferences', 'checkPublicNode', 'refresh', 'revoke']) {
    expect(isConnectionAction(action)).toBe(false)
  }
})

it('defaults PublicTab to relay view when currentNode is a service node and domain otherwise', () => {
  const serviceNode: PublicNode = {
    id: 'svc-1',
    url: 'https://relay.example.com',
    kind: 'service',
    name: 'My Relay',
    version: '0.9.0',
    protocol: 2,
    capabilities: ['pairing'],
    hostId: null,
    fingerprint: '0123456789abcdef0123456789abcdef',
    node: { id: 'node-id', fingerprint: '0123456789abcdef0123456789abcdef', publicKey: 'pk' },
    identityChange: null,
    addedAt: now,
    lastCheckAt: now,
    lastCheckOk: true,
    lastCheckError: null,
    pending: false,
  }
  const baseProps = {
    state: { ...status, mode: 'public' as const, publicNodes: { current: serviceNode.id, list: [serviceNode] } },
    domainInput: { current: null },
    disabled: false,
    workingAction: '',
    workingNode: '',
    feedback: null,
    copy: async () => {},
    setPublicEnabled: async () => {},
    act: async () => true,
  }
  const relayButtons = findButtons(PublicTab({ ...baseProps, currentNode: serviceNode }))
  expect(relayButtons.find((b) => b.text.includes('自托管中继'))?.pressed).toBe(true)
  expect(relayButtons.find((b) => b.text.includes('固定公网域名'))?.pressed).toBe(false)

  const domainButtons = findButtons(PublicTab({ ...baseProps, currentNode: null }))
  expect(domainButtons.find((b) => b.text.includes('固定公网域名'))?.pressed).toBe(true)
  expect(domainButtons.find((b) => b.text.includes('自托管中继'))?.pressed).toBe(false)
})
