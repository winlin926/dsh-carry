import * as React from 'react'
import { expect, it, vi } from 'vitest'
import {
  classifyLanAddress,
  MainConnectionCard,
  sortAlternateLinks,
} from '../src/client/components/MainConnectionCard.js'
import { CSS } from '../src/client/style.js'
import type { Status } from '../src/client/model.js'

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
