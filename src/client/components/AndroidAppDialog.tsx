import * as React from 'react'
import QRCode from 'qrcode'
import {
  ANDROID_APP_RELEASES_URL,
  type AndroidAppInfoResult,
  type AndroidLanAvailability,
  type AndroidLanDownloadInfo,
  type AndroidReleaseManifest,
  type LocalizedText,
} from '../../shared/manage-contract.js'
import { clientText, localizedMessage, requestManage, type ClientLocale } from '../model.js'
import { PhoneGlyphIcon, RefreshIcon, useText } from './Primitives.js'

const INFO_REQUEST_TIMEOUT_MS = 20_000
const PREPARE_REQUEST_TIMEOUT_MS = 180_000

type AndroidManageAction = 'androidAppInfo' | 'androidAppPrepareLan'

/** Android download result shapes stay intact; transport, timeout and error mapping live in model.ts. */
export async function requestAndroidManage<T extends { ok?: boolean; localized?: LocalizedText; error?: string }>(
  action: AndroidManageAction,
  locale?: ClientLocale,
  timeoutMs = action === 'androidAppPrepareLan' ? PREPARE_REQUEST_TIMEOUT_MS : INFO_REQUEST_TIMEOUT_MS,
): Promise<T> {
  return await requestManage<T>({ action }, locale, { timeoutMs, allowOkFalse: true })
}

function formatExpiryTime(expiresAt: number, locale?: ClientLocale): string {
  const tag = clientText(locale, 'zh-CN', 'en-US')
  try {
    return new Date(expiresAt).toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit' })
  } catch {
    return new Date(expiresAt).toISOString().slice(11, 16)
  }
}

interface AndroidAppDialogProps {
  locale?: ClientLocale
  /** Current plugin version, used as the footer fallback before a signed APK is published. */
  version?: string
}

type InfoState =
  | { phase: 'idle' | 'loading' }
  | {
      phase: 'available'
      manifest: AndroidReleaseManifest
      lan: AndroidLanAvailability
      releasesUrl: string
    }
  | { phase: 'not-published'; lan: AndroidLanAvailability; releasesUrl: string }
  | { phase: 'error'; lan: AndroidLanAvailability; releasesUrl: string; message?: string }

type LanState =
  | { phase: 'idle' | 'loading' }
  | { phase: 'ready'; download: AndroidLanDownloadInfo }
  | { phase: 'error'; message: string }

type DownloadChannel = 'github' | 'lan'

export function AndroidAppDialog({ locale, version }: AndroidAppDialogProps): React.ReactElement {
  const text = useText(locale)
  const [open, setOpen] = React.useState(false)
  const [info, setInfo] = React.useState<InfoState>({ phase: 'idle' })
  const [lan, setLan] = React.useState<LanState>({ phase: 'idle' })
  const [channel, setChannel] = React.useState<DownloadChannel>('github')
  const [qrDataUrl, setQrDataUrl] = React.useState('')
  const [qrError, setQrError] = React.useState('')
  const [now, setNow] = React.useState(() => Date.now())
  const requestRef = React.useRef(0)
  const lanRequestRef = React.useRef(0)
  const lastLanDownloadRef = React.useRef<AndroidLanDownloadInfo | undefined>(undefined)
  const dialogRef = React.useRef<HTMLDialogElement>(null)
  const closeRef = React.useRef<HTMLButtonElement>(null)
  const titleId = React.useId()
  const descId = React.useId()

  React.useEffect(() => {
    return () => {
      requestRef.current += 1
      lanRequestRef.current += 1
    }
  }, [])

  const loadInfo = React.useCallback(() => {
    const ticket = ++requestRef.current
    lanRequestRef.current += 1
    setInfo({ phase: 'loading' })
    setLan({ phase: 'idle' })
    lastLanDownloadRef.current = undefined
    setChannel('github')
    setQrDataUrl('')
    setQrError('')
    void requestAndroidManage<AndroidAppInfoResult>('androidAppInfo', locale)
      .then((result) => {
        if (ticket !== requestRef.current) return
        if (result.ok) {
          if (result.status === 'available') {
            setInfo({
              phase: 'available',
              manifest: result.manifest,
              lan: result.lan,
              releasesUrl: result.releasesUrl,
            })
          } else {
            setInfo({ phase: 'not-published', lan: result.lan, releasesUrl: result.releasesUrl })
          }
          return
        }
        setInfo({
          phase: 'error',
          message: localizedMessage(result.localized, result.error, locale),
          lan: result.lan,
          releasesUrl: result.releasesUrl,
        })
      })
      .catch((failure) => {
        if (ticket !== requestRef.current) return
        setInfo({
          phase: 'error',
          message: failure instanceof Error ? failure.message : undefined,
          lan: { available: false },
          releasesUrl: ANDROID_APP_RELEASES_URL,
        })
      })
  }, [locale])

  const closeDialog = React.useCallback(() => {
    requestRef.current += 1
    lanRequestRef.current += 1
    setOpen(false)
    setLan({ phase: 'idle' })
    lastLanDownloadRef.current = undefined
    setChannel('github')
    setQrDataUrl('')
    setQrError('')
  }, [])

  const openDialog = () => {
    setOpen(true)
    setNow(Date.now())
    loadInfo()
  }

  React.useEffect(() => {
    if (!open) return
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [open])

  React.useEffect(() => {
    const el = dialogRef.current
    if (!open || !el) return
    const opener = document.activeElement
    if (typeof el.showModal === 'function') {
      if (!el.open) el.showModal()
    } else {
      el.setAttribute('open', '')
    }
    closeRef.current?.focus()
    return () => {
      if (el.open) {
        try {
          el.close?.()
        } catch {
          /* already closed */
        }
      }
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [open])

  const manifest = info.phase === 'available' ? info.manifest : undefined
  const lanDownload = lan.phase === 'ready' ? lan.download : undefined
  const releasesUrl =
    info.phase === 'available' || info.phase === 'not-published' || info.phase === 'error'
      ? info.releasesUrl
      : ANDROID_APP_RELEASES_URL
  const fallbackRelease = info.phase === 'not-published'
  const lanExpired = lanDownload !== undefined && now >= lanDownload.expiresAt
  const qrTarget =
    channel === 'lan'
      ? (lanDownload?.url ?? lastLanDownloadRef.current?.url ?? manifest?.apkUrl ?? '')
      : (manifest?.apkUrl ?? (fallbackRelease ? releasesUrl : ''))

  React.useEffect(() => {
    if (!open || !qrTarget) {
      setQrDataUrl('')
      setQrError('')
      return
    }
    let cancelled = false
    setQrDataUrl('')
    setQrError('')
    void QRCode.toDataURL(qrTarget, { width: 240, margin: 2, errorCorrectionLevel: 'M' })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url)
      })
      .catch(() => {
        if (!cancelled) {
          setQrError(
            clientText(
              locale,
              '二维码生成失败，请直接下载 APK。',
              'Could not generate the QR code. Download the APK directly instead.',
            ),
          )
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, qrTarget, locale])

  const prepareLan = () => {
    if (lan.phase === 'loading') return
    const ticket = ++lanRequestRef.current
    setLan({ phase: 'loading' })
    void requestAndroidManage<AndroidLanDownloadInfo & { localized?: LocalizedText }>('androidAppPrepareLan', locale)
      .then((result) => {
        if (ticket !== lanRequestRef.current) return
        if (result && result.ok === true && typeof result.url === 'string' && typeof result.expiresAt === 'number') {
          setNow(Date.now())
          lastLanDownloadRef.current = result
          setLan({ phase: 'ready', download: result })
          return
        }
        setLan({
          phase: 'error',
          message:
            localizedMessage(result?.localized, undefined, locale) ??
            clientText(locale, '暂时无法使用局域网通道，请重试。', 'LAN relay is unavailable. Please try again.'),
        })
      })
      .catch((failure) => {
        if (ticket !== lanRequestRef.current) return
        setLan({
          phase: 'error',
          message:
            failure instanceof Error
              ? failure.message
              : clientText(locale, '暂时无法使用局域网通道，请重试。', 'LAN relay is unavailable. Please try again.'),
        })
      })
  }

  const lanReason =
    (info.phase === 'available' || info.phase === 'not-published' || info.phase === 'error') && info.lan.reason
      ? localizedMessage(info.lan.reason, undefined, locale)
      : undefined
  const lanAvailable = info.phase === 'available' && info.lan.available
  const lanDisabledTitle = fallbackRelease
    ? text('安装包发布后可用', 'Available once the app is released')
    : (lanReason ?? text('开启远程连接后可用', 'Available when Remote Control is on'))
  const lanPreparing = channel === 'lan' && lan.phase === 'loading'
  const lanFailed = channel === 'lan' && lan.phase === 'error'
  const lanExpiredOnLan = channel === 'lan' && lanExpired
  const dimmed = lanPreparing || lanFailed || lanExpiredOnLan
  const activeLanDownload = channel === 'lan' && lan.phase === 'ready' && !lanExpired ? lanDownload : undefined
  const footerVersion = manifest?.versionName ?? version

  const selectChannel = (next: DownloadChannel) => {
    if (next === 'github') {
      setChannel('github')
      return
    }
    if (!lanAvailable) return
    if (channel === 'lan' && lanDownload && !lanExpired) return
    setChannel('lan')
    if (lan.phase === 'loading') return
    if (!lanDownload || lanExpired || lan.phase === 'error') prepareLan()
  }

  const onDialogKeyDown = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent?.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    closeDialog()
  }

  const head = (
    <header className="dsrc-android-head">
      <div className="dsrc-android-app-icon" aria-hidden="true">
        <PhoneGlyphIcon />
      </div>
      <h3 id={titleId}>{text('获取 Android App', 'Get the Android App')}</h3>
      <p id={descId}>{text('手机扫码即可下载安装', 'Scan with your phone to install')}</p>
    </header>
  )

  return (
    <>
      <button
        type="button"
        className="dsrc-android-app-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={text('获取 Android App', 'Get the Android App')}
        onClick={openDialog}
      >
        <PhoneGlyphIcon />
        <span>{text('获取 App', 'Get the App')}</span>
      </button>

      {open ? (
        <dialog
          ref={dialogRef}
          className="dsrc-dialog dsrc-android-dialog"
          aria-labelledby={titleId}
          aria-describedby={descId}
          aria-modal="true"
          onCancel={(event) => {
            event.preventDefault()
            event.stopPropagation()
            closeDialog()
          }}
          onKeyDown={onDialogKeyDown}
          onClick={(event) => {
            if (event.target !== event.currentTarget) return
            const el = dialogRef.current
            if (!el) return
            const rect = el.getBoundingClientRect()
            const outside =
              event.clientX < rect.left ||
              event.clientX > rect.right ||
              event.clientY < rect.top ||
              event.clientY > rect.bottom
            if (outside) closeDialog()
          }}
        >
          <button
            ref={closeRef}
            type="button"
            className="dsrc-close"
            aria-label={text('关闭', 'Close')}
            onClick={closeDialog}
          >
            ×
          </button>
          <div className="dsrc-android-dialog-body" data-channel={channel}>
            {head}

            {info.phase === 'idle' || info.phase === 'loading' ? (
              <>
                <div className="dsrc-android-qr-stage" aria-hidden="true">
                  <div className="dsrc-android-qr-skeleton" />
                </div>
                <div className="dsrc-android-caption" role="status" aria-live="polite">
                  <span>{text('正在获取下载信息…', 'Loading…')}</span>
                </div>
              </>
            ) : null}

            {info.phase === 'error' ? (
              <>
                <div className="dsrc-android-state-box" role="alert">
                  <div className="dsrc-android-state-icon is-danger" aria-hidden="true">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.8}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx={12} cy={12} r={9} />
                      <path d="M12 8v4m0 4h.01" />
                    </svg>
                  </div>
                  <div className="dsrc-android-state-title">
                    {text('暂时无法获取下载信息', 'Could not load download info')}
                  </div>
                  <div className="dsrc-android-state-desc">
                    {info.message || text('请检查网络连接后重试。', 'Check your connection and try again.')}
                  </div>
                  <button type="button" className="dsrc-android-pill-btn" data-action="retry-info" onClick={loadInfo}>
                    {text('重试', 'Retry')}
                  </button>
                </div>
                <div className="dsrc-android-footer dsrc-android-error-footer">
                  <a href={releasesUrl} target="_blank" rel="noopener noreferrer">
                    {text('前往 GitHub Releases', 'Open GitHub Releases')}
                  </a>
                </div>
              </>
            ) : null}

            {info.phase === 'available' || fallbackRelease ? (
              <>
                <div
                  className="dsrc-android-seg"
                  data-active={channel}
                  role="tablist"
                  aria-label={text('下载方式', 'Download method')}
                  onKeyDown={(event) => {
                    if (!lanAvailable) return
                    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                      event.preventDefault()
                      selectChannel(channel === 'github' ? 'lan' : 'github')
                    } else if (event.key === 'Home') {
                      event.preventDefault()
                      selectChannel('github')
                    } else if (event.key === 'End') {
                      event.preventDefault()
                      selectChannel('lan')
                    }
                  }}
                >
                  <button
                    type="button"
                    role="tab"
                    tabIndex={channel === 'github' ? 0 : -1}
                    aria-selected={channel === 'github'}
                    className={`dsrc-android-seg-btn${channel === 'github' ? ' is-active' : ''}`}
                    data-action="select-github"
                    onClick={() => selectChannel('github')}
                  >
                    {text('GitHub 直连', 'GitHub')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    tabIndex={channel === 'lan' ? 0 : -1}
                    aria-selected={channel === 'lan'}
                    className={`dsrc-android-seg-btn${channel === 'lan' ? ' is-active' : ''}`}
                    data-action="prepare-lan-download"
                    disabled={!lanAvailable}
                    title={lanAvailable ? undefined : lanDisabledTitle}
                    onClick={() => selectChannel('lan')}
                  >
                    <span className="dsrc-android-seg-dot" aria-hidden="true" />
                    {text('局域网高速', 'LAN')}
                  </button>
                </div>

                <div className={`dsrc-android-qr-stage${dimmed ? ' is-dimmed' : ''}`}>
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={
                        channel === 'lan'
                          ? text('局域网下载二维码', 'LAN download QR code')
                          : text('GitHub 直连下载二维码', 'GitHub direct download QR code')
                      }
                    />
                  ) : qrError ? (
                    <span className="dsrc-android-overlay-hint">{qrError}</span>
                  ) : (
                    <div className="dsrc-android-qr-skeleton" aria-hidden="true" />
                  )}
                  {lanPreparing ? (
                    <div className="dsrc-android-qr-overlay" role="status" aria-live="polite">
                      <span className="dsrc-loading-mark" aria-hidden="true" />
                      <span className="dsrc-android-overlay-hint">
                        {text('电脑正在下载并校验安装包…', 'Downloading and verifying the APK on this computer…')}
                      </span>
                    </div>
                  ) : lanExpiredOnLan ? (
                    <div className="dsrc-android-qr-overlay" role="status">
                      <button
                        type="button"
                        className="dsrc-android-overlay-btn"
                        data-action="regenerate-lan-download"
                        onClick={prepareLan}
                      >
                        <RefreshIcon />
                        {text('重新生成', 'Regenerate')}
                      </button>
                      <span className="dsrc-android-overlay-hint">{text('二维码已过期', 'QR code expired')}</span>
                    </div>
                  ) : lanFailed ? (
                    <div className="dsrc-android-qr-overlay" role="alert">
                      <button
                        type="button"
                        className="dsrc-android-overlay-btn"
                        data-action="retry-lan-download"
                        onClick={prepareLan}
                      >
                        <RefreshIcon />
                        {text('重试', 'Retry')}
                      </button>
                      <span className="dsrc-android-overlay-hint">
                        {text('局域网通道暂时不可用', 'LAN relay unavailable')}
                      </span>
                    </div>
                  ) : null}
                </div>

                <div
                  className={`dsrc-android-caption${lanFailed ? ' is-danger' : ''}`}
                  role="status"
                  aria-live="polite"
                >
                  {channel === 'github' ? (
                    <span>
                      {fallbackRelease
                        ? text('扫码前往 GitHub Releases 获取安装包', 'Scan to get the APK from GitHub Releases')
                        : text('直接从 GitHub 下载安装包', 'Download directly from GitHub')}
                    </span>
                  ) : lanPreparing ? null : lanFailed && lan.phase === 'error' ? (
                    <span>{lan.message}</span>
                  ) : lanExpiredOnLan ? (
                    <span>{text('局域网临时链接已失效', 'LAN link expired')}</span>
                  ) : activeLanDownload ? (
                    <>
                      <span className="dsrc-android-caption-dot" aria-hidden="true" />
                      <span>
                        {text(
                          `局域网下扫码 · 有效至 ${formatExpiryTime(activeLanDownload.expiresAt, locale)}`,
                          `Scan on LAN · Valid until ${formatExpiryTime(activeLanDownload.expiresAt, locale)}`,
                        )}
                      </span>
                      <button
                        type="button"
                        className="dsrc-android-inline-refresh"
                        data-action="refresh-lan-download"
                        title={text('刷新局域网二维码', 'Refresh LAN QR code')}
                        aria-label={text('刷新局域网二维码', 'Refresh LAN QR code')}
                        onClick={prepareLan}
                      >
                        <RefreshIcon />
                      </button>
                    </>
                  ) : (
                    <span>{text('局域网临时链接已失效', 'LAN link expired')}</span>
                  )}
                </div>

                <div className="dsrc-android-footer">
                  {footerVersion ? (
                    <>
                      <span>v{footerVersion}</span>
                      <span className="dsrc-android-footer-sep" aria-hidden="true">
                        ·
                      </span>
                    </>
                  ) : null}
                  <a href={manifest?.apkUrl ?? releasesUrl} target="_blank" rel="noopener noreferrer">
                    {text('直接下载 APK', 'Direct APK')}
                  </a>
                  <span className="dsrc-android-footer-sep" aria-hidden="true">
                    ·
                  </span>
                  <a href={releasesUrl} target="_blank" rel="noopener noreferrer">
                    GitHub Releases
                  </a>
                </div>
              </>
            ) : null}
          </div>
        </dialog>
      ) : null}
    </>
  )
}
