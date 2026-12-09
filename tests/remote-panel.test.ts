import * as React from 'react'
import { expect, it, vi } from 'vitest'
import { AuthorizedDevicesSection, DeviceRow, QuickPublicBar } from '../src/client/components/PairingAndDevices.js'
import { PanelHeader } from '../src/client/components/PanelHeader.js'
import { CustomDomainDrawer, QuickTunnelDrawer } from '../src/client/components/PublicChannelDrawers.js'
import { PublicTab } from '../src/client/components/PublicTab.js'
import { activeAtLabel, resolveActivePublicChannel, type PublicNode, type Status } from '../src/client/model.js'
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
  useRef: (initial: unknown) => ({ current: initial }),
  useId: () => 'test-id',
  useCallback: (callback: unknown) => callback,
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
}))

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

function textOf(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children)
  return ''
}

const now = 1_800_000_000_000
const status: Status = {
  enabled: true,
  busy: false,
  mode: 'lan',
  activeMode: 'lan',
  activePublicChannel: null,
  autoStart: false,
  proxyConfigured: false,
  publicPort: 43128,
  hostAlias: 'Winlin 的主力机',
  version: '0.11.1',
  node: {
    name: 'Desktop',
    kind: 'gateway',
    protocol: 2,
    fingerprint: '7f4a9c21e08b3d15a6c42f891b7e0d3a',
    fingerprintGroups: '7F4A-9C21-E08B-3D15-A6C4-2F89-1B7E-0D3A',
  },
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

it('treats connection lifecycle and channel switch actions as busy for the top status badge', () => {
  for (const action of [
    'start',
    'stop',
    'switch',
    'quickPublicStart',
    'quickPublicStop',
    'activatePublicDomain',
    'disablePublicAccess',
  ]) {
    expect(isConnectionAction(action)).toBe(true)
  }
  for (const action of ['', 'rename', 'preferences', 'checkPublicNode', 'refresh', 'revoke', 'probeRoutes']) {
    expect(isConnectionAction(action)).toBe(false)
  }
})

it('renders Settings-style PublicTab with 5 method rows, fastest latency badge, and quick switch', () => {
  const serviceNode: PublicNode = {
    id: 'svc-1',
    url: 'https://relay.example.com',
    kind: 'service',
    name: 'HK Edge Relay',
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
  const act = vi.fn(async () => true)
  const tree = PublicTab({
    state: {
      ...status,
      activePublicChannel: 'tailscale',
      publicUrl: 'https://pc.tail.ts.net',
      quickPublic: { phase: 'ready', provider: 'tailscale', url: 'https://pc.tail.ts.net' },
      publicNodes: { current: serviceNode.id, list: [serviceNode], pendingReview: false },
      routeProbes: {
        testedAt: now,
        bestId: 'relay',
        results: {
          tailscale: { ok: true, ms: 42, kind: 'real' },
          relay: { ok: true, ms: 21, kind: 'real' },
        },
      },
    },
    currentNode: serviceNode,
    domainInput: { current: null },
    disabled: false,
    workingAction: '',
    workingNode: '',
    copy: async () => {},
    act,
  })

  const rows = findElements(tree, (el) => typeof el.props['data-net-method'] === 'string')
  expect(rows.map((row) => row.props['data-net-method'])).toEqual([
    'tailscale',
    'cloudflared',
    'domain',
    'relay',
    'proxy',
  ])
  expect(textOf(tree)).toContain('最快')
  expect(textOf(tree)).toContain('21 ms')

  // Clicking quick switch on fastest relay node activates it directly.
  const quickSwitch = findElements(tree, (el) => el.props.className === 'dsrc-quick-switch')[0]!
  ;(quickSwitch.props.onClick as () => void)()
  expect(act).toHaveBeenCalledWith('setCurrentPublicNode', { id: 'svc-1', activate: true })

  // Clicking "检测延迟" triggers backend probeRoutes.
  const probeBtn = findElements(tree, (el) => el.type === 'button' && textOf(el) === '检测延迟')[0]!
  ;(probeBtn.props.onClick as () => void)()
  expect(act).toHaveBeenCalledWith('probeRoutes')
})

it('renders QuickTunnelDrawer install guidance when provider is missing', () => {
  const tree = QuickTunnelDrawer({
    provider: 'tailscale',
    state: {
      ...status,
      quickPublic: {
        phase: 'error',
        provider: 'tailscale',
        reason: '未检测到 Tailscale，请先安装并登录 Tailscale。',
        installHints: [
          {
            provider: 'tailscale',
            label: { zh: '安装 Tailscale', en: 'Install Tailscale' },
            downloadUrl: 'https://tailscale.com/download',
            command: 'winget install --id Tailscale.Tailscale -e',
          },
        ],
      },
    },
    isActive: false,
    isBusy: false,
    disabled: false,
    copy: async () => {},
    act: async () => true,
  })
  const links = findElements(tree, (el) => el.type === 'a')
  expect(links.map((l) => l.props.href)).toEqual(['https://tailscale.com/download'])
  expect(textOf(tree)).toContain('winget install --id Tailscale.Tailscale -e')
})

it('avoids serializing the full Base64 QR code in statusSnapshotKey while tracking QR, hostAlias, routeProbes, and push updates', () => {
  const bigQr = `data:image/png;base64,${'A'.repeat(20_000)}TAIL1`
  const withQr: Status = { ...status, qr: bigQr, hostAlias: 'Studio Mac' }
  const key = statusSnapshotKey(withQr, now)
  expect(key.length).toBeLessThan(2_000)
  expect(key).not.toContain('A'.repeat(100))

  expect(statusSnapshotKey({ ...withQr, qr: `data:image/png;base64,${'A'.repeat(20_000)}TAIL2` }, now)).not.toBe(key)
  expect(statusSnapshotKey({ ...withQr, hostAlias: 'Home PC' }, now)).not.toBe(key)
  expect(
    statusSnapshotKey({ ...withQr, routeProbes: { testedAt: now + 1, bestId: 'tailscale', results: {} } }, now),
  ).not.toBe(key)
  expect(
    statusSnapshotKey(
      {
        ...withQr,
        push: {
          supported: true,
          secureContextRequired: false,
          subscription: { enabled: true, approvals: true, taskComplete: false },
        },
      },
      now,
    ),
  ).not.toBe(key)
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

it('formats relative device activity times in Chinese and English', () => {
  const enLocale = { resolveText: (pair: { zh: string; en: string }) => pair.en }
  expect(activeAtLabel(now - 30_000, now)).toBe('刚刚活跃')
  expect(activeAtLabel(now - 25 * 60_000, now)).toBe('25 分钟前使用')
  expect(activeAtLabel(now - 2 * 3600_000, now)).toBe('2 小时前使用')
  expect(activeAtLabel(now - 3 * 86400_000, now)).toBe('3 天前使用')

  expect(activeAtLabel(now - 30_000, now, enLocale)).toBe('Active just now')
  expect(activeAtLabel(now - 25 * 60_000, now, enLocale)).toBe('Used 25m ago')
  expect(activeAtLabel(now - 2 * 3600_000, now, enLocale)).toBe('Used 2h ago')
  expect(activeAtLabel(now - 3 * 86400_000, now, enLocale)).toBe('Used 3d ago')
})

it('renders refined PanelHeader, QuickPublicBar, AuthorizedDevicesSection, and DeviceRow', () => {
  // PanelHeader: version pill, inline alias input, clickable route badge.
  const openPublic = vi.fn()
  const header = PanelHeader({
    state: status,
    currentNode: null,
    store: null,
    connectionState: 'ready',
    workingAction: '',
    disabled: false,
    onOpenPublic: openPublic,
    act: async () => true,
    showToast: () => {},
  })
  expect(findElements(header, (el) => el.props.className === 'dsrc-ver-pill')).toHaveLength(1)
  expect(findElements(header, (el) => el.props.className === 'dsrc-head-alias')).toHaveLength(1)
  const badge = findElements(header, (el) => el.props.className === 'dsrc-badge')[0]!
  expect(textOf(badge)).toContain('已开启')
  expect(textOf(badge)).toContain('局域网')
  ;(badge.props.onClick as () => void)()
  expect(openPublic).toHaveBeenCalledTimes(1)

  // QuickPublicBar: LAN-only CTA vs active public channel.
  const lanBar = QuickPublicBar({
    state: status,
    currentNode: null,
    disabled: false,
    onOpenPublic: () => {},
    act: async () => true,
  })
  expect(textOf(lanBar)).toContain('当前仅局域网可用')
  expect(textOf(lanBar)).toContain('一键开启外网')

  const publicState: Status = {
    ...status,
    activeMode: 'public',
    activePublicChannel: 'tailscale',
    publicUrl: 'https://pc.tail.ts.net',
    quickPublic: { phase: 'ready', provider: 'tailscale', url: 'https://pc.tail.ts.net' },
    routeProbes: { testedAt: now, bestId: 'tailscale', results: { tailscale: { ok: true, ms: 38, kind: 'real' } } },
  }
  expect(resolveActivePublicChannel(publicState, null)).toMatchObject({ id: 'tailscale', short: 'Tailscale', ms: 38 })
  const pubBar = QuickPublicBar({
    state: publicState,
    currentNode: null,
    disabled: false,
    onOpenPublic: () => {},
    act: async () => true,
  })
  expect(textOf(pubBar)).toContain('Tailscale 固定地址 · 38 ms')
  expect(textOf(pubBar)).toContain('管理 →')

  // AuthorizedDevicesSection & DeviceRow: fingerprint toggle button, monochrome phone glyph, tooltip paired date.
  const onlineDevice: Status['devices'][number] = {
    id: 'dev-1',
    name: 'iPhone 16',
    createdAt: now - 3 * 86400_000,
    lastSeenAt: now - 25 * 60_000,
    online: true,
    route: 'direct',
    latencyMs: 12,
  }
  const devicesSection = AuthorizedDevicesSection({
    state: { ...status, devices: [onlineDevice] },
    disabled: false,
    copy: async () => {},
    act: async () => true,
  })
  expect(
    findElements(devicesSection, (el) => String(el.props.className ?? '').includes('dsrc-card-icon')),
  ).toHaveLength(0)
  expect(
    findElements(devicesSection, (el) => String(el.props.className ?? '').includes('dsrc-fp-toggle')),
  ).toHaveLength(1)

  const row = DeviceRow({ device: onlineDevice, disabled: false, act: async () => true })
  expect(findElements(row, (el) => String(el.props.className ?? '').includes('dsrc-dev-glyph'))).toHaveLength(2)
  const timeEl = findElements(row, (el) => el.props.className === 'dsrc-device-time')[0]!
  expect(textOf(timeEl)).toBe('在线 · 局域网直连 12 ms')
  expect(String(timeEl.props.title ?? '')).toContain('配对于')
})

it('keeps Cancel clickable during quickPublic startup even while state.busy is true', () => {
  const act = vi.fn(async () => true)
  const busyStatus: Status = {
    ...status,
    busy: true,
    quickPublic: { phase: 'verifying', provider: 'tailscale' },
  }

  // Tab 1 QuickPublicBar shows clickable Cancel while starting.
  const barTree = QuickPublicBar({
    state: busyStatus,
    currentNode: null,
    disabled: true,
    workingAction: '',
    onOpenPublic: () => {},
    act,
  })
  const barCancel = findElements(barTree, (el) => el.type === 'button' && textOf(el) === '取消')[0]!
  expect(barCancel.props.disabled).toBe(false)
  ;(barCancel.props.onClick as () => void)()
  expect(act).toHaveBeenCalledWith('quickPublicStop', { cancel: true })

  // Tab 2 PublicTab TunnelProgressBar keeps Cancel enabled while state.busy is true.
  const tabTree = PublicTab({
    state: busyStatus,
    currentNode: null,
    domainInput: { current: null },
    disabled: true,
    workingAction: '',
    workingNode: '',
    copy: async () => {},
    act,
  })
  const progressBar = findElements(
    tabTree,
    (el) => typeof el.type === 'function' && el.type.name === 'TunnelProgressBar',
  )[0]!
  expect(progressBar.props.canceling).toBe(false)
  ;(progressBar.props.onCancel as () => void)()
  expect(act).toHaveBeenCalledTimes(2)
})

it('renders multiple saved custom domains with fastest badge, one-click switch, and editable port chip', () => {
  const act = vi.fn(async () => true)
  const multiStatus: Status = {
    ...status,
    mode: 'public',
    activeMode: 'public',
    activePublicChannel: 'domain',
    publicUrl: 'https://frp.example.com',
    savedPublicUrl: 'https://frp.example.com',
    savedPublicDomains: ['https://frp.example.com', 'https://zn.example.com'],
    publicPort: 43129,
    customPublicPort: 43129,
    routeProbes: {
      testedAt: now,
      bestId: 'domain',
      bestDomain: 'https://zn.example.com',
      results: { domain: { ok: true, ms: 19, kind: 'real' } },
      domainResults: {
        'https://frp.example.com': { ok: true, ms: 65, kind: 'real' },
        'https://zn.example.com': { ok: true, ms: 19, kind: 'real' },
      },
    },
  }

  const drawer = CustomDomainDrawer({
    state: multiStatus,
    domainInput: { current: null },
    isActive: true,
    disabled: false,
    workingAction: '',
    workingNode: '',
    act,
  })
  const fullText = textOf(drawer)
  expect(fullText).toContain('frp.example.com')
  expect(fullText).toContain('zn.example.com')
  expect(fullText).toContain('19 ms')
  expect(fullText).toContain('65 ms')
  expect(fullText).toContain('最快')
  expect(fullText).toContain('127.0.0.1:43129')
  expect(fullText).toContain('恢复默认')

  // Clicking 启用 on zn.example.com activates that domain; clicking 恢复默认 clears custom port.
  const useBtn = findElements(drawer, (el) => el.type === 'button' && textOf(el) === '启用')[0]!
  ;(useBtn.props.onClick as () => void)()
  expect(act).toHaveBeenCalledWith('activatePublicDomain', { publicUrl: 'https://zn.example.com' })

  const resetBtn = findElements(drawer, (el) => el.type === 'button' && textOf(el) === '恢复默认')[0]!
  ;(resetBtn.props.onClick as () => void)()
  expect(act).toHaveBeenCalledWith('preferences', { publicPort: null })
})
