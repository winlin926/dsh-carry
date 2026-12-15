import * as React from 'react'
import {
  latencyTone,
  remoteAdvice,
  remoteDiagnostics,
  when,
  type ClientLocale,
  type RemoteSnapshot,
  type Status,
} from '../model.js'
import { DEVICE_NAME_MAX_LENGTH } from '../../shared/manage-contract.js'
import { handleEditKey, useInlineEdit } from './InlineEdit.js'
import { ActionFeedback, ConfirmDialog, InlineNotice, avatarTone, useText } from './Primitives.js'

const WAKELOCK_KEY = 'dsh-rc-wakelock'
const PUSH_ENABLED_KEY = 'dsh-rc-push-enabled'
const LOCAL_NOTIFY_KEY = 'dsh-rc-local-notify'
const HTTP_ALERTS_KEY = 'dsh-rc-http-alerts'
const PWA_DISMISSED_KEY = 'dsh-rc-pwa-dismissed'
const HAS_HOSTS_SESSION_KEY = 'dsh-rc-has-hosts'
const PWA_SW_PATH = '/rc/pwa-sw.js'

export interface MobileControlCenterProps {
  state: Status
  remote: RemoteSnapshot | null
  statusError?: string
  disabled: boolean
  workingAction: string
  feedback: { target: string; text: string } | null
  connectionState: string
  connectionLabel: string
  copy: (value: string, target: string) => Promise<void>
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}

/** Convert a VAPID base64url public key into a Uint8Array for `PushManager.subscribe`. */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  const output = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i)
  return output
}

/** Encode a PushSubscription key ArrayBuffer into unpadded base64url. */
export function arrayBufferToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return ''
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (window.matchMedia?.('(display-mode: standalone)')?.matches) return true
  } catch {
    /* matchMedia optional in tests */
  }
  return (globalThis.navigator as (Navigator & { standalone?: boolean }) | undefined)?.standalone === true
}

export function isIosBrowser(): boolean {
  const nav = globalThis.navigator as (Navigator & { maxTouchPoints?: number }) | undefined
  if (!nav) return false
  const ua = nav.userAgent ?? ''
  return /iPhone|iPad|iPod/i.test(ua) || (nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1)
}

export function canOpenHostsPage(state: Status, pageOrigin = globalThis.location?.origin): boolean {
  if (state.local) return false
  if (state.node.kind === 'service') return true
  const relayOrigin = state.serviceNode?.origin
  if (!relayOrigin) return false
  if (!pageOrigin) return true
  try {
    return new URL(relayOrigin).origin === new URL(pageOrigin).origin
  } catch {
    return true
  }
}

function readStorage(key: string): string | null {
  try {
    return globalThis.window?.localStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string): void {
  try {
    globalThis.window?.localStorage?.setItem(key, value)
  } catch {
    /* storage optional */
  }
}

function triggerRouteReprobe(line?: 'lan' | 'public'): void {
  const win = globalThis.window as
    | (Window & { __DSH_RC_CONNECTION__?: { reprobe?: (nextLine?: 'lan' | 'public') => void } })
    | undefined
  win?.__DSH_RC_CONNECTION__?.reprobe?.(line)
  try {
    win?.dispatchEvent?.(new CustomEvent('dsh-rc-reprobe', { detail: { line } }))
  } catch {
    /* CustomEvent optional in minimal test harnesses */
  }
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export function MobileControlCenter({
  state,
  remote,
  statusError = '',
  disabled,
  workingAction,
  feedback,
  connectionState,
  connectionLabel,
  copy,
  act,
  locale,
}: MobileControlCenterProps): React.ReactElement {
  const text = useText(locale)

  const selfDevice =
    (state.currentDeviceId ? state.devices.find((entry) => entry.id === state.currentDeviceId) : undefined) ??
    (state.devices.length === 1 ? state.devices[0] : undefined)

  const [pushBusy, setPushBusy] = React.useState(false)
  const [pushError, setPushError] = React.useState('')
  const [pushGuide, setPushGuide] = React.useState<'ask' | 'blocked' | null>(null)
  const [reprobeNote, setReprobeNote] = React.useState('')
  const reprobeTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [wakeLockOn, setWakeLockOn] = React.useState(() => readStorage(WAKELOCK_KEY) === '1')
  const [localNotifyOn, setLocalNotifyOn] = React.useState(() => readStorage(LOCAL_NOTIFY_KEY) === '1')
  const [httpAlertsOn, setHttpAlertsOn] = React.useState(() => readStorage(HTTP_ALERTS_KEY) === '1')
  const [pwaDismissed, setPwaDismissed] = React.useState(() => readStorage(PWA_DISMISSED_KEY) === '1')
  const [installPrompt, setInstallPrompt] = React.useState<BeforeInstallPromptEvent | null>(
    () =>
      (globalThis.window as (Window & { __DSH_RC_INSTALL_PROMPT__?: BeforeInstallPromptEvent }) | undefined)
        ?.__DSH_RC_INSTALL_PROMPT__ ?? null,
  )

  const nameEditor = useInlineEdit()
  const [draftName, setDraftName] = React.useState('')
  const [unpairOpen, setUnpairOpen] = React.useState(false)

  const secureContext = typeof globalThis.window === 'undefined' ? true : globalThis.window.isSecureContext !== false
  const standalone = isStandalonePwa()
  const iosRegularTab = isIosBrowser() && !standalone
  const wakeLockSupported =
    typeof globalThis.navigator !== 'undefined' &&
    typeof (globalThis.navigator as Navigator & { wakeLock?: { request?: unknown } }).wakeLock?.request === 'function'
  const webPushApiAvailable =
    secureContext &&
    typeof globalThis.navigator !== 'undefined' &&
    'serviceWorker' in globalThis.navigator &&
    typeof globalThis.window !== 'undefined' &&
    'PushManager' in globalThis.window &&
    typeof globalThis.Notification !== 'undefined'

  const pushEnabled = Boolean(state.push?.subscription?.enabled)
  const effectivePushOn = pushEnabled || localNotifyOn
  const approvalsEnabled = state.push?.subscription?.approvals ?? true
  const taskCompleteEnabled = state.push?.subscription?.taskComplete ?? true
  const hostsAvailable = canOpenHostsPage(state)
  const isHostOnline = Boolean(state.enabled && !statusError && (remote === null || remote.phase === 'connected'))
  const keepAwakeOn = Boolean(state.keepAwake)
  const keepAwakeUnsupported = state.keepAwakeState?.supported === false
  const keepAwakeDisabled = disabled || !isHostOnline || keepAwakeUnsupported

  // Remember relay /hosts capability for the boot disconnected modal if authorization is later revoked.
  React.useEffect(() => {
    if (!hostsAvailable) return
    try {
      globalThis.window?.sessionStorage?.setItem(HAS_HOSTS_SESSION_KEY, '1')
    } catch {
      /* sessionStorage optional */
    }
  }, [hostsAvailable])

  // Sync push-enabled flag so boot/entry.ts knows whether to run lightweight foreground heartbeats.
  React.useEffect(() => {
    writeStorage(PUSH_ENABLED_KEY, pushEnabled ? '1' : '0')
    try {
      globalThis.window?.dispatchEvent?.(new Event('dsh-rc-push-change'))
    } catch {
      /* optional */
    }
  }, [pushEnabled])

  // Listen for late beforeinstallprompt events captured by boot/entry.ts.
  React.useEffect(() => {
    if (typeof globalThis.window?.addEventListener !== 'function') return
    const syncPrompt = () => {
      const captured = (globalThis.window as Window & { __DSH_RC_INSTALL_PROMPT__?: BeforeInstallPromptEvent })
        .__DSH_RC_INSTALL_PROMPT__
      setInstallPrompt(captured ?? null)
    }
    globalThis.window.addEventListener('dsh-rc-install-prompt-ready', syncPrompt)
    return () => globalThis.window.removeEventListener('dsh-rc-install-prompt-ready', syncPrompt)
  }, [])

  React.useEffect(() => () => clearTimeout(reprobeTimer.current), [])

  const hostName = state.hostAlias?.trim() || state.node.name
  const currentLine: 'lan' | 'public' = state.line === 'public' ? 'public' : 'lan'
  const activeRoute = remote?.route ?? selfDevice?.route ?? state.entry
  const activeLatencyMs =
    activeRoute === 'direct' || activeRoute === 'lan'
      ? (remote?.directLatencyMs ?? selfDevice?.latencyMs)
      : activeRoute === 'public'
        ? (remote?.upstreamLatencyMs ?? selfDevice?.latencyMs)
        : selfDevice?.latencyMs

  const routeBadgeLabel =
    activeRoute === 'direct'
      ? text('局域网高速直连', 'Direct LAN')
      : activeRoute === 'lan'
        ? text('局域网直连', 'Local network')
        : activeRoute === 'public'
          ? text('公网加密连接', 'Encrypted public')
          : text('已连接', 'Connected')

  const showTopDiagnostics = remote !== null && (remote.phase === 'reconnecting' || remote.phase === 'blocked')
  const advise =
    remote?.reason && Object.hasOwn(remoteAdvice, remote.reason)
      ? remoteAdvice[remote.reason]
      : remoteAdvice['host-unavailable']

  const handleSelectLine = async (line: 'lan' | 'public') => {
    if (disabled || line === currentLine) return
    const ok = await act('preferences', { line })
    if (ok) {
      triggerRouteReprobe(line)
    }
  }

  const handleReprobe = () => {
    triggerRouteReprobe()
    setReprobeNote(text('已开始重新检测线路', 'Re-checking routes…'))
    clearTimeout(reprobeTimer.current)
    reprobeTimer.current = setTimeout(() => setReprobeNote(''), 2200)
  }

  const subscribePush = async () => {
    if (pushBusy || disabled) return
    setPushError('')
    const vapidKey = state.push?.vapidPublicKey
    if (!webPushApiAvailable) {
      setPushGuide(null)
      setPushError(
        text('当前浏览器环境不支持 Web Push 通知。', 'Web Push notifications are not supported in this browser.'),
      )
      return
    }
    if (!vapidKey) {
      setPushGuide(null)
      setPushError(
        text('电脑端尚未提供推送公钥，请稍后重试或升级插件。', 'Push public key unavailable from the computer.'),
      )
      return
    }
    setPushBusy(true)
    try {
      // Request permission BEFORE awaiting serviceWorker registration so mobile browsers preserve the user gesture.
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
      if (permission !== 'granted') {
        setPushGuide('blocked')
        return
      }
      setPushGuide(null)

      await navigator.serviceWorker.register(PWA_SW_PATH, { scope: '/' })
      const reg = await navigator.serviceWorker.ready
      let sub: PushSubscription | null = null
      try {
        sub = await reg.pushManager.getSubscription()
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidKey),
          })
        }
      } catch (subErr) {
        const rawMsg = subErr instanceof Error ? subErr.message : ''
        const fcmUnavailable =
          /push service|Registration failed|AbortError/i.test(rawMsg) ||
          (subErr instanceof Error && subErr.name === 'AbortError')
        if (!fcmUnavailable) throw subErr
        // Android in Mainland China often cannot reach Google FCM for PushManager.subscribe();
        // fall back seamlessly to direct ServiceWorker local notifications without requiring Google Play/FCM.
        setLocalNotifyOn(true)
        writeStorage(LOCAL_NOTIFY_KEY, '1')
        globalThis.window?.dispatchEvent?.(new Event('dsh-rc-push-change'))
        void reg
          .showNotification?.(text('DSH 手机通知已开启', 'DSH notifications enabled'), {
            body: text(
              '保持浏览器在后台运行，有审批或任务完成时会发送系统提醒',
              'Keep the browser running in background to receive approval and task alerts',
            ),
            tag: 'dsh-notify-ready',
            icon: '/rc/icon-512.png',
          })
          ?.catch(() => {})
        return
      }
      const p256dh = arrayBufferToBase64Url(sub.getKey('p256dh'))
      const auth = arrayBufferToBase64Url(sub.getKey('auth'))
      if (!sub.endpoint || !p256dh || !auth) {
        setPushError(text('浏览器未返回完整的推送凭证，请重试。', 'Incomplete push subscription keys from browser.'))
        return
      }
      const ok = await act('pushSubscribe', {
        subscription: {
          endpoint: sub.endpoint,
          keys: { p256dh, auth },
          approvals: true,
          taskComplete: true,
        },
      })
      if (ok) {
        setLocalNotifyOn(false)
        writeStorage(LOCAL_NOTIFY_KEY, '0')
        writeStorage(PUSH_ENABLED_KEY, '1')
        globalThis.window?.dispatchEvent?.(new Event('dsh-rc-push-change'))
      }
    } catch (failure) {
      setPushGuide(null)
      setPushError(
        failure instanceof Error
          ? failure.message
          : text('开启推送通知失败，请重试。', 'Failed to enable push notifications.'),
      )
    } finally {
      setPushBusy(false)
    }
  }

  const handleTogglePush = async (next: boolean) => {
    if (pushBusy || disabled) return
    setPushError('')
    if (!next) {
      setPushGuide(null)
      if (!pushEnabled) {
        setLocalNotifyOn(false)
        writeStorage(LOCAL_NOTIFY_KEY, '0')
        globalThis.window?.dispatchEvent?.(new Event('dsh-rc-push-change'))
        return
      }
      setPushBusy(true)
      try {
        const ok = await act('pushUnsubscribe')
        if (!ok) {
          setPushError(text('关闭推送通知失败，请重试。', 'Failed to disable push notifications. Please try again.'))
          return
        }
        setLocalNotifyOn(false)
        writeStorage(LOCAL_NOTIFY_KEY, '0')
        writeStorage(PUSH_ENABLED_KEY, '0')
        globalThis.window?.dispatchEvent?.(new Event('dsh-rc-push-change'))
        try {
          const reg = await navigator.serviceWorker?.ready
          const existing = await reg?.pushManager?.getSubscription()
          await existing?.unsubscribe()
        } catch {
          /* local unsubscribe is best-effort once the Host revoked the subscription */
        }
      } catch (failure) {
        setPushError(
          failure instanceof Error
            ? failure.message
            : text('关闭推送通知失败，请重试。', 'Failed to disable push notifications.'),
        )
      } finally {
        setPushBusy(false)
      }
      return
    }

    if (!webPushApiAvailable) {
      setPushError(
        text('当前浏览器环境不支持 Web Push 通知。', 'Web Push notifications are not supported in this browser.'),
      )
      return
    }
    const perm = Notification.permission
    if (perm === 'granted') {
      await subscribePush()
    } else if (perm === 'denied') {
      setPushGuide('blocked')
    } else {
      setPushGuide('ask')
    }
  }

  const handleTogglePushPref = (field: 'approvals' | 'taskComplete', next: boolean) => {
    if (disabled || pushBusy) return
    void act('pushPreferences', {
      approvals: field === 'approvals' ? next : approvalsEnabled,
      taskComplete: field === 'taskComplete' ? next : taskCompleteEnabled,
    })
  }

  const handleToggleWakeLock = (next: boolean) => {
    setWakeLockOn(next)
    writeStorage(WAKELOCK_KEY, next ? '1' : '0')
    try {
      globalThis.window?.dispatchEvent?.(new Event('dsh-rc-wakelock-change'))
    } catch {
      /* optional */
    }
  }

  const handleToggleHttpAlerts = (next: boolean) => {
    setHttpAlertsOn(next)
    writeStorage(HTTP_ALERTS_KEY, next ? '1' : '0')
    try {
      globalThis.window?.dispatchEvent?.(new Event('dsh-rc-http-alerts-change'))
    } catch {
      /* optional */
    }
  }

  const handleInstallPwa = async () => {
    if (!installPrompt) return
    try {
      await installPrompt.prompt()
      const choice = await installPrompt.userChoice
      if (choice?.outcome === 'accepted') {
        setPwaDismissed(true)
        writeStorage(PWA_DISMISSED_KEY, '1')
      }
    } catch {
      /* user dismissed */
    }
  }

  const handleDismissPwa = () => {
    setPwaDismissed(true)
    writeStorage(PWA_DISMISSED_KEY, '1')
  }

  const handleSaveName = async () => {
    const trimmed = draftName.trim()
    if (disabled || !trimmed) return
    if (trimmed === selfDevice?.name || (await act('renameSelf', { name: trimmed }))) nameEditor.finish()
    else nameEditor.input.current?.focus()
  }

  const handleConfirmUnpair = async () => {
    const ok = await act('unpairSelf')
    if (ok) setUnpairOpen(false)
  }

  const deviceTitle = selfDevice?.name || text('当前手机', 'This phone')
  const deviceInitial = [...deviceTitle][0]?.toUpperCase() || 'M'

  return (
    <div className="dsrc-mobile-center" data-section="mobile-control-center">
      {showTopDiagnostics && remote ? (
        <section
          className="dsrc-mobile-diag-alert"
          data-section="mobile-diagnostics-alert"
          aria-label={text('连接诊断', 'Connection diagnostics')}
        >
          <p role="status">{text(advise.zh, advise.en)}</p>
          <div className="dsrc-action-with-feedback">
            <button
              type="button"
              className="dsrc-button dsrc-mobile-touch"
              onClick={() => {
                void copy(remoteDiagnostics(remote), 'diagnostics')
              }}
            >
              {text('复制诊断摘要', 'Copy diagnostics')}
            </button>
            <ActionFeedback feedback={feedback} target="diagnostics" />
          </div>
        </section>
      ) : null}

      {/* Card 1: Connection & Smart Route */}
      <section className="dsrc-surface dsrc-mobile-card" data-section="mobile-connection">
        <div className="dsrc-mobile-card-head">
          <div className="dsrc-card-head">
            <h3>{text('连接状态与智能线路', 'Connection & Route')}</h3>
          </div>
          {hostsAvailable ? (
            <a href="/hosts" className="dsrc-mobile-hosts-link" data-action="switch-host">
              {text('切换电脑 →', 'Switch computer →')}
            </a>
          ) : null}
        </div>

        <div className="dsrc-mobile-host-hero">
          <div className="dsrc-mobile-host-meta">
            <strong className="dsrc-mobile-host-name">{hostName}</strong>
            <span className="dsrc-badge" data-state={connectionState} role="status">
              <span className="dsrc-dot" />
              {connectionLabel}
            </span>
          </div>
          <div className="dsrc-mobile-route-pills">
            <span className="dsrc-latency-pill" data-tone={latencyTone(activeLatencyMs)} data-route={activeRoute ?? ''}>
              <span>{routeBadgeLabel}</span>
              {activeLatencyMs !== undefined ? (
                <span className="dsrc-latency-ms">{` · ${activeLatencyMs} ms`}</span>
              ) : null}
            </span>
          </div>
        </div>

        <div className="dsrc-mobile-section-block">
          <span className="dsrc-field-label">{text('线路偏好', 'Route preference')}</span>
          <fieldset className="dsrc-mobile-segmented" aria-label={text('线路偏好选择', 'Route preference')}>
            <button
              type="button"
              className="dsrc-mobile-seg-btn"
              data-line="lan"
              aria-pressed={currentLine === 'lan'}
              disabled={disabled}
              onClick={() => void handleSelectLine('lan')}
            >
              {text('局域网优先', 'Prefer LAN')}
            </button>
            <button
              type="button"
              className="dsrc-mobile-seg-btn"
              data-line="public"
              aria-pressed={currentLine === 'public'}
              disabled={disabled}
              onClick={() => void handleSelectLine('public')}
            >
              {text('公网优先', 'Prefer Public')}
            </button>
          </fieldset>
          <div className="dsrc-mobile-reprobe-row">
            <button
              type="button"
              className="dsrc-button dsrc-mobile-touch"
              data-action="reprobe-route"
              onClick={handleReprobe}
            >
              {text('重新检测线路', 'Re-check route')}
            </button>
            {reprobeNote ? (
              <span className="dsrc-action-feedback" role="status">
                {reprobeNote}
              </span>
            ) : null}
          </div>
        </div>
      </section>

      {/* Card 2: Notifications & Mobile Experience */}
      <section className="dsrc-surface dsrc-mobile-card" data-section="mobile-experience">
        <div className="dsrc-mobile-card-head">
          <div className="dsrc-card-head">
            <h3>{text('消息推送与手机体验', 'Notifications & Experience')}</h3>
          </div>
        </div>

        {pushError ? <InlineNotice tone="danger">{pushError}</InlineNotice> : null}

        {!secureContext ? (
          <div className="dsrc-mobile-group" data-banner="http-push-fallback">
            <label className="dsrc-mobile-toggle-row">
              <div className="dsrc-mobile-toggle-copy">
                <strong>{text('后台标签页提示音与标题提醒', 'Tab badge & subtle sound alerts')}</strong>
                <span>
                  {text(
                    '有待审批或 AI 提问时闪烁标题并轻响提示音',
                    'Updates the tab badge and plays a gentle chime when attention is needed',
                  )}
                </span>
              </div>
              <span className="dsrc-switch-label">
                <input
                  type="checkbox"
                  checked={httpAlertsOn}
                  onChange={(event) => handleToggleHttpAlerts(event.currentTarget.checked)}
                />
                <span className="dsrc-switch" aria-hidden="true" />
              </span>
            </label>
            <p className="dsrc-mobile-guide-pill" data-banner="http-push-note">
              {text(
                '如需手机锁屏接收推送，可在电脑端开启一键外网（HTTPS）后连接',
                'For lock-screen notifications, enable One-Click Public (HTTPS) on your computer',
              )}
            </p>
          </div>
        ) : iosRegularTab ? (
          <div className="dsrc-mobile-group">
            <p className="dsrc-mobile-guide-pill" data-banner="ios-push-guide">
              {text(
                'iOS 开启锁屏推送：点浏览器底部分享图标 → 添加到主屏幕',
                'Enable iOS lock-screen push: tap Share → Add to Home Screen',
              )}
            </p>
          </div>
        ) : (
          <div className="dsrc-mobile-group">
            <label className="dsrc-mobile-toggle-row">
              <div className="dsrc-mobile-toggle-copy">
                <strong>{text('手机消息通知', 'Away push notifications')}</strong>
                <span>
                  {text('离开页面或锁屏时接收关键审批与任务提醒', 'Get lock-screen alerts when away from the session')}
                </span>
              </div>
              <span className="dsrc-switch-label">
                <input
                  type="checkbox"
                  data-action="toggle-push"
                  checked={effectivePushOn}
                  disabled={disabled || pushBusy || (!effectivePushOn && !webPushApiAvailable)}
                  onChange={(event) => void handleTogglePush(event.currentTarget.checked)}
                />
                <span className="dsrc-switch" aria-hidden="true" />
              </span>
            </label>

            {localNotifyOn && !pushEnabled ? (
              <p className="dsrc-mobile-guide-pill" data-banner="local-notify-mode">
                {text(
                  '已启用浏览器直连通知（当前手机缺少谷歌推送服务，仅浏览器在前台打开时生效；如需后台锁屏推送，需带谷歌服务的安卓或 iOS 主屏幕 PWA）',
                  'Using direct browser alerts (Google push service unavailable; active only while browser stays open in foreground)',
                )}
              </p>
            ) : null}

            {pushEnabled ? (
              <div className="dsrc-mobile-subtoggles">
                <label className="dsrc-mobile-toggle-row">
                  <div className="dsrc-mobile-toggle-copy">
                    <strong>{text('待审批与 AI 提问提醒', 'Approvals & AI questions')}</strong>
                    <span>{text('电脑端处理后自动撤回手机通知', 'Auto-dismissed when handled on desktop')}</span>
                  </div>
                  <span className="dsrc-switch-label">
                    <input
                      type="checkbox"
                      data-action="toggle-push-approvals"
                      checked={approvalsEnabled}
                      disabled={disabled || pushBusy}
                      onChange={(event) => handleTogglePushPref('approvals', event.currentTarget.checked)}
                    />
                    <span className="dsrc-switch" aria-hidden="true" />
                  </span>
                </label>
                <label className="dsrc-mobile-toggle-row">
                  <div className="dsrc-mobile-toggle-copy">
                    <strong>{text('长任务完成与报错提醒', 'Long tasks & errors')}</strong>
                    <span>
                      {text('任务 ≥15 秒或手机切后台时提醒', 'Notifies for ≥15s tasks or while in background')}
                    </span>
                  </div>
                  <span className="dsrc-switch-label">
                    <input
                      type="checkbox"
                      data-action="toggle-push-tasks"
                      checked={taskCompleteEnabled}
                      disabled={disabled || pushBusy}
                      onChange={(event) => handleTogglePushPref('taskComplete', event.currentTarget.checked)}
                    />
                    <span className="dsrc-switch" aria-hidden="true" />
                  </span>
                </label>
              </div>
            ) : null}
          </div>
        )}

        <div className="dsrc-mobile-divider" />

        <div className="dsrc-mobile-group">
          <label className="dsrc-mobile-toggle-row">
            <div className="dsrc-mobile-toggle-copy">
              <strong>{text('任务运行防息屏', 'Keep screen awake')}</strong>
              <span>
                {wakeLockSupported
                  ? text('查看长任务进度时保持手机屏幕常亮', 'Prevents screen sleep while watching long tasks')
                  : text('当前浏览器不支持屏幕常亮', 'Screen Wake Lock is not supported in this browser')}
              </span>
            </div>
            <span className="dsrc-switch-label">
              <input
                type="checkbox"
                data-action="toggle-wakelock"
                checked={wakeLockOn}
                disabled={!wakeLockSupported}
                onChange={(event) => handleToggleWakeLock(event.currentTarget.checked)}
              />
              <span className="dsrc-switch" aria-hidden="true" />
            </span>
          </label>
          <label className={keepAwakeDisabled ? 'dsrc-mobile-toggle-row is-disabled' : 'dsrc-mobile-toggle-row'}>
            <div className="dsrc-mobile-toggle-copy">
              <strong>{text('电脑防休眠', 'Keep computer awake')}</strong>
              <span>
                {keepAwakeUnsupported
                  ? state.keepAwakeState?.error ||
                    text('当前电脑环境不支持防休眠', 'Keep awake is not supported on this computer')
                  : !isHostOnline
                    ? text(
                        '当前连接离线，在线后可切换 · 仅防止电脑继续休眠，无法远程唤醒已休眠设备',
                        'Offline · Prevents the computer from sleeping; cannot wake a sleeping computer',
                      )
                    : state.keepAwakeState?.error
                      ? state.keepAwakeState.error
                      : text(
                          '仅防止电脑继续休眠，无法远程唤醒已休眠设备',
                          'Prevents the computer from sleeping; cannot wake a sleeping computer',
                        )}
              </span>
            </div>
            <span className="dsrc-switch-label">
              <input
                type="checkbox"
                role="switch"
                data-action="toggle-keep-awake"
                aria-checked={keepAwakeOn}
                checked={keepAwakeOn}
                disabled={keepAwakeDisabled}
                onChange={(event) => {
                  void act('keepAwake', { enabled: event.currentTarget.checked })
                }}
              />
              <span className="dsrc-switch" aria-hidden="true" />
            </span>
          </label>
        </div>

        {!standalone && !pwaDismissed ? (
          <div className="dsrc-mobile-pwa-banner" data-banner="pwa-install">
            <div className="dsrc-mobile-pwa-copy">
              <strong>{text('添加到主屏幕', 'Add to Home Screen')}</strong>
              <span>
                {installPrompt
                  ? text('像原生 App 一样全屏运行并支持离席推送', 'Run full-screen like a native app with push alerts')
                  : text(
                      '点浏览器分享或菜单图标 → 添加到主屏幕，获得全屏体验',
                      'Tap browser Share or Menu → Add to Home Screen for a full-screen app experience',
                    )}
              </span>
            </div>
            <div className="dsrc-mobile-pwa-actions">
              {installPrompt ? (
                <button
                  type="button"
                  className="dsrc-button dsrc-primary dsrc-mobile-touch"
                  onClick={() => void handleInstallPwa()}
                >
                  {text('安装', 'Install')}
                </button>
              ) : null}
              <button
                type="button"
                className="dsrc-mobile-dismiss-btn"
                aria-label={text('关闭添加到主屏幕提示', 'Dismiss Add to Home Screen prompt')}
                onClick={handleDismissPwa}
              >
                ×
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {/* Card 3: This Device (Strict Self-Only Boundary) */}
      <section className="dsrc-surface dsrc-mobile-card" data-section="mobile-device">
        <div className="dsrc-mobile-card-head">
          <div className="dsrc-card-head">
            <h3>{text('当前手机管理', 'This Device')}</h3>
          </div>
        </div>

        <div className="dsrc-mobile-self-row">
          <span className="dsrc-avatar-mini" data-tone={avatarTone(selfDevice?.id || deviceTitle)} aria-hidden="true">
            {deviceInitial}
          </span>
          <div className="dsrc-mobile-self-info">
            <div className="dsrc-mobile-self-name-line">
              <strong>{deviceTitle}</strong>
              <span className="dsrc-tag dsrc-tag-teal" data-badge="this-device">
                {text('本设备', 'This device')}
              </span>
            </div>
            {selfDevice ? (
              <span className="dsrc-muted">
                {text('首次配对：', 'Paired: ')}
                {when(selfDevice.createdAt, locale)}
              </span>
            ) : null}
          </div>
        </div>

        {nameEditor.editing ? (
          <fieldset
            className="dsrc-mobile-rename-form"
            aria-label={text('修改本手机名称', 'Rename this phone')}
            onKeyDown={(event) => handleEditKey(event, disabled, handleSaveName, nameEditor.finish)}
          >
            <input
              type="text"
              className="dsrc-rename dsrc-mobile-rename-input"
              value={draftName}
              ref={nameEditor.input}
              readOnly={disabled}
              maxLength={DEVICE_NAME_MAX_LENGTH}
              aria-label={text('本手机名称', 'Phone name')}
              placeholder={text('输入新的设备名称', 'Enter a new device name')}
              onChange={(event) => setDraftName(event.currentTarget.value)}
            />
            <div className="dsrc-mobile-rename-actions">
              <button
                type="button"
                className="dsrc-button dsrc-primary dsrc-mobile-touch"
                disabled={disabled || !draftName.trim()}
                onClick={() => void handleSaveName()}
              >
                {text('保存', 'Save')}
              </button>
              <button
                type="button"
                className="dsrc-button dsrc-mobile-touch"
                disabled={disabled}
                onClick={nameEditor.finish}
              >
                {text('取消', 'Cancel')}
              </button>
            </div>
          </fieldset>
        ) : (
          <div className="dsrc-mobile-device-actions">
            <button
              type="button"
              className="dsrc-button dsrc-mobile-touch"
              data-action="rename-self"
              ref={nameEditor.trigger}
              disabled={disabled}
              onClick={() => {
                setDraftName(selfDevice?.name ?? '')
                nameEditor.begin()
              }}
            >
              {text('修改本手机名称', 'Rename this phone')}
            </button>
          </div>
        )}

        <div className="dsrc-mobile-divider" />

        <button
          type="button"
          className="dsrc-button dsrc-mobile-unpair-btn dsrc-mobile-touch"
          data-action="unpair-self"
          disabled={disabled}
          onClick={() => setUnpairOpen(true)}
        >
          {text('断开并解除本手机配对', 'Disconnect & unpair this phone')}
        </button>

        <ConfirmDialog
          open={pushGuide !== null}
          title={
            pushGuide === 'blocked'
              ? text('需要允许通知权限', 'Allow notification permission')
              : text('开启手机消息通知', 'Enable push notifications')
          }
          description={
            pushGuide === 'blocked'
              ? isIosBrowser()
                ? text(
                    '1. 打开手机「设置」→「通知」→ 找到本应用\n2. 打开「允许通知」开关\n3. 回到此页面，点下方「我已开启，重试」',
                    '1. Open Settings → Notifications → this app\n2. Turn on Allow Notifications\n3. Return here and tap Retry',
                  )
                : text(
                    '浏览器当前已拦截通知弹窗，按下面 2 步即可放行：\n1. 点地址栏左侧的「🔒 锁图标」（或底部菜单 ≡ → 设置 → 网站权限）\n2. 找到「通知」→ 改为「允许」\n3. 完成后点下方「我已允许，重试」',
                    'Your browser blocked the prompt. To enable it:\n1. Tap the 🔒 lock icon beside the address bar (or Menu → Site settings)\n2. Set Notifications to Allow\n3. Tap Retry below',
                  )
              : text(
                  '点击下方「去允许」后，浏览器会弹出授权提示，点「允许」即可在离开页面或锁屏时收到审批与任务提醒。',
                  'Tap Allow below, then choose Allow in the browser prompt to receive lock-screen alerts.',
                )
          }
          confirmLabel={
            pushBusy
              ? text('正在开启…', 'Enabling…')
              : pushGuide === 'blocked'
                ? text('我已允许，重试', 'Retry')
                : text('去允许', 'Allow')
          }
          cancelLabel={pushGuide === 'blocked' ? text('知道了', 'Close') : text('暂不开启', 'Not now')}
          busy={pushBusy}
          onConfirm={() => void subscribePush()}
          onCancel={() => setPushGuide(null)}
        />

        <ConfirmDialog
          open={unpairOpen}
          title={text('解除本手机配对？', 'Unpair this phone?')}
          description={text(
            '仅会断开并撤销这台手机的授权，电脑端远程服务和其他已配对设备不受影响。下次连接需重新扫码。',
            'Only this phone will be disconnected and unpaired. Remote Control on the computer and other paired devices stay untouched.',
          )}
          confirmLabel={workingAction === 'unpairSelf' ? text('正在解除…', 'Unpairing…') : text('确认解除', 'Unpair')}
          cancelLabel={text('取消', 'Cancel')}
          danger
          busy={workingAction === 'unpairSelf'}
          onConfirm={() => void handleConfirmUnpair()}
          onCancel={() => setUnpairOpen(false)}
        />
      </section>

      {remote && !showTopDiagnostics ? (
        <footer className="dsrc-mobile-diag-footer" data-section="mobile-diagnostics-quiet">
          <button
            type="button"
            className="dsrc-mobile-quiet-link"
            onClick={() => {
              void copy(remoteDiagnostics(remote), 'diagnostics')
            }}
          >
            {text('复制诊断摘要', 'Copy diagnostics')}
          </button>
          <ActionFeedback feedback={feedback} target="diagnostics" />
        </footer>
      ) : null}
    </div>
  )
}
