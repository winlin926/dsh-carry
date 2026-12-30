// @vitest-environment jsdom
import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { apply, inject } from '../src/client/index.js'
import { button, en, zh, locale, transport } from './fixtures/panel.js'
import { panelStatus, makeMobileStatus } from './fixtures/panel-status.js'
import { AuthorizedDevicesSection, DeviceRow, QuickPublicBar } from '../src/client/components/PairingAndDevices.js'
import { HostControls } from '../src/client/components/HostControls.js'
import { PluginUpdate, type PluginManagerFace } from '../src/client/plugin-update.js'
import { PanelHeader } from '../src/client/components/PanelHeader.js'
import {
  CustomDomainDrawer,
  QuickTunnelDrawer,
  RelayNodesDrawer,
} from '../src/client/components/PublicChannelDrawers.js'
import { PublicTab } from '../src/client/components/PublicTab.js'
import { shouldShowTopError } from '../src/client/RemoteControlPanel.js'
import { manualCheckRecovered, manualCheckTarget } from '../src/client/panel-feedback.js'
import { activeAtLabel, resolveActivePublicChannel, type PublicNode, type Status } from '../src/client/model.js'
import {
  isConnectionAction,
  isRemotePanelMounted,
  panelPollIntervalMs,
  setRemotePanelMounted,
  statusSnapshotKey,
  subscribeRemotePanelMounted,
} from '../src/client/useRemotePanel.js'
const now = 1_800_000_000_000
const status = panelStatus(now)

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
  expect(activeAtLabel(now - 30_000, now, zh)).toBe('刚刚活跃')
  expect(activeAtLabel(now - 25 * 60_000, now, zh)).toBe('25 分钟前使用')
  expect(activeAtLabel(now - 2 * 3600_000, now, zh)).toBe('2 小时前使用')
  expect(activeAtLabel(now - 3 * 86400_000, now, zh)).toBe('3 天前使用')

  expect(activeAtLabel(now - 30_000, now, en)).toBe('Active just now')
  expect(activeAtLabel(now - 25 * 60_000, now, en)).toBe('Used 25m ago')
  expect(activeAtLabel(now - 2 * 3600_000, now, en)).toBe('Used 2h ago')
  expect(activeAtLabel(now - 3 * 86400_000, now, en)).toBe('Used 3d ago')
})

it('tracks route latency and notification changes and shows the active domain latency', () => {
  const initial: Status = {
    ...status,
    activePublicChannel: 'domain',
    publicUrl: 'https://current.example',
    routeProbes: {
      testedAt: now,
      bestId: 'domain',
      bestDomain: 'https://fast.example',
      results: { domain: { ok: true, ms: 2, kind: 'real' }, relay: { ok: true, ms: 3, kind: 'real' } },
      domainResults: { 'https://current.example': { ok: true, ms: 45, kind: 'real' } },
    },
    push: {
      supported: true,
      secureContextRequired: false,
      pendingAttention: { approvals: 0, questions: 0, lastTurnEndedAt: now, lastTurnEndKind: 'completed' },
    },
  }
  expect(resolveActivePublicChannel(initial, null)?.ms).toBe(45)
  const changed = structuredClone(initial)
  changed.routeProbes!.results.relay!.ms = 99
  expect(statusSnapshotKey(changed, now)).not.toBe(statusSnapshotKey(initial, now))
  changed.routeProbes = initial.routeProbes
  changed.push!.pendingAttention!.lastTurnEndKind = 'blocked'
  expect(statusSnapshotKey(changed, now)).not.toBe(statusSnapshotKey(initial, now))
})

it('uses 5s panel polling when idle ready and drops to 2s when busy, working, or awaiting pairings', () => {
  const idleReady: Status = {
    ...status,
    phase: 'ready',
    busy: false,
    requests: [],
    serviceNode: { origin: 'https://relay.example.com', connected: true, pendingPairings: [] },
  }
  expect(panelPollIntervalMs(idleReady, false)).toBe(5_000)
  expect(panelPollIntervalMs(null, false)).toBe(2_000)
  expect(panelPollIntervalMs({ ...idleReady, enabled: false, phase: 'off' }, false)).toBeUndefined()
  expect(panelPollIntervalMs({ ...idleReady, enabled: false, phase: 'error' }, false)).toBeUndefined()
  expect(panelPollIntervalMs({ ...idleReady, phase: 'starting' }, false)).toBe(2_000)
  expect(panelPollIntervalMs({ ...idleReady, busy: true }, false)).toBe(2_000)
  expect(panelPollIntervalMs(idleReady, true)).toBe(2_000)
  expect(panelPollIntervalMs(status, false)).toBe(2_000)
  expect(
    panelPollIntervalMs(
      {
        ...idleReady,
        serviceNode: {
          origin: 'https://relay.example.com',
          connected: true,
          pendingPairings: [{ requestId: 'p1', deviceName: 'Phone', expiresAt: now + 5_000 }],
        },
      },
      false,
    ),
  ).toBe(2_000)
})

it('keeps top-level action error visible on PublicTab even when it matches state.error', () => {
  expect(shouldShowTopError('', { error: 'boom' }, 'public', false)).toBe(false)
  expect(shouldShowTopError('boom', { error: 'boom' }, 'public', false)).toBe(true)
  expect(shouldShowTopError('boom', { error: 'boom' }, 'connect', false)).toBe(false)
  expect(shouldShowTopError('boom', { error: 'boom' }, 'connect', true)).toBe(true)
  expect(shouldShowTopError('action failed', { error: 'other error' }, 'connect', false)).toBe(true)
  expect(shouldShowTopError('boom', null, 'connect', false)).toBe(true)
})

it('clears a failed manual public-URL check once status reports that entry healthy again', () => {
  const base: Status = {
    ...status,
    enabled: true,
    mode: 'public',
    activeMode: 'public',
    activePublicChannel: 'domain',
    publicUrl: 'https://home.example.com',
    savedPublicUrl: 'https://home.example.com',
    savedPublicDomains: ['https://home.example.com', 'https://backup.example.com'],
    publicUrlCheck: { at: 2, reachable: false, status: null, failure: 'tls', error: 'TLS verification failed' },
  }
  // The target comes from the clicked row, normalized to an origin; no target falls back to the active entry.
  expect(manualCheckTarget({ publicUrl: 'https://Backup.Example.com/' }, base)).toBe('https://backup.example.com')
  expect(manualCheckTarget({}, base)).toBe('https://home.example.com')
  expect(manualCheckTarget({}, { ...base, publicUrl: null })).toBe('https://home.example.com')
  expect(manualCheckTarget({ publicUrl: 'not a url' }, base)).toBe('not a url')

  // While the Host still reports the failure, the notice stays.
  expect(manualCheckRecovered(base, 'https://home.example.com')).toBe(false)
  expect(manualCheckRecovered(base, '')).toBe(false)
  // The periodic domain probe flips publicUrlCheck.reachable; the next status poll clears the notice.
  expect(
    manualCheckRecovered(
      { ...base, publicUrlCheck: { at: 3, reachable: true, status: 200, failure: null, error: null } },
      'https://home.example.com',
    ),
  ).toBe(true)
  // Another domain recovering must not clear the notice for the checked one.
  expect(
    manualCheckRecovered(
      { ...base, publicUrlCheck: { at: 3, reachable: true, status: 200, failure: null, error: null } },
      'https://backup.example.com',
    ),
  ).toBe(false)
  // A stale healthy node-check flag must not clear the notice for a domain whose manual check just failed.
  const node: PublicNode = {
    id: 'gw-backup',
    url: 'https://backup.example.com',
    kind: 'gateway',
    name: null,
    version: null,
    protocol: 2,
    capabilities: null,
    node: null,
    hostId: null,
    fingerprint: null,
    addedAt: 1,
    lastCheckAt: 4,
    lastCheckOk: true,
    lastCheckError: null,
    pending: false,
    identityChange: null,
  }
  expect(
    manualCheckRecovered({ ...base, publicNodes: { current: null, list: [node], pendingReview: false } }, node.url),
  ).toBe(false)
  // A healthy active entry is not evidence about the backup domain that failed its own manual check.
  const quickHealthy: Status = {
    ...base,
    activePublicChannel: 'cloudflared',
    publicUrl: 'https://calm-river-1234.trycloudflare.com',
    publicUrlCheck: { at: 3, reachable: true, status: 200, failure: null, error: null },
  }
  expect(manualCheckRecovered(quickHealthy, 'https://backup.example.com')).toBe(false)
  // A route probe for the checked backup domain clears the notice once it reports reachable.
  const probed: Status = {
    ...base,
    routeProbes: {
      testedAt: 5,
      bestId: 'domain',
      bestDomain: node.url,
      results: {},
      domainResults: { [node.url]: { ok: true, ms: 12, kind: 'real' } },
    },
  }
  expect(manualCheckRecovered(probed, node.url)).toBe(true)
  expect(
    manualCheckRecovered(
      {
        ...probed,
        routeProbes: {
          ...probed.routeProbes!,
          domainResults: { [node.url]: { ok: false, error: 'HTTP 502', kind: 'real' } },
        },
      },
      node.url,
    ),
  ).toBe(false)
})

function controls() {
  return {
    state: status,
    currentNode: null,
    domainInput: { current: null },
    disabled: false,
    workingAction: '',
    workingNode: '',
    copy: vi.fn(),
    act: vi.fn(async () => true),
    locale: en,
    onOpenPublic: vi.fn(),
  }
}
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

it('offers all five methods and switches directly to the fastest relay', () => {
  const props = controls()
  const { container } = render(
    <PublicTab
      {...props}
      currentNode={serviceNode}
      state={{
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
      }}
    />,
  )
  expect(
    Array.from(container.querySelectorAll<HTMLElement>('[data-net-method]'), (el) => el.dataset.netMethod),
  ).toEqual(['tailscale', 'cloudflared', 'domain', 'relay', 'proxy'])
  const relay = within(container.querySelector<HTMLElement>('[data-net-row="relay"]')!)
  expect(relay.getByText('Fastest')).toBeTruthy()
  expect(relay.getByText(/21 ms/)).toBeTruthy()
  fireEvent.click(relay.getByRole('button', { name: 'Use' }))
  expect(props.act).toHaveBeenCalledWith('setCurrentPublicNode', { id: serviceNode.id, activate: true })
  fireEvent.click(button('Test latency'))
  expect(props.act).toHaveBeenCalledWith('probeRoutes')
})

it('offers install guidance for missing providers', () => {
  render(
    <QuickTunnelDrawer
      {...controls()}
      provider="tailscale"
      isActive={false}
      isBusy={false}
      state={{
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
      }}
    />,
  )
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://tailscale.com/download')
  expect(screen.getByText(/winget install/)).toBeTruthy()
})

it.each(['zh', 'en'] as const)('controls power, public recovery and keep-awake in %s', (lang) => {
  const props = { ...controls(), locale: locale(lang), start: vi.fn(), stopConnection: vi.fn() }
  const view = (enabled: boolean, disabled = false, domainBlocked = false) => (
    <HostControls
      {...props}
      state={{ ...status, enabled, keepAwake: true, keepAwakeState: { supported: true, active: enabled } }}
      disabled={disabled}
      domainBlocked={domainBlocked}
      connectionState={enabled ? 'ready' : domainBlocked ? 'error' : 'off'}
    />
  )
  const { rerender } = render(view(true))
  expect(screen.getByText(status.hostAlias!)).toBeTruthy()
  fireEvent.click(button(/192.168.0.3:1234/))
  expect(props.onOpenPublic).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('switch', { checked: true }))
  expect(props.act).toHaveBeenCalledWith('keepAwake', { enabled: false })
  fireEvent.click(button(/关闭远程|Turn off remote control/))
  expect(props.stopConnection).toHaveBeenCalledOnce()
  rerender(view(false, false, true))
  fireEvent.click(button(/仅使用局域网|Use LAN only/))
  expect(props.act).toHaveBeenCalledWith('disablePublicAccess')
  rerender(view(false))
  expect(screen.getByText(/待命|Armed/)).toBeTruthy()
  fireEvent.click(button(/开启远程|Enable remote control/))
  expect(props.start).toHaveBeenCalledOnce()
  rerender(view(false, true))
  expect(button(/开启远程|Enable remote control/).disabled).toBe(true)
})

it.each(['host', 'device'])('keeps rejected %s edits and respects composition, busy state and focus', async (kind) => {
  const props = controls()
  props.act.mockResolvedValueOnce(false)
  const host = kind === 'host'
  const view = (disabled = false) =>
    host ? (
      <HostControls
        {...props}
        disabled={disabled}
        state={{ ...status, hostAlias: 'Old' }}
        connectionState="ready"
        domainBlocked={false}
        start={vi.fn()}
        stopConnection={vi.fn()}
      />
    ) : (
      <DeviceRow
        {...props}
        disabled={disabled}
        device={{ id: 'd', name: 'Old', online: true, createdAt: now, lastSeenAt: now }}
      />
    )
  const { rerender } = render(view())
  const trigger = () => button(/Rename .*Old/)
  fireEvent.click(trigger())
  const input = () => screen.getByRole<HTMLInputElement>('textbox', { name: host ? 'Computer name' : 'Device name' })
  expect(input().maxLength).toBe(host ? 64 : 40)
  expect(document.activeElement).toBe(input())
  const edit = (value: string) => fireEvent.input(input(), { target: { value } })
  const enter = () => fireEvent.keyDown(input(), { key: 'Enter' })
  edit('   ')
  enter()
  expect(input().validity.customError).toBe(true)
  edit(' Old ')
  expect(input().checkValidity()).toBe(true)
  enter()
  expect(document.activeElement).toBe(trigger())
  fireEvent.click(trigger())
  edit(' New ')
  fireEvent.keyDown(input(), { key: 'Enter', isComposing: true })
  fireEvent.keyDown(input(), { key: 'Enter', keyCode: 229 })
  fireEvent.keyDown(input(), { key: 'Escape', isComposing: true })
  fireEvent.keyDown(button(/^Save/), { key: 'Enter' })
  rerender(view(true))
  enter()
  fireEvent.keyDown(input(), { key: 'Escape' })
  expect(props.act).not.toHaveBeenCalled()
  rerender(view())
  await act(async () => {
    enter()
  })
  if (host) expect(props.act).toHaveBeenCalledWith('preferences', { hostAlias: 'New' })
  else expect(props.act).toHaveBeenCalledWith('rename', { id: 'd', name: 'New' })
  expect(input().value).toBe(' New ')
  expect(document.activeElement).toBe(input())
  fireEvent.click(button(/^Save/))
  await waitFor(() => expect(document.activeElement).toBe(trigger()))
  fireEvent.click(trigger())
  fireEvent.keyDown(button(/^Cancel/), { key: 'Escape' })
  expect(document.activeElement).toBe(trigger())
  expect(props.act).toHaveBeenCalledTimes(2)
})

it('selects the port, preserves invalid or rejected edits and restores focus', async () => {
  const props = controls()
  props.act.mockResolvedValueOnce(false)
  render(<CustomDomainDrawer {...props} isActive={false} />)
  const chip = () => button(/43128/)
  fireEvent.click(chip())
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Local forwarding port' })
  expect(document.activeElement).toBe(input)
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5])
  const edit = (value: string) => fireEvent.change(input, { target: { value } })
  for (const value of ['1023', '65536', '1e4', '5.0']) {
    edit(value)
    fireEvent.click(button('Save'))
    expect(input.value).toBe(value)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toMatch(/1024.*65535/)
    expect(input.getAttribute('aria-describedby')).toBe(alert.id)
  }
  expect(props.act).not.toHaveBeenCalled()
  edit(' 65535 ')
  expect(screen.queryByRole('alert')).toBeNull()
  await act(async () => {
    fireEvent.click(button('Save'))
  })
  expect(props.act).toHaveBeenCalledWith('preferences', { publicPort: 65535 })
  expect(input.value).toBe(' 65535 ')
  fireEvent.click(button('Save'))
  await waitFor(() => expect(document.activeElement).toBe(chip()))
})

it('links a localized tunnel failure to its setup and clears the notice on recovery', () => {
  const props = controls()
  const state: Status = {
    ...status,
    quickPublic: {
      phase: 'error',
      provider: 'cloudflared',
      reason: '未安装',
      reasonLocalized: { zh: '未安装', en: 'Provider missing' },
    },
  }
  const { container, rerender } = render(<QuickPublicBar {...props} state={state} />)
  expect(container.textContent).toContain('Provider missing')
  expect(container.textContent).not.toMatch(/[一-龥]/)
  fireEvent.click(button('Review'))
  expect(props.onOpenPublic).toHaveBeenCalledWith('cloudflared')
  rerender(<PublicTab {...props} state={state} />)
  expect(container.querySelector('[data-net-method="cloudflared"]')?.getAttribute('aria-expanded')).toBe('true')
  rerender(<QuickPublicBar {...props} />)
  expect(screen.queryByText('Provider missing')).toBeNull()
  expect(container.textContent).toContain('LAN only')
})

function createUpdateStore(nextVersion?: string) {
  const updateBundle = vi.fn(async () => ({
    ok: true as const,
    value: { result: { changed: true, application: 'restart-required' as const } },
  }))
  const packageName = '@winlin926/dsh-carry'
  const manager: PluginManagerFace = {
    listBundles: async () => ({
      ok: true,
      value: [{ name: packageName, installed: true, version: '1.0.1', update: 'registry' }],
    }),
    listVersions: async () => ({
      ok: true,
      value: {
        status: 'listed',
        versions: nextVersion ? [{ version: nextVersion, bundle: true, prerelease: false }] : [],
      },
    }),
    updateBundle,
  }
  const store = new PluginUpdate({ packageName, manager: () => manager })
  return { store, manager, updateBundle }
}

it('resolves a late manager on service registration and withholds its offer remotely', async () => {
  const { manager } = createUpdateStore('1.1.0')
  let available = false
  let serviceChanged!: (name: string) => void
  const unsubscribe = vi.fn()
  const lookup = vi.fn((name: string) =>
    name === 'remote:pluginManager' && available ? manager : name === 'locale' ? en : undefined,
  )
  let settings!: () => React.ReactElement
  expect(inject).not.toContain('remote:pluginManager')
  apply({
    effect: vi.fn(),
    get: lookup,
    on(event, listener) {
      expect(event).toBe('internal/service')
      serviceChanged = listener
      return unsubscribe
    },
    slots: {
      inject(name, install) {
        if (name === 'settings.section') install()
      },
      register(_meta, renderPanel) {
        settings = () => renderPanel({}) as React.ReactElement
      },
    },
  })
  transport(async () => Response.json({ ...panelStatus(), version: '1.0.1' }))
  const local = render(settings())
  await waitFor(() => expect(serviceChanged).toBeTypeOf('function'))
  available = true
  await act(async () => serviceChanged('remote:pluginManager'))
  await screen.findByRole('button', { name: 'Update v1.1.0' })
  local.unmount()
  expect(unsubscribe).toHaveBeenCalledOnce()
  lookup.mockClear()
  transport(async () => Response.json(makeMobileStatus()))
  render(settings())
  expect(screen.queryByRole('button', { name: 'Update v1.1.0' })).toBeNull()
  await screen.findByText('More')
  expect(screen.queryByRole('button', { name: 'Update v1.1.0' })).toBeNull()
  expect(lookup).not.toHaveBeenCalledWith('remote:pluginManager')
})

it.each(['zh', 'en'] as const)('offers a manual version check and safe GitHub link in %s', async (lang) => {
  const { store, manager } = createUpdateStore()
  await store.check()
  render(<PanelHeader version="1.0.1" store={store} showToast={vi.fn()} locale={locale(lang)} />)
  expect(screen.getByRole('heading').textContent).toBe(lang === 'zh' ? '远程控制' : 'Remote Control')
  manager.listVersions = async () => ({
    ok: true,
    value: { status: 'listed', versions: [{ version: '1.1.0', bundle: true, prerelease: false }] },
  })
  fireEvent.click(button(/v1.0.1/))
  await screen.findByRole('button', { name: /v1.1.0/ })
  expect(screen.getByRole('link', { name: 'GitHub' })).toMatchObject({
    href: 'https://github.com/winlin926/dsh-carry',
    target: '_blank',
    rel: 'noopener noreferrer',
  })
})

it('requires confirmation before installing and reports the required restart', async () => {
  const { store, updateBundle } = createUpdateStore('1.1.0')
  const checking = store.check()
  const showToast = vi.fn()
  const header = (language: typeof en) => (
    <PanelHeader version="1.0.1" store={store} locale={language} showToast={showToast} />
  )
  const { rerender } = render(header(zh))
  expect(screen.getByRole<HTMLButtonElement>('button', { busy: true }).disabled).toBe(true)
  await act(async () => {
    await checking
  })
  expect(button(/更新 v1.1.0/).dataset.phase).toBe('available')
  rerender(header(en))
  fireEvent.click(button('Update v1.1.0'))
  expect(store.snapshot().statusCode).toBe('confirm')
  fireEvent.click(button('Cancel'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(updateBundle).not.toHaveBeenCalled()
  fireEvent.click(button('Update v1.1.0'))
  fireEvent.click(button('Confirm update'))
  expect(store.snapshot().busy).toBe(true)
  const restart = await screen.findByRole('button', { name: 'Restart DSH to apply' })
  expect(updateBundle).toHaveBeenCalledOnce()
  expect(showToast).toHaveBeenCalledWith(expect.stringContaining('1.1.0'), expect.any(Number))
  showToast.mockClear()
  fireEvent.click(restart)
  expect(showToast).toHaveBeenCalledWith(expect.stringContaining('1.1.0'), 4200)
})

it('rechecks an uncertain installation without submitting it again', async () => {
  const { store, updateBundle } = createUpdateStore('1.1.0')
  updateBundle.mockRejectedValueOnce(new Error('connection closed'))
  await store.check()
  render(<PanelHeader version="1.0.1" store={store} showToast={vi.fn()} locale={en} />)
  fireEvent.click(button('Update v1.1.0'))
  fireEvent.click(button('Confirm update'))
  fireEvent.click(await screen.findByRole('button', { name: /Update uncertain/ }))
  await screen.findByRole('button', { name: 'Update v1.1.0' })
  expect(updateBundle).toHaveBeenCalledOnce()
})

it('shows a visible error pill after a failed update check and retries on click', async () => {
  let broken = true
  const store = new PluginUpdate({
    packageName: 'carry',
    manager: () => ({
      listBundles: async () =>
        broken
          ? { ok: false, error: { message: 'temporary network error' } }
          : {
              ok: true,
              value: [{ name: 'carry', installed: true, version: '1.0.1', update: 'registry' }],
            },
      listVersions: async () => ({
        ok: true,
        value: { status: 'listed', versions: [{ version: '1.0.2', bundle: true, prerelease: false }] },
      }),
      updateBundle: async () => ({ ok: true, value: { result: { changed: true, application: 'applied' } } }),
    }),
  })
  await store.check()
  expect(store.snapshot()).toMatchObject({ phase: 'error', checkedAt: null })
  render(<PanelHeader store={store} version="1.0.1" showToast={vi.fn()} locale={en} />)
  broken = false
  const retry = vi.spyOn(store, 'check')
  fireEvent.click(button(/Update check failed/))
  expect(retry).toHaveBeenCalledWith(true)
  await screen.findByRole('button', { name: 'Update v1.0.2' })
})

it('shows active route latency, device activity, pairing date and fingerprint', () => {
  const publicState: Status = {
    ...status,
    activeMode: 'public',
    activePublicChannel: 'tailscale',
    publicUrl: 'https://pc.tail.ts.net',
    quickPublic: { phase: 'ready', provider: 'tailscale', url: 'https://pc.tail.ts.net' },
    routeProbes: { testedAt: now, bestId: 'tailscale', results: { tailscale: { ok: true, ms: 38, kind: 'real' } } },
  }
  expect(resolveActivePublicChannel(publicState, null)).toMatchObject({ id: 'tailscale', short: 'Tailscale', ms: 38 })
  const props = controls()
  const { container, rerender } = render(<QuickPublicBar {...props} state={publicState} />)
  expect(container.textContent).toMatch(/Tailscale.*38 ms/)
  const onlineDevice: Status['devices'][number] = {
    id: 'dev-1',
    name: 'iPhone 16',
    createdAt: now - 3 * 86400_000,
    lastSeenAt: now - 25 * 60_000,
    online: true,
    route: 'direct',
    latencyMs: 12,
  }
  const devices = (online: boolean) => (
    <AuthorizedDevicesSection {...props} state={{ ...status, requests: [], devices: [{ ...onlineDevice, online }] }} />
  )
  rerender(devices(true))
  expect(screen.getByText('Online').title).toMatch(/Paired/)
  expect(screen.getByText(/LAN.* · /).title).toMatch(/Paired/)
  fireEvent.click(button('More actions'))
  fireEvent.click(screen.getByRole('menuitem', { name: 'View fingerprint' }))
  expect(screen.getByText(status.node.fingerprintGroups)).toBeTruthy()
  rerender(devices(false))
  expect(screen.getByText('Offline').title).toMatch(/Paired/)
  expect(screen.getByText(/Last active/).title).toMatch(/Paired/)
})

it('allows pinning steps only while enabled without pending or authorized devices', () => {
  const view = (overrides: Partial<Status>, language = en) => (
    <AuthorizedDevicesSection {...controls()} locale={language} state={{ ...status, requests: [], ...overrides }} />
  )
  const { rerender } = render(view({ enabled: false }))
  const guide = () => screen.queryByRole('group', { name: /Pairing steps|配对步骤/ })
  expect(guide()).toBeNull()
  rerender(view({}, zh))
  expect(within(guide()!).getAllByRole('button')).toHaveLength(3)
  const step = button(/电脑允许/)
  fireEvent.click(step)
  expect(step.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(step)
  expect(step.getAttribute('aria-pressed')).toBe('false')
  rerender(view({}))
  expect(button(/Scan QR/)).toBeTruthy()
  rerender(view({ requests: status.requests }))
  expect(guide()).toBeNull()
  rerender(
    view({
      serviceNode: {
        origin: serviceNode.url,
        connected: true,
        pendingPairings: [{ requestId: '1', deviceName: 'Pixel', expiresAt: now + 5000 }],
      },
    }),
  )
  expect(guide()).toBeNull()
  rerender(view({ devices: [{ id: '1', name: 'Phone', createdAt: 1, lastSeenAt: 1, online: false }] }))
  expect(guide()).toBeNull()
})

it('allows canceling tunnel startup from either tab while busy', () => {
  const props = { ...controls(), disabled: true }
  const busyStatus: Status = {
    ...status,
    busy: true,
    quickPublic: { phase: 'verifying', provider: 'tailscale' },
  }

  // Tab 1 QuickPublicBar shows clickable Cancel while starting.
  const { rerender } = render(<QuickPublicBar {...props} state={busyStatus} />)
  fireEvent.click(button('Cancel'))
  rerender(<PublicTab {...props} state={busyStatus} />)
  fireEvent.click(button('Cancel'))
  expect(props.act).toHaveBeenCalledTimes(2)
  expect(props.act).toHaveBeenCalledWith('quickPublicStop', { cancel: true })
})

it('switches to the fastest saved domain and restores the default port', () => {
  const props = controls()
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
      results: {
        tailscale: { ok: true, ms: 65, kind: 'real' },
        domain: { ok: true, ms: 19, kind: 'real' },
      },
      domainResults: {
        'https://frp.example.com': { ok: true, ms: 65, kind: 'real' },
        'https://zn.example.com': { ok: true, ms: 19, kind: 'real' },
      },
    },
  }

  const { rerender, container } = render(<PublicTab {...props} locale={zh} state={multiStatus} />)
  expect(within(container.querySelector<HTMLElement>('[data-net-row="domain"]')!).getByText('最快')).toBeTruthy()
  fireEvent.click(button('切换'))
  expect(props.act).toHaveBeenCalledWith('activatePublicDomain', { publicUrl: 'https://zn.example.com' })
  props.act.mockClear()
  rerender(<CustomDomainDrawer {...props} state={multiStatus} isActive />)
  for (const label of ['frp.example.com', 'zn.example.com', '19 ms', '65 ms', 'Fastest', '127.0.0.1:43129'])
    expect(container.textContent).toContain(label)
  fireEvent.click(button('Use'))
  expect(props.act).toHaveBeenCalledWith('activatePublicDomain', { publicUrl: 'https://zn.example.com' })
  fireEvent.click(button('Reset'))
  expect(props.act).toHaveBeenCalledWith('preferences', { publicPort: null })
})

it('exposes certificate issuance failures as alerts', () => {
  const error = 'ACME HTTP-01 validation failed'
  render(
    <CustomDomainDrawer
      {...controls()}
      isActive
      state={{
        ...status,
        savedPublicUrl: 'https://dsh.example.com',
        publicUrl: 'https://dsh.example.com',
        certificate: { domain: 'dsh.example.com', selfSigned: true, pending: false, restartRequired: false, error },
      }}
    />,
  )
  expect(screen.getByRole('alert').textContent).toContain(error)
})

it.each(['zh', 'en'] as const)(
  'reports relay disconnection and outstanding registration despite a fast probe (%s)',
  (language) => {
    const props = { ...controls(), locale: locale(language) }
    const relayNode = serviceNode
    const disconnectedState: Status = {
      ...status,
      mode: 'public',
      activeMode: 'public',
      activePublicChannel: 'relay',
      publicNodes: { current: relayNode.id, list: [relayNode], pendingReview: false },
      serviceNode: {
        origin: relayNode.url,
        connected: false,
        lastError: 'relay tunnel closed',
        pendingPairings: [],
        unregisterNotice: {
          origin: 'https://old-relay.example.com',
          message: 'Old relay registration may remain.',
        },
      },
      routeProbes: {
        testedAt: now,
        bestId: 'relay',
        results: { relay: { ok: true, ms: 18, kind: 'real' } },
      },
    }

    const { container, rerender } = render(<PublicTab {...props} currentNode={relayNode} state={disconnectedState} />)
    expect(container.textContent).toContain(language === 'zh' ? '已断开' : 'Disconnected')
    expect(container.textContent).toContain('relay tunnel closed')
    expect(container.textContent).toContain('Old relay registration may remain.')
    rerender(<RelayNodesDrawer {...props} state={disconnectedState} isRelayActive />)
    expect(screen.getByText(language === 'zh' ? '未连接' : 'Disconnected').dataset.tone).toBe('danger')
    expect(container.textContent).toContain('relay tunnel closed')
    expect(container.querySelector('[data-unregister-notice="https://old-relay.example.com"]')?.textContent).toContain(
      'Old relay registration may remain.',
    )
  },
)

it.each(['zh', 'en'] as const)('reports TLS failure, self-signing and required restart (%s)', (language) => {
  const { container } = render(
    <CustomDomainDrawer
      {...controls()}
      locale={locale(language)}
      isActive
      state={{
        ...status,
        mode: 'public',
        activeMode: 'public',
        activePublicChannel: 'domain',
        publicUrl: 'https://home.example.com',
        savedPublicUrl: 'https://home.example.com',
        savedPublicDomains: ['https://home.example.com'],
        publicUrlCheck: { at: now, reachable: false, status: null, failure: 'tls', error: 'TLS verification failed' },
        certificate: {
          domain: 'home.example.com',
          selfSigned: true,
          pending: false,
          restartRequired: true,
        },
      }}
    />,
  )
  const drawerText = container.textContent
  expect(drawerText).toContain('TLS verification failed')
  expect(drawerText).toContain(language === 'zh' ? '自签证书' : 'Self-signed cert')
  expect(drawerText).toContain(language === 'zh' ? '重启或重载' : 'Restart or reload')
})

it.each(['zh', 'en'] as const)('warns about stopping public access only for the active domain (%s)', (language) => {
  const props = { ...controls(), locale: locale(language) }
  const active = 'https://frp.example.com',
    backup = 'https://zn.example.com'
  const multi: Status = {
    ...status,
    mode: 'public',
    activeMode: 'public',
    activePublicChannel: 'domain',
    publicUrl: active,
    savedPublicUrl: active,
    savedPublicDomains: [active, backup],
  }
  const { rerender } = render(<CustomDomainDrawer {...props} state={multi} isActive />)
  const remove = (index: number) => {
    fireEvent.click(screen.getAllByRole('button', { name: /^删除$|^Remove$/ })[index]!)
    const dialog = screen.getByRole('dialog')
    const result = { title: within(dialog).getByRole('heading').textContent, description: dialog.textContent }
    fireEvent.click(button(/取消|Cancel/))
    return result
  }
  const backupDialog = remove(1)
  expect(backupDialog.title).toBe(language === 'zh' ? '删除自定义域名？' : 'Remove custom domain?')
  expect(backupDialog.description).toContain(backup)
  expect(backupDialog.description).toContain(
    language === 'zh'
      ? '其他已保存的域名和当前外网连接都不受影响'
      : 'Other saved domains and the current public connection are unaffected',
  )
  expect(backupDialog.description).not.toContain(language === 'zh' ? '停止当前外网连接' : 'turn off public access')

  const activeDialog = remove(0)
  expect(activeDialog.title).toBe(language === 'zh' ? '删除当前启用域名？' : 'Remove active domain?')
  expect(activeDialog.description).toContain(
    language === 'zh' ? '会停止当前外网连接并切回局域网模式' : 'will turn off public access and switch back to LAN',
  )

  rerender(
    <CustomDomainDrawer
      {...props}
      state={{ ...multi, savedPublicDomains: [backup], publicUrl: backup, savedPublicUrl: backup }}
      isActive={false}
    />,
  )
  const loneDialog = remove(0)
  expect(loneDialog.title).toBe(language === 'zh' ? '删除自定义域名？' : 'Remove custom domain?')
  expect(loneDialog.description).toContain(
    language === 'zh' ? '当前外网连接不受影响' : 'current public connection is unaffected',
  )
  expect(loneDialog.description).not.toContain(language === 'zh' ? '其他已保存的域名' : 'Other saved domains')
})
it('hides the fastest badge for a single high-latency route and tiers latency colors', () => {
  const props = controls()
  const single: Status = {
    ...status,
    mode: 'public',
    activeMode: 'public',
    activePublicChannel: 'domain',
    publicUrl: 'https://frp.example.com',
    savedPublicUrl: 'https://frp.example.com',
    savedPublicDomains: ['https://frp.example.com'],
    routeProbes: {
      testedAt: now,
      bestId: 'domain',
      results: { domain: { ok: true, ms: 2521, kind: 'real' } },
    },
  }
  const { container, rerender } = render(<PublicTab {...props} locale={zh} state={single} />)
  const right = (id: string) => container.querySelector(`[data-net-row="${id}"] .dsrc-net-row-right`)?.className ?? ''
  expect(within(container.querySelector<HTMLElement>('[data-net-row="domain"]')!).queryByText('最快')).toBeNull()
  expect(right('domain')).toContain('is-warn')

  const tiers: Status = {
    ...single,
    routeProbes: {
      testedAt: now,
      bestId: 'tailscale',
      results: {
        tailscale: { ok: true, ms: 120, kind: 'real' },
        cloudflared: { ok: true, ms: 650, kind: 'real' },
        domain: { ok: true, ms: 2521, kind: 'real' },
        relay: { ok: true, ms: 1000, kind: 'real' },
      },
    },
  }
  rerender(<PublicTab {...props} locale={en} state={tiers} />)
  expect(right('tailscale')).toContain('is-ok')
  expect(right('cloudflared')).toContain('is-fair')
  expect(right('domain')).toContain('is-warn')
  expect(right('relay')).toContain('is-warn')
  expect(within(container.querySelector<HTMLElement>('[data-net-row="tailscale"]')!).getByText('Fastest')).toBeTruthy()
})
