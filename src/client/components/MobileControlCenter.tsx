import * as React from 'react'
import {
  latencyTone,
  localizedMessage,
  remoteAdvice,
  remoteDiagnostics,
  shortRouteName,
  when,
  type ClientLocale,
  type RemoteSnapshot,
} from '../model.js'
import type { MobileStatus } from '../../shared/manage-contract.js'
import type { RemoteRuntime } from '../../remote-runtime.js'
import { clearMobileAssetCaches } from '../../pwa-paths.js'
import { browserMode, saveBrowserMode, type ConnectionMode } from '../../shared/connection-mode.js'
import { getNativeBridge, getNativeRoutePreference } from '../../shared/native-bridge.js'
import { AndroidAppOffer } from './AndroidAppOffer.js'
import { NameEditor, useInlineEdit } from './InlineEdit.js'
import {
  HAS_HOSTS_SESSION_KEY,
  HTTP_ALERTS_KEY,
  WAKELOCK_KEY,
  canOpenHostsPage,
  isIosBrowser,
  isOlderAppVersion,
  isStandalonePwa,
  readStorage,
  readWakeLockBootState,
  measureBrowserRoutes,
  writeStorage,
} from './mobile-control-helpers.js'
import {
  ActionFeedback,
  ChevronDownIcon,
  ConfirmDialog,
  CopyIcon,
  DeviceIcon,
  GitHubIcon,
  InlineNotice,
  PencilIcon,
  RefreshIcon,
  useText,
} from './Primitives.js'
import { useMobileAndroidApp } from './useMobileAndroidApp.js'
import { useMobilePush } from './useMobilePush.js'

export interface MobileControlCenterProps {
  state: MobileStatus | null
  runtime?: RemoteRuntime
  remote: RemoteSnapshot | null
  statusError?: string
  /** Latest panel action error, shown inside the unpair dialog while it is open. */
  error?: string
  onClearError?: () => void
  disabled: boolean
  workingAction: string
  feedback: { target: string; text: string } | null
  children?: React.ReactNode
  copy: (value: string, target: string) => Promise<void>
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}

function SwitchRow({
  title,
  note,
  action,
  checked,
  disabled,
  onChange,
  nested,
}: {
  title: string
  note?: string
  action?: string
  checked?: boolean
  disabled?: boolean
  onChange: (enabled: boolean) => void
  nested?: boolean
}) {
  if (checked === undefined) {
    return (
      <div className="dsrc-m-row" aria-busy="true">
        <strong>{title}</strong>
        <span aria-hidden="true">…</span>
      </div>
    )
  }
  return (
    <label className={nested ? 'dsrc-m-row is-sub' : 'dsrc-m-row'}>
      <span className="dsrc-m-copy">
        <strong>{title}</strong>
        {note && <span>{note}</span>}
      </span>
      <input
        className="dsrc-m-switch"
        type="checkbox"
        role="switch"
        data-action={action}
        aria-checked={checked}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
    </label>
  )
}

const noSubscribe = () => () => {}
function MobileLatency({
  runtime,
  remote,
  selfDevice,
  activeRoute,
  locale,
}: Pick<MobileControlCenterProps, 'runtime' | 'remote' | 'locale'> & {
  selfDevice?: MobileStatus['devices'][number]
  activeRoute: RemoteSnapshot['route']
}) {
  const text = useText(locale)
  const reading = () => {
    const current = runtime?.getSnapshot() ?? remote
    return activeRoute === 'direct' ? current?.directLatencyMs : current?.upstreamLatencyMs
  }
  const measured = React.useSyncExternalStore(runtime?.subscribe ?? noSubscribe, reading, reading)
  const latency =
    measured ?? (selfDevice?.route === activeRoute && selfDevice?.online ? selfDevice.latencyMs : undefined)
  const tone = latencyTone(latency)
  const quality =
    tone &&
    {
      good: text('流畅', 'Fast'),
      fair: text('一般', 'Fair'),
      poor: text('延迟高', 'High latency'),
    }[tone]
  return tone ? (
    <span className="dsrc-m-latency" data-tone={tone} title={quality}>
      <strong>{latency}</strong> ms
      <span>{quality}</span>
    </span>
  ) : null
}

export function MobileControlCenter({
  state,
  runtime,
  remote,
  statusError = '',
  error = '',
  onClearError,
  disabled,
  workingAction,
  feedback,
  children,
  copy,
  act,
  locale,
}: MobileControlCenterProps): React.ReactElement {
  const text = useText(locale)

  const selfDevice =
    (state?.currentDeviceId ? state.devices.find((entry) => entry.id === state.currentDeviceId) : undefined) ??
    (state?.devices.length === 1 ? state.devices[0] : undefined)

  const [readings, setReadings] = React.useState<
    { route: 'lan' | 'public' | 'direct' | 'current'; ms?: number | null }[]
  >([])
  const [reprobeNote, setReprobeNote] = React.useState('')
  const [wakeLockOn, setWakeLockOn] = React.useState(() =>
    readWakeLockBootState()?.error ? false : readStorage(WAKELOCK_KEY) === '1',
  )
  const [wakeLockError, setWakeLockError] = React.useState<'unsupported' | 'failed' | null>(
    () => readWakeLockBootState()?.error ?? null,
  )
  const [httpAlertsOn, setHttpAlertsOn] = React.useState(() => readStorage(HTTP_ALERTS_KEY) === '1')

  const nameEditor = useInlineEdit()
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
    globalThis.window?.addEventListener?.('storage', onReady)
    return () => {
      globalThis.window?.removeEventListener?.('dsh-rc-native-ready', onReady)
      globalThis.window?.removeEventListener?.('dsh-rc-route-preference', onReady)
      globalThis.window?.removeEventListener?.('storage', onReady)
    }
  }, [])
  const nativeBridge = getNativeBridge()

  const app = useMobileAndroidApp({ nativeBridge, runtime, entry: remote?.entry ?? state?.entry, locale, text })
  const { backgroundNotify, handleToggleBackgroundNotify, installedAppVersion } = app
  // Android < 1.3.4 native Settings only clears Gecko disk cache, not SW CacheStorage; keep web fallback available.
  const nativeMissingSwCacheClear =
    nativeBridge !== null && installedAppVersion.length > 0 && isOlderAppVersion(installedAppVersion, '1.3.4')
  const showClearAssetCache = (!nativeBridge || nativeMissingSwCacheClear) && Boolean(globalThis.caches)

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
  } = useMobilePush({ push: state?.push, known: !!state, disabled, secureContext, act, text })

  const wakeLockSupported =
    nativeBridge !== null ||
    (typeof globalThis.navigator !== 'undefined' &&
      typeof (globalThis.navigator as Navigator & { wakeLock?: { request?: unknown } }).wakeLock?.request ===
        'function')

  const hostsAvailable = !!state && canOpenHostsPage(state)
  const nativePreference = getNativeRoutePreference()
  const canOpenAppSettings = typeof nativeBridge?.openAppSettings === 'function'
  const canOpenHostList = typeof nativeBridge?.openHostList === 'function'
  const isHostOnline = remote ? remote.phase === 'connected' : !!state?.enabled && !statusError
  const keepAwakeOn = state ? Boolean(state.keepAwake) : undefined
  const keepAwakeUnsupported = state?.keepAwakeState?.supported === false
  const keepAwakeError = localizedMessage(state?.keepAwakeState?.errorLocalized, state?.keepAwakeState?.error, locale)
  const keepAwakeDisabled = disabled || !!statusError || !isHostOnline || keepAwakeUnsupported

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

  const hostName = state?.hostAlias?.trim() || state?.node.name || text('当前电脑', 'This computer')
  const [routeDetails, setRouteDetails] = React.useState(false)
  const fingerprint = runtime?.fingerprint ?? state?.node.fingerprint
  const mode = nativePreference ?? browserMode(fingerprint)
  const entry = remote?.entry ?? state?.entry ?? (remote?.route === 'lan' ? 'lan' : 'public')
  const entryMode: ConnectionMode = entry === 'lan' ? 'lan-only' : 'public-only'
  const modeLabel = (value: typeof mode) =>
    ({
      auto: text('自动选路', 'Automatic'),
      'lan-only': text('仅使用局域网', 'LAN only'),
      'public-only': text('仅使用公网', 'Public only'),
      lan: text('局域网优先', 'Prefer LAN'),
      public: text('公网优先', 'Prefer public'),
    })[value]
  const activeRoute = remote?.route ?? selfDevice?.route ?? state?.entry
  const connectionLabel =
    remote?.phase === 'blocked'
      ? text('连接受限', 'Access blocked')
      : remote?.phase === 'reconnecting'
        ? text('正在重连…', 'Reconnecting…')
        : remote?.phase === 'starting'
          ? text('正在连接…', 'Connecting…')
          : statusError && !isHostOnline
            ? text('状态未知', 'Status unavailable')
            : isHostOnline
              ? text('已连接', 'Connected')
              : text('未连接', 'Disconnected')
  const routeName = (route: RemoteSnapshot['route']) => {
    if (route === 'direct') return text('直连', 'Direct')
    if (route === 'public' && state?.node.kind === 'service') return text('自建节点', 'Relay')
    return shortRouteName(route, locale)
  }
  const routeLabel = isHostOnline ? routeName(activeRoute) : undefined

  const showTopDiagnostics = remote !== null && (remote.phase === 'reconnecting' || remote.phase === 'blocked')
  const advise =
    remote?.reason && Object.hasOwn(remoteAdvice, remote.reason)
      ? remoteAdvice[remote.reason]
      : remoteAdvice['host-unavailable']

  const handleSelectMode = (next: ConnectionMode) => {
    if (!fingerprint || mode === next) return
    if (next !== 'auto' && document.documentElement.hasAttribute('data-dsh-rc-writing')) {
      setReprobeNote(text('请等待传输结束', 'Wait for transfer'))
      return
    }
    if (!saveBrowserMode(fingerprint, next)) setReprobeNote(text('无法保存设置', 'Could not save'))
  }

  const nativeRoutes = !!nativePreference && canOpenAppSettings
  const checkingRoute = readings.some(({ ms }) => ms === undefined)
  const checkRoutes = React.useCallback(() => {
    setReprobeNote('')
    const jobs = measureBrowserRoutes(entry, mode !== 'lan-only' && mode !== 'public-only')
    setReadings(jobs)
    for (const job of jobs) {
      void Promise.resolve(job.reading)
        .catch(() => undefined)
        .then((ms) => {
          setReadings((rows) => rows.map((row) => (row === job ? { route: job.route, ms: ms ?? null } : row)))
        })
    }
  }, [entry, mode])
  React.useEffect(() => {
    if (routeDetails && !nativeRoutes) checkRoutes()
  }, [routeDetails, nativeRoutes, checkRoutes])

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

  const handleConfirmUnpair = async () => {
    setDismissedError('')
    const ok = await act('unpairSelf')
    if (ok) {
      nativeBridge?.reportAccessRevoked?.()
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
      window.location.reload()
    } catch {
      setClearCacheError(text('清理缓存失败，请稍后重试。', 'Failed to clear cached assets. Please try again.'))
    } finally {
      setClearingCache(false)
    }
  }

  const deviceTitle = selfDevice?.name || text('当前手机', 'This phone')
  const diagnostics = remote && (
    <button
      type="button"
      className="dsrc-m-row"
      data-action="copy-diagnostics"
      onClick={() => void copy(remoteDiagnostics(runtime?.getSnapshot() ?? remote), 'diagnostics')}
    >
      <span>{text('复制诊断摘要', 'Copy diagnostics')}</span>
      <ActionFeedback feedback={feedback} target="diagnostics" />
      <CopyIcon />
    </button>
  )
  const switchLabel =
    canOpenHostList && !canOpenAppSettings
      ? text('主机与设置', 'Hosts & Settings')
      : text('切换电脑', 'Switch computer')
  const computer = (
    <>
      <strong title={hostName}>{hostName}</strong>
      {(canOpenHostList || hostsAvailable) && <ChevronDownIcon />}
    </>
  )
  const routesId = React.useId()

  return (
    <div
      className="dsrc dsrc-mobile-root dsrc-mobile-center"
      data-dsh-plugin="dsh-remote-connect"
      data-section="mobile-control-center"
    >
      <header className="dsrc-m-head">
        <h2>{text('远程控制', 'Remote Control')}</h2>
      </header>
      {children}
      <section
        className="dsrc-m-section"
        data-section="mobile-connection"
        aria-label={text('电脑连接', 'Computer connection')}
      >
        <div className="dsrc-m-host">
          <span className="dsrc-m-computer">
            <DeviceIcon />
          </span>
          <div className="dsrc-m-copy">
            {canOpenHostList ? (
              <button
                type="button"
                data-action="switch-host"
                aria-label={`${switchLabel} · ${hostName}`}
                onClick={() => nativeBridge?.openHostList?.('pick')}
              >
                {computer}
              </button>
            ) : hostsAvailable ? (
              <a href="/hosts" data-action="switch-host" aria-label={`${switchLabel} · ${hostName}`}>
                {computer}
              </a>
            ) : (
              computer
            )}
            <span role="status" data-route={routeLabel ? activeRoute : undefined}>
              {connectionLabel}
              {routeLabel && ` · ${routeLabel}`}
            </span>
          </div>
          {isHostOnline && (
            <MobileLatency
              runtime={runtime}
              remote={remote}
              selfDevice={selfDevice}
              activeRoute={activeRoute}
              locale={locale}
            />
          )}
        </div>
        {showTopDiagnostics && (
          <section
            className="dsrc-mobile-diag-alert"
            data-section="mobile-diagnostics-alert"
            aria-label={text('连接诊断', 'Connection diagnostics')}
          >
            <p role="status">{text(advise.zh, advise.en)}</p>
            {diagnostics}
          </section>
        )}
        <div className="dsrc-m-group">
          <button
            type="button"
            className="dsrc-m-row"
            data-action={nativeRoutes ? 'choose-native-route' : 'choose-browser-route'}
            aria-expanded={nativeRoutes ? undefined : routeDetails}
            aria-controls={nativeRoutes ? undefined : routesId}
            onClick={() => (nativeRoutes ? nativeBridge?.openAppSettings?.('routes') : setRouteDetails(!routeDetails))}
          >
            <strong>{text('连接方式', 'Connection mode')}</strong>
            <span className="dsrc-m-mode">{modeLabel(mode)}</span>
            <ChevronDownIcon className="dsrc-m-chevron" />
          </button>
          {!nativeRoutes && (
            <div className="dsrc-m-route-block" id={routesId} hidden={!routeDetails}>
              {!nativePreference && (
                <fieldset className="dsrc-m-seg" aria-label={text('连接方式', 'Connection mode')}>
                  {(['auto', entryMode] as const).map((value) => (
                    <button
                      type="button"
                      key={value}
                      data-line={value}
                      aria-pressed={mode === value}
                      disabled={!fingerprint}
                      onClick={() => handleSelectMode(value)}
                    >
                      {modeLabel(value)}
                    </button>
                  ))}
                </fieldset>
              )}
              <div className="dsrc-m-readings" aria-live="polite">
                {readings.map(({ route, ms }) => (
                  <div key={route} data-route={route}>
                    <span>
                      {route === 'current' ? text('本次检测', 'Result') : routeName(route)}
                      {isHostOnline && route === activeRoute && text(' · 当前', ' · Active')}
                    </span>
                    <strong>
                      {ms === undefined
                        ? text('检测中…', 'Checking…')
                        : ms === null
                          ? text('未响应', 'No response')
                          : `${ms} ms`}
                    </strong>
                  </div>
                ))}
              </div>
              <div className="dsrc-m-route-bottom">
                <span role="status">
                  {reprobeNote ||
                    (nativePreference && text('请在 App 中更改连接方式。', 'Change the connection mode in the app.'))}
                </span>
                <button
                  type="button"
                  disabled={checkingRoute}
                  className="dsrc-m-link"
                  data-action="reprobe-route"
                  onClick={checkRoutes}
                >
                  <RefreshIcon />
                  {checkingRoute ? text('检测中…', 'Checking…') : text('重新检测', 'Check again')}
                </button>
              </div>
            </div>
          )}
          <SwitchRow
            title={text('电脑防休眠', 'Keep computer awake')}
            action="toggle-keep-awake"
            note={
              keepAwakeError ||
              (keepAwakeUnsupported ? text('此电脑不支持', 'Unavailable on this computer') : undefined)
            }
            checked={keepAwakeOn}
            disabled={keepAwakeDisabled}
            onChange={(enabled) => void act('keepAwake', { enabled })}
          />
        </div>
      </section>

      <section className="dsrc-m-section" data-section="mobile-experience" aria-label={text('当前手机', 'This phone')}>
        {pushError ? <InlineNotice tone="danger">{pushError}</InlineNotice> : null}
        <div className="dsrc-m-group">
          {nativeBridge ? (
            backgroundNotify.supported ? (
              <>
                <SwitchRow
                  title={text('后台通知', 'Background alerts')}
                  action="toggle-background-notify"
                  note={
                    backgroundNotify.enabled && backgroundNotify.targetName && backgroundNotify.targetName !== hostName
                      ? text(
                          `正在接收 ${backgroundNotify.targetName} 的提醒`,
                          `Receiving alerts from ${backgroundNotify.targetName}`,
                        )
                      : undefined
                  }
                  checked={backgroundNotify.enabled}
                  onChange={handleToggleBackgroundNotify}
                />
                {backgroundNotify.error ? (
                  <p className="dsrc-m-note" data-banner="native-background-notify-error" role="alert">
                    {backgroundNotify.error}
                  </p>
                ) : backgroundNotify.enabled && !backgroundNotify.permissionGranted ? (
                  <p className="dsrc-m-note" data-banner="native-background-notify-permission">
                    {text('请在系统设置中允许通知', 'Allow notifications in system settings')}
                  </p>
                ) : null}
              </>
            ) : (
              <p className="dsrc-m-note" data-banner="native-push-note">
                {text('升级 App 后支持锁屏提醒', 'Update the app to enable lock-screen alerts')}
              </p>
            )
          ) : !secureContext ? (
            <div data-banner="http-push-fallback">
              <SwitchRow
                title={text('后台标签页提醒', 'Tab alerts')}
                note={text('当前连接不支持锁屏推送', 'Lock-screen push unavailable on this connection')}
                checked={httpAlertsOn}
                onChange={handleToggleHttpAlerts}
              />
            </div>
          ) : iosRegularTab ? (
            <p className="dsrc-m-note" data-banner="ios-push-guide">
              {text(
                '如需锁屏提醒，请点「分享」，再选「添加到主屏幕」。',
                'For lock-screen alerts, tap Share and choose Add to Home Screen.',
              )}
            </p>
          ) : (
            <>
              <SwitchRow
                title={text('消息通知', 'Push notifications')}
                action="toggle-push"
                checked={state ? effectivePushOn : undefined}
                disabled={disabled || pushBusy || (!effectivePushOn && !webPushApiAvailable)}
                onChange={(enabled) => void handleTogglePush(enabled)}
              />
              {localNotifyOn && !pushEnabled && (
                <p className="dsrc-m-note" data-banner="local-notify-mode">
                  {text('保持浏览器打开即可接收提醒', 'Keep this browser open to receive alerts')}
                </p>
              )}
              {pushEnabled && (
                <>
                  <SwitchRow
                    nested
                    title={text('待审批与 AI 提问', 'Approvals & AI questions')}
                    action="toggle-push-approvals"
                    checked={approvalsEnabled}
                    disabled={disabled || pushBusy}
                    onChange={(enabled) => handleTogglePushPref('approvals', enabled)}
                  />
                  <SwitchRow
                    nested
                    title={text('长任务完成与报错', 'Long tasks & errors')}
                    action="toggle-push-tasks"
                    checked={taskCompleteEnabled}
                    disabled={disabled || pushBusy}
                    onChange={(enabled) => handleTogglePushPref('taskComplete', enabled)}
                  />
                </>
              )}
            </>
          )}
          <SwitchRow
            title={text('手机屏幕常亮', 'Keep screen on')}
            action="toggle-wakelock"
            note={
              !wakeLockSupported && !wakeLockError ? text('此浏览器不支持', 'Unavailable in this browser') : undefined
            }
            checked={wakeLockOn}
            disabled={!wakeLockSupported || wakeLockError === 'unsupported'}
            onChange={handleToggleWakeLock}
          />
          {wakeLockError && (
            <p className="dsrc-m-note" role="alert" data-banner="wakelock-error">
              {wakeLockError === 'unsupported'
                ? text('此浏览器不支持屏幕常亮', 'This browser does not support screen wake lock.')
                : text('浏览器或省电模式阻止了屏幕常亮', 'Your browser or battery saver blocked screen wake lock.')}
            </p>
          )}
          <details className="dsrc-m-more" data-section="mobile-more">
            <summary className="dsrc-m-row">
              {text('更多设置', 'More settings')}
              <ChevronDownIcon className="dsrc-m-chevron" />
            </summary>
            {canOpenAppSettings && (
              <button
                type="button"
                className="dsrc-m-row"
                data-action="open-app-settings"
                onClick={() => nativeBridge?.openAppSettings?.()}
              >
                {text('App 设置', 'App settings')}
                <ChevronDownIcon className="dsrc-m-chevron" />
              </button>
            )}
            {nameEditor.editing ? (
              <NameEditor
                kind="device"
                name={selfDevice?.name ?? ''}
                editor={nameEditor}
                locale={locale}
                disabled={disabled}
                onSave={(name) => act('renameSelf', { name })}
              />
            ) : (
              <button
                type="button"
                className="dsrc-m-row"
                data-action="rename-self"
                ref={nameEditor.trigger}
                disabled={disabled}
                aria-label={`${text('修改本手机名称', 'Rename this phone')} · ${deviceTitle}`}
                onClick={nameEditor.begin}
              >
                <span className="dsrc-m-copy">
                  <strong>{deviceTitle}</strong>
                  {selfDevice && (
                    <span>
                      {text('首次配对 ', 'Paired ')}
                      {when(selfDevice.createdAt, locale)}
                    </span>
                  )}
                </span>
                <PencilIcon />
              </button>
            )}
            {remote && !showTopDiagnostics && diagnostics}
            {showClearAssetCache && (
              <button
                type="button"
                className="dsrc-m-row"
                data-action="clear-asset-cache"
                disabled={clearingCache}
                onClick={() => {
                  setClearCacheError('')
                  setClearCacheOpen(true)
                }}
              >
                <span>{text('清除资源缓存', 'Clear cached assets')}</span>
                <RefreshIcon />
              </button>
            )}
            <a
              className="dsrc-m-row"
              href="https://github.com/winlin926/dsh-carry"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="DSH Carry · GitHub"
            >
              <span>DSH Carry</span>
              {(state?.version || remote?.version) && (
                <span className="dsrc-m-version">v{state?.version ?? remote?.version}</span>
              )}
              <GitHubIcon />
            </a>
            <button
              type="button"
              className="dsrc-m-row"
              data-action="unpair-self"
              disabled={disabled}
              onClick={() => {
                setDismissedError(error)
                onClearError?.()
                setUnpairOpen(true)
              }}
            >
              {text('解除配对', 'Unpair this phone')}
            </button>
          </details>
        </div>
      </section>
      <AndroidAppOffer app={app} text={text} />
      <ConfirmDialog
        open={pushGuide !== null}
        title={
          pushGuide === 'blocked'
            ? text('通知已被阻止', 'Notifications blocked')
            : text('开启消息通知？', 'Enable push notifications?')
        }
        description={
          pushGuide === 'blocked'
            ? isIosBrowser()
              ? text(
                  '请在「设置」的「通知」中允许本应用发送通知，然后重试。',
                  'Allow notifications for this app in Settings → Notifications, then try again.',
                )
              : text(
                  '请在浏览器的网站设置中允许通知，然后重试。',
                  'Allow notifications in your browser’s site settings, then try again.',
                )
            : text(
                '允许浏览器发送通知，以接收审批和任务提醒。',
                'Allow browser notifications to receive approval and task alerts.',
              )
        }
        confirmLabel={
          pushBusy
            ? text('正在开启…', 'Enabling…')
            : pushGuide === 'blocked'
              ? text('重试', 'Retry')
              : text('允许', 'Allow')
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
          '页面将重新加载，配对和登录状态会保留。',
          'The page will reload. You’ll stay paired and signed in.',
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
          '这台手机将断开连接并失去访问权限，下次连接需重新扫码。其他设备不受影响。',
          'Only this phone will disconnect and lose access. Scan a new code to pair it again.',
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
    </div>
  )
}
