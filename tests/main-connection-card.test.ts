import * as React from 'react'
import { expect, it, vi } from 'vitest'
import {
  classifyLanAddress,
  MainConnectionCard,
  sortAlternateLinks,
} from '../src/client/components/MainConnectionCard.js'
import { InlineNotice } from '../src/client/components/Primitives.js'
import { CSS } from '../src/client/style.js'
import type { PublicNode, Status } from '../src/client/model.js'

const disclosure = vi.hoisted(() => ({ open: false }))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: () => [
    disclosure.open,
    (next: boolean | ((prev: boolean) => boolean)) => {
      disclosure.open = typeof next === 'function' ? next(disclosure.open) : next
    },
  ],
  useRef: (initial: unknown) => ({ current: initial }),
  useEffect: () => {},
  useCallback: (callback: unknown) => callback,
  useSyncExternalStore: () => undefined,
}))

interface ElementProps {
  disabled?: boolean
  children?: React.ReactNode
  onClick?: (event?: { stopPropagation?: () => void }) => void
  'aria-label'?: string
  'aria-expanded'?: boolean
  title?: string
  src?: string
  className?: string
  'data-kind'?: string
}

function elements(node: React.ReactNode): React.ReactElement<ElementProps>[] {
  return React.Children.toArray(node).flatMap((child) =>
    React.isValidElement<ElementProps>(child) ? [child, ...elements(child.props.children)] : [],
  )
}

function textContent(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textContent).join('')
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return textContent(node.props.children)
  return ''
}

it.each(['zh', 'en'] as const)('keeps pairing, QR refresh and network selection together in %s', (language) => {
  disclosure.open = false
  const links = ['http://192.168.1.2:42000', 'http://198.18.0.1:42000', 'http://192.168.2.2:42000'].map((base) => ({
    base,
    url: `${base}/pair#pair=test`,
  }))
  const selected = links[2]!
  const state: Status = {
    enabled: true,
    busy: false,
    mode: 'lan',
    activeMode: 'lan',
    entry: 'lan',
    keepAwake: false,
    proxyConfigured: false,
    publicPort: 43128,
    node: { name: 'Host', kind: 'gateway', protocol: 2, fingerprint: '', fingerprintGroups: '' },
    repairRequired: 0,
    phase: 'ready',
    gatewayPort: 42000,
    local: true,
    links,
    requests: [],
    devices: [],
    lanHint: '',
    qr: 'data:image/png;base64,initial',
  }
  const act = vi.fn(async () => true)
  const copy = vi.fn(async () => {})
  const noop = () => {}
  const refreshCode = vi.fn()
  const renderTree = (expired = false) =>
    MainConnectionCard({
      state,
      act,
      copy,
      workingAction: '',
      disabled: false,
      expired,
      domainBlocked: false,
      connectionState: 'ready',
      currentNode: null,
      refreshCode,
      openPublic: noop,
      locale: {
        resolveText: (pair) => pair[language],
        getSnapshot: () => ({ revision: 0 }),
        subscribe: () => noop,
      },
    })
  const render = () => elements(renderTree())

  // No raw port pill and no always-visible monospace URL bar on the left QR column.
  const initialText = textContent(renderTree())
  expect(initialText).not.toContain('42000')
  expect(render().find(({ type }) => type === 'code')).toBeUndefined()

  const copyPrimary = render().find(
    ({ type, props }) =>
      type === 'button' && textContent(props.children) === (language === 'zh' ? '复制配对链接' : 'Copy pairing link'),
  )!
  expect(copyPrimary.props.className).toContain('dsrc-qr-copy-btn')
  copyPrimary.props.onClick?.()
  expect(copy).toHaveBeenCalledWith(links[0]!.url, 'main-url')

  const refreshBtn = render().find(
    ({ type, props }) =>
      type === 'button' && props['aria-label'] === (language === 'zh' ? '刷新二维码' : 'Refresh QR code'),
  )!
  expect(refreshBtn.props.className).toContain('dsrc-qr-hover-refresh')
  expect(refreshBtn.props.disabled).toBe(false)
  refreshBtn.props.onClick?.()
  expect(refreshCode).toHaveBeenCalledOnce()
  // Mouse users can hover. Touch users get a separate control outside the QR image.
  const qrBox = render().find(({ props }) =>
    String(props.className ?? '')
      .split(' ')
      .includes('dsrc-qr-code'),
  )!
  expect(
    elements(qrBox).some(
      ({ type, props }) => type === 'button' && String(props.className ?? '').includes('dsrc-qr-hover-refresh'),
    ),
  ).toBe(true)
  const actions = render().find(({ props }) => props.className === 'dsrc-qr-actions')!
  const tools = elements(actions).filter(({ type }) => type === 'button')
  expect(tools).toHaveLength(2)
  expect(tools[1]?.props.className).toContain('dsrc-qr-tool-refresh')
  tools[1]?.props.onClick?.()
  expect(refreshCode).toHaveBeenCalledTimes(2)
  expect(initialText).not.toContain(language === 'zh' ? '关闭连接' : 'Turn off')

  // Compact NIC trigger opens floating popover without shifting card height.
  const toggle = render().find(({ props }) => String(props.className ?? '').includes('dsrc-nic-trigger'))!
  expect(toggle.props['aria-expanded']).toBe(false)
  expect(textContent(toggle)).toContain(language === 'zh' ? '同一 Wi-Fi' : 'Same Wi-Fi')
  expect(toggle.props.title).toContain('192.168.1.2')
  toggle.props.onClick?.({ stopPropagation: noop })
  const expanded = render()

  // Active link first, then standard 192.168.* LAN address BEFORE 198.18.* virtual/proxy subnet.
  const items = expanded.filter(({ props }) => String(props.className ?? '').includes('dsrc-nic-pop-item'))
  expect(items).toHaveLength(3)
  expect(items.map((item) => item.props['data-kind'])).toEqual(['lan', 'lan', 'virtual'])
  expect(textContent(items[1])).toContain(language === 'zh' ? '局域网' : 'LAN')
  expect(textContent(items[2])).toContain(language === 'zh' ? '虚拟/代理' : 'Virtual')

  // Selecting an alternate address calls selectLanAddress and closes popover.
  items[1]!.props.onClick?.({ stopPropagation: noop })
  expect(act).toHaveBeenCalledWith('selectLanAddress', { base: selected.base })
  expect(disclosure.open).toBe(false)

  state.links = [selected, links[0]!]
  state.qr = 'data:image/png;base64,selected'
  const updated = render()
  expect(updated.find(({ type }) => type === 'img')?.props.src).toBe(state.qr)

  state.links = [selected]
  expect(render().some(({ props }) => String(props.className ?? '').includes('dsrc-nic-trigger'))).toBe(false)
  expect(textContent(renderTree())).toContain(language === 'zh' ? '同一 Wi-Fi' : 'Same Wi-Fi')

  // Expired state keeps blurred QR frame with an explicit regenerate overlay and disabled copy button.
  state.enabled = true
  const expiredEls = elements(renderTree(true))
  const expiredOverlay = expiredEls.find(({ props }) =>
    String(props.className ?? '').includes('dsrc-qr-expired-overlay'),
  )
  expect(expiredOverlay).toBeTruthy()
  const expiredCopy = expiredEls.find(({ props }) => String(props.className ?? '').includes('dsrc-qr-copy-btn'))
  expect(expiredCopy?.props.disabled).toBe(true)
  const expiredActions = expiredEls.find(({ props }) => props.className === 'dsrc-qr-actions')!
  expect(elements(expiredActions).filter(({ type }) => type === 'button')).toHaveLength(1)

  // Disabled state renders neither QR image, action buttons, nor Wi-Fi mode pill.
  state.enabled = false
  const unavailable = renderTree(false)
  expect(elements(unavailable).some(({ type }) => type === 'img' || type === 'button')).toBe(false)
  expect(textContent(unavailable)).not.toContain('Wi-Fi')
})

it('keeps the frosted hover refresh trigger inside the QR box and ghost copy CTA below', () => {
  expect(CSS).toContain('.dsrc-qr-hover-refresh')
  expect(CSS).toContain('.dsrc-qr-code:hover .dsrc-qr-hover-refresh')
  expect(CSS).toMatch(/\.dsrc-qr-actions \{[^}]*display: flex;[^}]*flex-wrap: wrap;/s)
  expect(CSS).toMatch(/\.dsrc-qr-code \{[^}]*overflow: hidden;/s)
  expect(CSS).toContain('.dsrc-qr-actions .dsrc-qr-copy-btn,')
})

it('classifies and sorts standard LAN subnets ahead of virtual/proxy subnets', () => {
  expect(classifyLanAddress('http://192.168.1.5:42000').kind).toBe('lan')
  expect(classifyLanAddress('http://10.0.0.8:42000').kind).toBe('lan')
  expect(classifyLanAddress('http://172.16.4.2:42000').kind).toBe('lan')
  expect(classifyLanAddress('http://192.168.137.1:42000').kind).toBe('virtual')
  expect(classifyLanAddress('http://198.18.0.1:42000').kind).toBe('virtual')
  expect(classifyLanAddress('http://100.64.0.1:42000').kind).toBe('virtual')

  const sorted = sortAlternateLinks([
    { base: 'http://198.18.0.1:42000' },
    { base: 'http://100.100.1.2:42000' },
    { base: 'http://172.20.1.3:42000' },
    { base: 'http://10.0.0.9:42000' },
    { base: 'http://192.168.31.10:42000' },
  ])
  expect(sorted.map((item) => item.base)).toEqual([
    'http://192.168.31.10:42000',
    'http://10.0.0.9:42000',
    'http://172.20.1.3:42000',
    'http://198.18.0.1:42000',
    'http://100.100.1.2:42000',
  ])
})

it.each(['zh', 'en'] as const)(
  'labels LAN QR scope, keeps public QR with LAN switch on probe timeout, and shows withdrawal guidance on confirmed failure in %s',
  (language) => {
    disclosure.open = false
    const act = vi.fn(async () => true)
    const openPublic = vi.fn()
    const noop = () => {}
    const locale = {
      resolveText: (pair: { zh: string; en: string }) => pair[language],
      getSnapshot: () => ({ revision: 0 }),
      subscribe: () => noop,
    }
    const baseState: Status = {
      enabled: true,
      busy: false,
      mode: 'public',
      activeMode: 'public',
      activePublicChannel: 'domain',
      entry: 'public',
      publicUrl: 'https://home.example.com',
      lanAvailable: true,
      manualLanQr: false,
      keepAwake: false,
      proxyConfigured: false,
      publicPort: 43128,
      node: { name: 'Host', kind: 'gateway', protocol: 2, fingerprint: '', fingerprintGroups: '' },
      repairRequired: 0,
      phase: 'ready',
      gatewayPort: 43128,
      local: true,
      links: [{ base: 'https://home.example.com', url: 'https://home.example.com/pair#pair=tok' }],
      requests: [],
      devices: [],
      lanHint: '',
      qr: 'data:image/png;base64,pub',
    }
    const render = (override: Partial<Status>) =>
      MainConnectionCard({
        state: { ...baseState, ...override },
        act,
        copy: async () => {},
        workingAction: '',
        disabled: false,
        expired: false,
        domainBlocked: false,
        connectionState: 'ready',
        currentNode: null,
        refreshCode: noop,
        openPublic,
        locale,
      })

    // 1. Temporary probe unreachable keeps public QR and offers user-selectable LAN QR clearly labeled same Wi-Fi only.
    const timeoutTree = render({
      publicUrlCheck: { at: 1, reachable: false, status: null, failure: 'unreachable', error: 'timeout' },
    })
    const timeoutText = textContent(timeoutTree)
    expect(elements(timeoutTree).find(({ type }) => type === 'img')?.props.src).toBe('data:image/png;base64,pub')
    expect(timeoutText).toContain(language === 'zh' ? '电脑暂时无法验证外网，可用手机流量试连' : 'mobile data')
    expect(timeoutText).toContain(language === 'zh' ? '仅同一 Wi-Fi 可用' : 'same Wi-Fi only')
    const timeoutNotice = elements(timeoutTree).find(({ type }) => type === InlineNotice) as
      | React.ReactElement<React.ComponentProps<typeof InlineNotice>>
      | undefined
    expect(timeoutNotice?.props.action?.label).toBe(language === 'zh' ? '使用局域网二维码' : 'Use LAN QR')
    timeoutNotice?.props.action?.onClick()
    expect(act).toHaveBeenCalledWith('selectLanAddress')

    // 2. Manual LAN QR displays same Wi-Fi only label and lets user switch back to public QR.
    act.mockClear()
    const manualLanTree = render({
      entry: 'lan',
      manualLanQr: true,
      links: [{ base: 'http://192.168.1.5:43128', url: 'http://192.168.1.5:43128/pair#pair=tok' }],
      qr: 'data:image/png;base64,lan',
    })
    expect(textContent(manualLanTree)).toContain(language === 'zh' ? '仅同一 Wi-Fi 可用' : 'Same Wi-Fi only')
    const manualNotice = elements(manualLanTree).find(({ type }) => type === InlineNotice) as
      | React.ReactElement<React.ComponentProps<typeof InlineNotice>>
      | undefined
    expect(manualNotice?.props.action?.label).toBe(language === 'zh' ? '切回外网二维码' : 'Use public QR')
    manualNotice?.props.action?.onClick()
    expect(act).toHaveBeenCalledWith('selectLanAddress', { base: null })

    // 3. Confirmed TLS failure with no LAN withdraws QR and shows recovery guidance.
    const noLanFailureTree = render({
      entry: 'lan',
      lanAvailable: false,
      links: [],
      qr: undefined,
      publicUrlCheck: { at: 2, reachable: false, status: null, failure: 'tls', error: 'cert mismatch' },
    })
    expect(elements(noLanFailureTree).find(({ type }) => type === 'img')).toBeUndefined()
    const failureText = textContent(noLanFailureTree)
    expect(failureText).toContain(language === 'zh' ? '已停用外网二维码' : 'QR was withdrawn')
  },
)

it.each(['zh', 'en'] as const)(
  'follows the active public channel instead of a leftover service currentNode (%s)',
  (language) => {
    disclosure.open = false
    const noop = () => {}
    const locale = {
      resolveText: (pair: { zh: string; en: string }) => pair[language],
      getSnapshot: () => ({ revision: 0 }),
      subscribe: () => noop,
    }
    const quickUrl = 'https://calm-river-1234.trycloudflare.com'
    const staleServiceNode: PublicNode = {
      id: 'svc-node',
      url: 'https://relay.example.com',
      kind: 'service',
      name: 'Relay',
      version: '1.3.5',
      protocol: 2,
      capabilities: ['pairing', 'official-ui'],
      node: null,
      hostId: null,
      fingerprint: null,
      addedAt: 1,
      lastCheckAt: 1,
      lastCheckOk: true,
      lastCheckError: null,
      pending: false,
      identityChange: null,
    }
    const baseState: Status = {
      enabled: true,
      busy: false,
      mode: 'public',
      activeMode: 'public',
      activePublicChannel: 'cloudflared',
      entry: 'lan',
      quickPublic: { phase: 'ready', provider: 'cloudflared', url: quickUrl },
      publicUrl: quickUrl,
      lanAvailable: true,
      manualLanQr: false,
      keepAwake: false,
      proxyConfigured: false,
      publicPort: 43128,
      node: { name: 'Host', kind: 'gateway', protocol: 2, fingerprint: '', fingerprintGroups: '' },
      repairRequired: 0,
      phase: 'ready',
      gatewayPort: 43128,
      local: true,
      links: [{ base: 'http://192.168.1.5:43128', url: 'http://192.168.1.5:43128/pair#pair=tok' }],
      requests: [],
      devices: [],
      lanHint: '',
      publicNodes: { current: staleServiceNode.id, list: [staleServiceNode], pendingReview: false },
    }
    const renderText = (override: Partial<Status>) =>
      textContent(
        MainConnectionCard({
          state: { ...baseState, ...override },
          act: async () => true,
          copy: async () => {},
          workingAction: '',
          disabled: false,
          expired: false,
          domainBlocked: false,
          connectionState: 'ready',
          currentNode: staleServiceNode,
          refreshCode: noop,
          openPublic: noop,
          locale,
        }),
      )

    // A running quick tunnel with a stale currentNode.kind=service is not a relay connection.
    const quickText = renderText({})
    expect(quickText).toContain(language === 'zh' ? '正在检测外网入口…' : 'Checking public access…')
    expect(quickText).not.toContain(language === 'zh' ? '正在连接自建服务器…' : 'Connecting to the relay…')
    expect(quickText).not.toContain(language === 'zh' ? '自建服务器已断开' : 'Relay disconnected')
    const quickWithRelayError = renderText({
      serviceNode: {
        origin: staleServiceNode.url,
        connected: false,
        lastError: 'relay tunnel closed',
        pendingPairings: [],
      },
    })
    expect(quickWithRelayError).not.toContain(language === 'zh' ? '自建服务器已断开' : 'Relay disconnected')
    expect(quickWithRelayError).toContain(language === 'zh' ? '正在检测外网入口…' : 'Checking public access…')

    // A custom domain keeps its own failure notice even when the old relay record is still around.
    const domainText = renderText({
      activePublicChannel: 'domain',
      quickPublic: undefined,
      publicUrl: 'https://home.example.com',
      publicUrlCheck: { at: 2, reachable: false, status: null, failure: 'tls', error: 'cert mismatch' },
    })
    expect(domainText).toContain(
      language === 'zh' ? '外网验证失败，正在重试。' : 'Public verification failed. Retrying…',
    )
    expect(domainText).not.toContain(language === 'zh' ? '正在连接自建服务器…' : 'Connecting to the relay…')

    // Only the relay channel itself reports relay progress and relay failures.
    const relayConnecting = renderText({
      activePublicChannel: 'relay',
      quickPublic: undefined,
      publicUrl: null,
      serviceNode: { origin: staleServiceNode.url, connected: false, pendingPairings: [] },
    })
    expect(relayConnecting).toContain(language === 'zh' ? '正在连接自建服务器…' : 'Connecting to the relay…')
    const relayFailed = renderText({
      activePublicChannel: 'relay',
      quickPublic: undefined,
      publicUrl: null,
      serviceNode: {
        origin: staleServiceNode.url,
        connected: false,
        lastError: 'relay tunnel closed',
        pendingPairings: [],
      },
    })
    expect(relayFailed).toContain(
      language === 'zh' ? '自建服务器已断开，正在重连。' : 'Relay disconnected. Reconnecting…',
    )
  },
)
