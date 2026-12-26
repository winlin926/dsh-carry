import * as React from 'react'
import {
  latencyTone,
  localizedMessage,
  remoteAdvice,
  remoteDiagnostics,
  when,
  type ClientLocale,
  type RemoteSnapshot,
  type Status,
} from '../model.js'
import { DEVICE_NAME_MAX_LENGTH } from '../../shared/manage-contract.js'
import { getNativeBridge, getNativeRoutePreference } from '../../shared/native-bridge.js'
import { DSH_CARRY_LOGO_DATA_URL } from './dsh-carry-logo.js'
import { handleEditKey, useInlineEdit } from './InlineEdit.js'
import {
  HAS_HOSTS_SESSION_KEY,
  HTTP_ALERTS_KEY,
  WAKELOCK_KEY,
  canClearAssetCache,
  canOpenHostsPage,
  clearMobileAssetCaches,
  isIosBrowser,
  isOlderAppVersion,
  isStandalonePwa,
  readStorage,
  readWakeLockBootState,
  triggerRouteReprobe,
  writeStorage,
} from './mobile-control-helpers.js'
import {
  ActionFeedback,
  ConfirmDialog,
  CopyIcon,
  DeviceIcon,
  InlineNotice,
  PencilIcon,
  RefreshIcon,
  avatarTone,
  useText,
} from './Primitives.js'
import { useMobileAndroidApp } from './useMobileAndroidApp.js'
import { useMobilePush } from './useMobilePush.js'

export {
  arrayBufferToBase64Url,
  canClearAssetCache,
  canOpenHostsPage,
  clearMobileAssetCaches,
  isAndroidBrowser,
  isIosBrowser,
  isStandalonePwa,
  isWeChatBrowser,
  parseNativeBackgroundNotifyState,
  resolveSameOriginAndroidDownload,
  subscribeBackgroundNotifyRefresh,
  triggerAndroidApkDownload,
  urlBase64ToUint8Array,
  waitForPushRegistration,
  type NativeBackgroundNotifyState,
} from './mobile-control-helpers.js'

export interface MobileControlCenterProps {
  state: Status
  remote: RemoteSnapshot | null
  statusError?: string
  /** Latest panel action error, shown inside the unpair dialog while it is open. */
  error?: string
  onClearError?: () => void
  disabled: boolean
  workingAction: string
  feedback: { target: string; text: string } | null
  connectionState: string
  connectionLabel: string
  copy: (value: string, target: string) => Promise<void>
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}

export function MobileControlCenter({
  state,
  remote,
  statusError = '',
  error = '',
  onClearError,
  disabled,
  workingAction,
  feedback,
  copy,
  act,
  locale,
}: MobileControlCenterProps): React.ReactElement {
  const text = useText(locale)

  const selfDevice =
    (state.currentDeviceId ? state.devices.find((entry) => entry.id === state.currentDeviceId) : undefined) ??
    (state.devices.length === 1 ? state.devices[0] : undefined)

  const [checkingRoute, setCheckingRoute] = React.useState(false)
  const [reprobeNote, setReprobeNote] = React.useState('')
  const reprobeTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [wakeLockOn, setWakeLockOn] = React.useState(() =>
    readWakeLockBootState()?.error ? false : readStorage(WAKELOCK_KEY) === '1',
  )
  const [wakeLockError, setWakeLockError] = React.useState<'unsupported' | 'failed' | null>(
    () => readWakeLockBootState()?.error ?? null,
  )
  const [httpAlertsOn, setHttpAlertsOn] = React.useState(() => readStorage(HTTP_ALERTS_KEY) === '1')

  const nameEditor = useInlineEdit()
  const [draftName, setDraftName] = React.useState('')
  const [unpairOpen, setUnpairOpen] = React.useState(false)
  const [dismissedError, setDismissedError] = React.useState('')
  const [clearCacheOpen, setClearCacheOpen] = React.useState(false)
  const [clearingCache, setClearingCache] = React.useState(false)
  const [clearCacheError, setClearCacheError] = React.useState('')

  const secureContext = typeof globalThis.window === 'undefined' ? true : globalThis.window.isSecureContext !== false
  const standalone = isStandalonePwa()
  const iosRegularTab = isIosBrowser() && !standalone
  const [, setBridgeRevision] = React.useState(0)
  React.useEffect(() => {
    const onReady = () => setBridgeRevision((previous) => previous + 1)
    globalThis.window?.addEventListener?.('dsh-rc-native-ready', onReady)
    globalThis.window?.addEventListener?.('dsh-rc-route-preference', onReady)
    if (getNativeBridge()) onReady()
    return () => {
      globalThis.window?.removeEventListener?.('dsh-rc-native-ready', onReady)
      globalThis.window?.removeEventListener?.('dsh-rc-route-preference', onReady)
    }
  }, [])
  const nativeBridge = getNativeBridge()

  const {
    backgroundNotify,
    backgroundNotifyBusy,
    handleToggleBackgroundNotify,
    androidAppInfo,
    androidAppUpdateAvailable,
    installedAppVersion,
    androidAppBusy,
    androidAppNotice,
    androidAppFallback,
    handleDismissAndroidApp,
    handleGithubAndroidDownload,
    handleDownloadAndroidApp,
  } = useMobileAndroidApp({ nativeBridge, entry: state.entry, locale, text })
  // Android < 1.3.4 native Settings only clears Gecko disk cache, not SW CacheStorage; keep web fallback available.
  const nativeMissingSwCacheClear =
    nativeBridge !== null && installedAppVersion.length > 0 && isOlderAppVersion(installedAppVersion, '1.3.4')
  const showClearAssetCache = (!nativeBridge || nativeMissingSwCacheClear) && canClearAssetCache()

  const {
    pushBusy,
    pushError,
    pushGuide,
    setPushGuide,
    localNotifyOn,
    webPushApiAvailable,
    pushEnabled,
    effectivePushOn,
    approvalsEnabled,
    taskCompleteEnabled,
    subscribePush,
    handleTogglePush,
    handleTogglePushPref,
  } = useMobilePush({ push: state.push, disabled, secureContext, act, text })

  const wakeLockSupported =
    nativeBridge !== null ||
    (typeof globalThis.navigator !== 'undefined' &&
      typeof (globalThis.navigator as Navigator & { wakeLock?: { request?: unknown } }).wakeLock?.request ===
        'function')

  const hostsAvailable = canOpenHostsPage(state)
  const nativeOpenAppSettings = nativeBridge?.openAppSettings
  const nativePreference = getNativeRoutePreference()
  const canOpenAppSettings = typeof nativeOpenAppSettings === 'function'
  const nativeOpenHostList = nativeBridge?.openHostList
  const canOpenHostList = typeof nativeOpenHostList === 'function'
  const isHostOnline = Boolean(state.enabled && !statusError && (remote === null || remote.phase === 'connected'))
  const keepAwakeOn = Boolean(state.keepAwake)
  const keepAwakeUnsupported = state.keepAwakeState?.supported === false
  const keepAwakeError = localizedMessage(state.keepAwakeState?.errorLocalized, state.keepAwakeState?.error, locale)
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

  // The boot runtime owns the real Wake Lock request; mirror its actual state and rollback failures.
  React.useEffect(() => {
    const win = globalThis.window as
      | (Window & { __DSH_RC_WAKELOCK_STATE__?: { active?: boolean; error?: 'unsupported' | 'failed' } })
      | undefined
    if (typeof win?.addEventListener !== 'function') return
    const onState = (event: Event) => {
      const detail =
        (event as CustomEvent<{ active?: boolean; error?: 'unsupported' | 'failed' }>).detail ??
        win.__DSH_RC_WAKELOCK_STATE__
      if (!detail) return
      if (detail.error === 'unsupported' || detail.error === 'failed') {
        setWakeLockOn(false)
        setWakeLockError(detail.error)
        writeStorage(WAKELOCK_KEY, '0')
      } else if (detail.active === true) {
        setWakeLockOn(true)
        setWakeLockError(null)
      }
    }
    win.addEventListener('dsh-rc-wakelock-state', onState)
    return () => win.removeEventListener('dsh-rc-wakelock-state', onState)
  }, [])

  React.useEffect(() => () => clearTimeout(reprobeTimer.current), [])

  const hostName = state.hostAlias?.trim() || state.node.name
  const currentLine: 'lan' | 'public' = state.line === 'public' ? 'public' : 'lan'
  const activeRoute = remote?.route ?? selfDevice?.route ?? state.entry
  const activeLatencyMs =
    activeRoute === 'direct'
      ? (remote?.directLatencyMs ?? selfDevice?.latencyMs)
      : activeRoute === 'public' || activeRoute === 'lan'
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

  const handleReprobe = async () => {
    if (checkingRoute) return
    clearTimeout(reprobeTimer.current)
    setReprobeNote('')
    setCheckingRoute(true)
    const result = await triggerRouteReprobe()
    setCheckingRoute(false)
    setReprobeNote(result ? `${result} ms` : text('未测得延迟', 'No response'))
    reprobeTimer.current = setTimeout(() => setReprobeNote(''), 4000)
  }

  const handleToggleWakeLock = (next: boolean) => {
    setWakeLockOn(next)
    setWakeLockError(null)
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

  const handleSaveName = async () => {
    const trimmed = draftName.trim()
    if (disabled || !trimmed) return
    if (trimmed === selfDevice?.name || (await act('renameSelf', { name: trimmed }))) nameEditor.finish()
    else nameEditor.input.current?.focus()
  }

  const handleConfirmUnpair = async () => {
    setDismissedError('')
    const ok = await act('unpairSelf')
    if (ok) {
      setUnpairOpen(false)
      setDismissedError('')
      onClearError?.()
    }
  }

  const handleConfirmClearCache = async () => {
    if (clearingCache) return
    setClearingCache(true)
    setClearCacheError('')
    try {
      await clearMobileAssetCaches()
      setClearCacheOpen(false)
      globalThis.window?.location?.reload?.()
    } catch {
      setClearCacheError(text('清理缓存失败，请稍后重试。', 'Failed to clear cached assets. Please try again.'))
    } finally {
      setClearingCache(false)
    }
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

      {/* Section 1: Computer Connection (First-Screen Keep Awake + Route Preference) */}
      <section
        className="dsrc-m-section"
        data-section="mobile-connection"
        aria-label={text('电脑连接', 'Computer connection')}
      >
        <div className="dsrc-m-sec-head">
          <span>{text('电脑连接', 'Computer')}</span>
          {canOpenAppSettings ? (
            <div className="dsrc-m-sec-actions">
              <button
                type="button"
                className="dsrc-m-sec-link"
                data-action="open-app-settings"
                onClick={() => nativeBridge?.openAppSettings?.()}
              >
                {text('App 设置', 'App settings')}
              </button>
              {canOpenHostList ? (
                <>
                  <span className="dsrc-m-sec-sep" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    className="dsrc-m-sec-link"
                    data-action="switch-host"
                    onClick={() => nativeBridge?.openHostList?.()}
                  >
                    {text('切换电脑', 'Switch')}
                  </button>
                </>
              ) : null}
            </div>
          ) : canOpenHostList ? (
            <button
              type="button"
              className="dsrc-m-sec-link"
              data-action="switch-host"
              onClick={() => nativeBridge?.openHostList?.()}
            >
              {text('主机与设置 →', 'Hosts & Settings →')}
            </button>
          ) : hostsAvailable ? (
            <a href="/hosts" className="dsrc-m-sec-link" data-action="switch-host">
              {text('切换电脑 →', 'Switch computer →')}
            </a>
          ) : null}
        </div>

        <div className="dsrc-m-group">
          <div className="dsrc-m-row">
            <div className="dsrc-m-host-lead">
              <span className={isHostOnline ? 'dsrc-m-host-glyph' : 'dsrc-m-host-glyph is-off'} aria-hidden="true">
                <DeviceIcon />
              </span>
              <div className="dsrc-m-copy">
                <strong>{hostName}</strong>
                <span
                  className={isHostOnline ? 'dsrc-m-route-sub' : 'dsrc-m-route-sub is-off'}
                  data-tone={latencyTone(activeLatencyMs)}
                  data-route={activeRoute ?? ''}
                >
                  {routeBadgeLabel}
                  {activeLatencyMs !== undefined ? ` · ${activeLatencyMs} ms` : ''}
                </span>
              </div>
            </div>
          </div>

          <label className={keepAwakeDisabled ? 'dsrc-m-row is-disabled' : 'dsrc-m-row'}>
            <div className="dsrc-m-copy">
              <strong>{text('电脑防休眠', 'Keep computer awake')}</strong>
              <span>
                {keepAwakeUnsupported
                  ? keepAwakeError || text('当前电脑环境不支持防休眠', 'Keep awake is not supported on this computer')
                  : !isHostOnline
                    ? text('连接离线，在线后可切换', 'Offline · Available once connected')
                    : keepAwakeError
                      ? keepAwakeError
                      : text('阻止电脑空闲休眠', 'Prevents idle sleep')}
              </span>
            </div>
            <span className="dsrc-m-switch">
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
              <span className="dsrc-m-switch-track" aria-hidden="true" />
            </span>
          </label>

          <div className="dsrc-m-route-block">
            <div className="dsrc-m-route-top">
              <span className="dsrc-m-route-label">{text('线路偏好', 'Route preference')}</span>
              <button
                type="button"
                disabled={checkingRoute}
                className={checkingRoute ? 'dsrc-m-reprobe is-checking' : 'dsrc-m-reprobe'}
                data-action="reprobe-route"
                onClick={handleReprobe}
              >
                <RefreshIcon />
                <span>
                  {checkingRoute ? text('检测中…', 'Checking…') : reprobeNote || text('重新测速', 'Re-check')}
                </span>
              </button>
            </div>
            {nativePreference && canOpenAppSettings ? (
              <button
                type="button"
                className="dsrc-m-row dsrc-m-row-clickable"
                data-action="choose-native-route"
                onClick={() => nativeBridge?.openAppSettings?.('routes')}
              >
                <span>
                  {nativePreference === 'auto'
                    ? text('自动选路', 'Automatic')
                    : nativePreference === 'lan'
                      ? text('局域网优先', 'Prefer LAN')
                      : text('公网优先', 'Prefer public')}
                </span>
                <span>{text('更改', 'Change')} ›</span>
              </button>
            ) : (
              <fieldset className="dsrc-m-seg" aria-label={text('线路偏好选择', 'Route preference')}>
                <button
                  type="button"
                  data-line="lan"
                  aria-pressed={currentLine === 'lan'}
                  disabled={disabled}
                  onClick={() => void handleSelectLine('lan')}
                >
                  {text('局域网优先', 'Prefer LAN')}
                </button>
                <button
                  type="button"
                  data-line="public"
                  aria-pressed={currentLine === 'public'}
                  disabled={disabled}
                  onClick={() => void handleSelectLine('public')}
                >
                  {text('公网优先', 'Prefer Public')}
                </button>
              </fieldset>
            )}
            {!nativePreference &&
            nativeBridge &&
            canOpenAppSettings &&
            activeRoute === 'public' &&
            currentLine === 'lan' ? (
              <div className="dsrc-m-note-row" data-banner="native-route-settings-hint">
                {text(
                  '同 Wi-Fi 下仍走公网？可在右上角「App 设置 → 连接线路」中切换为自动或局域网。',
                  'Still on Public over the same Wi-Fi? Switch Connection Route to Auto or LAN in App Settings above.',
                )}
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* Section 2: Notifications & Phone Screen */}
      <section
        className="dsrc-m-section"
        data-section="mobile-experience"
        aria-label={text('通知与屏幕', 'Notifications & Screen')}
      >
        <div className="dsrc-m-sec-head">
          <span>{text('通知与屏幕', 'Notifications & Screen')}</span>
        </div>

        {pushError ? <InlineNotice tone="danger">{pushError}</InlineNotice> : null}

        <div className="dsrc-m-group">
          {nativeBridge ? (
            backgroundNotify.supported ? (
              <>
                <label className={backgroundNotifyBusy ? 'dsrc-m-row is-disabled' : 'dsrc-m-row'}>
                  <div className="dsrc-m-copy">
                    <strong>{text('后台消息通知', 'Background alerts')}</strong>
                    <span>
                      {backgroundNotify.enabled && backgroundNotify.targetName
                        ? text(
                            `正在接收 ${backgroundNotify.targetName} 的提醒`,
                            `Receiving alerts from ${backgroundNotify.targetName}`,
                          )
                        : text('锁屏也能收审批与任务提醒', 'Approval & task alerts while locked')}
                    </span>
                  </div>
                  <span className="dsrc-m-switch">
                    <input
                      type="checkbox"
                      role="switch"
                      data-action="toggle-background-notify"
                      aria-checked={backgroundNotify.enabled}
                      checked={backgroundNotify.enabled}
                      disabled={backgroundNotifyBusy}
                      onChange={(event) => handleToggleBackgroundNotify(event.currentTarget.checked)}
                    />
                    <span className="dsrc-m-switch-track" aria-hidden="true" />
                  </span>
                </label>
                {backgroundNotify.error ? (
                  <div className="dsrc-m-note-row" data-banner="native-background-notify-error" role="alert">
                    {backgroundNotify.error}
                  </div>
                ) : null}
                {!backgroundNotify.permissionGranted && !backgroundNotify.error ? (
                  <div className="dsrc-m-note-row" data-banner="native-background-notify-permission">
                    {text(
                      '系统通知权限尚未授予，开启时系统会请求授权。',
                      'Notification permission is not granted yet; enabling will request it.',
                    )}
                  </div>
                ) : null}
              </>
            ) : (
              <div className="dsrc-m-note-row" data-banner="native-push-note">
                {text('升级 App 后支持锁屏提醒', 'Update the app to enable lock-screen alerts')}
              </div>
            )
          ) : !secureContext ? (
            <div className="dsrc-m-push-group" data-banner="http-push-fallback">
              <label className="dsrc-m-row">
                <div className="dsrc-m-copy">
                  <strong>{text('后台标签页提醒', 'Tab alerts')}</strong>
                  <span>{text('当前连接不支持锁屏推送', 'Lock-screen push unavailable on this connection')}</span>
                </div>
                <span className="dsrc-m-switch">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-checked={httpAlertsOn}
                    checked={httpAlertsOn}
                    onChange={(event) => handleToggleHttpAlerts(event.currentTarget.checked)}
                  />
                  <span className="dsrc-m-switch-track" aria-hidden="true" />
                </span>
              </label>
            </div>
          ) : iosRegularTab ? (
            <div className="dsrc-m-note-row" data-banner="ios-push-guide">
              {text(
                'iOS 开启锁屏推送：点浏览器底部分享图标 → 添加到主屏幕',
                'Enable iOS lock-screen push: tap Share → Add to Home Screen',
              )}
            </div>
          ) : (
            <>
              <label className="dsrc-m-row">
                <div className="dsrc-m-copy">
                  <strong>{text('手机消息通知', 'Push notifications')}</strong>
                  <span>{text('审批与任务实时提醒', 'Real-time approval & task alerts')}</span>
                </div>
                <span className="dsrc-m-switch">
                  <input
                    type="checkbox"
                    role="switch"
                    data-action="toggle-push"
                    aria-checked={effectivePushOn}
                    checked={effectivePushOn}
                    disabled={disabled || pushBusy || (!effectivePushOn && !webPushApiAvailable)}
                    onChange={(event) => void handleTogglePush(event.currentTarget.checked)}
                  />
                  <span className="dsrc-m-switch-track" aria-hidden="true" />
                </span>
              </label>

              {localNotifyOn && !pushEnabled ? (
                <div className="dsrc-m-note-row" data-banner="local-notify-mode">
                  {text('保持浏览器打开即可接收提醒', 'Keep this browser open to receive alerts')}
                </div>
              ) : null}

              {pushEnabled ? (
                <>
                  <label className="dsrc-m-row is-sub">
                    <div className="dsrc-m-copy">
                      <strong>{text('待审批与 AI 提问', 'Approvals & AI questions')}</strong>
                      <span>{text('电脑端处理后自动撤回', 'Auto-dismissed when handled on desktop')}</span>
                    </div>
                    <span className="dsrc-m-switch">
                      <input
                        type="checkbox"
                        role="switch"
                        data-action="toggle-push-approvals"
                        aria-checked={approvalsEnabled}
                        checked={approvalsEnabled}
                        disabled={disabled || pushBusy}
                        onChange={(event) => handleTogglePushPref('approvals', event.currentTarget.checked)}
                      />
                      <span className="dsrc-m-switch-track" aria-hidden="true" />
                    </span>
                  </label>
                  <label className="dsrc-m-row is-sub">
                    <div className="dsrc-m-copy">
                      <strong>{text('长任务完成与报错', 'Long tasks & errors')}</strong>
                      <span>{text('长任务完成或出错时提醒', 'Alert when long tasks finish or fail')}</span>
                    </div>
                    <span className="dsrc-m-switch">
                      <input
                        type="checkbox"
                        role="switch"
                        data-action="toggle-push-tasks"
                        aria-checked={taskCompleteEnabled}
                        checked={taskCompleteEnabled}
                        disabled={disabled || pushBusy}
                        onChange={(event) => handleTogglePushPref('taskComplete', event.currentTarget.checked)}
                      />
                      <span className="dsrc-m-switch-track" aria-hidden="true" />
                    </span>
                  </label>
                </>
              ) : null}
            </>
          )}

          <label
            className={wakeLockSupported && wakeLockError !== 'unsupported' ? 'dsrc-m-row' : 'dsrc-m-row is-disabled'}
          >
            <div className="dsrc-m-copy">
              <strong>{text('手机屏幕常亮', 'Keep phone screen awake')}</strong>
              <span>
                {wakeLockSupported
                  ? text('查看长任务进度时防止手机息屏', 'Prevent phone screen sleep during long tasks')
                  : text('当前浏览器不支持屏幕常亮', 'Screen Wake Lock is not supported in this browser')}
              </span>
            </div>
            <span className="dsrc-m-switch">
              <input
                type="checkbox"
                role="switch"
                data-action="toggle-wakelock"
                aria-checked={wakeLockOn}
                checked={wakeLockOn}
                disabled={!wakeLockSupported || wakeLockError === 'unsupported'}
                onChange={(event) => handleToggleWakeLock(event.currentTarget.checked)}
              />
              <span className="dsrc-m-switch-track" aria-hidden="true" />
            </span>
          </label>
          {wakeLockError ? (
            <div className="dsrc-m-note-row dsrc-m-wakelock-error" role="alert" data-banner="wakelock-error">
              {wakeLockError === 'unsupported'
                ? text(
                    '当前浏览器不支持屏幕常亮，无法保持屏幕点亮。',
                    'Screen Wake Lock is not supported in this browser; the screen may sleep.',
                  )
                : text(
                    '浏览器或系统省电策略阻止了屏幕常亮，已恢复为关闭。',
                    'Your browser or battery saver blocked screen wake lock; it has been turned off.',
                  )}
            </div>
          ) : null}
        </div>
      </section>

      {androidAppInfo ? (
        <section
          className="dsrc-m-section"
          data-section="mobile-android-app"
          aria-label={
            androidAppUpdateAvailable ? text('发现新版 App', 'App update available') : text('获取 App', 'Get the App')
          }
        >
          <div className="dsrc-m-app-card">
            <div className="dsrc-m-app-row">
              <img className="dsrc-m-app-logo" src={DSH_CARRY_LOGO_DATA_URL} alt="" aria-hidden="true" />
              <div className="dsrc-m-app-copy">
                <strong>
                  {androidAppUpdateAvailable
                    ? text(
                        `发现新版 App (v${androidAppInfo.manifest.versionName})`,
                        `App update available (v${androidAppInfo.manifest.versionName})`,
                      )
                    : text('获取 App', 'Get the App')}
                </strong>
                <span>
                  {androidAppBusy
                    ? text('电脑正在准备安装包…', 'Preparing the APK on your computer…')
                    : androidAppUpdateAvailable
                      ? text(
                          `当前 v${installedAppVersion}，建议更新以适配新功能`,
                          `Current v${installedAppVersion}. Update for the latest features.`,
                        )
                      : text('锁屏也能收审批提醒', 'Get approval alerts while locked')}
                </span>
              </div>
              <button
                type="button"
                className="dsrc-m-app-download"
                data-action="download-android-app"
                disabled={androidAppBusy}
                aria-busy={androidAppBusy}
                onClick={() => void handleDownloadAndroidApp()}
              >
                {androidAppBusy
                  ? text('准备中…', 'Preparing…')
                  : androidAppUpdateAvailable
                    ? text('更新', 'Update')
                    : text('下载', 'Download')}
              </button>
              <button
                type="button"
                className="dsrc-m-app-close"
                data-action="dismiss-android-app"
                aria-label={text('关闭 App 下载提示', 'Dismiss App download prompt')}
                onClick={handleDismissAndroidApp}
              >
                ×
              </button>
            </div>
            {androidAppNotice ? (
              <div className="dsrc-m-app-notice">
                <InlineNotice
                  tone={androidAppNotice.tone}
                  action={
                    androidAppFallback && androidAppInfo
                      ? {
                          label: text('改用 GitHub 下载', 'Download from GitHub'),
                          onClick: handleGithubAndroidDownload,
                        }
                      : undefined
                  }
                >
                  {androidAppNotice.text}
                </InlineNotice>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Section 3: This Phone (Strict Self-Only Boundary) */}
      <section className="dsrc-m-section" data-section="mobile-device" aria-label={text('当前手机', 'This Phone')}>
        <div className="dsrc-m-sec-head">
          <span>{text('当前手机', 'This Phone')}</span>
        </div>

        <div className="dsrc-m-group">
          {nameEditor.editing ? (
            <fieldset
              className="dsrc-m-inline-rename"
              aria-label={text('修改本手机名称', 'Rename this phone')}
              onKeyDown={(event) => handleEditKey(event, disabled, handleSaveName, nameEditor.finish)}
            >
              <input
                type="text"
                value={draftName}
                ref={nameEditor.input}
                readOnly={disabled}
                maxLength={DEVICE_NAME_MAX_LENGTH}
                aria-label={text('本手机名称', 'Phone name')}
                placeholder={text('输入新的设备名称', 'Enter a new device name')}
                onChange={(event) => setDraftName(event.currentTarget.value)}
              />
              <div className="dsrc-m-inline-rename-ops">
                <button type="button" className="dsrc-button" disabled={disabled} onClick={nameEditor.finish}>
                  {text('取消', 'Cancel')}
                </button>
                <button
                  type="button"
                  className="dsrc-button dsrc-primary"
                  disabled={disabled || !draftName.trim()}
                  onClick={() => void handleSaveName()}
                >
                  {text('保存', 'Save')}
                </button>
              </div>
            </fieldset>
          ) : (
            <button
              type="button"
              className="dsrc-m-row dsrc-m-row-clickable"
              data-action="rename-self"
              ref={nameEditor.trigger}
              disabled={disabled}
              aria-label={text('修改本手机名称', 'Rename this phone')}
              onClick={() => {
                setDraftName(selfDevice?.name ?? '')
                nameEditor.begin()
              }}
            >
              <div className="dsrc-m-host-lead">
                <span
                  className="dsrc-avatar-mini"
                  data-tone={avatarTone(selfDevice?.id || deviceTitle)}
                  aria-hidden="true"
                >
                  {deviceInitial}
                </span>
                <div className="dsrc-m-copy">
                  <div className="dsrc-mobile-self-name-line">
                    <strong>{deviceTitle}</strong>
                    <span className="dsrc-tag dsrc-tag-teal" data-badge="this-device">
                      {text('本设备', 'This device')}
                    </span>
                  </div>
                  {selfDevice ? (
                    <span>
                      {text('首次配对 ', 'Paired ')}
                      {when(selfDevice.createdAt, locale)}
                    </span>
                  ) : null}
                </div>
              </div>
              <PencilIcon className="dsrc-m-edit-icon" />
            </button>
          )}
          {showClearAssetCache ? (
            <button
              type="button"
              className="dsrc-m-row dsrc-m-row-clickable"
              data-action="clear-asset-cache"
              disabled={clearingCache}
              onClick={() => {
                setClearCacheError('')
                setClearCacheOpen(true)
              }}
            >
              <div className="dsrc-m-copy">
                <strong>{text('清除资源缓存', 'Clear cached assets')}</strong>
                <span>
                  {text(
                    '清理界面与插件缓存并刷新，保留配对状态',
                    'Clears cached UI & plugin files and reloads; keeps pairing',
                  )}
                </span>
              </div>
              <RefreshIcon />
            </button>
          ) : null}
        </div>

        <div className="dsrc-m-group">
          <button
            type="button"
            className="dsrc-m-danger-row"
            data-action="unpair-self"
            disabled={disabled}
            onClick={() => {
              setDismissedError(error)
              onClearError?.()
              setUnpairOpen(true)
            }}
          >
            {text('断开并解除本手机配对', 'Disconnect & unpair this phone')}
          </button>
        </div>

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
          open={clearCacheOpen}
          title={text('清除资源缓存？', 'Clear cached assets?')}
          description={text(
            '仅清理本地缓存的界面与插件资源，保留本手机的配对与登录状态。清理完成后页面将自动重新加载。',
            'Only cached interface and plugin assets on this browser will be removed. Your pairing and sign-in stay intact, and the page will reload.',
          )}
          confirmLabel={clearingCache ? text('正在清理…', 'Clearing…') : text('清除并刷新', 'Clear & reload')}
          cancelLabel={text('取消', 'Cancel')}
          busy={clearingCache}
          error={clearCacheOpen ? clearCacheError : ''}
          onConfirm={() => void handleConfirmClearCache()}
          onCancel={() => {
            setClearCacheError('')
            setClearCacheOpen(false)
          }}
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
          error={unpairOpen && error !== dismissedError ? error : ''}
          onConfirm={() => void handleConfirmUnpair()}
          onCancel={() => {
            setDismissedError(error)
            setUnpairOpen(false)
            onClearError?.()
          }}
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
            <CopyIcon />
            <span>{text('复制诊断摘要', 'Copy diagnostics')}</span>
          </button>
          <ActionFeedback feedback={feedback} target="diagnostics" />
        </footer>
      ) : null}
    </div>
  )
}
