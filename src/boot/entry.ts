/** Runs before the remote app and the Host's client modules. No device or Host credential is embedded. */
import { createRemoteRuntime } from '../remote-runtime.js'
import { createDirectControl } from './direct-transport.js'
import { installFileLinkInterceptor } from './file-links.js'
import { installBootProgress } from './progress.js'
import { installRecovery } from './recovery.js'
import type { BootContext, SayFn } from './types.js'

const WAKELOCK_STORAGE_KEY = 'dsh-rc-wakelock'
const PUSH_STORAGE_KEY = 'dsh-rc-push-enabled'
const LOCAL_NOTIFY_STORAGE_KEY = 'dsh-rc-local-notify'
const HEARTBEAT_INTERVAL_MS = 30_000
const LOCAL_NOTIFY_INTERVAL_MS = 6_000

function readStorageFlag(key: string): boolean {
  try {
    return window.localStorage?.getItem(key) === '1'
  } catch {
    return false
  }
}

export function runRemoteBoot(context: BootContext | null): void {
  const globals = window as unknown as Record<string, any>
  globals.__DSH_REMOTE_CONTROL__ = true
  const runtime = createRemoteRuntime(context?.entry, context?.version)

  const language: 'zh' | 'en' = (() => {
    try {
      const saved = window.localStorage?.getItem('dsh-rc-language')
      if (saved === 'zh' || saved === 'en') return saved
    } catch {
      /* storage is optional */
    }
    return navigator.language && !/^zh\b/i.test(navigator.language) ? 'en' : 'zh'
  })()
  const say: SayFn = (zh, en) => (language === 'en' ? en : zh)

  // The Host owns the document language, theme colour and keyboard policy since 0.2.2: a phone
  // gets its mobile layout from the Host itself. Only the browser's translate offer is ours to
  // refuse, because the app's own copy is what the reader is looking at.
  document.documentElement.setAttribute('translate', 'no')

  // Capture Android/Chromium PWA install prompt early so MobileControlCenter can invoke it on demand.
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault?.()
    globals.__DSH_RC_INSTALL_PROMPT__ = event
    window.dispatchEvent(new Event('dsh-rc-install-prompt-ready'))
  })
  window.addEventListener('appinstalled', () => {
    globals.__DSH_RC_INSTALL_PROMPT__ = undefined
    window.dispatchEvent(new Event('dsh-rc-install-prompt-ready'))
  })

  // A page reached through the same-host fallback says so once, then drops the marker from the address.
  const announceLan = new URLSearchParams(location.search || '').get('rc') === 'lan'
  if (announceLan) {
    try {
      const clean = new URL(location.href)
      clean.searchParams.delete('rc')
      window.history?.replaceState?.(null, '', clean.pathname + clean.search + clean.hash)
    } catch {
      /* The marker may stay if the address cannot be rewritten. */
    }
  }

  const transport = globals.__DSH_TRANSPORT__ ?? {}
  globals.__DSH_TRANSPORT__ = transport
  const originalFetch = window.fetch.bind(window)

  let probeAuth = () => {}
  const { link, routedFetch, reprobe } = createDirectControl({
    globals,
    context,
    originalFetch,
    runtime,
    onMuxLost: () => probeAuth(),
  })

  globals.__DSH_RC_CONNECTION__ = Object.assign(runtime.api, { reprobe })

  if (!crypto.randomUUID) {
    Object.defineProperty(crypto, 'randomUUID', {
      value: () =>
        '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
          (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0]! & (15 >> (Number(c) / 4)))).toString(16),
        ),
      writable: true,
      configurable: true,
    })
  }

  probeAuth = installRecovery({
    runtime,
    originalFetch,
    routedFetch,
    lanFallback: context?.fallback,
    link,
    announceLan,
    say,
  }).probeAuthorization

  // Lightweight foreground visibility heartbeat for Web Push suppression, local notifications & Wake Lock sync.
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined
  let lastHeartbeatAt = 0
  let lastHeartbeatVisible: boolean | undefined
  let lastPendingCount: number | undefined
  let lastNotifiedTurnEnd: number | undefined
  const shouldLocalNotify = (): boolean => readStorageFlag(LOCAL_NOTIFY_STORAGE_KEY)
  const shouldHeartbeat = (): boolean =>
    readStorageFlag(PUSH_STORAGE_KEY) || shouldLocalNotify() || readStorageFlag(WAKELOCK_STORAGE_KEY)

  const showLocalNotification = (title: string, body: string, tag: string): void => {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const opts = { body, tag, icon: '/rc/icon-512.png', badge: '/rc/icon-512.png', renotify: true, data: { url: '/' } }
    const sw = navigator.serviceWorker
    if (sw?.getRegistration) {
      void sw
        .getRegistration()
        .then((reg) => {
          if (reg?.showNotification) return reg.showNotification(title, opts)
          new Notification(title, opts)
        })
        .catch(() => {})
      return
    }
    try {
      new Notification(title, opts)
    } catch {
      /* Notification constructor may require SW on Android */
    }
  }

  const dismissLocalNotification = (tag: string): void => {
    void navigator.serviceWorker
      ?.getRegistration?.()
      .then((reg) => reg?.getNotifications?.({ tag }))
      .then((list) => {
        for (const n of list ?? []) n.close()
      })
      .catch(() => {})
  }

  const handlePendingAttention = (pending?: { approvals?: number; questions?: number; lastTurnEndedAt?: number }) => {
    if (!pending || !shouldLocalNotify()) return
    const count = (pending.approvals ?? 0) + (pending.questions ?? 0)
    const turnEnd = pending.lastTurnEndedAt
    if (lastPendingCount === undefined) {
      lastPendingCount = count
      lastNotifiedTurnEnd = turnEnd
      return
    }
    if (count > lastPendingCount && document.hidden) {
      showLocalNotification(
        say('DSH 需要你确认', 'DSH needs your confirmation'),
        say(`当前有 ${count} 项待审批或提问，点击返回处理`, `${count} pending approval(s) or question(s)`),
        'dsh-approval',
      )
    } else if (count === 0 && lastPendingCount > 0) {
      dismissLocalNotification('dsh-approval')
    }
    if (typeof turnEnd === 'number' && turnEnd !== lastNotifiedTurnEnd) {
      if (document.hidden && lastNotifiedTurnEnd !== undefined) {
        showLocalNotification(
          say('DSH 任务已完成', 'DSH task finished'),
          say('电脑端长任务已结束，点击查看结果', 'Your task has finished. Tap to view the result.'),
          'dsh-task',
        )
      }
      lastNotifiedTurnEnd = turnEnd
    }
    lastPendingCount = count
  }

  const sendHeartbeat = (force = false): void => {
    if (!shouldHeartbeat()) return
    if (runtime.api.getSnapshot().phase === 'blocked') return
    const visible = !document.hidden
    const now = Date.now()
    if (!force && lastHeartbeatVisible === visible && now - lastHeartbeatAt < 3_000) return
    lastHeartbeatVisible = visible
    lastHeartbeatAt = now
    void originalFetch('/api/dsh-remote-connect/manage', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'pushHeartbeat', visible }),
      keepalive: true,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (data: { pendingAttention?: { approvals?: number; questions?: number; lastTurnEndedAt?: number } } | null) => {
          if (data?.pendingAttention) handlePendingAttention(data.pendingAttention)
        },
      )
      .catch(() => {
        /* heartbeat must never disturb the page */
      })
  }

  const syncHeartbeatTimer = (): void => {
    if (heartbeatTimer !== undefined) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = undefined
    }
    const localNotify = shouldLocalNotify()
    if (!shouldHeartbeat() || (!localNotify && document.hidden)) return
    const interval = localNotify ? LOCAL_NOTIFY_INTERVAL_MS : HEARTBEAT_INTERVAL_MS
    heartbeatTimer = setInterval(() => {
      if (shouldHeartbeat() && (shouldLocalNotify() || !document.hidden)) sendHeartbeat(true)
    }, interval)
  }

  // Screen Wake Lock manager synced with localStorage['dsh-rc-wakelock'].
  type WakeLockSentinelLike = {
    released?: boolean
    release(): Promise<void>
    addEventListener?(t: string, cb: () => void): void
  }
  let wakeSentinel: WakeLockSentinelLike | null = null
  let wakeAcquiring = false
  const syncWakeLock = (): void => {
    const wanted = readStorageFlag(WAKELOCK_STORAGE_KEY)
    const active = wanted && !document.hidden && runtime.api.getSnapshot().phase !== 'blocked'
    if (!active) {
      const current = wakeSentinel
      wakeSentinel = null
      if (current && !current.released) {
        void current.release().catch(() => {})
      }
      return
    }
    if (wakeSentinel || wakeAcquiring) return
    const wakeLockApi = (
      navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } }
    ).wakeLock
    if (!wakeLockApi?.request) return
    wakeAcquiring = true
    void wakeLockApi
      .request('screen')
      .then((sentinel) => {
        if (
          !readStorageFlag(WAKELOCK_STORAGE_KEY) ||
          document.hidden ||
          runtime.api.getSnapshot().phase === 'blocked'
        ) {
          void sentinel.release().catch(() => {})
          return
        }
        wakeSentinel = sentinel
        sentinel.addEventListener?.('release', () => {
          if (wakeSentinel === sentinel) wakeSentinel = null
        })
      })
      .catch(() => {
        /* Wake Lock can fail when battery saver or permissions block it */
      })
      .finally(() => {
        wakeAcquiring = false
      })
  }

  document.addEventListener('visibilitychange', () => {
    sendHeartbeat(true)
    syncHeartbeatTimer()
    syncWakeLock()
  })
  window.addEventListener('dsh-rc-wakelock-change', () => {
    syncWakeLock()
    syncHeartbeatTimer()
    if (shouldHeartbeat()) sendHeartbeat(true)
  })
  window.addEventListener('dsh-rc-push-change', () => {
    syncHeartbeatTimer()
    if (shouldHeartbeat()) sendHeartbeat(true)
  })
  runtime.api.subscribe(() => {
    syncWakeLock()
    if (runtime.api.getSnapshot().phase === 'blocked') {
      if (heartbeatTimer !== undefined) {
        clearInterval(heartbeatTimer)
        heartbeatTimer = undefined
      }
    }
  })

  if (shouldHeartbeat()) {
    sendHeartbeat(false)
    syncHeartbeatTimer()
  }
  if (readStorageFlag(WAKELOCK_STORAGE_KEY)) {
    syncWakeLock()
  }

  installFileLinkInterceptor({ link, language, say })
  installBootProgress({ globals, transport, originalFetch, language, say })
}
