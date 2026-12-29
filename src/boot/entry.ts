/** Runs before the remote app and the Host's client modules. No device or Host credential is embedded. */
import { MANAGE_PATH, type PushPendingAttention } from '../shared/manage-contract.js'
import { getNativeBridge, isNativeShell } from '../shared/native-bridge.js'
import { PUSH_HEARTBEAT_INTERVAL_MS } from '../shared/push-timing.js'
import { CACHE_CLEAR_QUERY, clearMobileAssetCaches, clearOfflineCache } from '../pwa-paths.js'
import { createRemoteRuntime } from '../remote-runtime.js'
import { NOTIFICATION_ICONS } from '../remote/pwa.js'
import { createDirectControl } from './direct-transport.js'
import { installDirectoryPicker } from './directory-picker.js'
import { installFileLinkInterceptor } from './file-links.js'
import { createLaunchTiming } from './launch-timing.js'
import { installMobileComposer } from './mobile-composer.js'
import { installMobileGestures } from './mobile-gestures.js'
import { installBootProgress } from './progress.js'
import { installRecovery } from './recovery.js'
import type { BootContext, SayFn } from './types.js'

const WAKELOCK_STORAGE_KEY = 'dsh-rc-wakelock'
const PUSH_STORAGE_KEY = 'dsh-rc-push-enabled'
const LOCAL_NOTIFY_STORAGE_KEY = 'dsh-rc-local-notify'
const HTTP_ALERTS_STORAGE_KEY = 'dsh-rc-http-alerts'
const LOCAL_NOTIFY_INTERVAL_MS = 6_000
const ATTENTION_TITLE_PREFIX = /^● \(\d+\) (?:待确认|Attention) · /

function readStorageFlag(key: string): boolean {
  try {
    return window.localStorage?.getItem(key) === '1'
  } catch {
    return false
  }
}

function writeStorageFlag(key: string, enabled: boolean): void {
  try {
    window.localStorage?.setItem(key, enabled ? '1' : '0')
  } catch {
    /* Storage may be unavailable. */
  }
}

export function shouldLocalNotify(): boolean {
  return readStorageFlag(LOCAL_NOTIFY_STORAGE_KEY) && !readStorageFlag(PUSH_STORAGE_KEY)
}

export function shouldHeartbeat(): boolean {
  return (
    readStorageFlag(PUSH_STORAGE_KEY) ||
    readStorageFlag(LOCAL_NOTIFY_STORAGE_KEY) ||
    readStorageFlag(WAKELOCK_STORAGE_KEY) ||
    readStorageFlag(HTTP_ALERTS_STORAGE_KEY)
  )
}

export function httpAlertsActive(): boolean {
  return window.isSecureContext === false && readStorageFlag(HTTP_ALERTS_STORAGE_KEY)
}

export function stripAttentionTitle(title: string): string {
  return title.replace(ATTENTION_TITLE_PREFIX, '')
}

export function attentionTitle(current: string, count: number, language: 'zh' | 'en'): string {
  const base = stripAttentionTitle(current)
  if (count <= 0) return base
  return `● (${count}) ${language === 'en' ? 'Attention' : '待确认'} · ${base || 'DSH'}`
}

function playGentleChime(): void {
  try {
    const win = window as Window & { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }
    const AudioCtx = win.AudioContext ?? win.webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(660, ctx.currentTime)
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14)
    gain.gain.setValueAtTime(0.05, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.24)
    setTimeout(() => void ctx.close().catch(() => {}), 350)
  } catch {
    /* WebAudio is best-effort */
  }
}

export function runRemoteBoot(context: BootContext | null): void {
  const globals = window as unknown as Record<string, any>
  if (globals.__DSH_REMOTE_CONTROL__ === true && globals.__DSH_RC_CONNECTION__?.reprobe) return
  globals.__DSH_REMOTE_CONTROL__ = true
  const runtime = createRemoteRuntime(context?.entry, context?.version)
  const timing = createLaunchTiming()
  globals.__DSH_LAUNCH_TIMING__ = timing
  timing('boot_start', { entry: context?.entry ?? 'unknown' })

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
  const clearInstallPrompt = (consumed?: unknown): void => {
    if (consumed === undefined || globals.__DSH_RC_INSTALL_PROMPT__ === consumed)
      globals.__DSH_RC_INSTALL_PROMPT__ = undefined
    window.dispatchEvent(new Event('dsh-rc-install-prompt-ready'))
  }
  window.addEventListener('appinstalled', () => clearInstallPrompt())
  window.addEventListener('dsh-rc-install-prompt-consumed', (event) =>
    clearInstallPrompt((event as CustomEvent<unknown>).detail),
  )

  // A page reached through the same-host fallback or cache-clear handoff consumes its marker once
  // and drops it from the address bar so subsequent reloads do not re-trigger it.
  const initialQuery = new URLSearchParams(location.search || '')
  const lanMarker = initialQuery.get('rc') === 'lan'
  const clearAssetCache = initialQuery.has(CACHE_CLEAR_QUERY) || initialQuery.has('dsh-clear-asset-cache')
  if (lanMarker || clearAssetCache) {
    try {
      const clean = new URL(location.href)
      if (lanMarker) clean.searchParams.delete('rc')
      if (clearAssetCache) {
        clean.searchParams.delete(CACHE_CLEAR_QUERY)
        clean.searchParams.delete('dsh-clear-asset-cache')
      }
      window.history?.replaceState?.(null, '', clean.pathname + clean.search + clean.hash)
    } catch {
      /* The marker may stay if the address cannot be rewritten. */
    }
  }
  if (clearAssetCache) {
    if (!navigator.serviceWorker?.controller) void clearMobileAssetCaches().catch(() => {})
    else void clearOfflineCache().catch(() => {})
  }

  const transport = globals.__DSH_TRANSPORT__ ?? {}
  globals.__DSH_TRANSPORT__ = transport
  const originalFetch = window.fetch.bind(window)

  let probeAuth: () => void
  const { link, routedFetch, entryFetch, reprobe, unavailable, usingDocument } = createDirectControl({
    globals,
    context,
    originalFetch,
    runtime,
    onMuxLost: () => probeAuth(),
    timing,
    skipOfflineLoad: clearAssetCache,
  })

  globals.__DSH_RC_CONNECTION__ = Object.assign(runtime.api, { reprobe, fingerprint: context?.fingerprint })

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
    entryFetch,
    routedFetch,
    unavailable,
    link,
    say,
  }).probeAuthorization
  // A worker cannot see the document's active route.
  const nativeShell = isNativeShell()
  if (link || (nativeShell && context?.fingerprint) || typeof window.Worker !== 'function')
    globals.__DSH_FILE_UPLOAD__ = { fetch: window.fetch }

  // Lightweight foreground visibility heartbeat for Web Push suppression, local notifications & Wake Lock sync.
  let heartbeatTimer: ReturnType<typeof setTimeout> | undefined
  let heartbeat: AbortController | undefined
  let lastPendingCount: number | undefined
  let lastNotifiedTurnEnd: number | undefined
  let lastPendingAttention: number | undefined
  let lastHttpPendingCount: number | undefined

  const clearAttentionTitle = (): void => {
    if (typeof document.title !== 'string') return
    const current = document.title
    const base = stripAttentionTitle(current)
    if (base !== current) document.title = base
  }

  const handleHttpAlerts = (count: number): void => {
    if (!httpAlertsActive()) {
      clearAttentionTitle()
      lastHttpPendingCount = undefined
      return
    }
    if (count > 0) {
      const next = attentionTitle(typeof document.title === 'string' ? document.title : '', count, language)
      if (document.title !== next) document.title = next
      if (lastHttpPendingCount !== undefined && count > lastHttpPendingCount) playGentleChime()
    } else {
      clearAttentionTitle()
    }
    lastHttpPendingCount = count
  }

  const showLocalNotification = (title: string, body: string, tag: string): void => {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const opts = {
      body,
      tag,
      ...NOTIFICATION_ICONS,
      renotify: true,
      data: { url: '/' },
    }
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

  const handlePendingAttention = (pending?: PushPendingAttention) => {
    if (!pending) return
    const count = (pending.approvals ?? 0) + (pending.questions ?? 0)
    lastPendingAttention = count
    handleHttpAlerts(count)
    if (!shouldLocalNotify()) return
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
    if (typeof turnEnd === 'number' && (lastNotifiedTurnEnd === undefined || turnEnd > lastNotifiedTurnEnd)) {
      if (document.hidden) {
        const kind = pending.lastTurnEndKind
        const title =
          kind === 'error'
            ? say('DSH 任务执行失败', 'DSH task failed')
            : kind === 'blocked'
              ? say('DSH 任务被阻断', 'DSH task blocked')
              : say('DSH 任务已完成', 'DSH task finished')
        showLocalNotification(title, say('点击查看任务详情', 'Tap to view task details.'), 'dsh-task')
      }
      lastNotifiedTurnEnd = turnEnd
    }
    lastPendingCount = count
  }

  const refreshHttpAlerts = (): void => {
    if (!httpAlertsActive()) {
      clearAttentionTitle()
      lastHttpPendingCount = undefined
    } else if (lastPendingAttention !== undefined) {
      handleHttpAlerts(lastPendingAttention)
    }
    void sendHeartbeat()
  }

  const stopHeartbeat = () => {
    clearTimeout(heartbeatTimer)
    heartbeat?.abort()
    heartbeat = undefined
  }

  const sendHeartbeat = async () => {
    stopHeartbeat()
    if (!shouldLocalNotify()) {
      lastPendingCount = undefined
      lastNotifiedTurnEnd = undefined
    }
    if (!shouldHeartbeat() || runtime.api.getSnapshot().phase === 'blocked') return
    const request = new AbortController()
    heartbeat = request
    const timeout = setTimeout(() => request.abort(), 15_000)
    try {
      const res = await routedFetch(MANAGE_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'pushHeartbeat', visible: !document.hidden }),
        // Keepalive is an HTTP-entry optimisation; the direct DataChannel carries the same request itself.
        ...(link?.ready && link.line === 'direct' ? {} : { keepalive: true }),
        signal: request.signal,
      })
      const data = res.ok ? await res.json() : null
      if (!request.signal.aborted) handlePendingAttention(data?.pendingAttention)
    } catch {
      /* A failed heartbeat is retried on the next tick. */
    } finally {
      clearTimeout(timeout)
      if (heartbeat === request) {
        heartbeat = undefined
        const pulse = shouldLocalNotify() || httpAlertsActive()
        if (shouldHeartbeat() && (pulse || !document.hidden)) {
          heartbeatTimer = setTimeout(sendHeartbeat, pulse ? LOCAL_NOTIFY_INTERVAL_MS : PUSH_HEARTBEAT_INTERVAL_MS)
        }
      }
    }
  }

  // Screen Wake Lock manager synced with localStorage['dsh-rc-wakelock'].
  type WakeLockSentinelLike = {
    released?: boolean
    release(): Promise<void>
    addEventListener?(t: string, cb: () => void): void
  }
  let wakeSentinel: WakeLockSentinelLike | null = null
  let wakeAcquiring = false
  type WakeLockPanelState = { active: boolean; error?: 'unsupported' | 'failed' }
  let wakeLockState: WakeLockPanelState = { active: false }
  globals.__DSH_RC_WAKELOCK_STATE__ = wakeLockState
  const publishWakeLockState = (state: WakeLockPanelState): void => {
    wakeLockState = state
    globals.__DSH_RC_WAKELOCK_STATE__ = state
    try {
      window.dispatchEvent(new CustomEvent('dsh-rc-wakelock-state', { detail: state }))
    } catch {
      /* CustomEvent may be unavailable in a minimal environment. */
    }
  }
  const failWakeLock = (error: 'unsupported' | 'failed'): void => {
    if (nativeShell && (!getNativeBridge() || wakeLockState.active)) return
    writeStorageFlag(WAKELOCK_STORAGE_KEY, false)
    publishWakeLockState({ active: false, error })
  }
  const syncWakeLock = (): void => {
    const wanted = readStorageFlag(WAKELOCK_STORAGE_KEY)
    const active = wanted && !document.hidden && runtime.api.getSnapshot().phase !== 'blocked'
    const native = getNativeBridge()
    if (!active) {
      const current = wakeSentinel
      wakeSentinel = null
      if (current && !current.released) {
        void current.release().catch(() => {})
      }
      if (native) {
        try {
          native.setKeepScreenOn(false)
        } catch {
          /* Native keep-screen-on is best-effort. */
        }
      }
      if (wakeLockState.active) publishWakeLockState({ active: false })
      return
    }
    // On HTTP the bridge is the only wake lock provider. Preserve the preference until it arrives.
    if (nativeShell && !native) return
    if (native) {
      let enabled = false
      try {
        enabled = native.setKeepScreenOn(true) === true
      } catch {
        enabled = false
      }
      if (enabled) {
        publishWakeLockState({ active: true })
        return
      }
    }
    if (wakeSentinel || wakeAcquiring) return
    const wakeLockApi = (
      navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } }
    ).wakeLock
    if (!wakeLockApi?.request) {
      failWakeLock('unsupported')
      return
    }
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
        publishWakeLockState({ active: true })
        sentinel.addEventListener?.('release', () => {
          if (wakeSentinel === sentinel) {
            wakeSentinel = null
            publishWakeLockState({ active: false })
          }
        })
      })
      .catch(() => {
        // Battery saver or permissions can reject the request: report it and drop the saved wish.
        failWakeLock('failed')
      })
      .finally(() => {
        wakeAcquiring = false
      })
  }

  const syncActivity = () => {
    void sendHeartbeat()
    syncWakeLock()
  }
  document.addEventListener('visibilitychange', syncActivity)
  window.addEventListener('dsh-rc-wakelock-change', syncActivity)
  window.addEventListener('dsh-rc-native-ready', syncWakeLock)
  window.addEventListener('dsh-rc-push-change', sendHeartbeat)
  window.addEventListener('dsh-rc-http-alerts-change', refreshHttpAlerts)
  runtime.api.subscribe(() => {
    syncWakeLock()
    if (runtime.api.getSnapshot().phase === 'blocked') stopHeartbeat()
  })

  void sendHeartbeat()
  if (readStorageFlag(WAKELOCK_STORAGE_KEY)) {
    syncWakeLock()
  }

  installDirectoryPicker({ globals, routedFetch, language, say })
  installFileLinkInterceptor({ link, language, say, usingDocument })
  installMobileGestures()
  installMobileComposer(say)
  installBootProgress({ globals, transport, connection: runtime.api, originalFetch, language, say, timing })

  if (navigator.serviceWorker?.addEventListener) {
    navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
      const type = (event.data as { type?: string } | null)?.type
      if (type === 'dsh-check-access') {
        probeAuth()
        return
      }
      if (type === 'dsh-shell-revoked') {
        location.reload()
        return
      }
      // The worker already saved the next shell. A reconnect must keep the live
      // plugin tree and DSH's current history window, even with an empty composer.
      if (type !== 'dsh-shell-updated' || runtime.api.getSnapshot().phase !== 'starting') return
      if (document.documentElement?.hasAttribute?.('data-dsh-rc-writing')) return
      try {
        for (const field of document.querySelectorAll('textarea, input')) {
          if ((field as HTMLInputElement).value) return
        }
        for (const field of document.querySelectorAll('[contenteditable="true"]')) {
          if (field.textContent?.trim()) return
        }
      } catch {
        /* An unavailable DOM must not block a silent refresh. */
      }
      location.reload()
    })
  }
}
