import type { remoteDirect } from '../boot-direct.js'
import type { createRemoteRuntime } from '../remote-runtime.js'
import { getNativeBridge, getNativeNetworkState } from '../shared/native-bridge.js'
import type { SayFn } from './types.js'

const RECONNECT_BANNER_DELAY_MS = 1800

const DISCONNECTED_STYLE = `
#dsh-rc-disconnected {
  box-sizing: border-box;
  width: min(356px, calc(100% - 32px));
  padding: 22px 20px 20px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.08));
  border-radius: 16px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, Canvas));
  color: var(--dsw-alias-label-primary, #1d1d1f);
  font: inherit;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.24);
}
#dsh-rc-disconnected::backdrop {
  background: rgba(0, 0, 0, 0.36);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}
#dsh-rc-disconnected h2 { margin: 0; font-size: 17px; font-weight: 650; letter-spacing: -0.015em; }
#dsh-rc-disconnected p { margin: 8px 0 0; font-size: 14px; line-height: 1.55; color: var(--dsw-alias-label-secondary, #555966); }
#dsh-rc-disconnected .dsh-rc-disconnected-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}
#dsh-rc-disconnected button,
#dsh-rc-disconnected a.dsh-rc-disconnected-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-height: 44px;
  padding: 6px 12px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.14));
  border-radius: 10px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 14px;
  font-weight: 550;
  text-decoration: none;
  cursor: pointer;
}
#dsh-rc-disconnected button.dsh-rc-primary {
  border-color: #ad4528;
  background: #ad4528;
  color: #ffffff;
  font-weight: 600;
}
@media (prefers-color-scheme: dark) {
  #dsh-rc-disconnected {
    background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, Canvas));
    color: var(--dsw-alias-label-primary, #f5f5f7);
    border-color: var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.14));
  }
  #dsh-rc-disconnected p {
    color: var(--dsw-alias-label-secondary, #a1a1a6);
  }
}`

const STATUS_STYLE = `
#dsh-rc-connection-status {
  position: fixed;
  inset-inline: 16px;
  top: calc(env(safe-area-inset-top, 0px) + 52px);
  z-index: 2147483646;
  display: flex;
  gap: 8px;
  justify-content: center;
  pointer-events: none;
}
[data-composer-seat] > #dsh-rc-connection-status {
  position: relative;
  inset: auto;
  flex: none;
  margin: 0;
  padding: 4px 8px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, Canvas));
  color: var(--dsw-alias-label-primary, CanvasText);
}
[data-composer-seat] > #dsh-rc-connection-status .connection-line {
  border: 0;
  border-radius: 14px;
  box-shadow: none;
  padding: 4px 10px;
  color: var(--dsw-alias-label-primary, inherit);
  background: color-mix(in srgb, currentColor 6%, transparent);
}
[data-composer-seat] > #dsh-rc-connection-status button + button {
  color: var(--dsw-alias-brand-primary, #3982e5);
  white-space: nowrap;
  flex-shrink: 0;
}
[data-composer-seat] > #dsh-rc-connection-status span.connection-line { min-block-size: 32px }
#dsh-rc-connection-status button + [role="status"] {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
#dsh-rc-connection-status .connection-line {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-inline-size: 0;
  min-block-size: 44px;
  max-inline-size: min(100%, 420px);
  padding: 0 14px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 22px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, Canvas));
  color: var(--dsw-alias-label-primary, #1d1d1f);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12), 0 1px 3px rgba(0, 0, 0, 0.06);
  text-wrap: balance;
  box-sizing: border-box;
  font: inherit;
  font-size: 12.5px;
  font-weight: 550;
  line-height: 1.35;
  text-align: center;
}
@media (prefers-color-scheme: dark) {
  #dsh-rc-connection-status .connection-line {
    background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, Canvas));
    color: var(--dsw-alias-label-primary, #f5f5f7);
    border-color: rgba(255, 255, 255, 0.14);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  }
}
:root[data-theme="dark"] #dsh-rc-connection-status .connection-line,
:root.dark #dsh-rc-connection-status .connection-line,
[data-theme="dark"] #dsh-rc-connection-status .connection-line {
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, Canvas));
  color: var(--dsw-alias-label-primary, #f5f5f7);
  border-color: rgba(255, 255, 255, 0.14);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
}
#dsh-rc-connection-status button { cursor: pointer; pointer-events: auto; }
#dsh-rc-connection-status .connection-line::before {
  content: '';
  flex: none;
  inline-size: 14px;
  block-size: 14px;
  background: currentColor;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.2' stroke-linecap='round'%3E%3Cpath d='M1.3 5.3a11 11 0 0 1 13.4 0M3.6 7.8a7.2 7.2 0 0 1 8.8 0M5.8 10.2a3.6 3.6 0 0 1 4.4 0M8 12.7h.01'/%3E%3C/svg%3E") center / contain no-repeat;
}
#dsh-rc-connection-status button:focus-visible { outline: 2px solid #ad4528; outline-offset: 2px; border-radius: 999px; }`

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
  originalFetch: typeof fetch
  routedFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  link: ReturnType<typeof remoteDirect> | undefined
  announceLan: boolean
  say: SayFn
}): { probeAuthorization: () => void } {
  const { runtime, originalFetch, routedFetch, link, say } = options
  let announceLan = options.announceLan

  function retryConnection(status: HTMLElement, button?: HTMLButtonElement): void {
    const action = runtime.retry()
    if (!action) return
    const message =
      action === 'offline'
        ? say('手机当前离线，联网后再重试。', 'Your phone is offline. Reconnect to the network and retry.')
        : action === 'reload'
          ? say('正在重新加载页面…', 'Reloading the page…')
          : say('已请求重新连接电脑…', 'Reconnect requested…')
    status.textContent = message
    if (button) {
      button.textContent = message
      button.setAttribute('aria-label', message + say(' 点击重试。', ' Tap to retry.'))
    }
    if (action === 'reload') location.reload()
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
    } catch {
      /* storage is optional */
    }
    try {
      if (document.referrer && new URL(document.referrer).pathname === '/hosts') return true
    } catch {
      /* referrer is optional */
    }
    return false
  }

  function disconnected(title: string, identityMismatch = false, relayDetected = false): void {
    if (document.getElementById('dsh-rc-disconnected')) return
    clearReconnectTimer()
    connectionStatus('')
    const dialog = document.createElement('dialog')
    dialog.id = 'dsh-rc-disconnected'
    dialog.setAttribute('aria-labelledby', 'dsh-rc-disconnected-title')
    dialog.setAttribute('aria-describedby', 'dsh-rc-disconnected-text')
    dialog.addEventListener('cancel', (event) => {
      const bridge = getNativeBridge()
      if (!bridge?.openHostList) return
      event.preventDefault()
      bridge.openHostList()
    })
    const style = document.createElement('style')
    style.textContent = DISCONNECTED_STYLE
    const heading = document.createElement('h2')
    heading.id = 'dsh-rc-disconnected-title'
    heading.textContent = title
    const instructions = document.createElement('p')
    instructions.id = 'dsh-rc-disconnected-text'
    dialog.setAttribute('lang', say('zh-CN', 'en'))
    instructions.textContent = identityMismatch
      ? say(
          '请在电脑上核对入口与指纹，从远程控制面板扫描新的二维码。',
          'Check the entry address and fingerprint on the computer, then scan a new QR code from Remote Control.',
        )
      : say(
          '在电脑上打开 DSH 的「远程控制」，用手机扫描新的二维码，并在电脑上确认。',
          'Open Remote Control in DSH on the computer, scan a new QR code, and approve the request.',
        )
    dialog.append(style, heading, instructions)
    if (identityMismatch) {
      const retry = document.createElement('button')
      retry.type = 'button'
      retry.className = 'dsh-rc-primary'
      retry.textContent = say('重试当前入口', 'Retry this entry')
      const status = document.createElement('p')
      status.setAttribute('role', 'status')
      retry.onclick = () => retryConnection(status)
      dialog.append(retry, status)
    } else {
      const actions = document.createElement('div')
      actions.className = 'dsh-rc-disconnected-actions'
      if (hasHostsPage(relayDetected)) {
        const hosts = document.createElement('a')
        hosts.className = 'dsh-rc-disconnected-btn'
        hosts.href = '/hosts'
        hosts.textContent = say('前往我的电脑 (/hosts)', 'My Computers (/hosts)')
        actions.append(hosts)
      }
      const reload = document.createElement('button')
      reload.type = 'button'
      reload.className = 'dsh-rc-primary'
      reload.textContent = say('重新加载', 'Reload')
      reload.onclick = () => location.reload()
      actions.append(reload)
      dialog.append(actions)
    }
    if (getNativeBridge()?.openHostList) {
      const back = document.createElement('button')
      back.type = 'button'
      back.textContent = say('切换电脑或重新扫码', 'Switch computer or rescan')
      back.onclick = () => getNativeBridge()?.openHostList?.()
      dialog.append(back)
    }
    ;(document.body ?? document.documentElement).append(dialog)
    dialog.showModal()
  }

  let reachable = false
  let stopTrackingStatus: (() => void) | undefined
  const isLanNetworkUnavailable = (): boolean => {
    if (runtime.api.getSnapshot().entry !== 'lan') return false
    if (navigator.onLine === false) return true
    const nativeState = getNativeNetworkState()
    if (!nativeState) return false
    return nativeState.physical === 'none' || (nativeState.physical === 'cellular' && !nativeState.vpn)
  }
  function connectionStatus(message: string, retry = false, duration = 2600): void {
    stopTrackingStatus?.()
    stopTrackingStatus = undefined
    document.getElementById('dsh-rc-connection-status')?.remove()
    if (!message || document.getElementById('dsh-rc-disconnected')) return
    const bar = document.createElement('div')
    bar.id = 'dsh-rc-connection-status'
    bar.setAttribute('lang', say('zh-CN', 'en'))
    const style = document.createElement('style')
    style.textContent = STATUS_STYLE
    const status = document.createElement('span')
    status.setAttribute('role', 'status')
    bar.append(style)
    if (retry) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'connection-line'
      const waiting = isLanNetworkUnavailable()
      button.textContent = waiting
        ? say('等待局域网 · 重试', 'Waiting for LAN · Retry')
        : reachable
          ? say('正在恢复会话…', 'Restoring session…')
          : message
      button.title = say('重试连接电脑', 'Retry the connection')
      button.setAttribute('aria-label', say('正在重新连接，点击重试', 'Reconnecting. Retry the connection'))
      button.onclick = () => retryConnection(status, button)
      bar.append(button)
      const bridge = getNativeBridge()
      if (bridge?.requestPublicEntry && runtime.api.getSnapshot().entry === 'lan') {
        const alternate = document.createElement('button')
        alternate.type = 'button'
        alternate.className = 'connection-line'
        alternate.textContent = say('改用公网', 'Switch to public')
        alternate.onclick = () => bridge.requestPublicEntry?.()
        bar.append(alternate)
      }
    } else {
      status.className = 'connection-line'
    }
    bar.append(status)
    // DSH measures its composer seat. Reserve space there instead of covering chat tabs.
    const native = /\bDshCarry\//.test(navigator.userAgent ?? '')
    const seat =
      native || window.matchMedia?.('(pointer:coarse)').matches
        ? document.querySelector<HTMLElement>('[data-composer-seat]')
        : null
    if (seat?.getClientRects().length) {
      seat.prepend(bar)
      if (retry) {
        const observer = new MutationObserver(() => {
          if (bar.isConnected) return
          observer.disconnect()
          document.body.append(bar)
        })
        observer.observe(document.body, { childList: true, subtree: true })
        stopTrackingStatus = () => observer.disconnect()
      }
    } else (document.body ?? document.documentElement).append(bar)
    status.textContent =
      message === say('正在重新连接…', 'Reconnecting…')
        ? say('正在重新连接电脑…', 'Reconnecting to the computer…')
        : message
    if (!retry) setTimeout(() => bar.remove(), duration)
  }

  const revoke = (response: Response) => {
    const relayDetected = response.status === 401
    if (response.headers.get('x-dsh-access') === 'revoked') getNativeBridge()?.reportAccessRevoked?.()
    if (runtime.api.getSnapshot().phase === 'blocked') return
    runtime.report('unpaired')
    document.getElementById('dsh-rc-disconnected')?.remove()
    disconnected(say('设备授权已失效', 'Device access expired'), false, relayDetected)
  }

  window.addEventListener('dsh-rc-lan-reachable', () => {
    if (runtime.api.getSnapshot().phase !== 'reconnecting') return
    reachable = true
    if (lastMessage) connectionStatus(lastMessage, true)
  })
  const refreshNetworkStatus = () => {
    if (runtime.api.getSnapshot().phase !== 'reconnecting') return
    if (isLanNetworkUnavailable()) reachable = false
    if (lastMessage) connectionStatus(lastMessage, true)
  }
  window.addEventListener('dsh-rc-network-changed', refreshNetworkStatus)
  window.addEventListener('online', refreshNetworkStatus)
  window.addEventListener('offline', () => {
    reachable = false
    if (lastMessage && runtime.api.getSnapshot().phase === 'reconnecting') connectionStatus(lastMessage, true)
  })

  let lastMessage = ''
  let uncertainWrite = false
  let reminderUntil = 0
  runtime.api.subscribe(() => {
    const { phase, reason } = runtime.api.getSnapshot()
    if (phase === 'connected' || phase === 'blocked') {
      reachable = false
      clearReconnectTimer()
      if (phase === 'connected') {
        document.getElementById('dsh-rc-disconnected')?.remove()
        if (uncertainWrite) showWriteReminder()
        else if (announceLan) connectionStatus(say('已切换到局域网', 'Switched to the local network'))
        else if (lastMessage) connectionStatus('')
        announceLan = false
      }
      lastMessage = ''
      return
    }
    if (phase !== 'reconnecting') {
      clearReconnectTimer()
      return
    }
    if (reason === 'lan-unavailable') {
      clearReconnectTimer()
      const message = say('局域网暂不可用，点击重试当前连接', 'LAN unavailable. Retry this connection')
      if (message !== lastMessage) {
        lastMessage = message
        connectionStatus(message, true)
      }
      return
    }
    const message = say('正在重新连接…', 'Reconnecting…')
    if (lastMessage === message) return
    if (lastMessage) {
      clearReconnectTimer()
      lastMessage = message
      connectionStatus(message, true)
      return
    }
    if (reconnectTimer === undefined) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined
        const current = runtime.api.getSnapshot()
        if (current.phase !== 'reconnecting' || current.reason === 'lan-unavailable') return
        if (lastMessage === message) return
        lastMessage = message
        connectionStatus(message, true)
      }, RECONNECT_BANNER_DELAY_MS)
    }
  })

  window.addEventListener('dsh-rc-offline', () => {
    runtime.report('network')
    if (link) {
      link.invalidateUpstream()
      void link.probe()
    }
  })

  function showWriteReminder() {
    uncertainWrite = false
    if (!lastMessage && Date.now() < reminderUntil) return
    reminderUntil = Date.now() + 6000
    connectionStatus(
      say('提交结果未知，请先核对再重试。', 'Submission status unknown. Check the result before retrying.'),
      false,
      6000,
    )
  }

  window.fetch = async (...args) => {
    const request = args[0] instanceof Request ? args[0] : undefined
    let url: URL | undefined
    try {
      url = new URL(String(request?.url ?? args[0]), location.href)
    } catch {
      /* Preserve fetch's own error for malformed URLs. */
    }
    const local = url?.origin === location.origin
    const method = (args[1]?.method ?? request?.method ?? 'GET').toUpperCase()
    const uncertain = () => {
      if (
        !local ||
        !url?.pathname.startsWith('/api/') ||
        url.pathname === '/api/dsh-remote-connect/manage' ||
        !['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ||
        (args[1]?.signal ?? request?.signal)?.aborted
      )
        return
      if (runtime.api.getSnapshot().phase === 'connected') showWriteReminder()
      else uncertainWrite = true
    }
    let response: Response
    try {
      response = await routedFetch(args[0], args[1])
    } catch (error) {
      if (!(error as { directUnsent?: boolean } | null)?.directUnsent) uncertain()
      throw error
    }
    if ([502, 503, 504].includes(response.status)) uncertain()
    if (local && (await isUnpairedResponse(response))) revoke(response)
    return response
  }

  // Failed reconnects can reveal a revoked session after the initial network failure.
  let probing: Promise<unknown> | undefined
  const probeAuthorization = (): void => {
    if (probing || runtime.api.getSnapshot().phase === 'blocked' || isLanNetworkUnavailable()) return
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)
    probing = originalFetch('/api/dsh-remote-connect/manage', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'status' }),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (await isUnpairedResponse(response, true)) revoke(response)
        else if ([502, 503, 504].includes(response.status)) runtime.report('host-unavailable')
      })
      .catch(() => window.dispatchEvent(new Event('dsh-rc-offline')))
      .finally(() => {
        clearTimeout(timeout)
        probing = undefined
      })
  }

  return { probeAuthorization }
}
