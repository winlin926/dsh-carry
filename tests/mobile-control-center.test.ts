import { inflateSync } from 'node:zlib'
import * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MobileControlCenter,
  arrayBufferToBase64Url,
  canOpenHostsPage,
  isAndroidBrowser,
  isWeChatBrowser,
  parseNativeBackgroundNotifyState,
  resolveSameOriginAndroidDownload,
  subscribeBackgroundNotifyRefresh,
  urlBase64ToUint8Array,
  waitForPushRegistration,
} from '../src/client/components/MobileControlCenter.js'
import { AndroidAppDialog, requestAndroidManage } from '../src/client/components/AndroidAppDialog.js'
import { DSH_CARRY_LOGO_DATA_URL } from '../src/client/components/dsh-carry-logo.js'
import { PanelHeader } from '../src/client/components/PanelHeader.js'
import type { ClientLocale, RemoteSnapshot, Status } from '../src/client/model.js'
import { RemoteControlPanel } from '../src/client/RemoteControlPanel.js'
import * as reactHookState from './fixtures/panel-hooks.js'

const panelMock = vi.hoisted(() => ({
  value: null as Record<string, any> | null,
}))

vi.mock('../src/client/useRemotePanel.js', () => ({
  useRemotePanel: () => panelMock.value,
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  ...(await import('./fixtures/panel-hooks.js')),
  useEffect: vi.fn(),
  useCallback: (cb: unknown) => cb,
  useId: () => 'id-test',
  useSyncExternalStore: () => undefined,
}))

interface AnyProps {
  className?: string
  children?: React.ReactNode
  type?: string
  href?: string
  target?: string
  rel?: string
  'aria-label'?: string
  value?: string
  maxLength?: number
  checked?: boolean
  disabled?: boolean
  open?: boolean
  title?: string
  role?: string
  'aria-pressed'?: boolean
  'aria-selected'?: boolean
  'data-section'?: string
  'data-action'?: string
  'data-active'?: string
  'data-badge'?: string
  'data-banner'?: string
  'data-line'?: string
  onKeyDown?: (
    event: Pick<KeyboardEvent, 'key' | 'preventDefault' | 'stopPropagation' | 'defaultPrevented'> & {
      nativeEvent: Pick<KeyboardEvent, 'isComposing'>
    },
  ) => void
  onClick?: (event?: any) => void
  onChange?: (event: { currentTarget: { value?: string; checked?: boolean } }) => void
  onConfirm?: () => void
  onCancel?: () => void
}

function walk(node: React.ReactNode): React.ReactElement<AnyProps>[] {
  return React.Children.toArray(node).flatMap((child) => {
    if (!React.isValidElement<AnyProps>(child)) return []
    if (typeof child.type === 'function') {
      const rendered = (child.type as (props: AnyProps) => React.ReactNode)(child.props)
      return [child, ...walk(rendered)]
    }
    return [child, ...walk(child.props.children)]
  })
}

function textOf(node: React.ReactNode): string {
  return React.Children.toArray(node)
    .map((child) => {
      if (typeof child === 'string' || typeof child === 'number') return String(child)
      if (!React.isValidElement<AnyProps>(child)) return ''
      if (typeof child.type === 'function') {
        return textOf((child.type as (props: AnyProps) => React.ReactNode)(child.props))
      }
      return textOf(child.props.children)
    })
    .join('')
}

const zhLocale: ClientLocale = {
  resolveText: ({ zh }) => zh,
  getSnapshot: () => ({ revision: 1 }),
  subscribe: () => () => {},
}

const enLocale: ClientLocale = {
  resolveText: ({ en }) => en,
  getSnapshot: () => ({ revision: 1 }),
  subscribe: () => () => {},
}

function makeMobileStatus(overrides: Partial<Status> = {}): Status {
  return {
    enabled: true,
    busy: false,
    mode: 'public',
    activeMode: 'public',
    line: 'lan',
    entry: 'public',
    keepAwake: false,
    keepAwakeState: { supported: true, active: false },
    proxyConfigured: false,
    publicPort: 43128,
    node: {
      name: 'Workstation',
      kind: 'gateway',
      protocol: 2,
      fingerprint: 'e5029063f54829c639dac06e7a3de8cd',
      fingerprintGroups: 'E502-9063-F548-29C6-39DA-C06E-7A3D-E8CD',
    },
    hostAlias: '家里台式机',
    repairRequired: 0,
    phase: 'ready',
    gatewayPort: 43128,
    local: false,
    currentDeviceId: 'dev-self',
    links: [],
    requests: [],
    devices: [
      {
        id: 'dev-self',
        name: 'iPhone · Safari',
        createdAt: 1_700_000_000_000,
        lastSeenAt: 1_700_000_500_000,
        online: true,
        route: 'direct',
        latencyMs: 9,
      },
      {
        id: 'dev-other',
        name: 'iPad · Other User',
        createdAt: 1_700_000_100_000,
        lastSeenAt: 1_700_000_200_000,
        online: true,
        route: 'public',
        latencyMs: 45,
      },
    ],
    lanHint: '',
    push: {
      supported: true,
      secureContextRequired: true,
      vapidPublicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
      subscription: { enabled: false, approvals: true, taskComplete: true },
    },
    ...overrides,
  }
}

const origWindow = globalThis.window
const origNavigator = globalThis.navigator
const origDocument = (globalThis as { document?: unknown }).document
const transportHolder = globalThis as unknown as { __DSH_TRANSPORT__?: { fetch?: typeof fetch } }
const origTransport = transportHolder.__DSH_TRANSPORT__

function stubBrowserEnv(overrides: {
  isSecureContext?: boolean
  userAgent?: string
  standalone?: boolean
  reprobe?: (line?: 'lan' | 'public') => void
  native?: Record<string, unknown>
  wakeLock?: boolean
  origin?: string
}) {
  const storage = new Map<string, string>()
  const dispatchEvent = vi.fn()
  vi.stubGlobal('window', {
    isSecureContext: overrides.isSecureContext ?? true,
    matchMedia: (query: string) => ({
      matches: query === '(display-mode: standalone)' && Boolean(overrides.standalone),
    }),
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent,
    location: { origin: overrides.origin ?? 'https://relay.example.com' },
    __DSH_RC_CONNECTION__: overrides.reprobe ? { reprobe: overrides.reprobe } : undefined,
    PushManager: {},
    dshCarryNative: overrides.native,
  })
  vi.stubGlobal('navigator', {
    userAgent: overrides.userAgent ?? 'Mozilla/5.0 (Linux; Android 14) Chrome/126.0',
    platform: 'Linux',
    standalone: overrides.standalone ?? false,
    serviceWorker: {
      register: vi.fn(),
      getRegistration: vi.fn(async () => undefined),
      ready: Promise.resolve({}),
    },
    ...(overrides.wakeLock === false ? {} : { wakeLock: { request: vi.fn() } }),
  })
  return { storage, dispatchEvent }
}

afterEach(() => {
  reactHookState.reset()
  vi.stubGlobal('window', origWindow)
  vi.stubGlobal('navigator', origNavigator)
  if (origDocument === undefined) Reflect.deleteProperty(globalThis, 'document')
  else vi.stubGlobal('document', origDocument)
  if (origTransport === undefined) delete transportHolder.__DSH_TRANSPORT__
  else transportHolder.__DSH_TRANSPORT__ = origTransport
  panelMock.value = null
})

describe('RemoteControlPanel mobile routing & strict self-only boundary', () => {
  it('renders MobileControlCenter when local is false and omits desktop tabs, stop, revokeAll, and other devices', () => {
    stubBrowserEnv({})
    const state = makeMobileStatus({ version: '1.2.2' })
    const act = vi.fn(async () => true)
    const copy = vi.fn(async () => {})
    panelMock.value = {
      text: (zh: string) => zh,
      state,
      remote: { phase: 'connected', route: 'direct', directLatencyMs: 9 } as RemoteSnapshot,
      statusError: '',
      error: '',
      toast: '',
      showToast: vi.fn(),
      copyFallback: null,
      feedback: null,
      workingAction: '',
      workingNode: '',
      activeTab: 'connect',
      setActiveTab: vi.fn(),
      domainInput: { current: null },
      update: null,
      expired: false,
      domainBlocked: false,
      currentNode: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      refresh: vi.fn(),
      refreshCode: vi.fn(),
      start: vi.fn(),
      stopConnection: vi.fn(),
      copy,
      act,
    }

    reactHookState.beginRender()
    const tree = RemoteControlPanel({ manager: () => null, locale: zhLocale })
    const nodes = walk(tree)
    const fullText = textOf(tree)

    expect(nodes.some((el) => el.props['data-section'] === 'mobile-control-center')).toBe(true)
    expect(nodes.some((el) => el.props.role === 'tablist')).toBe(false)
    // Single-row mobile header deduplicates route subtitle and shows live status pill.
    expect(fullText).not.toContain('当前线路 ·')
    expect(nodes.some((el) => String(el.props.className ?? '').includes('dsrc-m-status-pill is-live'))).toBe(true)
    const header = nodes.find((el) => el.type === 'header' && el.props.className === 'dsrc-m-head')!
    expect(header).toBeDefined()
    const headerChildren = React.Children.toArray(header.props.children).filter(
      (child): child is React.ReactElement<AnyProps> => React.isValidElement<AnyProps>(child),
    )
    expect(headerChildren.map((el) => el.props.className)).toEqual([
      'dsrc-m-title-group',
      expect.stringContaining('dsrc-m-status-pill is-live'),
    ])
    const titleNodes = walk(headerChildren[0]!)
    const title = titleNodes.find((el) => el.type === 'h2')!
    expect(textOf(title)).toBe('远程控制')
    const versionPill = titleNodes.find((el) => el.props.className === 'dsrc-ver-pill')!
    expect(versionPill.type).toBe('span')
    expect(textOf(versionPill)).toBe('v1.2.2')
    const github = titleNodes.find((el) => el.type === 'a')!
    expect(github.props.className).toBe('dsrc-gh-icon-btn dsrc-m-gh-btn')
    expect(github.props.href).toBe('https://github.com/winlin926/dsh-carry')
    expect(github.props.target).toBe('_blank')
    expect(github.props.rel).toBe('noopener noreferrer')
    expect(github.props.title).toBe('GitHub')
    expect(github.props['aria-label']).toBe('GitHub')
    expect(walk(github).some((el) => el.type === 'svg')).toBe(true)
    expect(titleNodes.some((el) => String(el.props.className ?? '').includes('dsrc-m-status-pill'))).toBe(false)
    expect(fullText).toContain('家里台式机')
    expect(fullText).toContain('iPhone · Safari')
    expect(fullText).toContain('本设备')
    // No separate "修改本手机名称" button — clicking the device row directly edits the name.
    expect(fullText).not.toContain('修改本手机名称')
    // Strict self-only boundary: never show other devices, stop remote service, or revokeAll.
    expect(fullText).not.toContain('iPad · Other User')
    for (const section of ['connection', 'host', 'public-access', 'devices']) {
      expect(nodes.some((el) => el.props['data-section'] === section)).toBe(false)
    }
    expect(fullText).not.toContain('复制配对链接')
    expect(fullText).not.toContain('随 DSH 启动')
    expect(fullText).not.toContain('关闭连接')
    expect(fullText).not.toContain('撤销全部')

    // Reconnecting phase switches header status pill to warm busy state.
    reactHookState.reset()
    panelMock.value = {
      ...panelMock.value,
      remote: { phase: 'reconnecting', route: 'public', reason: 'network' } as RemoteSnapshot,
      connectionState: 'busy',
      connectionLabel: '正在重新连接',
    }
    reactHookState.beginRender()
    const reconnectingTree = RemoteControlPanel({ manager: () => null, locale: zhLocale })
    expect(
      walk(reconnectingTree).some((el) => String(el.props.className ?? '').includes('dsrc-m-status-pill is-busy')),
    ).toBe(true)
    expect(textOf(reconnectingTree)).toContain('正在重连…')

    // English locale keeps the title group compact and omits the version pill when the host sends none.
    reactHookState.reset()
    panelMock.value = {
      ...panelMock.value,
      text: (_zh: string, en: string) => en,
      state: makeMobileStatus({ hostAlias: 'Workstation', devices: [], currentDeviceId: undefined }),
      remote: { phase: 'connected', route: 'direct' } as RemoteSnapshot,
      connectionState: 'ready',
      connectionLabel: 'Connected',
    }
    reactHookState.beginRender()
    const enTree = RemoteControlPanel({ manager: () => null, locale: enLocale })
    const enNodes = walk(enTree)
    const enTitleGroup = enNodes.find((el) => el.props.className === 'dsrc-m-title-group')!
    expect(textOf(enTitleGroup)).toBe('Remote Control')
    expect(walk(enTitleGroup).some((el) => el.props.className === 'dsrc-ver-pill')).toBe(false)
    expect(
      walk(enTitleGroup).some((el) => el.type === 'a' && el.props.href === 'https://github.com/winlin926/dsh-carry'),
    ).toBe(true)
    expect(textOf(enNodes.find((el) => String(el.props.className ?? '').includes('dsrc-m-status-pill'))!)).toBe(
      'Connected',
    )
  })

  it('shows a single-use compact usage prompt on desktop only while choice is undecided', () => {
    stubBrowserEnv({})
    const act = vi.fn(async () => true)
    const basePanel = {
      text: (zh: string) => zh,
      remote: null,
      statusError: '',
      error: '',
      toast: '',
      showToast: vi.fn(),
      copyFallback: null,
      feedback: null,
      workingAction: '',
      workingNode: '',
      activeTab: 'connect' as const,
      setActiveTab: vi.fn(),
      domainInput: { current: null },
      update: null,
      expired: false,
      domainBlocked: false,
      currentNode: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      refresh: vi.fn(),
      refreshCode: vi.fn(),
      start: vi.fn(),
      stopConnection: vi.fn(),
      copy: vi.fn(async () => {}),
      act,
    }

    // Prompt active + stats origin configured -> render centered modal dialog without debug telemetry or raw URL.
    reactHookState.reset()
    panelMock.value = {
      ...basePanel,
      state: makeMobileStatus({
        local: true,
        usage: { origin: 'https://stats.example.org', prompt: true, browser: false, app: false },
      }),
    }
    reactHookState.beginRender()
    const pendingTree = RemoteControlPanel({ manager: () => null, locale: zhLocale })
    const pendingNodes = walk(pendingTree)
    const pendingText = textOf(pendingTree)
    const consentDialog = pendingNodes.find((el) => el.props['data-section'] === 'usage-consent')
    expect(consentDialog?.type).toBe('dialog')
    expect(walk(consentDialog).some((el) => el.type === 'img')).toBe(false)
    expect(pendingText).toContain('感谢您使用 DSH Carry！愿意帮助我们把它做得更好吗？')
    expect(pendingText).toContain('仅用于匿名日活统计。')
    expect(pendingText).not.toContain('今日使用')
    expect(pendingText).not.toContain('https://stats.example.org')
    // English copy matches the exact concise wording too.
    const zhPanel = panelMock.value
    panelMock.value = { ...zhPanel, text: (_zh: string, en: string) => en }
    reactHookState.beginRender()
    const enPendingText = textOf(RemoteControlPanel({ manager: () => null, locale: enLocale }))
    expect(enPendingText).toContain('Thanks for using DSH Carry! Would you like to help us improve it?')
    expect(enPendingText).toContain('Only used for anonymous daily active user statistics.')
    panelMock.value = zhPanel
    pendingNodes.find((el) => el.props['data-action'] === 'usage-allow')!.props.onClick?.()
    pendingNodes.find((el) => el.props['data-action'] === 'usage-decline')!.props.onClick?.()
    expect(act).toHaveBeenNthCalledWith(1, 'usage', { enabled: true })
    expect(act).toHaveBeenNthCalledWith(2, 'usage', { enabled: false })
    // Re-rendering after a click immediately closes the modal before the next poll arrives.
    reactHookState.beginRender()
    expect(
      walk(RemoteControlPanel({ manager: () => null, locale: zhLocale })).some(
        (el) => el.props['data-section'] === 'usage-consent',
      ),
    ).toBe(false)

    // Re-prompt after snooze (choice: false + prompt: true) opens the modal again.
    reactHookState.reset()
    panelMock.value = {
      ...basePanel,
      state: makeMobileStatus({
        local: true,
        usage: { origin: 'https://stats.example.org', choice: false, prompt: true, browser: false, app: false },
      }),
    }
    reactHookState.beginRender()
    expect(
      walk(RemoteControlPanel({ manager: () => null, locale: zhLocale })).some(
        (el) => el.props['data-section'] === 'usage-consent',
      ),
    ).toBe(true)

    // Once chosen (or snoozed with prompt: false) or without origin -> modal stays closed with zero panel footprint.
    for (const usage of [
      { origin: 'https://stats.example.org', choice: true, prompt: false, browser: true, app: true },
      { origin: 'https://stats.example.org', choice: false, prompt: false, browser: false, app: false },
      { origin: '', prompt: false, browser: false, app: false },
    ]) {
      reactHookState.reset()
      panelMock.value = {
        ...basePanel,
        state: makeMobileStatus({ local: true, usage }),
      }
      reactHookState.beginRender()
      const tree = RemoteControlPanel({ manager: () => null, locale: zhLocale })
      expect(walk(tree).some((el) => el.props['data-section'] === 'usage-consent')).toBe(false)
    }
  })
})

function decodeRgbaPng(dataUrl: string): { width: number; height: number; rgba: Uint8Array } {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
  expect(match).not.toBeNull()
  const png = Buffer.from(match![1]!, 'base64')
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const idat: Buffer[] = []
  while (offset + 12 <= png.length) {
    const length = png.readUInt32BE(offset)
    const type = png.toString('ascii', offset + 4, offset + 8)
    const chunk = png.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0)
      height = chunk.readUInt32BE(4)
      bitDepth = chunk[8]!
      colorType = chunk[9]!
      interlace = chunk[12]!
    } else if (type === 'IDAT') {
      idat.push(chunk)
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + length
  }
  expect({ width, height, bitDepth, colorType, interlace }).toEqual({
    width: 96,
    height: 96,
    bitDepth: 8,
    colorType: 6,
    interlace: 0,
  })
  const raw = inflateSync(Buffer.concat(idat))
  const bpp = 4
  const stride = width * bpp
  expect(raw.length).toBe(height * (stride + 1))
  const rgba = new Uint8Array(height * stride)
  let pos = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++]!
    const row = y * stride
    for (let x = 0; x < stride; x++) {
      const byte = raw[pos++]!
      const left = x >= bpp ? rgba[row + x - bpp]! : 0
      const up = y > 0 ? rgba[row - stride + x]! : 0
      const upLeft = x >= bpp && y > 0 ? rgba[row - stride + x - bpp]! : 0
      let predictor = 0
      if (filter === 1) predictor = left
      else if (filter === 2) predictor = up
      else if (filter === 3) predictor = (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - upLeft
        const pa = Math.abs(p - left)
        const pb = Math.abs(p - up)
        const pc = Math.abs(p - upLeft)
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
      } else {
        expect(filter).toBe(0)
      }
      rgba[row + x] = (byte + predictor) & 0xff
    }
  }
  return { width, height, rgba }
}

describe('DSH Carry mobile App logo', () => {
  it('ships a 96x96 transparent RGBA mark with an 82x82 centered subject (85.4%)', () => {
    const { width, height, rgba } = decodeRgbaPng(DSH_CARRY_LOGO_DATA_URL)
    let minX = width
    let minY = height
    let maxX = -1
    let maxY = -1
    let opaque = 0
    let translucent = 0
    let transparent = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const alpha = rgba[(y * width + x) * 4 + 3]!
        if (alpha === 0) {
          transparent++
          continue
        }
        if (alpha === 255) opaque++
        else translucent++
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
    const bboxWidth = maxX - minX + 1
    const bboxHeight = maxY - minY + 1
    // The subject fills 82 of 96 pixels per axis and is centered with 7px transparent margins.
    expect({ minX, minY, maxX, maxY }).toEqual({ minX: 7, minY: 7, maxX: 88, maxY: 88 })
    expect(bboxWidth).toBe(82)
    expect(bboxHeight).toBe(82)
    expect(bboxWidth / width).toBeCloseTo(82 / 96, 10)
    expect(bboxHeight / height).toBeCloseTo(82 / 96, 10)
    expect(Number(((bboxWidth / width) * 100).toFixed(1))).toBe(85.4)
    expect(width - 1 - maxX).toBe(minX)
    expect(height - 1 - maxY).toBe(minY)
    // Transparent canvas, anti-aliased LANCZOS edges, and an opaque core all survive.
    expect(transparent).toBeGreaterThan(0)
    expect(translucent).toBeGreaterThan(0)
    expect(opaque).toBeGreaterThan(0)
    for (const [x, y] of [
      [0, 0],
      [width - 1, 0],
      [0, height - 1],
      [width - 1, height - 1],
      [0, 48],
      [width - 1, 48],
      [48, 0],
      [48, height - 1],
    ]) {
      expect(rgba[(y! * width + x!) * 4 + 3]).toBe(0)
    }
  })
})

describe('MobileControlCenter interactions & smart states', () => {
  it('displays current device badge, supports inline renameSelf, and confirms unpairSelf via ConfirmDialog', async () => {
    stubBrowserEnv({})
    const act = vi.fn(async () => true)
    const copy = vi.fn(async () => {})
    const props = {
      state: makeMobileStatus(),
      remote: { phase: 'connected', route: 'direct', directLatencyMs: 9 } as RemoteSnapshot,
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy,
      act,
      locale: zhLocale,
    }

    const render = () => {
      reactHookState.beginRender()
      return walk(MobileControlCenter(props))
    }

    // 1. Verify "本设备" badge and start inline rename.
    let nodes = render()
    expect(nodes.some((el) => el.props['data-badge'] === 'this-device')).toBe(true)
    const renameBtn = nodes.find((el) => el.props['data-action'] === 'rename-self')!
    renameBtn.props.onClick?.()

    nodes = render()
    const input = nodes.find((el) => el.type === 'input' && el.props.type === 'text')!
    expect(input.props.maxLength).toBe(40)
    input.props.onChange?.({ currentTarget: { value: '草稿' } })
    render()
      .find((el) => el.type === 'button' && textOf(el) === '取消')!
      .props.onClick?.()
    expect(act).not.toHaveBeenCalled()
    render()
      .find((el) => el.props['data-action'] === 'rename-self')!
      .props.onClick?.()
    const next = render().find((el) => el.type === 'input' && el.props.type === 'text')!
    expect(next.props.value).toBe('iPhone · Safari')
    next.props.onChange?.({ currentTarget: { value: ' 我的 iPhone 16 ' } })

    nodes = render()
    const saveBtn = nodes.find((el) => el.type === 'button' && textOf(el) === '保存')!
    await saveBtn.props.onClick?.()
    expect(act).toHaveBeenCalledWith('renameSelf', { name: '我的 iPhone 16' })

    // 2. Click unpairSelf -> opens ConfirmDialog -> confirming calls unpairSelf.
    nodes = render()
    const unpairBtn = nodes.find((el) => el.props['data-action'] === 'unpair-self')!
    unpairBtn.props.onClick?.()

    nodes = render()
    const confirmBtn = nodes.find((el) => el.type === 'button' && textOf(el) === '确认解除')!
    expect(confirmBtn).toBeDefined()
    await confirmBtn.props.onClick?.()
    expect(act).toHaveBeenCalledWith('unpairSelf')
  })

  it('switches route preference via segmented control and triggers boot reprobe', async () => {
    const reprobe = vi.fn()
    stubBrowserEnv({ reprobe })
    const act = vi.fn(async () => true)

    reactHookState.beginRender()
    const tree = MobileControlCenter({
      state: makeMobileStatus({ line: 'lan' }),
      remote: { phase: 'connected', route: 'direct', directLatencyMs: 9 },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act,
      locale: zhLocale,
    })
    const nodes = walk(tree)
    const publicBtn = nodes.find((el) => el.props['data-line'] === 'public')!
    expect(publicBtn.props['aria-pressed']).toBe(false)
    await publicBtn.props.onClick?.()

    expect(act).toHaveBeenCalledWith('preferences', { line: 'public' })
    expect(reprobe).toHaveBeenCalledWith('public')

    const reprobeBtn = nodes.find((el) => el.props['data-action'] === 'reprobe-route')!
    expect(textOf(reprobeBtn)).toContain('重新测速')
    reprobeBtn.props.onClick?.()
    expect(reprobe).toHaveBeenCalledTimes(2)
  })

  it('shows /hosts switch link when connected through a self-hosted service node', () => {
    stubBrowserEnv({})
    const serviceStatus = makeMobileStatus({
      node: {
        ...makeMobileStatus().node,
        kind: 'service',
      },
    })
    expect(canOpenHostsPage(serviceStatus)).toBe(true)

    reactHookState.beginRender()
    const tree = MobileControlCenter({
      state: serviceStatus,
      remote: { phase: 'connected', route: 'public', upstreamLatencyMs: 38 },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act: vi.fn(async () => true),
      locale: zhLocale,
    })
    const switchLink = walk(tree).find((el) => el.props['data-action'] === 'switch-host')
    expect(switchLink).toBeDefined()
    expect(switchLink?.props.href).toBe('/hosts')
    expect(textOf(switchLink)).toContain('切换电脑')
  })

  it('renders browser push guidance and wake-lock detection without a native bridge or duplicate PWA strip', () => {
    const props = {
      state: makeMobileStatus({ node: { ...makeMobileStatus().node, kind: 'service' as const } }),
      remote: { phase: 'connected' as const, route: 'public' as const },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act: vi.fn(async () => true),
      locale: zhLocale,
    }
    stubBrowserEnv({ wakeLock: false })
    reactHookState.beginRender()
    const tree = MobileControlCenter(props)
    const nodes = walk(tree)
    expect(nodes.some((el) => el.props['data-banner'] === 'pwa-install')).toBe(false)
    expect(nodes.some((el) => el.props['data-banner'] === 'native-push-note')).toBe(false)
    expect(nodes.some((el) => el.props['data-action'] === 'toggle-push')).toBe(true)
    expect(textOf(tree)).toContain('审批与任务实时提醒')
    const switchLink = nodes.find((el) => el.props['data-action'] === 'switch-host')!
    expect(switchLink.type).toBe('a')
    expect(switchLink.props.href).toBe('/hosts')
    expect(nodes.find((el) => el.props['data-action'] === 'toggle-wakelock')!.props.disabled).toBe(true)
    expect(textOf(tree)).toContain('当前浏览器不支持屏幕常亮')

    reactHookState.reset()
    stubBrowserEnv({})
    reactHookState.beginRender()
    const withWakeLock = MobileControlCenter(props)
    const wakeToggle = walk(withWakeLock).find((el) => el.props['data-action'] === 'toggle-wakelock')!
    expect(wakeToggle.props.disabled).toBe(false)
    expect(textOf(withWakeLock)).toContain('查看长任务进度时防止手机息屏')
  })

  it('uses the native bridge for PWA visibility, wake lock, host switching and push notice', () => {
    const openHostList = vi.fn()
    const native = {
      getBridgeVersion: () => 1,
      getPlatform: () => 'android',
      getAppVersion: () => '1.2.2',
      setKeepScreenOn: vi.fn(() => true),
      openHostList,
      openPreview: vi.fn(() => true),
    }
    const props = {
      state: makeMobileStatus(),
      remote: { phase: 'connected' as const, route: 'public' as const },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act: vi.fn(async () => true),
      locale: zhLocale,
    }
    expect(canOpenHostsPage(props.state)).toBe(false)
    stubBrowserEnv({ native, wakeLock: false })
    reactHookState.beginRender()
    const tree = MobileControlCenter(props)
    const nodes = walk(tree)
    expect(nodes.some((el) => el.props['data-banner'] === 'pwa-install')).toBe(false)
    expect(nodes.some((el) => el.props['data-banner'] === 'native-push-note')).toBe(true)
    expect(textOf(tree)).toContain('升级 App 后支持锁屏提醒')
    for (const banner of ['http-push-fallback', 'http-push-note', 'ios-push-guide', 'local-notify-mode']) {
      expect(nodes.some((el) => el.props['data-banner'] === banner)).toBe(false)
    }
    for (const action of ['toggle-push', 'toggle-push-approvals', 'toggle-push-tasks']) {
      expect(nodes.some((el) => el.props['data-action'] === action)).toBe(false)
    }

    const wakeToggle = nodes.find((el) => el.props['data-action'] === 'toggle-wakelock')!
    expect(wakeToggle.props.disabled).toBe(false)
    expect(textOf(tree)).toContain('查看长任务进度时防止手机息屏')

    const switchHost = nodes.find((el) => el.props['data-action'] === 'switch-host')!
    expect(switchHost.type).toBe('button')
    expect(switchHost.props.href).toBeUndefined()
    expect(textOf(switchHost)).toBe('主机与设置 →')
    switchHost.props.onClick?.()
    expect(openHostList).toHaveBeenCalledTimes(1)

    // Native mode keeps the note instead of the HTTP fallback and iOS Home Screen guides.
    reactHookState.reset()
    stubBrowserEnv({
      native,
      wakeLock: false,
      isSecureContext: false,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
      standalone: false,
    })
    reactHookState.beginRender()
    const httpNodes = walk(MobileControlCenter({ ...props, state: makeMobileStatus({ mode: 'lan', entry: 'lan' }) }))
    expect(httpNodes.some((el) => el.props['data-banner'] === 'native-push-note')).toBe(true)
    expect(httpNodes.some((el) => el.props['data-banner'] === 'http-push-fallback')).toBe(false)
    expect(httpNodes.some((el) => el.props['data-banner'] === 'ios-push-guide')).toBe(false)
    expect(httpNodes.some((el) => el.props['data-banner'] === 'pwa-install')).toBe(false)

    // English locale renders the matching note without Chinese leakage.
    reactHookState.reset()
    stubBrowserEnv({ native, wakeLock: false })
    reactHookState.beginRender()
    const enTree = MobileControlCenter({
      ...props,
      state: makeMobileStatus({ hostAlias: 'Workstation', devices: [], currentDeviceId: undefined }),
      connectionLabel: 'Connected',
      locale: enLocale,
    })
    expect(textOf(enTree)).toContain('Update the app to enable lock-screen alerts')
    expect(textOf(enTree)).not.toMatch(/[\u4e00-\u9fff]/)
    const enSwitch = walk(enTree).find((el) => el.props['data-action'] === 'switch-host')!
    expect(textOf(enSwitch)).toBe('Hosts & Settings →')

    // Newer APKs exposing openAppSettings split the header into App Settings + Switch computer.
    const openAppSettings = vi.fn(() => true)
    const modernNative = { ...native, openAppSettings }
    reactHookState.reset()
    stubBrowserEnv({ native: modernNative, wakeLock: false })
    reactHookState.beginRender()
    const modernNodes = walk(MobileControlCenter(props))
    const settingsBtn = modernNodes.find((el) => el.props['data-action'] === 'open-app-settings')!
    const modernSwitchBtn = modernNodes.find((el) => el.props['data-action'] === 'switch-host')!
    expect(textOf(settingsBtn)).toBe('App 设置')
    expect(textOf(modernSwitchBtn)).toBe('切换电脑')
    settingsBtn.props.onClick?.()
    expect(openAppSettings).toHaveBeenCalledTimes(1)
    modernSwitchBtn.props.onClick?.()
    expect(openHostList).toHaveBeenCalledTimes(2)

    reactHookState.reset()
    stubBrowserEnv({ native: modernNative, wakeLock: false })
    reactHookState.beginRender()
    const modernEnNodes = walk(
      MobileControlCenter({
        ...props,
        state: makeMobileStatus({ hostAlias: 'Workstation', devices: [], currentDeviceId: undefined }),
        connectionLabel: 'Connected',
        locale: enLocale,
      }),
    )
    expect(textOf(modernEnNodes.find((el) => el.props['data-action'] === 'open-app-settings')!)).toBe('App settings')
    expect(textOf(modernEnNodes.find((el) => el.props['data-action'] === 'switch-host')!)).toBe('Switch')
  })

  it('re-reads the native bridge on each render instead of caching it at module level', () => {
    const props = {
      state: makeMobileStatus(),
      remote: { phase: 'connected' as const, route: 'public' as const },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act: vi.fn(async () => true),
      locale: zhLocale,
    }
    stubBrowserEnv({ wakeLock: false })
    reactHookState.beginRender()
    expect(walk(MobileControlCenter(props)).some((el) => el.props['data-banner'] === 'pwa-install')).toBe(false)

    stubBrowserEnv({
      wakeLock: false,
      native: {
        getBridgeVersion: () => 1,
        getPlatform: () => 'harmony',
        getAppVersion: () => '1.2.2',
        setKeepScreenOn: () => true,
        openHostList: vi.fn(),
      },
    })
    reactHookState.beginRender()
    const nativeNodes = walk(MobileControlCenter(props))
    expect(nativeNodes.some((el) => el.props['data-banner'] === 'pwa-install')).toBe(false)
    expect(nativeNodes.some((el) => el.props['data-banner'] === 'native-push-note')).toBe(true)
    expect(nativeNodes.find((el) => el.props['data-action'] === 'toggle-wakelock')!.props.disabled).toBe(false)
    expect(nativeNodes.some((el) => el.props['data-action'] === 'switch-host')).toBe(true)

    stubBrowserEnv({ wakeLock: false })
    reactHookState.beginRender()
    const backNodes = walk(MobileControlCenter(props))
    expect(backNodes.some((el) => el.props['data-banner'] === 'pwa-install')).toBe(false)
    expect(backNodes.some((el) => el.props['data-banner'] === 'native-push-note')).toBe(false)
    expect(backNodes.some((el) => el.props['data-action'] === 'switch-host')).toBe(false)
  })

  it('hides top diagnostics banner when connected and promotes it when reconnecting or blocked', () => {
    stubBrowserEnv({})
    const base = {
      state: makeMobileStatus(),
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act: vi.fn(async () => true),
      locale: zhLocale,
    }

    reactHookState.beginRender()
    const healthyNodes = walk(
      MobileControlCenter({
        ...base,
        remote: { phase: 'connected', route: 'direct', directLatencyMs: 11 },
      }),
    )
    expect(healthyNodes.some((el) => el.props['data-section'] === 'mobile-diagnostics-alert')).toBe(false)
    expect(healthyNodes.some((el) => el.props['data-section'] === 'mobile-diagnostics-quiet')).toBe(true)
    const copyButton = healthyNodes.find((el) => el.props.className === 'dsrc-mobile-quiet-link')!
    expect(copyButton).toBeDefined()
    expect(textOf(copyButton)).toBe('复制诊断摘要')
    expect(walk(copyButton).some((el) => el.type === 'svg')).toBe(true)

    for (const phase of ['reconnecting', 'blocked'] as const) {
      reactHookState.reset()
      reactHookState.beginRender()
      const degradedNodes = walk(
        MobileControlCenter({
          ...base,
          remote: { phase, reason: phase === 'blocked' ? 'unpaired' : 'network' },
        }),
      )
      expect(degradedNodes.some((el) => el.props['data-section'] === 'mobile-diagnostics-alert')).toBe(true)
      expect(degradedNodes.some((el) => el.props['data-section'] === 'mobile-diagnostics-quiet')).toBe(false)
    }
  })

  it('shows HTTP fallback alerts on non-secure LAN and iOS Home Screen guide on non-standalone iOS Safari', () => {
    // 1. Plain HTTP LAN (isSecureContext = false)
    stubBrowserEnv({ isSecureContext: false })
    reactHookState.beginRender()
    const httpTree = MobileControlCenter({
      state: makeMobileStatus({ mode: 'lan', entry: 'lan' }),
      remote: { phase: 'connected', route: 'lan' },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act: vi.fn(async () => true),
      locale: zhLocale,
    })
    const httpNodes = walk(httpTree)
    expect(httpNodes.some((el) => el.props['data-banner'] === 'http-push-fallback')).toBe(true)
    expect(textOf(httpTree)).toContain('后台标签页提醒')
    expect(textOf(httpTree)).toContain('当前连接不支持锁屏推送')
    expect(textOf(httpTree)).not.toContain('HTTPS')
    expect(httpNodes.some((el) => el.props['data-banner'] === 'http-push-note')).toBe(false)
    expect(textOf(httpTree)).toContain('手机屏幕常亮')
    // The old duplicate PWA install strip is removed; only the platform App guidance remains.
    const experienceSection = httpNodes.find((el) => el.props['data-section'] === 'mobile-experience')!
    expect(walk(experienceSection).some((el) => el.props['data-banner'] === 'pwa-install')).toBe(false)
    expect(httpNodes.some((el) => el.props['data-banner'] === 'pwa-install')).toBe(false)

    // 2. iOS Safari regular tab (HTTPS, iPhone UA, not standalone)
    reactHookState.reset()
    stubBrowserEnv({
      isSecureContext: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
      standalone: false,
    })
    reactHookState.beginRender()
    const iosTree = MobileControlCenter({
      state: makeMobileStatus(),
      remote: { phase: 'connected', route: 'public' },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: 'Connected',
      copy: vi.fn(async () => {}),
      act: vi.fn(async () => true),
      locale: enLocale,
    })
    const iosNodes = walk(iosTree)
    expect(iosNodes.some((el) => el.props['data-banner'] === 'ios-push-guide')).toBe(true)
    expect(textOf(iosTree)).toContain('Add to Home Screen')
    expect(textOf(iosTree)).toContain('Keep phone screen awake')
  })

  it('encodes and decodes base64url push key helpers accurately', () => {
    const sample = 'SGVsbG8td29ybGRfMTIz'
    const decoded = urlBase64ToUint8Array(sample)
    expect(arrayBufferToBase64Url(decoded.buffer)).toBe(sample)
  })

  it('opens an interactive guide dialog on push toggle and calls Notification.requestPermission before SW registration', async () => {
    const callOrder: string[] = []
    stubBrowserEnv({})
    const fakeSub = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/demo',
      getKey: () => new Uint8Array([1, 2, 3]).buffer,
    }
    const registration = {
      active: { state: 'activated' },
      pushManager: {
        getSubscription: vi.fn(async () => null),
        subscribe: vi.fn(async () => fakeSub),
      },
    }
    ;(globalThis.navigator as unknown as { serviceWorker: unknown }).serviceWorker = {
      register: vi.fn(async () => {
        callOrder.push('sw.register')
        return registration
      }),
      getRegistration: vi.fn(async () => registration),
      ready: new Promise(() => {}),
    }
    const requestPermission = vi.fn(async () => {
      callOrder.push('Notification.requestPermission')
      return 'granted' as NotificationPermission
    })
    vi.stubGlobal('Notification', { permission: 'default', requestPermission })

    const act = vi.fn(async () => true)
    const props = {
      state: makeMobileStatus(),
      remote: { phase: 'connected' as const, route: 'public' as const },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act,
      locale: zhLocale,
    }
    const render = () => {
      reactHookState.beginRender()
      return walk(MobileControlCenter(props))
    }

    // 1. Tapping toggle opens the ask guide dialog (no silent error).
    let nodes = render()
    const toggle = nodes.find((el) => el.props['data-action'] === 'toggle-push')!
    await toggle.props.onChange?.({ currentTarget: { checked: true } })

    nodes = render()
    const allowBtn = nodes.find((el) => el.type === 'button' && textOf(el) === '去允许')!
    expect(allowBtn).toBeDefined()

    // 2. Clicking "去允许" requests permission BEFORE serviceWorker.register so mobile user gesture is preserved.
    allowBtn.props.onClick?.()
    await vi.waitFor(() => {
      expect(act).toHaveBeenCalledWith(
        'pushSubscribe',
        expect.objectContaining({ subscription: expect.objectContaining({ endpoint: fakeSub.endpoint }) }),
      )
    })
    expect(callOrder).toEqual(['Notification.requestPermission', 'sw.register'])

    // 3. When already denied, tapping toggle opens the step-by-step blocked guide instead of a dry red banner.
    reactHookState.reset()
    vi.stubGlobal('Notification', { permission: 'denied', requestPermission })
    nodes = render()
    await nodes
      .find((el) => el.props['data-action'] === 'toggle-push')!
      .props.onChange?.({
        currentTarget: { checked: true },
      })
    nodes = render()
    expect(nodes.some((el) => el.type === 'button' && textOf(el) === '我已允许，重试')).toBe(true)

    // 4. When Google FCM push service fails on Android, falls back seamlessly to local SW notifications.
    reactHookState.reset()
    const { storage } = stubBrowserEnv({})
    const showNotification = vi.fn(async () => {})
    const fallbackRegistration = {
      active: { state: 'activated' },
      showNotification,
      pushManager: {
        getSubscription: vi.fn(async () => null),
        subscribe: vi.fn(async () => {
          const err = new Error('Registration failed - push service error')
          err.name = 'AbortError'
          throw err
        }),
      },
    }
    ;(globalThis.navigator as unknown as { serviceWorker: unknown }).serviceWorker = {
      register: vi.fn(async () => fallbackRegistration),
      getRegistration: vi.fn(async () => fallbackRegistration),
      ready: new Promise(() => {}),
    }
    vi.stubGlobal('Notification', { permission: 'granted', requestPermission })
    nodes = render()
    nodes
      .find((el) => el.props['data-action'] === 'toggle-push')!
      .props.onChange?.({
        currentTarget: { checked: true },
      })
    await vi.waitFor(() => {
      expect(storage.get('dsh-rc-local-notify')).toBe('1')
    })
    nodes = render()
    expect(showNotification).toHaveBeenCalled()
    expect(nodes.some((el) => el.props['data-banner'] === 'local-notify-mode')).toBe(true)
    expect(textOf(nodes)).toContain('保持浏览器打开即可接收提醒')
    vi.unstubAllGlobals()
  })

  it('does not treat a dismissed notification prompt as a blocked browser permission', async () => {
    stubBrowserEnv({})
    const requestPermission = vi.fn(async () => 'default' as NotificationPermission)
    vi.stubGlobal('Notification', { permission: 'default', requestPermission })
    const act = vi.fn(async () => true)
    const props = {
      state: makeMobileStatus(),
      remote: { phase: 'connected' as const, route: 'public' as const },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act,
      locale: zhLocale,
    }
    const render = () => {
      reactHookState.beginRender()
      return walk(MobileControlCenter(props))
    }
    await render()
      .find((el) => el.props['data-action'] === 'toggle-push')!
      .props.onChange?.({ currentTarget: { checked: true } })
    render()
      .find((el) => el.type === 'button' && textOf(el) === '去允许')!
      .props.onClick?.()
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(MobileControlCenter(props))).toContain('未开启通知权限')
    })
    const nodes = render()
    expect(nodes.some((el) => el.type === 'button' && textOf(el) === '我已允许，重试')).toBe(false)
    expect(textOf(nodes)).not.toContain('浏览器当前已拦截通知弹窗')
    expect(act).not.toHaveBeenCalled()
    expect(nodes.find((el) => el.props['data-action'] === 'toggle-push')!.props.disabled).toBe(false)
  })

  it('bounds service-worker activation and rejects a stuck worker', async () => {
    const ready = Promise.withResolvers<ServiceWorkerRegistration>()
    vi.stubGlobal('navigator', { serviceWorker: { ready: ready.promise } })
    const registration = { active: null as null | object }
    const activating = waitForPushRegistration(registration, 100, 'Push worker timed out')
    registration.active = {}
    ready.resolve(registration as unknown as ServiceWorkerRegistration)
    await expect(activating).resolves.toBe(registration)

    vi.stubGlobal('navigator', { serviceWorker: { ready: new Promise(() => {}) } })
    await expect(waitForPushRegistration({ active: null }, 10, 'Push worker timed out')).rejects.toThrow(
      'Push worker timed out',
    )
  })

  it('persists the HTTP alert switch and notifies boot so the title badge updates immediately', () => {
    const { storage, dispatchEvent } = stubBrowserEnv({ isSecureContext: false })
    reactHookState.beginRender()
    const tree = MobileControlCenter({
      state: makeMobileStatus({ mode: 'lan', entry: 'lan' }),
      remote: { phase: 'connected', route: 'lan' },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act: vi.fn(async () => true),
      locale: zhLocale,
    })
    const toggle = walk(tree).find(
      (el) => el.type === 'input' && el.props.type === 'checkbox' && el.props['data-action'] === undefined,
    )!
    expect(toggle.props.checked).toBe(false)
    toggle.props.onChange?.({ currentTarget: { checked: true } })
    expect(storage.get('dsh-rc-http-alerts')).toBe('1')
    expect(dispatchEvent.mock.calls.some((call) => call[0]?.type === 'dsh-rc-http-alerts-change')).toBe(true)
  })

  it('keeps the local push subscription when pushUnsubscribe fails and cleans up only after success', async () => {
    const { storage } = stubBrowserEnv({})
    const order: string[] = []
    const unsubscribe = vi.fn(async () => {
      order.push('unsubscribe')
    })
    const registration = {
      active: { state: 'activated' },
      pushManager: { getSubscription: vi.fn(async () => ({ unsubscribe })) },
    }
    ;(globalThis.navigator as unknown as { serviceWorker: unknown }).serviceWorker = {
      register: vi.fn(async () => registration),
      getRegistration: vi.fn(async () => registration),
      // A browser with no active worker can leave `ready` pending forever; unsubscribe must not wait on it.
      ready: new Promise(() => {}),
    }
    const act = vi.fn(async (action: string) => {
      order.push(action)
      return false
    })
    const props = {
      state: makeMobileStatus({
        push: {
          supported: true,
          secureContextRequired: true,
          vapidPublicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
          subscription: { enabled: true, approvals: true, taskComplete: true },
        },
      }),
      remote: { phase: 'connected' as const, route: 'public' as const },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act,
      locale: zhLocale,
    }
    const render = () => {
      reactHookState.beginRender()
      return walk(MobileControlCenter(props))
    }

    reactHookState.beginRender()
    const pushOutput = textOf(MobileControlCenter(props))
    expect(pushOutput).toContain('审批与任务实时提醒')
    expect(pushOutput).toContain('电脑端处理后自动撤回')
    expect(pushOutput).toContain('长任务完成或出错时提醒')
    expect(pushOutput).not.toContain('任务 ≥15 秒或切后台时提醒')

    let toggle = render().find((el) => el.props['data-action'] === 'toggle-push')!
    expect(toggle.props.checked).toBe(true)
    toggle.props.onChange?.({ currentTarget: { checked: false } })
    await vi.waitFor(() => expect(act).toHaveBeenCalledWith('pushUnsubscribe'))
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(MobileControlCenter(props))).toContain('关闭推送通知失败')
    })
    expect(order).toEqual(['pushUnsubscribe'])
    expect(unsubscribe).not.toHaveBeenCalled()
    expect(storage.get('dsh-rc-push-enabled')).not.toBe('0')
    expect(storage.get('dsh-rc-local-notify')).not.toBe('0')

    act.mockImplementation(async (action: string) => {
      order.push(action)
      return true
    })
    toggle = render().find((el) => el.props['data-action'] === 'toggle-push')!
    toggle.props.onChange?.({ currentTarget: { checked: false } })
    await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledTimes(1))
    expect(order).toEqual(['pushUnsubscribe', 'pushUnsubscribe', 'unsubscribe'])
    expect(storage.get('dsh-rc-push-enabled')).toBe('0')
    expect(storage.get('dsh-rc-local-notify')).toBe('0')
  })

  it('syncs computer keepAwake toggle when online and disables it when offline or unsupported', () => {
    stubBrowserEnv({})
    const act = vi.fn(async () => true)
    const baseProps = {
      state: makeMobileStatus({ keepAwake: true, keepAwakeState: { supported: true, active: true } }),
      remote: { phase: 'connected' as const, route: 'direct' as const },
      statusError: '',
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act,
      locale: zhLocale,
    }

    reactHookState.beginRender()
    const onlineTree = MobileControlCenter(baseProps)
    const onlineNodes = walk(onlineTree)
    const connSection = onlineNodes.find((el) => el.props['data-section'] === 'mobile-connection')!
    const onlineToggle = walk(connSection).find((el) => el.props['data-action'] === 'toggle-keep-awake')!
    expect(onlineToggle.props.checked).toBe(true)
    expect(onlineToggle.props.disabled).toBe(false)
    expect(textOf(connSection)).toContain('阻止电脑空闲休眠')
    expect(textOf(connSection)).not.toContain('无法远程唤醒')
    onlineToggle.props.onChange?.({ currentTarget: { checked: false } })
    expect(act).toHaveBeenCalledWith('keepAwake', { enabled: false })

    // Offline (reconnecting) disables the toggle.
    reactHookState.beginRender()
    const offlineTree = MobileControlCenter({
      ...baseProps,
      remote: { phase: 'reconnecting', route: 'public' },
    })
    const offlineToggle = walk(offlineTree).find((el) => el.props['data-action'] === 'toggle-keep-awake')!
    expect(offlineToggle.props.disabled).toBe(true)
    expect(textOf(offlineTree)).toContain('连接离线，在线后可切换')

    // Status refresh error also disables the toggle.
    reactHookState.beginRender()
    const errTree = MobileControlCenter({
      ...baseProps,
      statusError: 'network error',
    })
    expect(walk(errTree).find((el) => el.props['data-action'] === 'toggle-keep-awake')!.props.disabled).toBe(true)

    // Host reporting unsupported disables the toggle.
    reactHookState.beginRender()
    const unsupportedTree = MobileControlCenter({
      ...baseProps,
      state: makeMobileStatus({
        keepAwake: false,
        keepAwakeState: { supported: false, active: false, error: '当前环境不支持防休眠' },
      }),
    })
    const unsupportedToggle = walk(unsupportedTree).find((el) => el.props['data-action'] === 'toggle-keep-awake')!
    expect(unsupportedToggle.props.disabled).toBe(true)
    expect(textOf(unsupportedTree)).toContain('当前环境不支持防休眠')
  })

  it('keeps the unpair dialog open and shows the failure reason inside it', async () => {
    stubBrowserEnv({})
    const act = vi.fn(async () => false)
    const clear = vi.fn()
    const baseProps = {
      state: makeMobileStatus(),
      remote: { phase: 'connected' as const, route: 'direct' as const },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act,
      locale: zhLocale,
      onClearError: clear,
    }
    const render = (error = '') => {
      reactHookState.beginRender()
      return walk(MobileControlCenter({ ...baseProps, error }))
    }
    const button = (nodes: ReturnType<typeof walk>, text: string) =>
      nodes.find((el) => el.type === 'button' && textOf(el) === text)

    let nodes = render('stale failure')
    button(nodes, '断开并解除本手机配对')!.props.onClick?.()
    expect(clear).toHaveBeenCalledTimes(1)
    nodes = render('stale failure')
    expect(walk(nodes.find((el) => el.type === 'dialog')!).some((el) => el.props.role === 'alert')).toBe(false)
    const dialog = nodes.find((el) => el.type === 'dialog')!
    expect(dialog).toBeDefined()
    button(walk(dialog), '取消')!.props.onClick?.()
    expect(clear).toHaveBeenCalledTimes(2)

    nodes = render()
    button(nodes, '断开并解除本手机配对')!.props.onClick?.()
    nodes = render()
    const confirm = button(walk(nodes.find((el) => el.type === 'dialog')!), '确认解除')!
    confirm.props.onClick?.()
    await vi.waitFor(() => expect(act).toHaveBeenCalledWith('unpairSelf'))

    nodes = render('和电脑的连接已断开，请重试。')
    const failedDialog = nodes.find((el) => el.type === 'dialog')
    expect(failedDialog).toBeDefined()
    const alert = walk(failedDialog!).find((el) => el.props.role === 'alert')
    expect(textOf(alert)).toBe('和电脑的连接已断开，请重试。')
  })

  it('renders localized keep-awake failure in English without Chinese leakage', () => {
    stubBrowserEnv({})
    const props = {
      state: makeMobileStatus({
        hostAlias: 'Workstation',
        devices: [],
        currentDeviceId: undefined,
        keepAwake: false,
        keepAwakeState: {
          supported: false,
          active: false,
          error: '当前环境不支持防休眠',
          errorLocalized: { zh: '当前环境不支持防休眠', en: 'Keep-awake is unavailable on this host.' },
        },
      }),
      remote: { phase: 'connected' as const, route: 'direct' as const },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: 'Connected',
      copy: vi.fn(async () => {}),
      act: vi.fn(async () => true),
      locale: enLocale,
    }
    reactHookState.beginRender()
    const tree = MobileControlCenter(props)
    const output = textOf(tree)
    expect(output).toContain('Keep-awake is unavailable on this host.')
    expect(output).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('does not render a duplicate PWA install strip when beforeinstallprompt was captured', () => {
    stubBrowserEnv({})
    const prompt = {
      prompt: vi.fn(async () => {}),
      userChoice: Promise.resolve({ outcome: 'dismissed' as const }),
    }
    ;(globalThis.window as unknown as Record<string, unknown>).__DSH_RC_INSTALL_PROMPT__ = prompt
    const props = {
      state: makeMobileStatus(),
      remote: { phase: 'connected' as const, route: 'direct' as const },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: '已连接',
      copy: vi.fn(async () => {}),
      act: vi.fn(async () => true),
      locale: enLocale,
    }
    reactHookState.beginRender()
    const tree = MobileControlCenter(props)
    const output = textOf(tree)
    expect(walk(tree).some((el) => el.props['data-banner'] === 'pwa-install')).toBe(false)
    expect(output).not.toContain('Add to Home Screen')
    expect(output).not.toContain('Install')
    expect(prompt.prompt).not.toHaveBeenCalled()
    expect((globalThis.window as unknown as Record<string, unknown>).__DSH_RC_INSTALL_PROMPT__).toBe(prompt)
  })

  it('rolls back wake lock and shows an English error after the boot runtime reports failure', () => {
    const env = stubBrowserEnv({})
    env.storage.set('dsh-rc-wakelock', '1')
    ;(globalThis.window as unknown as Record<string, unknown>).__DSH_RC_WAKELOCK_STATE__ = undefined
    vi.mocked(React.useEffect).mockClear()
    const props = {
      state: makeMobileStatus({ hostAlias: 'Workstation', devices: [], currentDeviceId: undefined }),
      remote: { phase: 'connected' as const, route: 'direct' as const },
      disabled: false,
      workingAction: '',
      feedback: null,
      connectionState: 'ready',
      connectionLabel: 'Connected',
      copy: vi.fn(async () => {}),
      act: vi.fn(async () => true),
      locale: enLocale,
    }
    reactHookState.beginRender()
    let nodes = walk(MobileControlCenter(props))
    expect(nodes.find((el) => el.props['data-action'] === 'toggle-wakelock')!.props.checked).toBe(true)
    const effect = vi
      .mocked(React.useEffect)
      .mock.calls.map((call) => call[0] as () => unknown)
      .find((fn) => String(fn).includes('dsh-rc-wakelock-state'))
    expect(effect).toBeDefined()
    effect!()
    const add = (globalThis.window as unknown as { addEventListener: ReturnType<typeof vi.fn> }).addEventListener
    const listener = add.mock.calls.find((call: unknown[]) => call[0] === 'dsh-rc-wakelock-state')?.[1] as
      | ((event: unknown) => void)
      | undefined
    expect(listener).toBeDefined()
    listener!({ type: 'dsh-rc-wakelock-state', detail: { active: false, error: 'failed' } })
    reactHookState.beginRender()
    const tree = MobileControlCenter(props)
    nodes = walk(tree)
    expect(nodes.find((el) => el.props['data-action'] === 'toggle-wakelock')!.props.checked).toBe(false)
    expect(env.storage.get('dsh-rc-wakelock')).toBe('0')
    const output = textOf(tree)
    expect(output).toContain('blocked screen wake lock')
    expect(output).not.toMatch(/[\u4e00-\u9fff]/)
  })
})

describe('Native background alerts bridge extension', () => {
  const baseProps = {
    state: makeMobileStatus(),
    remote: { phase: 'connected' as const, route: 'public' as const },
    disabled: false,
    workingAction: '',
    feedback: null,
    connectionState: 'ready',
    connectionLabel: '已连接',
    copy: vi.fn(async () => {}),
    act: vi.fn(async () => true),
    locale: zhLocale,
  }
  const nativeWith = (overrides: Record<string, unknown>) => ({
    getBridgeVersion: () => 1,
    getPlatform: () => 'android',
    getAppVersion: () => '1.3.0',
    setKeepScreenOn: () => true,
    ...overrides,
  })

  it('opens the native route picker for a multi-route host and names the monitored computer', () => {
    const openAppSettings = vi.fn(() => true)
    stubBrowserEnv({
      native: nativeWith({
        openAppSettings,
        getRoutePreference: () => 'public',
        getBackgroundNotifyState: () => JSON.stringify({ enabled: true, permissionGranted: true, targetName: 'Study' }),
        setBackgroundNotifyEnabled: () => true,
      }),
    })
    reactHookState.beginRender()
    const panel = MobileControlCenter(baseProps)
    const controls = walk(panel)
    expect(textOf(panel)).toContain('Study')
    expect(controls.some((item) => item.props['data-line'])).toBe(false)
    controls.find((item) => item.props['data-action'] === 'choose-native-route')!.props.onClick?.()
    expect(openAppSettings).toHaveBeenCalledWith('routes')
  })

  it('parses the native JSON defensively', () => {
    expect(parseNativeBackgroundNotifyState('{"enabled":true,"permissionGranted":false}')).toEqual({
      enabled: true,
      permissionGranted: false,
    })
    for (const raw of [
      '',
      '{bad',
      'null',
      '[]',
      '{"enabled":"yes","permissionGranted":true}',
      '{"enabled":true}',
      undefined,
      null,
      123,
    ]) {
      expect(parseNativeBackgroundNotifyState(raw)).toBeNull()
    }
  })

  it('shows a real switch for a new bridge and toggles it with refreshed native state', () => {
    let enabled = false
    let permissionGranted = false
    const getBackgroundNotifyState = vi.fn(() => JSON.stringify({ enabled, permissionGranted }))
    const setBackgroundNotifyEnabled = vi.fn((next: boolean) => {
      enabled = next
      permissionGranted = next
      return true
    })
    stubBrowserEnv({
      wakeLock: false,
      native: nativeWith({ getBackgroundNotifyState, setBackgroundNotifyEnabled }),
    })
    reactHookState.beginRender()
    let tree = MobileControlCenter(baseProps)
    let nodes = walk(tree)
    expect(nodes.some((el) => el.props['data-banner'] === 'native-push-note')).toBe(false)
    const toggle = nodes.find((el) => el.props['data-action'] === 'toggle-background-notify')!
    expect(toggle).toBeDefined()
    expect(toggle.props.role).toBe('switch')
    expect(toggle.props.checked).toBe(false)
    const output = textOf(tree)
    expect(output).toContain('后台消息通知')
    expect(output).toContain('锁屏也能收审批与任务提醒')
    expect(nodes.some((el) => el.props['data-banner'] === 'native-background-notify-permission')).toBe(true)
    expect(getBackgroundNotifyState).toHaveBeenCalled()

    toggle.props.onChange?.({ currentTarget: { checked: true } })
    expect(setBackgroundNotifyEnabled).toHaveBeenCalledWith(true)
    reactHookState.beginRender()
    tree = MobileControlCenter(baseProps)
    nodes = walk(tree)
    expect(nodes.find((el) => el.props['data-action'] === 'toggle-background-notify')!.props.checked).toBe(true)
    expect(nodes.some((el) => el.props['data-banner'] === 'native-background-notify-permission')).toBe(false)

    nodes
      .find((el) => el.props['data-action'] === 'toggle-background-notify')!
      .props.onChange?.({
        currentTarget: { checked: false },
      })
    expect(setBackgroundNotifyEnabled).toHaveBeenLastCalledWith(false)
    reactHookState.beginRender()
    nodes = walk(MobileControlCenter(baseProps))
    expect(nodes.find((el) => el.props['data-action'] === 'toggle-background-notify')!.props.checked).toBe(false)
  })

  it('rolls back to off with a readable error when enabling is refused', () => {
    const getBackgroundNotifyState = vi.fn(() => '{"enabled":false,"permissionGranted":false}')
    const setBackgroundNotifyEnabled = vi.fn(() => false)
    stubBrowserEnv({ wakeLock: false, native: nativeWith({ getBackgroundNotifyState, setBackgroundNotifyEnabled }) })
    reactHookState.beginRender()
    let nodes = walk(MobileControlCenter(baseProps))
    nodes
      .find((el) => el.props['data-action'] === 'toggle-background-notify')!
      .props.onChange?.({
        currentTarget: { checked: true },
      })
    expect(setBackgroundNotifyEnabled).toHaveBeenCalledWith(true)
    expect(getBackgroundNotifyState.mock.calls.length).toBeGreaterThanOrEqual(2)
    reactHookState.beginRender()
    const tree = MobileControlCenter(baseProps)
    nodes = walk(tree)
    expect(nodes.find((el) => el.props['data-action'] === 'toggle-background-notify')!.props.checked).toBe(false)
    const error = nodes.find((el) => el.props['data-banner'] === 'native-background-notify-error')!
    expect(error).toBeDefined()
    expect(textOf(error)).toContain('无法开启后台消息通知')
  })

  it('falls back safely when native state JSON is malformed or throws', () => {
    stubBrowserEnv({
      wakeLock: false,
      native: nativeWith({ getBackgroundNotifyState: () => '{bad', setBackgroundNotifyEnabled: () => true }),
    })
    reactHookState.beginRender()
    let nodes = walk(MobileControlCenter(baseProps))
    expect(nodes.some((el) => el.props['data-banner'] === 'native-push-note')).toBe(false)
    expect(nodes.find((el) => el.props['data-action'] === 'toggle-background-notify')!.props.checked).toBe(false)
    expect(textOf(nodes.find((el) => el.props['data-banner'] === 'native-background-notify-error')!)).toContain(
      '无法读取后台通知状态',
    )

    reactHookState.reset()
    stubBrowserEnv({
      wakeLock: false,
      native: nativeWith({
        getBackgroundNotifyState: () => {
          throw new Error('bridge gone')
        },
        setBackgroundNotifyEnabled: () => true,
      }),
    })
    reactHookState.beginRender()
    nodes = walk(MobileControlCenter(baseProps))
    expect(nodes.find((el) => el.props['data-action'] === 'toggle-background-notify')!.props.checked).toBe(false)
    expect(nodes.some((el) => el.props['data-banner'] === 'native-background-notify-error')).toBe(true)
  })

  it('refreshes background alert state on focus and visible visibilitychange, not while hidden', () => {
    const windowListeners = new Map<string, () => void>()
    const documentListeners = new Map<string, () => void>()
    const win = {
      addEventListener: vi.fn((type: string, listener: () => void) => windowListeners.set(type, listener)),
      removeEventListener: vi.fn((type: string) => windowListeners.delete(type)),
    }
    const doc = {
      hidden: true,
      addEventListener: vi.fn((type: string, listener: () => void) => documentListeners.set(type, listener)),
      removeEventListener: vi.fn((type: string) => documentListeners.delete(type)),
    }
    const refresh = vi.fn()
    const unsubscribe = subscribeBackgroundNotifyRefresh(win, doc, refresh)
    expect(win.addEventListener).toHaveBeenCalledWith('focus', expect.any(Function))
    expect(doc.addEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
    windowListeners.get('focus')!()
    expect(refresh).toHaveBeenCalledTimes(1)
    documentListeners.get('visibilitychange')!()
    expect(refresh).toHaveBeenCalledTimes(1)
    doc.hidden = false
    documentListeners.get('visibilitychange')!()
    expect(refresh).toHaveBeenCalledTimes(2)
    unsubscribe()
    expect(win.removeEventListener).toHaveBeenCalledWith('focus', expect.any(Function))
    expect(doc.removeEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
  })
})

describe('Android App desktop dialog', () => {
  const manifest = {
    schemaVersion: 1 as const,
    packageId: 'com.winlin926.dshcarry' as const,
    versionCode: 10203,
    versionName: '1.2.3',
    minSdk: 26,
    apkUrl: 'https://github.com/winlin926/dsh-carry/releases/download/v1.2.3/dsh-carry-v1.2.3.apk',
    size: 12 * 1024 * 1024,
    sha256: 'a'.repeat(64),
    signerSha256: 'b'.repeat(64),
    publishedAt: '2026-12-19T06:00:00.000Z',
    notes: { zh: '支持后台通知', en: 'Background alerts' },
  }
  const availableInfo = {
    ok: true,
    status: 'available',
    manifest,
    releasesUrl: 'https://github.com/winlin926/dsh-carry/releases',
    lan: { available: true },
    checkedAt: 1_800_000_000_000,
  }
  const jsonResponse = (payload: unknown, status = 200) =>
    new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })

  const openFromTrigger = async (fetchImpl: typeof fetch) => {
    transportHolder.__DSH_TRANSPORT__ = { fetch: fetchImpl }
    reactHookState.reset()
    reactHookState.beginRender()
    const tree = AndroidAppDialog({ locale: zhLocale })
    const nodes = walk(tree)
    expect(textOf(tree)).not.toContain('正在获取下载信息…')
    nodes.find((el) => el.props.className === 'dsrc-android-app-btn')!.props.onClick?.()
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalled())
  }

  it('uses the minimal trigger, skeleton loading state, and a metadata-free GitHub dialog', async () => {
    const calls: Array<Record<string, unknown>> = []
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      calls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
      return jsonResponse(availableInfo)
    })
    transportHolder.__DSH_TRANSPORT__ = { fetch: fetchMock }
    reactHookState.reset()
    reactHookState.beginRender()
    let tree = AndroidAppDialog({ locale: zhLocale })
    let nodes = walk(tree)
    expect(calls).toHaveLength(0)
    expect(nodes.some((el) => el.type === 'dialog')).toBe(false)
    const trigger = nodes.find((el) => el.props.className === 'dsrc-android-app-btn')!
    expect(textOf(trigger)).toBe('获取 App')
    expect(trigger.props.title).toBe('获取 Android App')
    trigger.props.onClick?.()

    reactHookState.beginRender()
    tree = AndroidAppDialog({ locale: zhLocale })
    let output = textOf(tree)
    nodes = walk(tree)
    expect(output).toContain('获取 Android App')
    expect(output).toContain('手机扫码即可下载安装')
    expect(output).toContain('正在获取下载信息…')
    expect(nodes.some((el) => el.props.className === 'dsrc-android-qr-skeleton')).toBe(true)
    expect(output).not.toContain('v1.2.3')

    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(AndroidAppDialog({ locale: zhLocale }))).toContain('直接从 GitHub 下载安装包')
    })
    reactHookState.beginRender()
    tree = AndroidAppDialog({ locale: zhLocale })
    nodes = walk(tree)
    output = textOf(tree)
    expect(calls[0]).toEqual({ action: 'androidAppInfo' })
    expect(output).toContain('获取 Android App')
    expect(output).toContain('手机扫码即可下载安装')
    expect(output).toContain('GitHub 直连')
    expect(output).toContain('局域网高速')
    expect(output).toContain('直接从 GitHub 下载安装包')
    expect(output).toContain('v1.2.3')
    expect(output).toContain('直接下载 APK')
    expect(output).toContain('GitHub Releases')
    expect(output).not.toContain('12.0 MiB')
    expect(output).not.toContain(manifest.sha256)
    expect(output).not.toContain('支持后台通知')
    expect(output).not.toContain('复制完整摘要')
    expect(nodes.some((el) => String(el.props.className ?? '').includes('dsrc-android-eyebrow'))).toBe(false)
    expect(nodes.some((el) => String(el.props.className ?? '').includes('dsrc-android-meta'))).toBe(false)
    const tabs = nodes.filter((el) => el.props.role === 'tab')
    expect(tabs).toHaveLength(2)
    expect(textOf(tabs[0]!)).toContain('GitHub 直连')
    expect(tabs[0]!.props['aria-selected']).toBe(true)
    expect(tabs[1]!.props['aria-selected']).toBe(false)
    expect(tabs[1]!.props.disabled).toBeFalsy()
    expect(nodes.some((el) => el.props.className === 'dsrc-android-seg-dot')).toBe(true)
    expect(nodes.some((el) => String(el.props.className ?? '').includes('dsrc-android-seg-thumb'))).toBe(false)
    const links = nodes.filter((el) => el.type === 'a')
    expect(links.some((el) => el.props.href === manifest.apkUrl)).toBe(true)
    expect(links.some((el) => el.props.href === 'https://github.com/winlin926/dsh-carry/releases')).toBe(true)
  })

  it('prepares LAN on demand with a glass loading overlay, then shows expiry caption and refresh', async () => {
    const calls: Array<Record<string, unknown>> = []
    const pendingPrepares: Array<(response: Response) => void> = []
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push(body)
      if (body.action === 'androidAppPrepareLan') {
        return await new Promise<Response>((resolve) => pendingPrepares.push(resolve))
      }
      return jsonResponse(availableInfo)
    })
    await openFromTrigger(fetchMock)
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(AndroidAppDialog({ locale: zhLocale }))).toContain('直接从 GitHub 下载安装包')
    })
    reactHookState.beginRender()
    let nodes = walk(AndroidAppDialog({ locale: zhLocale }))
    nodes.find((el) => el.props['data-action'] === 'prepare-lan-download')!.props.onClick?.()
    await vi.waitFor(() => expect(pendingPrepares).toHaveLength(1))
    expect(calls[1]).toEqual({ action: 'androidAppPrepareLan' })

    reactHookState.beginRender()
    let tree = AndroidAppDialog({ locale: zhLocale })
    nodes = walk(tree)
    let output = textOf(tree)
    expect(output).toContain('电脑正在下载并校验安装包…')
    const loadingStage = nodes.find((el) => String(el.props.className ?? '').startsWith('dsrc-android-qr-stage'))!
    expect(loadingStage.props.className).toContain('is-dimmed')

    pendingPrepares[0]!(
      jsonResponse({
        ok: true,
        url: `http://192.168.1.5:43128/rc/app-download/${'t'.repeat(43)}`,
        versionName: '1.2.3',
        versionCode: 10203,
        size: manifest.size,
        sha256: manifest.sha256,
        expiresAt: Date.now() + 30 * 60_000,
      }),
    )
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(AndroidAppDialog({ locale: zhLocale }))).toContain('局域网下扫码 · 有效至')
    })
    reactHookState.beginRender()
    tree = AndroidAppDialog({ locale: zhLocale })
    nodes = walk(tree)
    output = textOf(tree)
    expect(output).toContain('局域网下扫码 · 有效至')
    expect(output).not.toContain('30 分钟内有效')
    expect(output).not.toContain('旧二维码立即失效')
    expect(output).not.toContain('改用 GitHub 直连')
    expect(output).not.toContain('通过电脑局域网中转下载')
    expect(nodes.some((el) => el.props.className === 'dsrc-android-caption-dot')).toBe(true)
    expect(nodes.some((el) => el.props['data-action'] === 'refresh-lan-download')).toBe(true)

    nodes.find((el) => el.props['data-action'] === 'select-github')!.props.onClick?.()
    reactHookState.beginRender()
    output = textOf(AndroidAppDialog({ locale: zhLocale }))
    expect(output).toContain('直接从 GitHub 下载安装包')
    reactHookState.beginRender()
    nodes = walk(AndroidAppDialog({ locale: zhLocale }))
    nodes.find((el) => el.props['data-action'] === 'prepare-lan-download')!.props.onClick?.()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(pendingPrepares).toHaveLength(1)
    expect(calls).toHaveLength(2)

    reactHookState.beginRender()
    nodes = walk(AndroidAppDialog({ locale: zhLocale }))
    nodes.find((el) => el.props['data-action'] === 'refresh-lan-download')!.props.onClick?.()
    await vi.waitFor(() => expect(pendingPrepares).toHaveLength(2))
    pendingPrepares[1]!(
      jsonResponse({
        ok: true,
        url: `http://192.168.1.5:43128/rc/app-download/${'u'.repeat(43)}`,
        versionName: '1.2.3',
        versionCode: 10203,
        size: manifest.size,
        sha256: manifest.sha256,
        expiresAt: Date.now() + 30 * 60_000,
      }),
    )
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(AndroidAppDialog({ locale: zhLocale }))).toContain('局域网下扫码 · 有效至')
    })
  })

  it('disables LAN with a reason or default hint and never prepares when unavailable', async () => {
    const fetchWithReason = vi.fn(async () =>
      jsonResponse({
        ...availableInfo,
        lan: { available: false, reason: { zh: '请先开启远程连接。', en: 'Turn on Remote Control first.' } },
      }),
    )
    await openFromTrigger(fetchWithReason)
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(AndroidAppDialog({ locale: zhLocale }))).toContain('直接从 GitHub 下载安装包')
    })
    reactHookState.beginRender()
    let nodes = walk(AndroidAppDialog({ locale: zhLocale }))
    let lanTab = nodes.find((el) => el.props['data-action'] === 'prepare-lan-download')!
    expect(lanTab.props.disabled).toBe(true)
    expect(lanTab.props.title).toBe('请先开启远程连接。')
    lanTab.props.onClick?.()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fetchWithReason).toHaveBeenCalledTimes(1)

    const fetchWithoutReason = vi.fn(async () => jsonResponse({ ...availableInfo, lan: { available: false } }))
    await openFromTrigger(fetchWithoutReason)
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(AndroidAppDialog({ locale: zhLocale }))).toContain('直接从 GitHub 下载安装包')
    })
    reactHookState.beginRender()
    nodes = walk(AndroidAppDialog({ locale: zhLocale }))
    lanTab = nodes.find((el) => el.props['data-action'] === 'prepare-lan-download')!
    expect(lanTab.props.disabled).toBe(true)
    expect(lanTab.props.title).toBe('开启远程连接后可用')
  })

  it('shows the expired LAN overlay and regenerates the link', async () => {
    const calls: Array<Record<string, unknown>> = []
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push(body)
      if (body.action === 'androidAppPrepareLan') {
        return jsonResponse({
          ok: true,
          url: `http://192.168.1.5:43128/rc/app-download/${'e'.repeat(43)}`,
          versionName: '1.2.3',
          versionCode: 10203,
          size: manifest.size,
          sha256: manifest.sha256,
          expiresAt: Date.now() - 1000,
        })
      }
      return jsonResponse(availableInfo)
    })
    await openFromTrigger(fetchMock)
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(AndroidAppDialog({ locale: zhLocale }))).toContain('直接从 GitHub 下载安装包')
    })
    reactHookState.beginRender()
    walk(AndroidAppDialog({ locale: zhLocale }))
      .find((el) => el.props['data-action'] === 'prepare-lan-download')!
      .props.onClick?.()
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(AndroidAppDialog({ locale: zhLocale }))).toContain('二维码已过期')
    })
    reactHookState.beginRender()
    const tree = AndroidAppDialog({ locale: zhLocale })
    const nodes = walk(tree)
    const output = textOf(tree)
    expect(output).toContain('重新生成')
    expect(output).toContain('局域网临时链接已失效')
    const stage = nodes.find((el) => String(el.props.className ?? '').startsWith('dsrc-android-qr-stage'))!
    expect(stage.props.className).toContain('is-dimmed')
    const regenerate = nodes.find((el) => el.props['data-action'] === 'regenerate-lan-download')!
    expect(regenerate).toBeDefined()
    regenerate.props.onClick?.()
    await vi.waitFor(() => expect(calls).toHaveLength(3))
  })

  it('keeps the dialog open with a retryable LAN error instead of showing technical details', async () => {
    const calls: Array<Record<string, unknown>> = []
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push(body)
      if (body.action === 'androidAppPrepareLan') {
        return jsonResponse(
          {
            code: 'ANDROID_DOWNLOAD_FAILED',
            error: '局域网中转暂不可用。',
            localized: { zh: '局域网中转暂不可用。', en: 'LAN relay is temporarily unavailable.' },
          },
          422,
        )
      }
      return jsonResponse(availableInfo)
    })
    await openFromTrigger(fetchMock)
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(AndroidAppDialog({ locale: zhLocale }))).toContain('直接从 GitHub 下载安装包')
    })
    reactHookState.beginRender()
    walk(AndroidAppDialog({ locale: zhLocale }))
      .find((el) => el.props['data-action'] === 'prepare-lan-download')!
      .props.onClick?.()
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(AndroidAppDialog({ locale: zhLocale }))).toContain('局域网中转暂不可用。')
    })
    reactHookState.beginRender()
    const tree = AndroidAppDialog({ locale: zhLocale })
    const nodes = walk(tree)
    expect(textOf(tree)).toContain('局域网通道暂时不可用')
    expect(textOf(tree)).not.toContain('SHA-256')
    expect(nodes.some((el) => el.props['data-action'] === 'retry-lan-download')).toBe(true)
    expect(nodes.some((el) => el.type === 'dialog')).toBe(true)
    nodes.find((el) => el.props['data-action'] === 'retry-lan-download')!.props.onClick?.()
    await vi.waitFor(() => expect(calls).toHaveLength(3))
  })

  it('keeps the QR layout with a GitHub Releases fallback before publication and closes with Escape', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        ok: true,
        status: 'not-published',
        releasesUrl: 'https://github.com/winlin926/dsh-carry/releases',
        lan: { available: false, reason: { zh: '请先开启远程连接。', en: 'Turn on Remote Control first.' } },
        checkedAt: 1_800_000_000_000,
      }),
    )
    await openFromTrigger(fetchMock)
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(AndroidAppDialog({ locale: zhLocale, version: '1.3.0' }))).toContain('GitHub 直连')
    })
    reactHookState.beginRender()
    const tree = AndroidAppDialog({ locale: zhLocale, version: '1.3.0' })
    const nodes = walk(tree)
    const output = textOf(tree)
    expect(output).not.toContain('暂未发布安装包')
    expect(output).toContain('GitHub 直连')
    expect(output).toContain('局域网高速')
    expect(output).toContain('扫码前往 GitHub Releases 获取安装包')
    expect(output).toContain('v1.3.0')
    expect(output).toContain('直接下载 APK')
    expect(output).toContain('GitHub Releases')
    expect(output).not.toContain('请先开启远程连接。')
    const tabs = nodes.filter((el) => el.props.role === 'tab')
    expect(tabs).toHaveLength(2)
    expect(tabs[0]!.props['aria-selected']).toBe(true)
    expect(tabs[1]!.props.disabled).toBe(true)
    expect(tabs[1]!.props.title).toBe('安装包发布后可用')
    expect(nodes.some((el) => String(el.props.className ?? '').startsWith('dsrc-android-qr-stage'))).toBe(true)
    const releasesLinks = nodes.filter(
      (el) => el.type === 'a' && el.props.href === 'https://github.com/winlin926/dsh-carry/releases',
    )
    expect(releasesLinks.length).toBeGreaterThanOrEqual(2)
    const dialog = nodes.find((el) => el.type === 'dialog')!
    const preventDefault = vi.fn()
    const stopPropagation = vi.fn()
    dialog.props.onKeyDown?.({
      key: 'Escape',
      defaultPrevented: false,
      preventDefault,
      stopPropagation,
      nativeEvent: { isComposing: false },
    })
    expect(preventDefault).toHaveBeenCalled()
    expect(stopPropagation).toHaveBeenCalled()
    reactHookState.beginRender()
    expect(walk(AndroidAppDialog({ locale: zhLocale })).some((el) => el.type === 'dialog')).toBe(false)
  })

  it('shows the localized update error with retry and releases link', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(
        {
          code: 'ANDROID_DOWNLOAD_FAILED',
          error: '无法连接更新服务器。',
          localized: { zh: '无法连接更新服务器。', en: 'Could not reach the update server.' },
        },
        502,
      ),
    )
    transportHolder.__DSH_TRANSPORT__ = { fetch: fetchMock }
    await expect(requestAndroidManage('androidAppInfo', zhLocale)).rejects.toThrow('无法连接更新服务器。')
    await openFromTrigger(fetchMock)
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(AndroidAppDialog({ locale: zhLocale }))).toContain('暂时无法获取下载信息')
    })
    reactHookState.beginRender()
    const tree = AndroidAppDialog({ locale: zhLocale })
    const nodes = walk(tree)
    const output = textOf(tree)
    expect(output).toContain('暂时无法获取下载信息')
    expect(output).toContain('无法连接更新服务器。')
    expect(output).toContain('重试')
    expect(output).toContain('前往 GitHub Releases')
    expect(output).not.toContain('SHA-256')
    const retry = nodes.find((el) => el.props['data-action'] === 'retry-info')!
    expect(retry).toBeDefined()
    const callsBefore = fetchMock.mock.calls.length
    retry.props.onClick?.()
    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBe(callsBefore + 1))
  })
  it('times out when the response body stalls after headers arrive', async () => {
    const fetchMock = vi.fn(
      async () =>
        ({
          ok: true,
          status: 200,
          json: () => new Promise<never>(() => {}),
        }) as unknown as Response,
    )
    transportHolder.__DSH_TRANSPORT__ = { fetch: fetchMock }
    await expect(requestAndroidManage('androidAppInfo', zhLocale, 15)).rejects.toThrow('连接超时')
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('renders the Android App entry only in the local desktop PanelHeader', () => {
    reactHookState.reset()
    reactHookState.beginRender()
    const store = { subscribe: () => () => {}, snapshot: () => null }
    const localHeader = PanelHeader({
      version: '1.2.2',
      store: store as never,
      showToast: () => {},
      locale: zhLocale,
    })
    expect(walk(localHeader).some((el) => el.props.className === 'dsrc-android-app-btn')).toBe(true)
    reactHookState.reset()
    reactHookState.beginRender()
    const nonLocalHeader = PanelHeader({
      version: '1.2.2',
      store: null,
      showToast: () => {},
      locale: zhLocale,
    })
    expect(walk(nonLocalHeader).some((el) => el.props.className === 'dsrc-android-app-btn')).toBe(false)
  })
})

describe('Android browser control center APK card', () => {
  const androidUa =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
  const wechatUa = `${androidUa} MicroMessenger/8.0.50`
  const iosUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
  const desktopUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
  const manifest = {
    schemaVersion: 1 as const,
    packageId: 'com.winlin926.dshcarry' as const,
    versionCode: 10203,
    versionName: '1.2.3',
    minSdk: 26,
    apkUrl: 'https://github.com/winlin926/dsh-carry/releases/download/v1.2.3/dsh-carry-v1.2.3.apk',
    size: 12 * 1024 * 1024,
    sha256: 'a'.repeat(64),
    signerSha256: 'b'.repeat(64),
    publishedAt: '2026-12-19T00:00:00Z',
    notes: { zh: '测试版本', en: 'Test release' },
  }
  const availableInfo = {
    ok: true,
    status: 'available',
    manifest,
    releasesUrl: 'https://github.com/winlin926/dsh-carry/releases',
    lan: { available: true },
    checkedAt: 1_800_000_000_000,
  }
  const jsonResponse = (payload: unknown, status = 200) =>
    new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
  const centerProps = (overrides: Partial<React.ComponentProps<typeof MobileControlCenter>> = {}) => ({
    state: makeMobileStatus({ entry: 'public' as const }),
    remote: { phase: 'connected' as const, route: 'public' as const },
    disabled: false,
    workingAction: '',
    feedback: null,
    connectionState: 'ready',
    connectionLabel: '已连接',
    copy: vi.fn(async () => {}),
    act: vi.fn(async () => true),
    locale: zhLocale,
    ...overrides,
  })
  const androidInfoEffect = () =>
    vi
      .mocked(React.useEffect)
      .mock.calls.map((call) => call[0] as () => unknown)
      .find((fn) => String(fn).includes('androidAppInfo'))
  const stubAnchorDocument = () => {
    const anchors: Array<{
      href: string
      rel: string
      style: Record<string, string>
      click: ReturnType<typeof vi.fn>
      remove: ReturnType<typeof vi.fn>
    }> = []
    const appendChild = vi.fn((node: unknown) => node)
    const doc = {
      createElement: vi.fn((tag: string) => {
        if (tag !== 'a') throw new Error(`unexpected tag ${tag}`)
        const anchor = { href: '', rel: '', style: {} as Record<string, string>, click: vi.fn(), remove: vi.fn() }
        anchors.push(anchor)
        return anchor
      }),
      body: { appendChild },
    }
    ;(globalThis as { document?: unknown }).document = doc
    return { anchors, appendChild, doc }
  }

  it('detects Android/WeChat user agents and accepts only same-origin download capability URLs', () => {
    expect(isAndroidBrowser(androidUa)).toBe(true)
    expect(isAndroidBrowser(iosUa)).toBe(false)
    expect(isAndroidBrowser(desktopUa)).toBe(false)
    expect(isWeChatBrowser(wechatUa)).toBe(true)
    expect(isWeChatBrowser(androidUa)).toBe(false)
    expect(resolveSameOriginAndroidDownload('/rc/app-download/abc', 'http://192.168.1.5:43128')).toBe(
      'http://192.168.1.5:43128/rc/app-download/abc',
    )
    expect(
      resolveSameOriginAndroidDownload('https://evil.example/rc/app-download/abc', 'http://192.168.1.5:43128'),
    ).toBeNull()
    expect(resolveSameOriginAndroidDownload('http://192.168.1.5:43128/other', 'http://192.168.1.5:43128')).toBeNull()
  })

  it('shows an available release card on Android LAN direct and downloads through the same-origin relay', async () => {
    const origin = 'http://192.168.1.5:43128'
    stubBrowserEnv({ userAgent: androidUa, origin })
    const { anchors, appendChild } = stubAnchorDocument()
    const calls: Array<Record<string, unknown>> = []
    transportHolder.__DSH_TRANSPORT__ = {
      fetch: vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        calls.push(body)
        if (body.action === 'androidAppPrepareLan') {
          return jsonResponse({
            ok: true,
            url: `${origin}/rc/app-download/${'t'.repeat(43)}`,
            versionName: '1.2.3',
            versionCode: 10203,
            size: manifest.size,
            sha256: manifest.sha256,
            expiresAt: Date.now() + 30 * 60_000,
          })
        }
        return jsonResponse(availableInfo)
      }),
    }
    const props = centerProps({
      state: makeMobileStatus({ entry: 'lan', mode: 'lan', activeMode: 'lan' }),
      remote: { phase: 'connected', route: 'lan' },
    })
    reactHookState.reset()
    vi.mocked(React.useEffect).mockClear()
    let tree = MobileControlCenter(props)
    expect(calls).toHaveLength(0)
    let nodes = walk(tree)
    expect(textOf(tree)).not.toContain('获取 App')
    const effect = androidInfoEffect()
    expect(effect).toBeDefined()
    effect!()
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({ action: 'androidAppInfo' })
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(MobileControlCenter(props))).toContain('获取 App')
    })
    reactHookState.beginRender()
    tree = MobileControlCenter(props)
    nodes = walk(tree)
    const output = textOf(tree)
    expect(output).not.toContain('安装 Android App')
    const cardIndex = nodes.findIndex((el) => el.props['data-section'] === 'mobile-android-app')
    const experienceIndex = nodes.findIndex((el) => el.props['data-section'] === 'mobile-experience')
    const deviceIndex = nodes.findIndex((el) => el.props['data-section'] === 'mobile-device')
    expect(experienceIndex).toBeGreaterThan(-1)
    expect(cardIndex).toBeGreaterThan(experienceIndex)
    expect(cardIndex).toBeLessThan(deviceIndex)
    expect(nodes.some((el) => el.props['data-banner'] === 'pwa-install')).toBe(false)
    const cardSection = nodes[cardIndex]!
    expect(textOf(cardSection)).toBe('获取 App锁屏也能收审批提醒下载×')
    const cardNodes = walk(cardSection)
    const logo = cardNodes.find((el) => el.props.className === 'dsrc-m-app-logo')!
    expect(logo.type).toBe('img')
    expect(String((logo.props as Record<string, unknown>).src)).toMatch(/^data:image\/png;base64,/)
    const download = nodes.find((el) => el.props['data-action'] === 'download-android-app')!
    expect(download).toBeDefined()
    expect(download.props.className).toBe('dsrc-m-app-download')
    expect(nodes.find((el) => el.props['data-action'] === 'dismiss-android-app')!.props.className).toBe(
      'dsrc-m-app-close',
    )
    download.props.onClick?.()
    await vi.waitFor(() => expect(anchors).toHaveLength(1))
    expect(calls.map((call) => call.action)).toEqual(['androidAppInfo', 'androidAppPrepareLan'])
    expect(anchors[0]!.href).toBe(`${origin}/rc/app-download/${'t'.repeat(43)}`)
    expect(anchors[0]!.click).toHaveBeenCalledOnce()
    expect(anchors[0]!.remove).toHaveBeenCalledOnce()
    expect(appendChild).toHaveBeenCalledOnce()
  })

  it('ignores a late LAN prepare result after the Android card is dismissed', async () => {
    const origin = 'http://192.168.1.5:43128'
    stubBrowserEnv({ userAgent: androidUa, origin })
    const { anchors } = stubAnchorDocument()
    const pending: Array<(response: Response) => void> = []
    transportHolder.__DSH_TRANSPORT__ = {
      fetch: vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        if (body.action === 'androidAppPrepareLan') {
          return await new Promise<Response>((resolve) => pending.push(resolve))
        }
        return jsonResponse(availableInfo)
      }),
    }
    const props = centerProps({
      state: makeMobileStatus({ entry: 'lan', mode: 'lan', activeMode: 'lan' }),
      remote: { phase: 'connected', route: 'lan' },
    })
    reactHookState.reset()
    vi.mocked(React.useEffect).mockClear()
    MobileControlCenter(props)
    androidInfoEffect()!()
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(MobileControlCenter(props))).toContain('获取 App')
    })
    reactHookState.beginRender()
    walk(MobileControlCenter(props))
      .find((el) => el.props['data-action'] === 'download-android-app')!
      .props.onClick?.()
    await vi.waitFor(() => expect(pending).toHaveLength(1))
    reactHookState.beginRender()
    walk(MobileControlCenter(props))
      .find((el) => el.props['data-action'] === 'dismiss-android-app')!
      .props.onClick?.()
    pending[0]!(
      jsonResponse({
        ok: true,
        url: `${origin}/rc/app-download/${'z'.repeat(43)}`,
        versionName: '1.2.3',
        versionCode: 10203,
        size: manifest.size,
        sha256: manifest.sha256,
        expiresAt: Date.now() + 30 * 60_000,
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(anchors).toHaveLength(0)
  })

  it('offers the existing GitHub download when LAN prepare is rejected as LAN_ONLY', async () => {
    const origin = 'http://192.168.1.5:43128'
    stubBrowserEnv({ userAgent: androidUa, origin })
    const { anchors } = stubAnchorDocument()
    transportHolder.__DSH_TRANSPORT__ = {
      fetch: vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        if (body.action === 'androidAppPrepareLan') {
          return jsonResponse(
            {
              code: 'LAN_ONLY',
              localized: {
                zh: '局域网高速下载仅支持已配对设备通过局域网直连调用；请改用 GitHub 直连下载。',
                en: 'LAN relay download requires a direct LAN connection. Use the GitHub download instead.',
              },
            },
            403,
          )
        }
        return jsonResponse(availableInfo)
      }),
    }
    const props = centerProps({
      state: makeMobileStatus({ entry: 'lan', mode: 'lan', activeMode: 'lan' }),
      remote: { phase: 'connected', route: 'lan' },
    })
    reactHookState.reset()
    vi.mocked(React.useEffect).mockClear()
    MobileControlCenter(props)
    androidInfoEffect()!()
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(MobileControlCenter(props))).toContain('获取 App')
    })
    reactHookState.beginRender()
    walk(MobileControlCenter(props))
      .find((el) => el.props['data-action'] === 'download-android-app')!
      .props.onClick?.()
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(MobileControlCenter(props))).toContain('局域网高速下载仅支持已配对设备')
    })
    reactHookState.beginRender()
    const fallback = walk(MobileControlCenter(props)).find(
      (el) => el.type === 'button' && textOf(el) === '改用 GitHub 下载',
    )!
    expect(fallback).toBeDefined()
    fallback.props.onClick?.()
    expect(anchors).toHaveLength(1)
    expect(anchors[0]!.href).toBe(manifest.apkUrl)
    expect(anchors[0]!.click).toHaveBeenCalledOnce()
  })

  it('opens the manifest APK directly on public access without extra version or size copy', async () => {
    stubBrowserEnv({ userAgent: androidUa })
    const { anchors } = stubAnchorDocument()
    const calls: Array<Record<string, unknown>> = []
    transportHolder.__DSH_TRANSPORT__ = {
      fetch: vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        calls.push(body)
        if (body.action === 'androidAppPrepareLan') throw new Error('public access must not call LAN prepare')
        return jsonResponse(availableInfo)
      }),
    }
    const props = centerProps({
      state: makeMobileStatus({ entry: 'public', mode: 'public', activeMode: 'public' }),
      remote: { phase: 'connected', route: 'public' },
    })
    reactHookState.reset()
    vi.mocked(React.useEffect).mockClear()
    MobileControlCenter(props)
    androidInfoEffect()!()
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(MobileControlCenter(props))).toContain('获取 App')
    })
    reactHookState.beginRender()
    const nodes = walk(MobileControlCenter(props))
    const cardText = textOf(nodes.find((el) => el.props['data-section'] === 'mobile-android-app')!)
    expect(cardText).toBe('获取 App锁屏也能收审批提醒下载×')
    expect(cardText).not.toContain('v1.2.3')
    expect(cardText).not.toContain('12.0 MiB')
    expect(cardText).not.toContain('连同一 Wi‑Fi')
    nodes.find((el) => el.props['data-action'] === 'download-android-app')!.props.onClick?.()
    await vi.waitFor(() => expect(anchors).toHaveLength(1))
    expect(anchors[0]!.href).toBe(manifest.apkUrl)
    expect(anchors[0]!.click).toHaveBeenCalledOnce()
    expect(calls.map((call) => call.action)).toEqual(['androidAppInfo'])
  })

  it('explains that WeChat cannot download the APK and does not navigate', async () => {
    stubBrowserEnv({ userAgent: wechatUa })
    const { anchors } = stubAnchorDocument()
    const calls: Array<Record<string, unknown>> = []
    transportHolder.__DSH_TRANSPORT__ = {
      fetch: vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
        return jsonResponse(availableInfo)
      }),
    }
    const props = centerProps()
    reactHookState.reset()
    vi.mocked(React.useEffect).mockClear()
    MobileControlCenter(props)
    androidInfoEffect()!()
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(MobileControlCenter(props))).toContain('获取 App')
    })
    reactHookState.beginRender()
    walk(MobileControlCenter(props))
      .find((el) => el.props['data-action'] === 'download-android-app')!
      .props.onClick?.()
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(MobileControlCenter(props))).toContain('微信内无法直接下载安装包，请点右上角 ··· 在浏览器中打开')
    })
    expect(anchors).toHaveLength(0)
    expect(calls.map((call) => call.action)).toEqual(['androidAppInfo'])
  })

  it('dismisses the card with × and remembers the choice across renders without fetching again', async () => {
    const env = stubBrowserEnv({ userAgent: androidUa, origin: 'http://192.168.1.5:43128' })
    stubAnchorDocument()
    const calls: Array<Record<string, unknown>> = []
    transportHolder.__DSH_TRANSPORT__ = {
      fetch: vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
        return jsonResponse(availableInfo)
      }),
    }
    const props = centerProps({
      state: makeMobileStatus({ entry: 'lan', mode: 'lan', activeMode: 'lan' }),
      remote: { phase: 'connected', route: 'lan' },
    })
    reactHookState.reset()
    vi.mocked(React.useEffect).mockClear()
    MobileControlCenter(props)
    androidInfoEffect()!()
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(MobileControlCenter(props))).toContain('获取 App')
    })
    reactHookState.beginRender()
    const close = walk(MobileControlCenter(props)).find((el) => el.props['data-action'] === 'dismiss-android-app')!
    expect(close).toBeDefined()
    close.props.onClick?.()
    reactHookState.beginRender()
    expect(textOf(MobileControlCenter(props))).not.toContain('获取 App')
    expect(env.storage.get('dsh-rc-android-app-dismissed')).toBe('1')
    expect(calls).toHaveLength(1)
    reactHookState.reset()
    vi.mocked(React.useEffect).mockClear()
    reactHookState.beginRender()
    expect(textOf(MobileControlCenter(props))).not.toContain('获取 App')
    androidInfoEffect()?.()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toHaveLength(1)
  })

  it('silently hides the card when no signed release is published or the info request fails', async () => {
    stubBrowserEnv({ userAgent: androidUa })
    stubAnchorDocument()
    const notPublished = vi.fn(async () =>
      jsonResponse({
        ok: true,
        status: 'not-published',
        releasesUrl: 'https://github.com/winlin926/dsh-carry/releases',
        lan: { available: true },
        checkedAt: 1_800_000_000_000,
      }),
    )
    transportHolder.__DSH_TRANSPORT__ = { fetch: notPublished }
    const props = centerProps()
    reactHookState.reset()
    vi.mocked(React.useEffect).mockClear()
    MobileControlCenter(props)
    androidInfoEffect()!()
    await vi.waitFor(() => expect(notPublished).toHaveBeenCalledOnce())
    await new Promise((resolve) => setTimeout(resolve, 0))
    reactHookState.beginRender()
    let output = textOf(MobileControlCenter(props))
    expect(output).not.toContain('获取 App')
    expect(output).not.toContain('添加到主屏幕')
    expect(output).not.toContain('正式签名包尚未发布')

    const failed = vi.fn(async () =>
      jsonResponse(
        {
          code: 'ANDROID_DOWNLOAD_FAILED',
          error: '无法连接更新服务器。',
          localized: { zh: '无法连接更新服务器。', en: 'Could not reach the update server.' },
        },
        502,
      ),
    )
    transportHolder.__DSH_TRANSPORT__ = { fetch: failed }
    reactHookState.reset()
    vi.mocked(React.useEffect).mockClear()
    MobileControlCenter(props)
    androidInfoEffect()!()
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce())
    await new Promise((resolve) => setTimeout(resolve, 0))
    reactHookState.beginRender()
    output = textOf(MobileControlCenter(props))
    expect(output).not.toContain('获取 App')
    expect(output).not.toContain('添加到主屏幕')
    expect(output).not.toContain('无法连接更新服务器。')
  })

  it('never shows or queries the card on iOS or desktop browsers', async () => {
    for (const scenario of [{ userAgent: iosUa }, { userAgent: desktopUa }]) {
      stubBrowserEnv(scenario)
      stubAnchorDocument()
      const fetchMock = vi.fn(async () => jsonResponse(availableInfo))
      transportHolder.__DSH_TRANSPORT__ = { fetch: fetchMock }
      const props = centerProps()
      reactHookState.reset()
      vi.mocked(React.useEffect).mockClear()
      reactHookState.beginRender()
      const output = textOf(MobileControlCenter(props))
      expect(output).not.toContain('获取 App')
      androidInfoEffect()?.()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(fetchMock).not.toHaveBeenCalled()
    }
  })

  it('shows a gentle update prompt inside an older native Android App and hides it when up to date', async () => {
    const latestVersion = availableInfo.manifest.versionName
    const upToDateBridge = {
      getBridgeVersion: () => 1,
      getPlatform: () => 'android',
      getAppVersion: () => latestVersion,
      setKeepScreenOn: () => true,
    }
    stubBrowserEnv({ userAgent: androidUa, native: upToDateBridge })
    stubAnchorDocument()
    const upToDateFetch = vi.fn(async () => jsonResponse(availableInfo))
    transportHolder.__DSH_TRANSPORT__ = { fetch: upToDateFetch }
    const props = centerProps()
    reactHookState.reset()
    vi.mocked(React.useEffect).mockClear()
    MobileControlCenter(props)
    androidInfoEffect()!()
    await vi.waitFor(() => expect(upToDateFetch).toHaveBeenCalledOnce())
    await new Promise((resolve) => setTimeout(resolve, 0))
    reactHookState.beginRender()
    expect(textOf(MobileControlCenter(props))).not.toContain('发现新版 App')

    const openAppUpdate = vi.fn(() => true)
    const outdatedBridge = {
      getBridgeVersion: () => 1,
      getPlatform: () => 'android',
      getAppVersion: () => '1.0.0',
      setKeepScreenOn: () => true,
      openAppUpdate,
    }
    const env = stubBrowserEnv({ userAgent: androidUa, native: outdatedBridge })
    const { anchors } = stubAnchorDocument()
    const outdatedFetch = vi.fn(async () => jsonResponse(availableInfo))
    transportHolder.__DSH_TRANSPORT__ = { fetch: outdatedFetch }
    reactHookState.reset()
    vi.mocked(React.useEffect).mockClear()
    MobileControlCenter(props)
    androidInfoEffect()!()
    await vi.waitFor(() => expect(outdatedFetch).toHaveBeenCalledOnce())
    await vi.waitFor(() => {
      reactHookState.beginRender()
      expect(textOf(MobileControlCenter(props))).toContain(`发现新版 App (v${latestVersion})`)
    })
    reactHookState.beginRender()
    const updateBtn = walk(MobileControlCenter(props)).find((el) => el.props['data-action'] === 'download-android-app')!
    await updateBtn.props.onClick?.()
    expect(openAppUpdate).toHaveBeenCalledOnce()
    expect(anchors).toHaveLength(0)

    reactHookState.beginRender()
    const close = walk(MobileControlCenter(props)).find((el) => el.props['data-action'] === 'dismiss-android-app')!
    close.props.onClick?.()
    expect(env.storage.get(`dsh-rc-android-update-dismissed:${latestVersion}`)).toBe('1')
  })

  it('offers clear-asset-cache only in browsers with CacheStorage, clears dsh-rc-assets* and reloads', async () => {
    const previousCaches = (globalThis as { caches?: unknown }).caches
    const deleted: string[] = []
    const reload = vi.fn()
    try {
      ;(globalThis as { caches?: unknown }).caches = {
        keys: async () => ['dsh-rc-assets-v1', 'dsh-rc-assets-old', 'other-cache'],
        delete: async (name: string) => {
          deleted.push(name)
          return true
        },
      }
      stubBrowserEnv({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' })
      ;(globalThis.window as unknown as { location: { reload: () => void } }).location = { reload }
      const props = centerProps()
      reactHookState.reset()
      let nodes = walk(MobileControlCenter(props))
      const trigger = nodes.find((el) => el.props['data-action'] === 'clear-asset-cache')
      expect(trigger).toBeDefined()

      trigger!.props.onClick?.()
      reactHookState.beginRender()
      nodes = walk(MobileControlCenter(props))
      const confirmDialog = nodes.find(
        (el) => el.props.open === true && String(el.props.title ?? '').includes('清除资源缓存'),
      )
      expect(confirmDialog).toBeDefined()
      confirmDialog!.props.onConfirm?.()
      await vi.waitFor(() => {
        expect(deleted).toEqual(['dsh-rc-assets-v1', 'dsh-rc-assets-old'])
        expect(reload).toHaveBeenCalledOnce()
      })

      // Older Android (< 1.3.4) native Settings cannot clear SW CacheStorage, so keep the web fallback visible.
      stubBrowserEnv({
        userAgent: androidUa,
        native: {
          getBridgeVersion: () => 1,
          getPlatform: () => 'android',
          getAppVersion: () => '1.3.3',
          setKeepScreenOn: () => true,
        },
      })
      reactHookState.reset()
      const legacyNativeNodes = walk(MobileControlCenter(props))
      expect(legacyNativeNodes.some((el) => el.props['data-action'] === 'clear-asset-cache')).toBe(true)

      // Native Android >= 1.3.4 handles SW CacheStorage in native Settings -> Web cache, so the web row stays hidden.
      stubBrowserEnv({
        userAgent: androidUa,
        native: {
          getBridgeVersion: () => 1,
          getPlatform: () => 'android',
          getAppVersion: () => '1.3.4',
          setKeepScreenOn: () => true,
          openAppSettings: () => true,
        },
      })
      reactHookState.reset()
      const nativeNodes = walk(MobileControlCenter(props))
      expect(nativeNodes.some((el) => el.props['data-action'] === 'clear-asset-cache')).toBe(false)
      // When native Android is on public while web preference is LAN, show the App Settings route hint.
      expect(nativeNodes.some((el) => el.props['data-banner'] === 'native-route-settings-hint')).toBe(true)

      // Hide the route hint once already on a LAN or direct route.
      reactHookState.reset()
      const lanNativeNodes = walk(
        MobileControlCenter({ ...props, remote: null, state: makeMobileStatus({ entry: 'lan', line: 'lan' }) }),
      )
      expect(lanNativeNodes.some((el) => el.props['data-banner'] === 'native-route-settings-hint')).toBe(false)
    } finally {
      if (previousCaches === undefined) delete (globalThis as { caches?: unknown }).caches
      else (globalThis as { caches?: unknown }).caches = previousCaches
    }
  })
})
