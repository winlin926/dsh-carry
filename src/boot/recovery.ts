import { hostDom as dom } from '../shared/host-dom.js'
import { MANAGE_PATH } from '../shared/manage-contract.js'
import type { remoteDirect } from '../boot-direct.js'
import type { createRemoteRuntime } from '../remote-runtime.js'
import { getNativeBridge } from '../shared/native-bridge.js'
import type { SayFn } from './types.js'
import { createPromptDelivery, readPrompt } from './prompt-delivery.js'
import { INVENTORY_PATH } from './direct-transport.js'

import DISCONNECTED_STYLE from './disconnected.css?carry-inline'

import STATUS_STYLE from './status.css?carry-inline'

const RECONNECT_BANNER_DELAY_MS = 1800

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

  function retryConnection(status: HTMLElement, button: HTMLButtonElement): void {
    const action = runtime.retry()
    if (!action) return
    const message =
      action === 'offline'
        ? say('手机当前离线，联网后再重试。', 'Your phone is offline. Reconnect to the network and retry.')
        : action === 'reload'
          ? say('正在重新加载页面…', 'Reloading the page…')
          : say('已请求重新连接电脑…', 'Reconnect requested…')
    status.textContent = message
    button.textContent = message
    button.setAttribute('aria-label', message + say(' 点击重试。', ' Tap to retry.'))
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

  function disconnected(relayDetected: boolean): void {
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
    heading.textContent = say('设备授权已失效', 'Device access expired')
    const instructions = document.createElement('p')
    instructions.id = 'dsh-rc-disconnected-text'
    dialog.setAttribute('lang', say('zh-CN', 'en'))
    instructions.textContent = say(
      '在电脑上打开 DSH 的「远程控制」，用手机扫描新的二维码，并在电脑上确认。',
      'Open Remote Control in DSH on the computer, scan a new QR code, and approve the request.',
    )
    dialog.append(style, heading, instructions)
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
  function connectionStatus(message: string, retry = false, acknowledge?: () => void): void {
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
      const waiting = runtime.api.getSnapshot().entry === 'lan' && unavailable()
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
    if (acknowledge) {
      const checked = document.createElement('button')
      checked.className = 'connection-line'
      checked.type = 'button'
      checked.textContent = say('已核对', 'Checked')
      checked.onclick = () => {
        acknowledge()
        connectionStatus('')
      }
      bar.append(checked)
    }
    // DSH measures its composer seat. Reserve space there instead of covering chat tabs.
    const native = /\bDshCarry\//.test(navigator.userAgent ?? '')
    const seat =
      native || window.matchMedia?.('(pointer:coarse)').matches
        ? document.querySelector<HTMLElement>(dom.composerSeat)
        : null
    if (seat?.getClientRects().length) {
      seat.prepend(bar)
      if (retry || acknowledge) {
        const observer = new MutationObserver(() => {
          if (bar.isConnected) return
          observer.disconnect()
          document.body.append(bar)
        })
        for (let parent: HTMLElement | null = seat; parent; parent = parent.parentElement)
          observer.observe(parent, { childList: true })
        stopTrackingStatus = () => observer.disconnect()
      }
    } else (document.body ?? document.documentElement).append(bar)
    status.textContent =
      message === say('正在重新连接…', 'Reconnecting…')
        ? say('正在重新连接电脑…', 'Reconnecting to the computer…')
        : message
    if (!retry && !acknowledge) setTimeout(() => bar.remove(), 6000)
  }

  const revoke = (response: Response) => {
    const relayDetected = response.status === 401
    if (response.headers.get('x-dsh-access') === 'revoked') getNativeBridge()?.reportAccessRevoked?.()
    if (runtime.api.getSnapshot().phase === 'blocked') return
    runtime.report('unpaired')
    document.getElementById('dsh-rc-disconnected')?.remove()
    disconnected(relayDetected)
  }

  window.addEventListener('dsh-rc-lan-reachable', () => {
    if (runtime.api.getSnapshot().phase !== 'reconnecting') return
    reachable = true
    if (lastMessage) connectionStatus(lastMessage, true)
  })
  const refreshNetworkStatus = () => {
    if (runtime.api.getSnapshot().phase !== 'reconnecting') return
    if (unavailable()) reachable = false
    if (lastMessage) connectionStatus(lastMessage, true)
  }
  window.addEventListener('dsh-rc-network-changed', refreshNetworkStatus)
  window.addEventListener('dsh-rc-native-state', refreshNetworkStatus)
  window.addEventListener('online', refreshNetworkStatus)
  window.addEventListener('offline', () => {
    reachable = false
    if (lastMessage && runtime.api.getSnapshot().phase === 'reconnecting') connectionStatus(lastMessage, true)
  })

  let lastMessage = ''
  const prompts = createPromptDelivery(
    say,
    () => runtime.api.getSnapshot().phase === 'connected' && !unavailable(),
    (text, acknowledge) => connectionStatus(text, false, acknowledge),
  )
  let uncertainWrite = false
  let reminderUntil = 0
  let previousPhase = runtime.api.getSnapshot().phase
  runtime.api.subscribe(() => {
    const { phase } = runtime.api.getSnapshot()
    if (phase === previousPhase) return
    previousPhase = phase
    if (phase === 'connected' || phase === 'blocked') {
      reachable = false
      clearReconnectTimer()
      if (phase === 'connected') {
        document.getElementById('dsh-rc-disconnected')?.remove()
        if (prompts.resume()) uncertainWrite = false
        else if (uncertainWrite) showWriteReminder()
        else if (lastMessage) connectionStatus('')
      }
      lastMessage = ''
      return
    }
    if (phase !== 'reconnecting') {
      clearReconnectTimer()
      return
    }
    if (lastMessage) return
    if (reconnectTimer === undefined) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined
        if (runtime.api.getSnapshot().phase !== 'reconnecting' || lastMessage) return
        lastMessage = say('正在重新连接…', 'Reconnecting…')
        connectionStatus(lastMessage, true)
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
    )
  }

  // Headers can arrive and the body still fail mid-read (a dropped direct channel or upstream socket).
  // Observe the failure without buffering, retrying or altering what the caller reads.
  function watchWriteBody(response: Response, onFailure: () => void): Response {
    const body = response.body
    if (!body || [204, 205, 304].includes(response.status)) return response
    const reader = body.getReader()
    let open = true
    let failed = false
    const fail = () => {
      if (failed) return
      failed = true
      onFailure()
    }
    const watched = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read()
          if (!open) return
          if (done) {
            open = false
            controller.close()
          } else controller.enqueue(value)
        } catch (error) {
          if (!open) return
          open = false
          fail()
          controller.error(error)
        }
      },
      cancel(reason) {
        open = false
        return reader.cancel(reason)
      },
    })
    // Also catch a body that dies before anyone reads it, e.g. a write whose response is never consumed.
    void reader.closed.catch(() => {
      if (open) fail()
    })
    return new Response(watched, response)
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
    const body = args[1]?.body
    const promptPath = url?.pathname === '/api/session/prompt' || url?.pathname === '/api/subagents/prompt'
    const prompt = local && promptPath && method === 'POST' && typeof body === 'string' && readPrompt(body)
    if (prompt) {
      const response = await prompts.submit(prompt, args[1]?.signal ?? request?.signal, (signal) =>
        routedFetch(args[0], { ...args[1], signal }),
      )
      if (await isUnpairedResponse(response)) revoke(response)
      return response
    }
    const tracked =
      local &&
      !!url?.pathname.startsWith('/api/') &&
      url.pathname !== MANAGE_PATH &&
      url.pathname !== INVENTORY_PATH &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)
    const uncertain = () => {
      if (!tracked || (args[1]?.signal ?? request?.signal)?.aborted) return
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
    return tracked ? watchWriteBody(response, uncertain) : response
  }

  // Failed reconnects can reveal a revoked session after the initial network failure.
  let probing: AbortController | undefined
  window.addEventListener('dsh-rc-entry-changed', () => {
    probing?.abort()
    probing = undefined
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
