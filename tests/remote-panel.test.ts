import * as React from 'react'
import { expect, it, vi } from 'vitest'
import { PublicTab } from '../src/client/components/PublicTab.js'
import { QuickPublicCard } from '../src/client/components/QuickPublicCard.js'
import type { PublicNode, Status } from '../src/client/model.js'
import {
  isConnectionAction,
  isRemotePanelMounted,
  setRemotePanelMounted,
  statusSnapshotKey,
  subscribeRemotePanelMounted,
} from '../src/client/useRemotePanel.js'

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

function findElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): React.ReactElement<Record<string, unknown>>[] {
  const out: React.ReactElement<Record<string, unknown>>[] = []
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement<Record<string, unknown>>(child)) continue
    if (predicate(child)) out.push(child)
    if (child.props.children) out.push(...findElements(child.props.children as React.ReactNode, predicate))
  }
  return out
}

it('uses adaptive progressive disclosure in PublicTab: collapsed for fresh users, expanded for configured users', () => {
  const baseProps = {
    currentNode: null,
    domainInput: { current: null },
    disabled: false,
    workingAction: '',
    workingNode: '',
    feedback: null,
    copy: async () => {},
    setPublicEnabled: async () => {},
    act: async () => true,
  }

  // Fresh user: pro section is collapsed by default.
  const freshTree = PublicTab({ ...baseProps, state: { ...status, savedPublicUrl: null, publicNodes: undefined } })
  const freshPro = findElements(freshTree, (el) => el.type === 'details' && el.props['data-section'] === 'pro-public')
  expect(freshPro).toHaveLength(1)
  expect(freshPro[0]!.props.open).toBe(false)

  // Returning power user with savedPublicUrl: pro section auto-expands.
  const domainTree = PublicTab({
    ...baseProps,
    state: { ...status, savedPublicUrl: 'https://dsh.example.com' },
  })
  const domainPro = findElements(domainTree, (el) => el.type === 'details' && el.props['data-section'] === 'pro-public')
  expect(domainPro[0]!.props.open).toBe(true)

  // Returning user with publicNodes: pro section auto-expands.
  const nodeTree = PublicTab({
    ...baseProps,
    state: {
      ...status,
      publicNodes: {
        current: null,
        pendingReview: false,
        list: [
          {
            id: 'n1',
            url: 'https://relay.example.com',
            kind: 'service',
            name: 'Relay',
            version: '1.0.0',
            protocol: 2,
            capabilities: [],
            hostId: null,
            fingerprint: null,
            node: null,
            identityChange: null,
            addedAt: now,
            lastCheckAt: now,
            lastCheckOk: true,
            lastCheckError: null,
            pending: false,
          },
        ],
      },
    },
  })
  const nodePro = findElements(nodeTree, (el) => el.type === 'details' && el.props['data-section'] === 'pro-public')
  expect(nodePro[0]!.props.open).toBe(true)
})

it('avoids serializing the full Base64 QR code in statusSnapshotKey while tracking QR, hostAlias and push updates', () => {
  const bigQr = `data:image/png;base64,${'A'.repeat(20_000)}TAIL1`
  const withQr: Status = { ...status, qr: bigQr, hostAlias: 'Studio Mac' }
  const key = statusSnapshotKey(withQr, now)
  expect(key.length).toBeLessThan(2_000)
  expect(key).not.toContain('A'.repeat(100))

  const changedQr = statusSnapshotKey({ ...withQr, qr: `data:image/png;base64,${'A'.repeat(20_000)}TAIL2` }, now)
  expect(changedQr).not.toBe(key)

  const changedAlias = statusSnapshotKey({ ...withQr, hostAlias: 'Home PC' }, now)
  expect(changedAlias).not.toBe(key)

  const changedPush = statusSnapshotKey(
    {
      ...withQr,
      push: {
        supported: true,
        secureContextRequired: false,
        subscription: { enabled: true, approvals: true, taskComplete: false },
      },
    },
    now,
  )
  expect(changedPush).not.toBe(key)
})

it('tracks mounted desktop panel count and notifies listeners on transitions', () => {
  const listener = vi.fn()
  const unsubscribe = subscribeRemotePanelMounted(listener)
  try {
    expect(isRemotePanelMounted()).toBe(false)
    setRemotePanelMounted(true)
    expect(isRemotePanelMounted()).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    setRemotePanelMounted(false)
    expect(isRemotePanelMounted()).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
  } finally {
    unsubscribe()
  }
})

it('renders graphical install cards with official download links and collapsed CLI disclosure in QuickPublicCard', () => {
  const tree = QuickPublicCard({
    state: {
      ...status,
      quickPublic: {
        phase: 'error',
        provider: null,
        reason: '未检测到 Tailscale 或 cloudflared',
        installHints: [
          {
            provider: 'tailscale',
            label: { zh: '安装 Tailscale', en: 'Install Tailscale' },
            downloadUrl: 'https://tailscale.com/download',
            command: 'winget install tailscale.tailscale',
          },
          {
            provider: 'cloudflared',
            label: { zh: '安装 cloudflared', en: 'Install cloudflared' },
            downloadUrl: 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/',
            command: 'winget install Cloudflare.cloudflared',
          },
        ],
      },
    },
    disabled: false,
    workingAction: '',
    feedback: null,
    copy: async () => {},
    act: async () => true,
  })
  const links = findElements(tree, (el) => el.type === 'a')
  expect(links.map((l) => l.props.href)).toEqual([
    'https://tailscale.com/download',
    'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/',
  ])
  const cliDetails = findElements(tree, (el) => el.type === 'details' && el.props['data-section'] === 'install-cli')
  expect(cliDetails).toHaveLength(1)
  expect(cliDetails[0]!.props.open).toBeUndefined()
})
