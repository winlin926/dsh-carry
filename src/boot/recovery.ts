import type { remoteDirect } from '../boot-direct.js'
import type { createRemoteRuntime } from '../remote-runtime.js'
import type { LanFallback, SayFn } from './types.js'

const RECONNECT_BANNER_DELAY_MS = 1800

const DISCONNECTED_STYLE = `
#dsh-rc-disconnected {
  box-sizing: border-box;
  width: min(356px, calc(100% - 32px));
  padding: 22px 20px 20px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.08));
  border-radius: 16px;
  background: var(--dsw-alias-background-primary, #ffffff);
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
  padding: 0 14px;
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
  border-color: #D97757;
  background: #D97757;
  color: #ffffff;
  font-weight: 600;
}
@media (prefers-color-scheme: dark) {
  #dsh-rc-disconnected {
    background: var(--dsw-alias-background-primary, #1c1c1e);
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
  top: calc(env(safe-area-inset-top, 0px) + 6px);
  z-index: 2147483646;
  display: grid;
  justify-items: center;
  pointer-events: none;
}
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
  min-block-size: 44px;
  max-inline-size: min(100%, 420px);
  padding: 0 14px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.88);
  color: var(--dsw-alias-label-primary, #1d1d1f);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12), 0 1px 3px rgba(0, 0, 0, 0.06);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  font: inherit;
  font-size: 12.5px;
  font-weight: 550;
  line-height: 1.35;
  text-align: center;
}
@media (prefers-color-scheme: dark) {
  #dsh-rc-connection-status .connection-line {
    background: rgba(28, 28, 30, 0.88);
    color: var(--dsw-alias-label-primary, #f5f5f7);
    border-color: rgba(255, 255, 255, 0.14);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  }
}
:root[data-theme="dark"] #dsh-rc-connection-status .connection-line,
:root.dark #dsh-rc-connection-status .connection-line,
[data-theme="dark"] #dsh-rc-connection-status .connection-line {
  background: rgba(28, 28, 30, 0.88);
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
#dsh-rc-connection-status button:focus-visible { outline: 2px solid #D97757; outline-offset: 2px; border-radius: 999px; }`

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
  lanFallback: LanFallback | undefined
  link: ReturnType<typeof remoteDirect> | undefined
  announceLan: boolean
  say: SayFn
}): { probeAuthorization: () => void } {
  const { runtime, originalFetch, routedFetch, lanFallback, link, say } = options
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
    dialog.addEventListener('cancel', (event) => event.preventDefault())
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
      reload.textContent = say('重新扫码或刷新', 'Reload / Rescan')
      reload.onclick = () => location.reload()
      actions.append(reload)
      dialog.append(actions)
    }
    ;(document.body ?? document.documentElement).append(dialog)
    dialog.showModal()
  }

  function connectionStatus(message: string, retry = false, duration = 2600): void {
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
      button.textContent = message
      button.title = say('重试连接电脑', 'Retry the connection')
      button.setAttribute('aria-label', say('正在重新连接，点击重试', 'Reconnecting. Retry the connection'))
      button.onclick = () => retryConnection(status, button)
      bar.append(button)
    } else {
      status.className = 'connection-line'
    }
    bar.append(status)
    ;(document.body ?? document.documentElement).append(bar)
    status.textContent =
      message === say('正在重新连接…', 'Reconnecting…')
        ? say('正在重新连接电脑…', 'Reconnecting to the computer…')
        : message
    if (!retry) setTimeout(() => bar.remove(), duration)
  }

  let fallbackTried = false
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined
  let fallbackCheck: AbortController | undefined

  const revoke = (relayDetected = false) => {
    if (runtime.api.getSnapshot().phase === 'blocked') return
    runtime.report('unpaired')
    document.getElementById('dsh-rc-disconnected')?.remove()
    disconnected(say('设备授权已失效', 'Device access expired'), false, relayDetected)
  }

  // Only navigate to the same Host, on the LAN origin embedded in this authenticated boot.
  async function switchToLan(): Promise<void> {
    if (!lanFallback || fallbackTried || runtime.api.getSnapshot().phase !== 'reconnecting') return
    fallbackTried = true
    const check = new AbortController()
    fallbackCheck = check
    const timeout = setTimeout(() => check.abort(), 6000)
    try {
      const response = await originalFetch('/rc/fallback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
        signal: check.signal,
      })
      if (fallbackCheck !== check) return
      if (await isUnpairedResponse(response)) {
        if (fallbackCheck === check) revoke()
        return
      }
      const data = (await response.json().catch(() => null)) as {
        sameHost?: unknown
        url?: unknown
        node?: unknown
        hostId?: unknown
        fingerprint?: unknown
        reason?: unknown
      } | null
      if (fallbackCheck !== check) return
      if (!response.ok || (data?.sameHost !== true && data?.reason !== 'identity')) {
        runtime.report('lan-unavailable')
        return
      }
      const target = typeof data?.url === 'string' ? data.url : ''
      const answerNode =
        data?.node && typeof data.node === 'object' && !Array.isArray(data.node)
          ? (data.node as Record<string, unknown>)
          : null
      const answer =
        answerNode && typeof answerNode.id === 'string' && typeof answerNode.fingerprint === 'string'
          ? { id: answerNode.id, fingerprint: answerNode.fingerprint }
          : typeof data?.hostId === 'string' && typeof data?.fingerprint === 'string'
            ? { id: data.hostId, fingerprint: data.fingerprint }
            : null
      const expected =
        lanFallback.node ??
        (lanFallback.hostId !== null && lanFallback.fingerprint !== null
          ? { id: lanFallback.hostId, fingerprint: lanFallback.fingerprint }
          : null)
      const sameOrigin = (() => {
        try {
          return new URL(target).origin === new URL(lanFallback.url).origin
        } catch {
          return false
        }
      })()
      if (
        data?.sameHost === true &&
        expected &&
        answer?.id === expected.id &&
        answer.fingerprint === expected.fingerprint &&
        sameOrigin
      ) {
        location.replace(new URL('/?rc=lan', target).href)
      } else {
        runtime.report('identity-mismatch')
        disconnected(say('局域网入口的主机身份不匹配', 'LAN entry belongs to a different host'), true)
      }
    } catch {
      if (fallbackCheck === check) runtime.report('lan-unavailable')
    } finally {
      clearTimeout(timeout)
      if (fallbackCheck === check) fallbackCheck = undefined
    }
  }

  let lastRoute: 'lan' | 'public' | 'direct' | undefined
  let lastMessage = ''
  let hasConnected = false
  runtime.api.subscribe(() => {
    const { phase, route, reason } = runtime.api.getSnapshot()
    if (phase === 'connected' || phase === 'blocked') {
      clearReconnectTimer()
      clearTimeout(fallbackTimer)
      fallbackTimer = undefined
      const check = fallbackCheck
      fallbackCheck = undefined
      check?.abort()
      if (phase === 'connected') {
        fallbackTried = false
        document.getElementById('dsh-rc-disconnected')?.remove()
        const changed = route && lastRoute && route !== lastRoute ? route : undefined
        let message = ''
        if (announceLan || changed === 'lan') message = say('已切换到局域网', 'Switched to the local network')
        else if (changed === 'direct') message = say('已切换到局域网直连', 'Switched to a direct LAN connection')
        else if (changed === 'public') message = say('已切换到公网', 'Switched to the public entry')
        if (announceLan || (hasConnected && lastMessage)) {
          message ||= say('连接已恢复', 'Connection restored')
          connectionStatus(
            message +
              say(
                '。请核对刚发出的消息或工具审批结果。',
                '. Check whether your last message or tool approval went through.',
              ),
            false,
            6000,
          )
        } else if (message || lastMessage) connectionStatus(message)
        announceLan = false
        hasConnected = true
        lastRoute = route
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
      return
    }
    if (
      lanFallback &&
      !fallbackTried &&
      fallbackTimer === undefined &&
      runtime.api.getSnapshot().phase === 'reconnecting'
    ) {
      // Give the Host's current reconnect attempt a chance to finish.
      fallbackTimer = setTimeout(() => {
        fallbackTimer = undefined
        void switchToLan()
      }, 1500)
    }
  })

  window.fetch = async (...args) => {
    const response = await routedFetch(args[0], args[1])
    if (
      new URL(String(args[0] instanceof Request ? args[0].url : args[0]), location.href).origin === location.origin &&
      (await isUnpairedResponse(response))
    )
      revoke()
    return response
  }

  // Failed reconnects can reveal a revoked session after the initial network failure.
  let probing: Promise<unknown> | undefined
  const probeAuthorization = (): void => {
    if (probing || runtime.api.getSnapshot().phase === 'blocked') return
    probing = originalFetch('/api/dsh-remote-connect/manage', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'status' }),
    })
      .then(async (response) => {
        if (await isUnpairedResponse(response, true)) revoke(response.status === 401)
        else if ([502, 503, 504].includes(response.status)) runtime.report('host-unavailable')
      })
      .catch(() => window.dispatchEvent(new Event('dsh-rc-offline')))
      .finally(() => {
        probing = undefined
      })
  }

  return { probeAuthorization }
}
