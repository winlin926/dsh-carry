import * as React from 'react'
import { expect, it, vi } from 'vitest'
import {
  classifyLanAddress,
  MainConnectionCard,
  sortAlternateLinks,
} from '../src/client/components/MainConnectionCard.js'
import type { Status } from '../src/client/model.js'

const disclosure = vi.hoisted(() => ({ open: false }))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: () => [
    disclosure.open,
    (open: boolean) => {
      disclosure.open = open
    },
  ],
  useCallback: (callback: unknown) => callback,
  useSyncExternalStore: () => undefined,
}))

interface ElementProps {
  children?: React.ReactNode
  onClick?: () => void
  'aria-label'?: string
  'aria-expanded'?: boolean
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

it.each(['zh', 'en'] as const)(
  'de-noises MainConnectionCard and lets desktop copy pairing link or switch alternate LAN address in %s',
  (language) => {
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
      autoStart: false,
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
    const renderTree = () =>
      MainConnectionCard({
        state,
        act,
        copy,
        remote: null,
        statusError: '',
        feedback: null,
        workingAction: '',
        disabled: false,
        expired: false,
        domainBlocked: false,
        connectionState: 'ready',
        connectionLabel: '',
        shown: 'lan',
        currentNode: null,
        refresh: async () => {},
        refreshCode: noop,
        start: noop,
        stopConnection: noop,
        openPublic: noop,
        locale: {
          resolveText: (pair) => pair[language],
          getSnapshot: () => ({ revision: 0 }),
          subscribe: () => noop,
        },
      })
    const render = () => elements(renderTree())

    // No port pill and no always-visible monospace raw URL bar on MainConnectionCard.
    const initialText = textContent(renderTree())
    expect(initialText).not.toContain('42000')
    expect(initialText).not.toContain('未监听')
    expect(initialText).not.toContain('Not listening')
    expect(render().find(({ type }) => type === 'code')).toBeUndefined()

    // Crisp action bar copies the primary pairing link.
    const copyPrimary = render().find(
      ({ type, props }) =>
        type === 'button' && textContent(props.children) === (language === 'zh' ? '复制配对链接' : 'Copy pairing link'),
    )!
    copyPrimary.props.onClick?.()
    expect(copy).toHaveBeenCalledWith(links[0]!.url, links[0]!.url)

    const toggle = render().find(({ props }) => props['aria-expanded'] === false)!
    expect(React.Children.toArray(toggle.props.children)).toContain(
      language === 'zh' ? '手机扫不开？换个网络地址（2）' : "Can't scan? Switch network address (2)",
    )
    toggle.props.onClick?.()
    const expanded = render()

    // Standard 192.168.* LAN address is sorted BEFORE 198.18.* virtual/proxy subnet.
    const chips = expanded.filter(({ props }) => props.className === 'dsrc-nic-chip')
    expect(chips.map((c) => c.props['data-kind'])).toEqual(['lan', 'virtual'])
    expect(textContent(chips[0])).toContain(language === 'zh' ? '局域网地址' : 'Local Wi-Fi')
    expect(textContent(chips[1])).toContain(language === 'zh' ? '虚拟网卡或代理网段' : 'Virtual / proxy subnet')

    const buttons = expanded.filter(({ type }) => type === 'button')
    const base = selected.base
    buttons
      .find(
        ({ props }) =>
          props['aria-label'] === (language === 'zh' ? `用 ${base} 显示二维码` : `Show QR code for ${base}`),
      )!
      .props.onClick?.()
    expect(act).toHaveBeenCalledWith('selectLanAddress', { base: selected.base })
    buttons
      .find(
        ({ props }) =>
          props['aria-label'] === (language === 'zh' ? `复制 ${base} 的配对链接` : `Copy pairing link for ${base}`),
      )!
      .props.onClick?.()
    expect(copy).toHaveBeenCalledWith(selected.url, selected.base)

    state.links = [selected, links[0]!]
    state.qr = 'data:image/png;base64,selected'
    const updated = render()
    expect(updated.find(({ type }) => type === 'img')?.props.src).toBe(state.qr)
  },
)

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
