import * as React from 'react'
import { expect, it, vi } from 'vitest'
import { MainConnectionCard } from '../src/client/components/MainConnectionCard.js'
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
}

function elements(node: React.ReactNode): React.ReactElement<ElementProps>[] {
  return React.Children.toArray(node).flatMap((child) =>
    React.isValidElement<ElementProps>(child) ? [child, ...elements(child.props.children)] : [],
  )
}

it.each(['zh', 'en'] as const)('lets the desktop select or copy an alternate LAN address in %s', (language) => {
  disclosure.open = false
  const links = ['http://192.168.1.2:42000', 'http://192.168.2.2:42000'].map((base) => ({
    base,
    url: `${base}/pair#pair=test`,
  }))
  const selected = links[1]!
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
    qr: 'data:image/png;base64,initial',
  }
  const act = vi.fn(async () => true)
  const copy = vi.fn(async () => {})
  const noop = () => {}
  const render = () =>
    elements(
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
      }),
    )
  const toggle = render().find(({ props }) => props['aria-expanded'] === false)!
  expect(React.Children.toArray(toggle.props.children)).toContain(
    language === 'zh' ? '手机扫不开？换一个地址（1）' : "Can't connect after scanning? Try another address (1)",
  )
  toggle.props.onClick?.()
  const buttons = render().filter(({ type }) => type === 'button')
  const base = selected.base
  buttons
    .find(
      ({ props }) => props['aria-label'] === (language === 'zh' ? `用 ${base} 显示二维码` : `Show QR code for ${base}`),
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
  expect(updated.find(({ type }) => type === 'code')?.props.children).toBe(`${base}/pair`)
})
