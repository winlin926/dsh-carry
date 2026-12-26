import { panelStatus } from './fixtures/panel-status.js'
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { beginRender, reset } from './fixtures/panel-hooks.js'
import { handleEditKey, NameEditor, useInlineEdit } from '../src/client/components/InlineEdit.js'
import { AuthorizedDevicesSection, DeviceRow, QuickPublicBar } from '../src/client/components/PairingAndDevices.js'
import { PairingOnboardingIllustration } from '../src/client/components/PairingOnboardingIllustration.js'
import { HostControls } from '../src/client/components/HostControls.js'
import { ConfirmDialog, InlineNotice } from '../src/client/components/Primitives.js'
import { PluginUpdate } from '../src/client/plugin-update.js'
import { PanelHeader } from '../src/client/components/PanelHeader.js'
import {
  CustomDomainDrawer,
  QuickTunnelDrawer,
  RelayNodesDrawer,
} from '../src/client/components/PublicChannelDrawers.js'
import { PublicTab } from '../src/client/components/PublicTab.js'
import { shouldShowTopError } from '../src/client/RemoteControlPanel.js'
import { manualCheckRecovered, manualCheckTarget } from '../src/client/panel-feedback.js'
import {
  activeAtLabel,
  resolveActivePublicChannel,
  type ClientLocale,
  type PublicNode,
  type Status,
} from '../src/client/model.js'
import {
  isConnectionAction,
  isRemotePanelMounted,
  panelPollIntervalMs,
  setRemotePanelMounted,
  statusSnapshotKey,
  subscribeRemotePanelMounted,
} from '../src/client/useRemotePanel.js'

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  ...(await import('./fixtures/panel-hooks.js')),
  useEffect: vi.fn(),
  useId: () => 'test-id',
  useCallback: (callback: unknown) => callback,
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
}))

afterEach(() => {
  reset()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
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

function textOf(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children)
  return ''
}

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
  const treeText = textOf(tree)
  expect(treeText).toContain('固定加密地址，长期稳定直连')
  expect(treeText).toContain('免注册，一键生成临时链接')
  expect(treeText).toContain('绑定已有域名反代到本机')
  expect(treeText).toContain('通过个人服务器中转，支持多机切换')
  expect(treeText).toContain('网络代理')
  expect(treeText).toContain('外网检测或通道异常时走本地代理')
  expect(treeText).not.toContain('点对点加密直连')
  expect(treeText).not.toContain('推荐')
  expect(findElements(tree, (el) => el.props.className === 'dsrc-net-rec-tag')).toHaveLength(0)
  expect(treeText).toContain('最快')
  expect(treeText).toContain('21 ms')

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

it.each(['zh', 'en'] as const)(
  'groups computer identity, keep-awake control and connection toggle in %s',
  (language) => {
    const start = vi.fn(),
      stopConnection = vi.fn(),
      onOpenPublic = vi.fn(),
      act = vi.fn(async () => true)
    const locale = {
      resolveText: (text: { zh: string; en: string }) => text[language],
      getSnapshot: () => ({ revision: 0 }),
      subscribe: () => () => {},
    }
    const render = (enabled: boolean, disabled = false, keepAwake = true, domainBlocked = false) => {
      beginRender()
      return HostControls({
        state: { ...status, enabled, keepAwake, keepAwakeState: { supported: true, active: enabled && keepAwake } },
        currentNode: null,
        disabled,
        workingAction: '',
        domainBlocked,
        connectionState: enabled ? 'ready' : domainBlocked ? 'error' : 'off',
        start,
        stopConnection,
        onOpenPublic,
        act,
        locale,
      })
    }
    const header = PanelHeader({ store: null, showToast: () => {}, locale })
    expect(findElements(header, (el) => el.type === 'h2').map(textOf)).toEqual([
      language === 'zh' ? '远程控制' : 'Remote Control',
    ])
    expect(findElements(header, (el) => el.type === 'input')).toHaveLength(0)
    const tree = render(true)
    const byClass = (root: React.ReactElement, value: string) =>
      findElements(root, (el) => String(el.props.className).split(' ').includes(value))[0]!
    expect(textOf(byClass(tree, 'dsrc-host-name'))).toBe(status.hostAlias)
    const route = byClass(tree, 'dsrc-host-status')
    expect(textOf(route)).toBe(language === 'zh' ? '局域网已就绪 · 192.168.0.3:1234' : 'LAN ready · 192.168.0.3:1234')
    ;(route.props.onClick as () => void)()
    expect(onOpenPublic).toHaveBeenCalledOnce()
    const recovery = byClass(render(false, false, true, true), 'dsrc-host-status')
    expect(textOf(recovery)).toBe(language === 'zh' ? '仅使用局域网' : 'Use LAN only')
    ;(recovery.props.onClick as () => void)()
    expect(act).toHaveBeenCalledWith('disablePublicAccess')
    const awakeWrap = byClass(tree, 'dsrc-host-awake')
    expect(String(awakeWrap.props.className)).toContain('is-active')
    const toggle = findElements(tree, (el) => el.props.role === 'switch')[0]!
    expect(toggle.props.checked).toBe(true)
    ;(toggle.props.onChange as (event: unknown) => void)({ target: { checked: false } })
    expect(act).toHaveBeenCalledWith('keepAwake', { enabled: false })
    ;(byClass(tree, 'dsrc-power').props.onClick as () => void)()
    expect(stopConnection).toHaveBeenCalledOnce()
    const armed = render(false, false, true)
    expect(String(byClass(armed, 'dsrc-host-awake').props.className)).toContain('is-armed')
    expect(textOf(armed)).toContain(language === 'zh' ? '防休眠 · 待命' : 'Awake · Armed')
    expect(textOf(armed)).toContain(language === 'zh' ? '连接已关闭' : 'Connection off')
    ;(byClass(armed, 'dsrc-power').props.onClick as () => void)()
    expect(start).toHaveBeenCalledOnce()
    expect(byClass(render(false, true), 'dsrc-power').props.disabled).toBe(true)
  },
)

function createUpdateStore(nextVersion?: string) {
  const updateBundle = vi.fn(async () => ({
    ok: true as const,
    value: { result: { changed: true, application: 'restart-required' as const } },
  }))
  const store = new PluginUpdate({
    packageName: 'carry',
    manager: () => ({
      listBundles: async () => ({
        ok: true,
        value: [{ name: 'carry', installed: true, version: '1.0.1', update: 'registry' }],
      }),
      listVersions: async () => ({
        ok: true,
        value: {
          status: 'listed',
          versions: nextVersion ? [{ version: nextVersion, bundle: true, prerelease: false }] : [],
        },
      }),
      updateBundle,
    }),
  })
  return { store, updateBundle }
}

it.each([
  ['zh', 'GitHub'],
  ['en', 'GitHub'],
] as const)('shows compact version pill and GitHub link in the two-row header in %s', async (language, github) => {
  const locale = {
    resolveText: (text: { zh: string; en: string }) => text[language],
    getSnapshot: () => ({ revision: 0 }),
    subscribe: () => () => {},
  }
  const { store } = createUpdateStore()
  await store.check()
  expect(store.snapshot().phase).toBe('current')
  const header = PanelHeader({
    version: '1.0.1',
    store,
    globalStatus: { cls: 'is-live', text: language === 'zh' ? '1 台设备在线' : '1 online' },
    showToast: () => {},
    locale,
  })
  expect(findElements(header, (el) => el.type === 'h2').map(textOf)).toEqual([
    language === 'zh' ? '远程控制' : 'Remote Control',
  ])
  const verButton = findElements(header, (el) => String(el.props.className).includes('dsrc-ver-pill'))[0]!
  expect(textOf(verButton)).toBe('v1.0.1')
  const check = vi.spyOn(store, 'check').mockResolvedValue(store.snapshot())
  ;(verButton.props.onClick as () => void)()
  expect(check).toHaveBeenCalledWith(true)
  const ghLink = findElements(header, (el) => el.type === 'a')[0]!
  expect(ghLink.props).toMatchObject({
    href: 'https://github.com/winlin926/dsh-carry',
    target: '_blank',
    rel: 'noopener noreferrer',
    'aria-label': github,
    title: github,
  })
})

it.each([
  ['host', '电脑名称', 64],
  ['device', '设备名称', 40],
] as const)('validates the %s name, preserves failed edits and skips unchanged saves', async (kind, label, limit) => {
  const input = { value: '   ', setCustomValidity: vi.fn(), reportValidity: vi.fn(), focus: vi.fn() }
  const editor = { ...useInlineEdit(), finish: vi.fn() }
  editor.input.current = input as unknown as HTMLInputElement
  const onSave = vi.fn(async () => true).mockResolvedValueOnce(false)
  const tree = NameEditor({ kind, name: '原名', editor, disabled: false, onSave })
  const field = findElements(tree, (el) => el.type === 'input')[0]!
  expect(field.props).toMatchObject({ 'aria-label': label, defaultValue: '原名', maxLength: limit })
  expect(field.props.onBlur).toBeUndefined()
  const buttons = findElements(tree, (el) => el.type === 'button')
  const save = buttons[0]!.props.onClick as () => void
  const cancel = buttons[1]!.props.onClick as () => void
  save()
  expect(input.setCustomValidity).toHaveBeenCalledWith(`请输入${label}`)
  expect(input.reportValidity).toHaveBeenCalledOnce()
  expect(editor.finish).not.toHaveBeenCalled()
  input.value = ' 原名 '
  ;(field.props.onInput as (e: unknown) => void)({ currentTarget: input })
  expect(input.setCustomValidity).toHaveBeenLastCalledWith('')
  save()
  expect(onSave).not.toHaveBeenCalled()
  expect(editor.finish).toHaveBeenCalledOnce()
  editor.finish.mockClear()
  input.value = ' 书房 '
  save()
  await Promise.resolve()
  expect(onSave).toHaveBeenCalledWith('书房')
  expect(editor.finish).not.toHaveBeenCalled()
  expect(input.value).toBe(' 书房 ')
  expect(input.focus).toHaveBeenCalledOnce()
  save()
  await Promise.resolve()
  expect(editor.finish).toHaveBeenCalledOnce()
  cancel()
  expect(editor.finish).toHaveBeenCalledTimes(2)
  expect(onSave).toHaveBeenCalledTimes(2)
})

it('keeps composition, native button activation and busy edits separate from save and cancel', () => {
  class Input {}
  vi.stubGlobal('HTMLInputElement', Input)
  const save = vi.fn()
  const cancel = vi.fn()
  const press = (
    key: string,
    opts: { composing?: boolean; keyCode?: number; button?: boolean; busy?: boolean } = {},
  ) => {
    const event = {
      key,
      target: opts.button ? {} : new Input(),
      keyCode: opts.keyCode,
      nativeEvent: { isComposing: !!opts.composing },
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    }
    handleEditKey(event as unknown as React.KeyboardEvent, !!opts.busy, save, cancel)
    return event
  }
  expect(press('Enter', { composing: true }).preventDefault).not.toHaveBeenCalled()
  expect(press('Enter', { keyCode: 229 }).preventDefault).not.toHaveBeenCalled()
  expect(press('Escape', { composing: true }).stopPropagation).toHaveBeenCalledOnce()
  expect(press('Enter', { button: true }).preventDefault).not.toHaveBeenCalled()
  expect(press('Tab').stopPropagation).not.toHaveBeenCalled()
  for (const key of ['Enter', 'Escape']) expect(press(key, { busy: true }).preventDefault).toHaveBeenCalledOnce()
  expect(save).not.toHaveBeenCalled()
  expect(cancel).not.toHaveBeenCalled()
  expect(press('Enter').preventDefault).toHaveBeenCalledOnce()
  expect(save).toHaveBeenCalledOnce()
  const escapeEvent = press('Escape', { button: true })
  expect(escapeEvent.preventDefault).toHaveBeenCalledOnce()
  expect(escapeEvent.stopPropagation).toHaveBeenCalledOnce()
  expect(cancel).toHaveBeenCalledOnce()
})

it('selects the forwarding port, keeps invalid or failed edits and restores trigger focus', async () => {
  const act = vi.fn(async () => true).mockResolvedValueOnce(false)
  const trigger = { focus: vi.fn() }
  const input = { focus: vi.fn(), select: vi.fn() }
  const render = () => {
    beginRender()
    const tree = CustomDomainDrawer({
      state: status,
      isActive: false,
      workingAction: '',
      disabled: false,
      domainInput: { current: null },
      act,
    })
    const byClass = (name: string) => findElements(tree, (el) => el.props.className === name)[0]?.props
    const chip = byClass('dsrc-port-chip')
    const field = byClass('dsrc-port-input')
    if (field) (field.ref as React.RefObject<typeof input>).current = input
    if (chip) (chip.ref as React.RefObject<typeof trigger>).current = trigger
    vi.mocked(React.useEffect).mock.calls.at(-1)![0]()
    const button = (title: string) => findElements(tree, (el) => el.type === 'button' && textOf(el) === title)[0]!
    return {
      chip,
      field,
      error: findElements(tree, (el) => el.props.role === 'alert')[0],
      change: (value: string) => (field!.onChange as (e: unknown) => void)({ currentTarget: { value } }),
      save: () => (button('保存').props.onClick as () => void)(),
    }
  }
  const closed = render()
  expect(trigger.focus).not.toHaveBeenCalled()
  ;(closed.chip!.onClick as () => void)()
  const opened = render()
  expect(opened.field?.value).toBe('43128')
  expect(input.focus).toHaveBeenCalledOnce()
  expect(input.select).toHaveBeenCalledOnce()
  for (const value of ['1023', '65536', '1e4', '5.0']) {
    render().change(value)
    render().save()
    const invalid = render()
    expect(invalid.field?.value).toBe(value)
    expect(invalid.field?.['aria-invalid']).toBe(true)
    expect(textOf(invalid.error)).toContain('1024–65535')
    expect(invalid.field?.['aria-describedby']).toBe(invalid.error?.props.id)
  }
  expect(act).not.toHaveBeenCalled()
  render().change(' 65535 ')
  const valid = render()
  expect(valid.error).toBeUndefined()
  valid.save()
  await Promise.resolve()
  expect(act).toHaveBeenCalledWith('preferences', { publicPort: 65535 })
  expect(render().field?.value).toBe(' 65535 ')
  render().save()
  await Promise.resolve()
  expect(render().field).toBeUndefined()
  expect(trigger.focus).toHaveBeenCalledWith({ preventScroll: true })
})

it('links a failed one-click tunnel to its setup and clears the warning on recovery', () => {
  const onOpenPublic = vi.fn()
  const state: Status = { ...status, quickPublic: { phase: 'error', provider: 'cloudflared', reason: '工具未安装' } }
  const render = () => QuickPublicBar({ state, currentNode: null, disabled: false, onOpenPublic, act: vi.fn() })
  const tree = render()
  const notice = findElements(tree, (el) => el.type === InlineNotice)[0]!
  expect(notice).toBeDefined()
  expect(textOf(notice)).toContain('工具未安装')
  ;(notice.props as React.ComponentProps<typeof InlineNotice>).action!.onClick()
  expect(onOpenPublic).toHaveBeenCalledWith('cloudflared')
  const tab = PublicTab({
    state,
    currentNode: null,
    disabled: false,
    workingAction: '',
    workingNode: '',
    act: vi.fn(),
    copy: vi.fn(),
    domainInput: { current: null },
  })
  expect(findElements(tab, (el) => el.props['data-net-method'] === 'cloudflared')[0]!.props['aria-expanded']).toBe(true)
  state.quickPublic = { phase: 'idle', provider: null }
  expect(textOf(render())).toContain('一键开启外网')
})

it('shows an update pill and confirmation dialog directly in the header', async () => {
  const { store, updateBundle } = createUpdateStore('1.1.0')
  const checking = store.check()
  const showToast = vi.fn()
  const render = () => PanelHeader({ version: '1.0.1', store, showToast })
  const byClass = (root: React.ReactElement, value: string) =>
    findElements(root, (el) => String(el.props.className).split(' ').includes(value))[0]!
  expect(byClass(render(), 'dsrc-ver-pill').props.disabled).toBe(true)
  await checking
  const ready = render()
  const hint = byClass(ready, 'dsrc-ver-pill')
  expect(hint.props['data-phase']).toBe('available')
  expect(textOf(hint)).toBe('更新 v1.1.0')
  expect(findElements(ready, (el) => el.type === 'button')).toHaveLength(1)
  expect(findElements(ready, (el) => el.type === ConfirmDialog)).toHaveLength(1)

  const en = {
    resolveText: ({ en }: { zh: string; en: string }) => en,
    getSnapshot: () => ({ revision: 0 }),
    subscribe: () => () => {},
  }
  expect(textOf(byClass(PanelHeader({ version: '1.0.1', store, showToast, locale: en }), 'dsrc-ver-pill'))).toBe(
    'Update v1.1.0',
  )

  ;(hint.props.onClick as () => void)()
  expect(store.snapshot()).toMatchObject({ confirm: true, statusCode: 'confirm' })
  const opened = render()
  const dialogs = findElements(opened, (el) => el.type === ConfirmDialog)
  expect(dialogs).toHaveLength(1)
  expect(dialogs[0]!.props.open).toBe(true)
  ;(dialogs[0]!.props.onCancel as () => void)()
  expect(store.snapshot().confirm).toBe(false)
  expect(updateBundle).not.toHaveBeenCalled()
  ;(byClass(render(), 'dsrc-ver-pill').props.onClick as () => void)()
  expect(store.snapshot().confirm).toBe(true)
  const dialog = findElements(render(), (el) => el.type === ConfirmDialog)[0]!
  ;(dialog.props.onConfirm as () => void)()
  expect(store.snapshot().busy).toBe(true)
  await vi.waitFor(() => expect(store.snapshot().statusCode).toBe('installed-restart'))
  expect(updateBundle).toHaveBeenCalledOnce()
  expect(showToast).toHaveBeenCalledWith(expect.stringContaining('1.1.0'), expect.any(Number))

  const restarted = render()
  const restartHint = byClass(restarted, 'dsrc-ver-pill')
  expect(restartHint.props['data-phase']).toBe('installed-restart')
  expect(textOf(restartHint)).toBe('重启 DSH 后生效')
  showToast.mockClear()
  ;(restartHint.props.onClick as () => void)()
  expect(showToast).toHaveBeenCalledWith('已更新到 1.1.0，重启 DSH 后生效', 4200)
})

it('labels an uncertain update distinctly from a failed update check', () => {
  const snapshot = {
    phase: 'error',
    statusCode: 'uncertain',
    installed: '1.0.1',
    latest: '1.0.2',
    checkedAt: now,
    progress: null,
    message: '更新结果不确定',
    messageText: { zh: '更新结果不确定', en: 'Update status uncertain' },
    detail: 'timeout 请打开 DSH 插件管理器确认已安装版本；确认前不要重复更新。',
    detailText: {
      zh: 'timeout 请打开 DSH 插件管理器确认已安装版本；确认前不要重复更新。',
      en: 'timeout Open DSH Plugin Manager to check the installed version before retrying.',
    },
    confirm: false,
    busy: false,
  } as const
  const store = { subscribe: () => () => {}, snapshot: () => snapshot }
  const header = PanelHeader({
    version: '1.0.1',
    store: store as never,
    showToast: () => {},
    locale: { resolveText: ({ zh }) => zh, getSnapshot: () => ({ revision: 0 }), subscribe: () => () => {} },
  })
  const pill = findElements(header, (el) => String(el.props.className ?? '').includes('dsrc-ver-pill'))[0]!
  expect(textOf(pill)).toContain('更新结果不确定')
  expect(textOf(pill)).not.toContain('更新检查失败')
  expect(pill.props['data-phase']).toBe('error')
})

it('offers remote access and shows the active route, device controls and pairing date', () => {
  const lanBar = QuickPublicBar({
    state: status,
    currentNode: null,
    disabled: false,
    onOpenPublic: () => {},
    act: async () => true,
  })
  expect(textOf(lanBar)).toContain('当前仅限局域网')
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
  expect(textOf(pubBar)).toContain('管理')
  const inactive = QuickPublicBar({
    state: { ...status, enabled: false },
    currentNode: null,
    disabled: false,
    onOpenPublic: () => {},
    act: async () => true,
  })
  expect(textOf(inactive)).not.toContain('仅局域网可用')

  // AuthorizedDevicesSection & DeviceRow: overflow menu reveals fingerprint toggle, online green pill & offline muted time.
  const onlineDevice: Status['devices'][number] = {
    id: 'dev-1',
    name: 'iPhone 16',
    createdAt: now - 3 * 86400_000,
    lastSeenAt: now - 25 * 60_000,
    online: true,
    route: 'direct',
    latencyMs: 12,
  }
  const renderDevices = () => {
    beginRender()
    return AuthorizedDevicesSection({
      state: { ...status, devices: [onlineDevice] },
      disabled: false,
      copy: async () => {},
      act: async () => true,
    })
  }
  const devicesSection = renderDevices()
  expect(
    findElements(devicesSection, (el) => String(el.props.className ?? '').includes('dsrc-card-icon')),
  ).toHaveLength(0)
  const menuBtn = findElements(devicesSection, (el) =>
    String(el.props.className ?? '').includes('dsrc-devices-menu-btn'),
  )[0]!
  expect(menuBtn.props['aria-expanded']).toBe(false)
  ;(menuBtn.props.onClick as (event: { stopPropagation: () => void }) => void)({ stopPropagation: () => {} })
  const openedDevices = renderDevices()
  expect(findElements(openedDevices, (el) => String(el.props.className ?? '').includes('dsrc-fp-toggle'))).toHaveLength(
    1,
  )

  const row = DeviceRow({ device: onlineDevice, disabled: false, act: async () => true })
  expect(findElements(row, (el) => el.props.className === 'dsrc-device-name').map(textOf)).toEqual(['iPhone 16'])
  const metaEl = findElements(row, (el) => el.props.className === 'dsrc-device-meta')[0]!
  expect(textOf(metaEl)).toContain('局域网直连 · ')
  expect(String(metaEl.props.title ?? '')).toContain('配对于')
  const stateEl = findElements(row, (el) => el.props.className === 'dsrc-device-state')[0]!
  expect(textOf(stateEl)).toBe('在线')
  expect(String(stateEl.props.title ?? '')).toContain('配对于')

  const offlineRow = DeviceRow({
    device: { ...onlineDevice, online: false },
    disabled: false,
    act: async () => true,
  })
  const offlineMeta = findElements(offlineRow, (el) => el.props.className === 'dsrc-device-meta')[0]!
  expect(textOf(offlineMeta)).toContain('上次活跃')
  expect(String(offlineMeta.props.title ?? '')).toContain('配对于')
  const offlineState = findElements(offlineRow, (el) => String(el.props.className).includes('dsrc-device-state'))[0]!
  expect(textOf(offlineState)).toBe('离线')
})

it('shows zero-state pairing onboarding illustration only when enabled and empty, with interactive step pinning', () => {
  const enLocale: ClientLocale = {
    resolveText: ({ en }) => en,
    getSnapshot: () => ({ revision: 1 }),
    subscribe: () => () => {},
  }
  const renderSection = (override: Partial<Status>, locale?: ClientLocale) => {
    beginRender()
    return AuthorizedDevicesSection({
      state: { ...status, devices: [], requests: [], ...override },
      disabled: false,
      copy: async () => {},
      act: async () => true,
      locale,
    })
  }

  // 1. Disabled connection -> keeps quiet static phone placeholder.
  const disabledTree = renderSection({ enabled: false })
  expect(findElements(disabledTree, (el) => el.type === PairingOnboardingIllustration)).toHaveLength(0)
  expect(findElements(disabledTree, (el) => el.props.className === 'dsrc-empty-centered')).toHaveLength(1)
  expect(textOf(disabledTree)).toContain('尚未配对手机')

  // 2. Enabled connection & zero devices/requests -> renders PairingOnboardingIllustration.
  const enabledEmptyTree = renderSection({ enabled: true })
  expect(findElements(enabledEmptyTree, (el) => el.type === PairingOnboardingIllustration)).toHaveLength(1)
  expect(findElements(enabledEmptyTree, (el) => el.props.className === 'dsrc-empty-centered')).toHaveLength(0)

  // Verify PairingOnboardingIllustration content, SVG tokens, zh/en copy, and interactive step pinning.
  reset()
  const renderOnboard = (locale?: ClientLocale) => {
    beginRender()
    return PairingOnboardingIllustration({ locale }) as React.ReactElement<Record<string, unknown>>
  }
  const zhBoard = renderOnboard()
  expect(zhBoard.props['data-onboard']).toBe('true')
  expect(zhBoard.props['data-pin']).toBeUndefined()
  expect(findElements(zhBoard, (el) => el.type === 'svg')).toHaveLength(1)
  expect(textOf(zhBoard)).toContain('1手机扫码')
  expect(textOf(zhBoard)).toContain('2电脑允许')
  expect(textOf(zhBoard)).toContain('3浏览器续聊')
  expect(textOf(zhBoard)).toContain('无需安装 App，配对后设备会显示在这里')

  // Clicking a step pill pins that beat; clicking the same pill again unpins.
  const stepTwo = findElements(zhBoard, (el) => el.type === 'button' && el.props['data-beat'] === 2)[0]!
  ;(stepTwo.props.onClick as () => void)()
  const pinnedBoard = renderOnboard()
  expect(pinnedBoard.props['data-pin']).toBe(2)
  expect(
    findElements(pinnedBoard, (el) => el.type === 'button' && el.props['data-beat'] === 2)[0]!.props['aria-pressed'],
  ).toBe(true)
  ;(
    findElements(pinnedBoard, (el) => el.type === 'button' && el.props['data-beat'] === 2)[0]!.props
      .onClick as () => void
  )()
  expect(renderOnboard().props['data-pin']).toBeUndefined()

  // English labels.
  const enBoard = renderOnboard(enLocale)
  expect(textOf(enBoard)).toContain('1Scan QR')
  expect(textOf(enBoard)).toContain('2Allow on PC')
  expect(textOf(enBoard)).toContain('3Chat in Browser')
  expect(textOf(enBoard)).toContain('No app required')

  // 3. Pending direct request, service pairing request, OR paired device immediately hides onboarding illustration.
  reset()
  const withRequest = renderSection({
    enabled: true,
    requests: [{ id: 'req-1', name: 'Pixel', via: 'lan', nodeConfirmed: true, expiresAt: now + 5_000 }],
  })
  expect(findElements(withRequest, (el) => el.type === PairingOnboardingIllustration)).toHaveLength(0)

  const withServicePairing = renderSection({
    enabled: true,
    serviceNode: {
      origin: 'https://relay.example.com',
      connected: true,
      pendingPairings: [{ requestId: 'sp-1', deviceName: 'Pixel', expiresAt: now + 5_000 }],
    },
  })
  expect(findElements(withServicePairing, (el) => el.type === PairingOnboardingIllustration)).toHaveLength(0)

  const withDevice = renderSection({
    enabled: true,
    devices: [{ id: 'dev-1', name: 'iPhone', createdAt: 1, lastSeenAt: 1, online: false }],
  })
  expect(findElements(withDevice, (el) => el.type === PairingOnboardingIllustration)).toHaveLength(0)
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

  const tab = PublicTab({
    state: multiStatus,
    currentNode: null,
    domainInput: { current: null },
    disabled: false,
    workingAction: '',
    workingNode: '',
    act,
    copy: async () => {},
  })
  const fastest = findElements(tab, (el) => el.props.className === 'dsrc-quick-switch')[0]!
  ;(fastest.props.onClick as () => void)()
  expect(act).toHaveBeenCalledWith('activatePublicDomain', { publicUrl: 'https://zn.example.com' })
  act.mockClear()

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

it('renders an inline alert inside ConfirmDialog only when an error is provided', () => {
  const base = {
    open: true,
    title: 'Unpair this phone?',
    description: 'This phone will need to pair again.',
    confirmLabel: 'Unpair',
    cancelLabel: 'Cancel',
    danger: true,
    onConfirm: () => {},
    onCancel: () => {},
  }
  const withError = ConfirmDialog({ ...base, error: 'The connection to the computer dropped.' })
  const alert = findElements(withError, (el) => el.props.role === 'alert')[0]
  expect(alert).toBeDefined()
  expect(textOf(alert)).toContain('The connection to the computer dropped.')
  const withoutError = ConfirmDialog(base)
  expect(findElements(withoutError, (el) => el.props.role === 'alert')).toHaveLength(0)
})

it('renders quickPublic failure reasons in English without Chinese leakage', () => {
  const enLocale: ClientLocale = {
    resolveText: ({ en }) => en,
    getSnapshot: () => ({ revision: 1 }),
    subscribe: () => () => {},
  }
  const tree = QuickPublicBar({
    state: {
      ...status,
      quickPublic: {
        phase: 'error',
        provider: 'tailscale',
        reason: '未检测到 Tailscale，请先安装并登录 Tailscale。',
        reasonLocalized: {
          zh: '未检测到 Tailscale，请先安装并登录 Tailscale。',
          en: 'Tailscale was not detected. Install and sign in to Tailscale first.',
        },
      },
    },
    currentNode: null,
    disabled: false,
    onOpenPublic: () => {},
    act: async () => true,
    locale: enLocale,
  })
  const output = textOf(tree)
  expect(output).toContain('Tailscale was not detected. Install and sign in to Tailscale first.')
  expect(output).not.toMatch(/[\u4e00-\u9fff]/)
})

it('shows a visible error pill after a failed update check and retries on click', async () => {
  let broken = true
  const store = new PluginUpdate({
    packageName: 'carry',
    manager: () => ({
      listBundles: async () =>
        broken
          ? ({ ok: false, error: { message: 'temporary network error' } } as never)
          : ({
              ok: true,
              value: [{ name: 'carry', installed: true, version: '1.0.1', update: 'registry' }],
            } as never),
      listVersions: async () =>
        ({
          ok: true,
          value: { status: 'listed', versions: [{ version: '1.0.2', bundle: true, prerelease: false }] },
        }) as never,
      updateBundle: async () => ({ ok: true, value: { result: { changed: true, application: 'applied' } } }) as never,
    }),
  })
  await store.check()
  expect(store.snapshot()).toMatchObject({ phase: 'error', checkedAt: null })
  const locale: ClientLocale = {
    resolveText: ({ zh }) => zh,
    getSnapshot: () => ({ revision: 1 }),
    subscribe: () => () => {},
  }
  const header = PanelHeader({ version: '1.0.1', store, showToast: () => {}, locale })
  const pill = findElements(header, (el) => String(el.props.className ?? '').includes('dsrc-ver-pill'))[0]!
  expect(pill.props['data-phase']).toBe('error')
  expect(String(pill.props.className)).toContain('is-error')
  expect(textOf(pill)).toContain('更新检查失败')
  expect(String(pill.props['aria-label'])).toContain('重试')
  expect(String(pill.props.title)).toContain('temporary network error')
  broken = false
  const retry = vi.spyOn(store, 'check')
  ;(pill.props.onClick as () => void)()
  expect(retry).toHaveBeenCalledWith(true)
  await vi.waitFor(() => expect(store.snapshot().phase).toBe('available'))
})

it('renders a visible certificate error alert inside CustomDomainDrawer', () => {
  const certificateError = 'ACME HTTP-01 validation failed: DNS record is not visible yet.'
  beginRender()
  const tree = CustomDomainDrawer({
    state: {
      ...status,
      savedPublicUrl: 'https://dsh.example.com',
      publicUrl: 'https://dsh.example.com',
      certificate: {
        domain: 'dsh.example.com',
        selfSigned: true,
        pending: false,
        restartRequired: false,
        error: certificateError,
      },
    },
    isActive: true,
    disabled: false,
    workingAction: '',
    domainInput: { current: null },
    act: async () => true,
  })
  const alert = findElements(tree, (el) => el.props.role === 'alert' && textOf(el).includes(certificateError))[0]
  expect(alert).toBeDefined()
  expect(textOf(alert)).toBe(certificateError)
  const hints = findElements(tree, (el) => typeof el.props['data-hint'] === 'string')
  expect(hints.some((el) => String(el.props['data-hint']).includes(certificateError))).toBe(false)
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
  expect(panelPollIntervalMs({ ...idleReady, phase: 'off' }, false)).toBe(2_000)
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

it.each(['zh', 'en'] as const)(
  'surfaces disconnected relay state, lastError, and unregisterNotice truthfully without false green dots in %s',
  (language) => {
    const locale: ClientLocale = {
      resolveText: (pair) => pair[language],
      getSnapshot: () => ({ revision: 1 }),
      subscribe: () => () => {},
    }
    const relayNode: PublicNode = {
      id: 'svc-1',
      url: 'https://relay.example.com',
      kind: 'service',
      name: 'My Relay',
      version: '1.0.0',
      protocol: 2,
      capabilities: ['pairing'],
      hostId: null,
      fingerprint: '0123456789abcdef0123456789abcdef',
      node: { id: 'node-1', fingerprint: '0123456789abcdef0123456789abcdef', publicKey: 'pk' },
      identityChange: null,
      addedAt: now,
      lastCheckAt: now,
      lastCheckOk: true,
      lastCheckError: null,
      pending: false,
    }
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

    beginRender()
    const tab = PublicTab({
      state: disconnectedState,
      currentNode: relayNode,
      domainInput: { current: null },
      disabled: false,
      workingAction: '',
      workingNode: '',
      copy: async () => {},
      act: async () => true,
      locale,
    })
    const heroDot = findElements(tab, (el) => String(el.props.className ?? '').includes('dsrc-net-head-dot'))[0]!
    expect(String(heroDot.props.className)).toContain('is-error')
    const tabText = textOf(tab)
    expect(tabText).toContain(language === 'zh' ? '已断开' : 'Disconnected')
    expect(tabText).toContain('relay tunnel closed')
    expect(tabText).toContain('Old relay registration may remain.')

    reset()
    beginRender()
    const drawer = RelayNodesDrawer({
      state: disconnectedState,
      isRelayActive: true,
      disabled: false,
      workingAction: '',
      workingNode: '',
      act: async () => true,
      locale,
    })
    const dots = findElements(drawer, (el) => String(el.props.className ?? '').includes('dsrc-dev-dot'))
    expect(dots).toHaveLength(1)
    expect(String(dots[0]!.props.className)).not.toContain('is-online')
    expect(String(dots[0]!.props.className)).toContain('is-danger')
    const drawerText = textOf(drawer)
    expect(drawerText).toContain(language === 'zh' ? '未连接' : 'Disconnected')
    expect(drawerText).toContain('relay tunnel closed')
    expect(drawerText).toContain('Old relay registration may remain.')
    const noticeEl = findElements(
      drawer,
      (el) => el.props['data-unregister-notice'] === 'https://old-relay.example.com',
    )
    expect(noticeEl).toHaveLength(1)
  },
)

it.each(['zh', 'en'] as const)(
  'surfaces selfSigned, restartRequired, and domain verification errors truthfully in CustomDomainDrawer (%s)',
  (language) => {
    const locale: ClientLocale = {
      resolveText: (pair) => pair[language],
      getSnapshot: () => ({ revision: 1 }),
      subscribe: () => () => {},
    }
    beginRender()
    const drawer = CustomDomainDrawer({
      state: {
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
      },
      domainInput: { current: null },
      isActive: true,
      disabled: false,
      workingAction: '',
      workingNode: '',
      act: async () => true,
      locale,
    })
    const dot = findElements(drawer, (el) => String(el.props.className ?? '').includes('dsrc-dev-dot'))[0]!
    expect(String(dot.props.className)).not.toContain('is-online')
    expect(String(dot.props.className)).toContain('is-danger')
    const drawerText = textOf(drawer)
    expect(drawerText).toContain('TLS verification failed')
    expect(drawerText).toContain(language === 'zh' ? '自签证书' : 'Self-signed cert')
    expect(drawerText).toContain(language === 'zh' ? '重启或重载' : 'Restart or reload')
  },
)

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
  const source = readFileSync(new URL('../src/client/useRemotePanel.ts', import.meta.url), 'utf8')
  expect(source).toContain('manualCheckRecovered(data, manualCheck.current)')
  expect(source).toContain('clearError()')
  expect(source).toContain('manualCheckTarget(fields, data)')
})

it.each(['zh', 'en'] as const)(
  'only warns about stopping public access when the removed custom domain is the active one (%s)',
  (language) => {
    const locale: ClientLocale = {
      resolveText: (pair) => pair[language],
      getSnapshot: () => ({ revision: 1 }),
      subscribe: () => () => {},
    }
    const act = vi.fn(async () => true)
    const active = 'https://frp.example.com'
    const backup = 'https://zn.example.com'
    const renderDrawer = (state: Status, isActive: boolean) => {
      beginRender()
      return CustomDomainDrawer({
        state,
        domainInput: { current: null },
        isActive,
        disabled: false,
        workingAction: '',
        workingNode: '',
        act,
        locale,
      })
    }
    const multi: Status = {
      ...status,
      mode: 'public',
      activeMode: 'public',
      activePublicChannel: 'domain',
      publicUrl: active,
      savedPublicUrl: active,
      savedPublicDomains: [active, backup],
    }
    const removeRow = (drawer: React.ReactElement, index: number) => {
      const buttons = findElements(
        drawer,
        (el) => el.type === 'button' && textOf(el) === (language === 'zh' ? '删除' : 'Remove'),
      )
      ;(buttons[index]!.props.onClick as () => void)()
    }
    const dialogOf = (drawer: React.ReactElement) =>
      findElements(drawer, (el) => el.type === ConfirmDialog)[0]!.props as {
        open: boolean
        title: string
        description: string
      }

    // Removing the backup entry keeps the running domain connection; other saved domains are untouched.
    removeRow(renderDrawer(multi, true), 1)
    const backupDialog = dialogOf(renderDrawer(multi, true))
    expect(backupDialog.open).toBe(true)
    expect(backupDialog.title).toBe(language === 'zh' ? '删除自定义域名？' : 'Remove custom domain?')
    expect(backupDialog.description).toContain(backup)
    expect(backupDialog.description).toContain(
      language === 'zh'
        ? '其他已保存的域名和当前外网连接都不受影响'
        : 'Other saved domains and the current public connection are unaffected',
    )
    expect(backupDialog.description).not.toContain(language === 'zh' ? '停止当前外网连接' : 'turn off public access')

    // Removing the active domain still warns that the public connection stops and falls back to LAN.
    removeRow(renderDrawer(multi, true), 0)
    const activeDialog = dialogOf(renderDrawer(multi, true))
    expect(activeDialog.title).toBe(language === 'zh' ? '删除当前启用域名？' : 'Remove active domain?')
    expect(activeDialog.description).toContain(
      language === 'zh' ? '会停止当前外网连接并切回局域网模式' : 'will turn off public access and switch back to LAN',
    )

    // Without any other saved domain, a non-active removal says only that the current connection is unaffected.
    const single: Status = { ...multi, savedPublicDomains: [backup], publicUrl: backup, savedPublicUrl: backup }
    removeRow(renderDrawer(single, false), 0)
    const loneDialog = dialogOf(renderDrawer(single, false))
    expect(loneDialog.title).toBe(language === 'zh' ? '删除自定义域名？' : 'Remove custom domain?')
    expect(loneDialog.description).toContain(
      language === 'zh' ? '当前外网连接不受影响' : 'current public connection is unaffected',
    )
    expect(loneDialog.description).not.toContain(language === 'zh' ? '其他已保存的域名' : 'Other saved domains')
  },
)
