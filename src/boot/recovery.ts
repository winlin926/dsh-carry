import { clearOfflineCache } from '../pwa-paths.js'
import { hostDom as dom } from '../shared/host-dom.js'
import { MANAGE_PATH } from '../shared/manage-contract.js'
import type { remoteDirect } from '../boot-direct.js'
import type { createRemoteRuntime } from '../remote-runtime.js'
import { getNativeBridge } from '../shared/native-bridge.js'
import type { SayFn } from './types.js'
import DISCONNECTED_STYLE from './disconnected.css?carry-inline'
import STATUS_STYLE from './status.css?carry-inline'

const RECONNECT_BANNER_DELAY_MS = 1800
const RECONNECT_SWITCH_CAP_MS = 2800
const DISMISS_FADE_MS = 150
const CONNECTING_ATTR = 'data-carry-connecting'
const CARET_SVG =
  '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5 6 7.5 9 4.5"/></svg>'
const LINK_OFF_SVG =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17H7A5 5 0 0 1 7 7h2"/><path d="M15 7h2a5 5 0 0 1 4 8"/><line x1="2" y1="2" x2="22" y2="22"/></svg>'

type StatusMode = 'reconnecting' | 'restoring' | 'retrying' | 'reloading' | 'waiting' | 'offline'

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
  attrs?: Record<string, string>,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'id') node.id = v
      else node.setAttribute(k, v)
    }
  }
  return node
}

function makeButton(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const btn = el('button', className, text)
  btn.type = 'button'
  btn.onclick = onClick
  return btn
}

function visibleRect(node: Element | null): DOMRect | null {
  if (!node || typeof node.getBoundingClientRect !== 'function') return null
  if (typeof window.getComputedStyle === 'function') {
    const computed = window.getComputedStyle(node)
    if (computed.display === 'none' || computed.visibility === 'hidden') return null
  }
  const rect = node.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 ? rect : null
}

function setCssVar(node: HTMLElement, name: string, value?: string): void {
  if (value !== undefined) node.style?.setProperty?.(name, value)
  else node.style?.removeProperty?.(name)
}

function indicatorClass(mode: StatusMode): string {
  return mode === 'offline' ? 'carry-dot offline' : mode === 'waiting' ? 'carry-dot pulse' : 'carry-spinner'
}

function placeStatus(bar: HTMLElement): void {
  const header =
    typeof document.querySelector === 'function' ? document.querySelector<HTMLElement>(dom.conversationHeader) : null
  const headerRect = visibleRect(header)
  const navRect = visibleRect(typeof header?.querySelector === 'function' ? header.querySelector('nav') : null)
  const vw = typeof window.innerWidth === 'number' && window.innerWidth > 0 ? window.innerWidth : 0
  const viewRight = vw || headerRect?.right || 0

  let left: number | undefined
  let top: number | undefined
  if (navRect) {
    left = Math.max(8, Math.round(navRect.left))
    top = Math.max(0, Math.round(navRect.top + (navRect.height - 30) / 2))
  } else {
    const openerRect = visibleRect(
      typeof document.querySelector === 'function' ? document.querySelector(dom.sidebarOpener) : null,
    )
    const leadingRect = visibleRect(
      typeof header?.querySelector === 'function' ? header.querySelector(dom.headerLeading) : null,
    )
    const leftLimit = viewRight ? viewRight * 0.5 : Infinity
    const leadingRight = Math.max(
      openerRect && openerRect.left < leftLimit ? openerRect.right : 0,
      leadingRect && leadingRect.right <= (headerRect ? headerRect.left + headerRect.width * 0.5 : leftLimit)
        ? leadingRect.right
        : 0,
    )
    if (leadingRight > 0) left = Math.round(leadingRight + 10)
    else if (headerRect) left = headerRect.left > 40 ? Math.round(headerRect.left + 12) : 52
    if (headerRect) top = Math.max(0, Math.round(headerRect.top + 9))
  }

  const effectiveLeft = left ?? 52
  let maxWidth: number | undefined
  if (viewRight > 0) {
    let rightBound = Math.min(viewRight - 12, headerRect ? headerRect.right - 12 : Infinity)
    if (header) {
      if (typeof header.querySelector === 'function') {
        for (const sel of [dom.headerCorner, '.headerUtilities, [class*="headerUtilities"]']) {
          const rect = visibleRect(header.querySelector(sel))
          if (rect && rect.left > effectiveLeft) rightBound = Math.min(rightBound, rect.left - 8)
        }
      }
      if (typeof header.querySelectorAll === 'function') {
        const rowBottom = navRect ? navRect.bottom + 6 : headerRect ? headerRect.top + 44 : Infinity
        for (const btn of header.querySelectorAll('button')) {
          if (btn.closest?.('nav, [data-conversation-header-leading], [data-conversation-tabs], [data-sidebar-opener]'))
            continue
          const rect = visibleRect(btn)
          if (rect && rect.top < rowBottom && rect.left > effectiveLeft)
            rightBound = Math.min(rightBound, rect.left - 8)
        }
      }
    }
    if (rightBound > effectiveLeft) maxWidth = Math.round(rightBound - effectiveLeft)
  }

  setCssVar(bar, '--carry-nav-left', left !== undefined ? `${left}px` : undefined)
  setCssVar(bar, '--carry-nav-top', top !== undefined ? `${top}px` : undefined)
  setCssVar(bar, '--carry-nav-max-width', maxWidth !== undefined ? `${maxWidth}px` : undefined)
}

function placePopover(popover: HTMLElement, bar: HTMLElement): void {
  const rect = visibleRect(bar)
  const vw = typeof window.innerWidth === 'number' && window.innerWidth > 0 ? window.innerWidth : 0
  setCssVar(popover, '--carry-pop-top', rect ? `${Math.round(rect.bottom + 8)}px` : undefined)
  setCssVar(
    popover,
    '--carry-pop-left',
    rect ? `${Math.min(Math.max(14, Math.round(rect.left)), vw > 0 ? Math.max(14, vw - 278) : Infinity)}px` : undefined,
  )
}

export async function isUnpairedResponse(response: Response, fromManagement = false): Promise<boolean> {
  const relayRefusal = fromManagement && response.status === 401
  if ((!relayRefusal && response.status !== 403) || !response.headers.get('content-type')?.includes('application/json'))
    return false
  try {
    const data = await response.clone().json()
    return relayRefusal ? data?.error?.code === 'AUTH_REQUIRED' : data?.code === 'unpaired'
  } catch {
    return false
  }
}

export function installRecovery(options: {
  runtime: ReturnType<typeof createRemoteRuntime>
  entryFetch: typeof fetch
  unavailable: () => boolean
  routedFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  link: ReturnType<typeof remoteDirect> | undefined
  say: SayFn
}) {
  const { runtime, entryFetch, routedFetch, unavailable, link, say } = options
  const lang = say('zh-CN', 'en')
  const copy: Record<StatusMode, [string, string]> = {
    offline: [
      say('未连接', 'Offline'),
      say('手机当前离线，联网后再重试。', 'Your phone is offline. Reconnect to the network and retry.'),
    ],
    waiting: [
      say('等待局域网', 'Waiting LAN'),
      say('局域网暂不可达，等待恢复…', 'LAN unreachable, waiting to reconnect…'),
    ],
    reloading: [say('刷新中…', 'Reloading…'), say('正在重新加载页面…', 'Reloading the page…')],
    retrying: [say('重连中…', 'Retrying…'), say('已请求重新连接电脑…', 'Reconnect requested…')],
    restoring: [say('恢复会话…', 'Restoring…'), say('正在恢复会话…', 'Restoring session…')],
    reconnecting: [say('连接中…', 'Connecting…'), say('正在重新连接电脑…', 'Reconnecting to the computer…')],
  }

  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  const clearReconnectTimer = (): void => {
    clearTimeout(reconnectTimer)
    reconnectTimer = undefined
  }

  function hasHostsPage(relayDetected: boolean): boolean {
    if (relayDetected) return true
    try {
      if (window.sessionStorage?.getItem('dsh-rc-has-hosts') === '1') return true
    } catch {}
    try {
      return Boolean(document.referrer && new URL(document.referrer).pathname === '/hosts')
    } catch {
      return false
    }
  }

  function disconnected(relayDetected: boolean): void {
    if (document.getElementById('dsh-rc-disconnected')) return
    clearReconnectTimer()
    clearStatus(false)
    const canOpenHosts = Boolean(getNativeBridge()?.openHostList)
    const dialog = el('dialog', undefined, undefined, {
      id: 'dsh-rc-disconnected',
      'aria-labelledby': 'dsh-rc-disconnected-title',
      'aria-describedby': 'dsh-rc-disconnected-text',
      lang,
    })
    dialog.addEventListener('cancel', (event) => {
      const bridge = getNativeBridge()
      if (!bridge?.openHostList) return
      event.preventDefault()
      bridge.openHostList()
    })
    const icon = el('div', 'dsh-rc-disconnected-icon', undefined, { 'aria-hidden': 'true' })
    icon.innerHTML = LINK_OFF_SVG
    const actions = el('div', 'dsh-rc-disconnected-actions')
    const hostsLink = hasHostsPage(relayDetected)
      ? Object.assign(el('a', 'dsh-rc-disconnected-btn', say('前往我的电脑 (/hosts)', 'My Computers (/hosts)')), {
          href: '/hosts',
        })
      : null
    const reload = makeButton(
      canOpenHosts ? 'dsh-rc-disconnected-btn' : 'dsh-rc-primary',
      say('重新加载', 'Reload'),
      () => location.reload(),
    )
    if (canOpenHosts) {
      actions.append(
        makeButton('dsh-rc-primary', say('切换设备或重新扫码', 'Switch device or rescan'), () =>
          getNativeBridge()?.openHostList?.(),
        ),
        ...(hostsLink ? [hostsLink] : []),
        reload,
      )
    } else {
      actions.append(reload, ...(hostsLink ? [hostsLink] : []))
    }
    dialog.append(
      el('style', undefined, DISCONNECTED_STYLE),
      icon,
      el('h2', undefined, say('设备授权已失效', 'Device access expired'), { id: 'dsh-rc-disconnected-title' }),
      el(
        'p',
        undefined,
        canOpenHosts
          ? say(
              '请在电脑端打开「远程控制」重新扫码配对，或切换到其他已配对设备。',
              'Open Remote Control on your computer to scan a new QR code, or switch to another device.',
            )
          : say(
              '请在电脑端打开「远程控制」，用手机扫描新的二维码重新配对。',
              'Open Remote Control on your computer and scan a new QR code to pair again.',
            ),
        { id: 'dsh-rc-disconnected-text' },
      ),
      actions,
    )
    ;(document.body ?? document.documentElement).append(dialog)
    dialog.showModal()
  }

  let reachable = false
  let retrying = false
  let renderedMode: StatusMode = 'reconnecting'
  let ui: {
    bar: HTMLElement
    button: HTMLButtonElement
    indicator: HTMLElement
    label: HTMLElement
    status: HTMLElement
    caret: HTMLElement | null
    offResize?: () => void
  } | null = null
  let popover: { el: HTMLElement; backdrop: HTMLElement; offKey: () => void } | null = null
  let leavingBar: { el: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null

  const canSwitchToPublic = () =>
    Boolean(getNativeBridge()?.requestPublicEntry && runtime.api.getSnapshot().entry === 'lan')

  function closePopover(): void {
    if (!popover) return
    const hadFocus =
      typeof popover.el.contains === 'function' &&
      document.activeElement != null &&
      popover.el.contains(document.activeElement)
    popover.offKey()
    popover.el.remove()
    popover.backdrop.remove()
    popover = null
    if (ui?.button.getAttribute('aria-expanded') === 'true') ui.button.setAttribute('aria-expanded', 'false')
    if (hadFocus) ui?.button.focus?.()
  }

  function clearStatus(fade = false): void {
    retrying = false
    closePopover()
    document.documentElement?.removeAttribute?.(CONNECTING_ATTR)
    if (leavingBar) {
      clearTimeout(leavingBar.timer)
      leavingBar.el.remove()
      leavingBar = null
    }
    const bar = ui?.bar ?? document.getElementById('dsh-rc-connection-status')
    ui?.offResize?.()
    ui = null
    if (!bar) return
    if (
      fade &&
      typeof window.getComputedStyle === 'function' &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      bar.id = ''
      bar.setAttribute('data-leaving', 'true')
      const timer = setTimeout(() => {
        bar.remove()
        if (leavingBar?.el === bar) leavingBar = null
      }, DISMISS_FADE_MS)
      leavingBar = { el: bar, timer }
    } else bar.remove()
  }

  function resolveState(overrideMode?: StatusMode) {
    const canSwitch = canSwitchToPublic()
    const offline = navigator.onLine === false
    const waiting = !offline && runtime.api.getSnapshot().entry === 'lan' && unavailable()
    const mode: StatusMode =
      overrideMode ??
      (offline ? 'offline' : waiting ? 'waiting' : retrying ? 'retrying' : reachable ? 'restoring' : 'reconnecting')
    const hasPopover = mode !== 'reloading' && (mode === 'offline' || mode === 'waiting' || canSwitch)
    const [label, announcement] = copy[mode]
    const ariaLabel =
      mode === 'reloading'
        ? announcement
        : `${label}${hasPopover ? say('，点击查看连接选项', '. Tap for connection options') : say('，点击重试', '. Tap to retry')}`
    return { mode, canSwitch, hasPopover, label, announcement, ariaLabel }
  }

  function applyStatusView(overrideMode?: StatusMode): void {
    if (!ui) return
    const next = resolveState(overrideMode)
    const modeChanged = renderedMode !== next.mode
    renderedMode = next.mode
    ui.button.setAttribute('data-state', next.mode)
    ui.button.setAttribute('data-tone', next.mode === 'offline' ? 'muted' : 'normal')
    ui.button.setAttribute('aria-label', next.ariaLabel)
    ui.indicator.className = indicatorClass(next.mode)
    ui.label.textContent = next.label
    ui.status.textContent = next.announcement
    if (next.hasPopover) {
      ui.button.setAttribute('aria-haspopup', 'dialog')
      if (!popover) ui.button.setAttribute('aria-expanded', 'false')
      if (!ui.caret) {
        const caret = el('span', 'carry-caret', undefined, { 'aria-hidden': 'true' })
        caret.innerHTML = CARET_SVG
        ui.button.append(caret)
        ui.caret = caret
      }
    } else {
      ui.button.removeAttribute?.('aria-haspopup')
      ui.button.removeAttribute?.('aria-expanded')
      ui.caret?.remove()
      ui.caret = null
      closePopover()
    }
    if (modeChanged && popover) closePopover()
  }

  function doRetry(): void {
    const action = runtime.retry()
    if (!action) return
    retrying = action !== 'offline'
    applyStatusView(action === 'offline' ? 'offline' : action === 'reload' ? 'reloading' : 'retrying')
    if (action === 'reload') location.reload()
  }

  function openPopover(): void {
    if (!ui) return
    closePopover()
    const { mode, canSwitch } = resolveState()
    const offline = mode === 'offline'
    const title = offline
      ? say('手机未接入网络', 'Phone is offline')
      : canSwitch && mode !== 'waiting'
        ? say('局域网连接中', 'Connecting over LAN')
        : say('局域网暂不可达', 'LAN unreachable')
    const desc = offline
      ? say(
          '请检查 Wi-Fi 或移动数据，联网后会自动恢复会话。',
          'Check Wi-Fi or cellular data. Your session will resume automatically once online.',
        )
      : canSwitch
        ? mode === 'waiting'
          ? say(
              '已切换到移动网络，可改用公网继续当前会话，无需刷新页面。',
              'Switched networks. Continue this session over public access without reloading.',
            )
          : say(
              '当前处于局域网模式，可改用公网继续当前会话，无需刷新页面。',
              'Continue this session over public access without reloading.',
            )
        : say(
            '请连接与电脑相同的 Wi-Fi，回到局域网后会自动恢复会话。',
            'Connect to the same Wi-Fi as your computer. Your session will resume automatically.',
          )
    const buttons: Array<[string, boolean, () => void]> = offline
      ? [[say('立即重试', 'Retry now'), true, doRetry]]
      : canSwitch
        ? [
            [say('改用公网继续', 'Switch to public'), true, () => getNativeBridge()?.requestPublicEntry?.()],
            [say('重试局域网', 'Retry LAN'), false, doRetry],
          ]
        : [[say('重试局域网', 'Retry LAN'), true, doRetry]]

    const backdrop = el('div', undefined, undefined, { id: 'dsh-rc-connection-popover-backdrop' })
    backdrop.onclick = closePopover
    const panel = el('div', undefined, undefined, {
      id: 'dsh-rc-connection-popover',
      role: 'dialog',
      lang,
      'aria-label': say('连接操作', 'Connection options'),
    })
    const actions = el('div', 'carry-pop-actions')
    for (const [label, primary, run] of buttons) {
      actions.append(
        makeButton(primary ? 'carry-btn-primary' : 'carry-btn-ghost', label, () => {
          closePopover()
          run()
        }),
      )
    }
    const head = el('div', 'carry-pop-head')
    const titleWrap = el('div', 'carry-pop-title')
    titleWrap.append(
      el('span', indicatorClass(mode), undefined, { 'aria-hidden': 'true' }),
      el('span', undefined, title),
    )
    head.append(titleWrap, ...(offline ? [] : [el('span', 'carry-pop-tag', say('局域网', 'LAN'))]))
    panel.append(head, el('p', 'carry-pop-desc', desc), actions)
    ;(document.body ?? document.documentElement).append(backdrop, panel)
    ui.button.setAttribute('aria-expanded', 'true')
    placePopover(panel, ui.bar)

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault?.()
      closePopover()
    }
    panel.addEventListener?.('keydown', onKeyDown)
    document.addEventListener?.('keydown', onKeyDown)
    popover = {
      el: panel,
      backdrop,
      offKey: () => {
        panel.removeEventListener?.('keydown', onKeyDown)
        document.removeEventListener?.('keydown', onKeyDown)
      },
    }
  }

  function showStatus(): void {
    if (document.getElementById('dsh-rc-disconnected')) {
      clearStatus(false)
      return
    }
    if (ui) {
      applyStatusView()
      placeStatus(ui.bar)
      if (popover) placePopover(popover.el, ui.bar)
      return
    }
    if (leavingBar) {
      clearTimeout(leavingBar.timer)
      leavingBar.el.remove()
      leavingBar = null
    }
    const bar = el('div', 'dsh-rc-connection-status', undefined, {
      id: 'dsh-rc-connection-status',
      lang,
      'data-dsh-rc-nonblocking': '',
    })
    const button = makeButton('carry-status-btn', '', () => {
      if (renderedMode === 'reloading') return
      if (popover) return closePopover()
      const offlineNow = navigator.onLine === false
      const waitingNow = !offlineNow && runtime.api.getSnapshot().entry === 'lan' && unavailable()
      if (waitingNow || canSwitchToPublic() || (offlineNow && renderedMode === 'offline')) openPopover()
      else doRetry()
    })
    const indicator = el('span', undefined, undefined, { 'aria-hidden': 'true' })
    const label = el('span', 'carry-status-label')
    button.append(indicator, label)
    const status = el('span', 'carry-sr-only', undefined, { role: 'status', 'aria-live': 'polite' })
    bar.append(el('style', undefined, STATUS_STYLE), button, status)
    ;(document.body ?? document.documentElement).append(bar)
    document.documentElement?.setAttribute?.(CONNECTING_ATTR, '')

    ui = { bar, button, indicator, label, status, caret: null }
    applyStatusView()
    const place = () => {
      if (!ui) return
      placeStatus(ui.bar)
      if (popover) placePopover(popover.el, ui.bar)
    }
    place()
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('resize', place)
      ui.offResize = () => window.removeEventListener('resize', place)
    }
  }

  const revoke = (response: Response) => {
    void clearOfflineCache()
    const relayDetected = response.status === 401
    if (response.headers.get('x-dsh-access') === 'revoked') getNativeBridge()?.reportAccessRevoked?.()
    if (runtime.api.getSnapshot().phase === 'blocked') return
    runtime.report('unpaired')
    document.getElementById('dsh-rc-disconnected')?.remove()
    disconnected(relayDetected)
  }

  let reconnectingSince = 0
  let extendedSwitchGrace = false
  let recentEntrySwitchAt = -Infinity

  const scheduleReconnectStatus = (delayMs: number): void => {
    clearReconnectTimer()
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined
      if (runtime.api.getSnapshot().phase === 'reconnecting' && !ui) showStatus()
    }, delayMs)
  }

  const extendReconnectGrace = (): void => {
    if (
      runtime.api.getSnapshot().phase !== 'reconnecting' ||
      ui ||
      reconnectTimer === undefined ||
      extendedSwitchGrace ||
      unavailable()
    )
      return
    extendedSwitchGrace = true
    const remaining = Math.round(reconnectingSince + RECONNECT_SWITCH_CAP_MS - performance.now())
    if (remaining > 0) scheduleReconnectStatus(remaining)
  }

  window.addEventListener('dsh-rc-lan-reachable', () => {
    if (runtime.api.getSnapshot().phase !== 'reconnecting') return
    reachable = true
    retrying = false
    if (ui) showStatus()
  })

  const refreshNetworkStatus = () => {
    if (runtime.api.getSnapshot().phase !== 'reconnecting') return
    if (unavailable()) reachable = retrying = false
    else extendReconnectGrace()
    if (ui) showStatus()
  }
  for (const ev of ['dsh-rc-network-changed', 'dsh-rc-native-state', 'online'])
    window.addEventListener(ev, refreshNetworkStatus)
  window.addEventListener('offline', () => {
    reachable = retrying = false
    if (runtime.api.getSnapshot().phase === 'reconnecting' && ui) showStatus()
  })

  let previousPhase = runtime.api.getSnapshot().phase
  runtime.api.subscribe(() => {
    const { phase } = runtime.api.getSnapshot()
    if (phase === previousPhase) return
    previousPhase = phase
    if (phase === 'connected' || phase === 'blocked') {
      reachable = retrying = extendedSwitchGrace = false
      reconnectingSince = 0
      clearReconnectTimer()
      if (phase === 'connected') {
        document.getElementById('dsh-rc-disconnected')?.remove()
        if (ui) clearStatus(true)
      }
      return
    }
    if (phase !== 'reconnecting') return clearReconnectTimer()
    if (ui || reconnectTimer !== undefined) return
    reconnectingSince = performance.now()
    const recentSwitch = reconnectingSince - recentEntrySwitchAt < 1000 && !unavailable()
    extendedSwitchGrace = recentSwitch
    scheduleReconnectStatus(recentSwitch ? RECONNECT_SWITCH_CAP_MS : RECONNECT_BANNER_DELAY_MS)
  })

  window.addEventListener('dsh-rc-offline', () => {
    runtime.report('network')
    if (link) {
      link.invalidateUpstream()
      void link.probe()
    }
  })

  window.fetch = async (...args) => {
    const request = args[0] instanceof Request ? args[0] : undefined
    let url: URL | undefined
    try {
      url = new URL(String(request?.url ?? args[0]), location.href)
    } catch {}
    const response = await routedFetch(args[0], args[1])
    if (url?.origin === location.origin && (await isUnpairedResponse(response))) revoke(response)
    return response
  }

  let probing: AbortController | undefined
  window.addEventListener('dsh-rc-entry-changed', () => {
    recentEntrySwitchAt = performance.now()
    retrying = false
    probing?.abort()
    probing = undefined
    extendReconnectGrace()
    if (runtime.api.getSnapshot().phase === 'reconnecting' && ui) showStatus()
  })

  const probeAuthorization = () => {
    if (probing || runtime.api.getSnapshot().phase === 'blocked' || unavailable()) return
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)
    probing = controller
    void entryFetch(MANAGE_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'status', mobile: true }),
      signal: controller.signal,
    })
      .then(async (response) => {
        const refused = await isUnpairedResponse(response, true)
        if (probing !== controller) return
        if (refused) revoke(response)
        else if ([502, 503, 504].includes(response.status)) runtime.report('host-unavailable')
      })
      .catch(() => {
        if (probing === controller) window.dispatchEvent(new Event('dsh-rc-offline'))
      })
      .finally(() => {
        clearTimeout(timeout)
        if (probing === controller) probing = undefined
      })
  }

  return { probeAuthorization }
}
