// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { button, locale } from './fixtures/panel.js'
import { panelStatus } from './fixtures/panel-status.js'
import type { PublicNode, Status } from '../src/client/model.js'
import { expect, it, vi } from 'vitest'
import {
  classifyLanAddress,
  MainConnectionCard,
  sortAlternateLinks,
} from '../src/client/components/MainConnectionCard.js'

function props(language: 'zh' | 'en') {
  return {
    locale: locale(language),
    act: vi.fn(async () => true),
    copy: vi.fn(async () => {}),
    workingAction: '',
    disabled: false,
    expired: false,
    domainBlocked: false,
    connectionState: 'ready',
    currentNode: null,
    refreshCode: vi.fn(),
    openPublic: vi.fn(),
  }
}

it.each(['zh', 'en'] as const)('refreshes, copies and changes QR address in %s', (language) => {
  const links = ['http://192.168.1.2:42000', 'http://198.18.0.1:42000', 'http://192.168.2.2:42000'].map((base) => ({
    base,
    url: `${base}/pair#pair=test`,
  }))
  const state: Status = { ...panelStatus(), entry: 'lan', links, qr: 'data:image/png;base64,initial' }
  const options = props(language)
  const view = (expired = false) => <MainConnectionCard {...options} state={state} expired={expired} />
  const { container, rerender } = render(view())
  expect(container.textContent).not.toContain('42000')
  const copy = button(/复制配对链接|Copy pairing link/)
  fireEvent.click(copy)
  expect(options.copy).toHaveBeenCalledWith(links[0]!.url, 'main-url')
  const refresh = () => screen.getAllByRole('button', { name: /刷新二维码|Refresh QR code/ })
  expect(refresh()).toHaveLength(2)
  for (const control of refresh()) fireEvent.click(control)
  expect(options.refreshCode).toHaveBeenCalledTimes(2)
  const toggle = button(/192.168.1.2/)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(toggle)
  const items = screen.getAllByRole('button', { name: /用 .*显示二维码|Show QR code for/ })
  expect(items.map((item) => item.dataset.kind)).toEqual(['lan', 'lan', 'virtual'])
  expect(items[0]?.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(items[1]!)
  expect(options.act).toHaveBeenCalledWith('selectLanAddress', { base: links[2]!.base })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  state.links = [links[2]!]
  state.qr = 'data:image/png;base64,selected'
  rerender(view())
  expect(screen.getByRole('img').getAttribute('src')).toBe(state.qr)
  expect(screen.queryByRole('button', { expanded: false })).toBeNull()
  rerender(view(true))
  expect(copy.disabled).toBe(true)
  expect(refresh()).toHaveLength(1)
  state.enabled = false
  rerender(view())
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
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
  'retains QR on timeout, supports manual LAN and withdraws it on TLS failure (%s)',
  (language) => {
    const options = props(language)
    const state: Status = {
      ...panelStatus(),
      mode: 'public',
      activeMode: 'public',
      activePublicChannel: 'domain',
      entry: 'public',
      publicUrl: 'https://home.example.com',
      lanAvailable: true,
      manualLanQr: false,
      links: [{ base: 'https://home.example.com', url: 'https://home.example.com/pair#pair=test' }],
      qr: 'data:image/png;base64,pub',
    }
    const view = (override: Partial<Status>) => <MainConnectionCard {...options} state={{ ...state, ...override }} />
    const { rerender, container } = render(
      view({ publicUrlCheck: { at: 1, reachable: false, status: null, failure: 'unreachable', error: 'timeout' } }),
    )
    expect(screen.getByRole('img').getAttribute('src')).toBe(state.qr)
    expect(container.textContent).toMatch(/手机流量|mobile data/)
    fireEvent.click(button(/使用局域网二维码|Use LAN QR/))
    expect(options.act).toHaveBeenCalledWith('selectLanAddress')
    rerender(
      view({
        entry: 'lan',
        manualLanQr: true,
        links: [{ base: 'http://192.168.1.5:43128', url: 'http://192.168.1.5:43128/pair#pair=test' }],
      }),
    )
    expect(container.textContent).toMatch(/仅同一 Wi-Fi 可用|Same Wi-Fi only/)
    fireEvent.click(button(/切回外网二维码|Use public QR/))
    expect(options.act).toHaveBeenCalledWith('selectLanAddress', { base: null })
    rerender(
      view({
        entry: 'lan',
        lanAvailable: false,
        links: [],
        qr: undefined,
        publicUrlCheck: { at: 2, reachable: false, status: null, failure: 'tls', error: 'cert mismatch' },
      }),
    )
    expect(screen.queryByRole('img')).toBeNull()
    expect(container.textContent).toMatch(/已停用外网二维码|QR was withdrawn/)
  },
)

it.each(['zh', 'en'] as const)('follows the active public channel despite a stale relay record (%s)', (language) => {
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
  const options = props(language)
  const baseState: Status = {
    ...panelStatus(),
    mode: 'public',
    activeMode: 'public',
    activePublicChannel: 'cloudflared',
    entry: 'lan',
    quickPublic: { phase: 'ready', provider: 'cloudflared', url: quickUrl },
    publicUrl: quickUrl,
    lanAvailable: true,
    manualLanQr: false,
    publicNodes: { current: staleServiceNode.id, list: [staleServiceNode], pendingReview: false },
  }
  const { rerender, container } = render(null)
  const renderText = (override: Partial<Status>) => {
    rerender(<MainConnectionCard {...options} currentNode={staleServiceNode} state={{ ...baseState, ...override }} />)
    return container.textContent
  }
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
  expect(domainText).toContain(language === 'zh' ? '外网验证失败，正在重试。' : 'Public verification failed. Retrying…')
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
})
