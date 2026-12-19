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
import { clientText, localizedMessage, type ClientLocale } from '../model.js'
import { useText } from './Primitives.js'

const MANAGE_ROUTE = '/api/dsh-remote-connect/manage'
const INFO_REQUEST_TIMEOUT_MS = 20_000
const PREPARE_REQUEST_TIMEOUT_MS = 180_000

type AndroidManageAction = 'androidAppInfo' | 'androidAppPrepareLan'

/** POST to the same Host manage route used by model.ts `command()`, but preserving Android result shapes. */
export async function requestAndroidManage<T extends { ok?: boolean; localized?: LocalizedText; error?: string }>(
  action: AndroidManageAction,
  locale?: ClientLocale,
  timeoutMs = action === 'androidAppPrepareLan' ? PREPARE_REQUEST_TIMEOUT_MS : INFO_REQUEST_TIMEOUT_MS,
): Promise<T> {
  const transport =
    (globalThis as unknown as { __DSH_TRANSPORT__?: { fetch?: typeof fetch } }).__DSH_TRANSPORT__?.fetch ?? fetch
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined
  let response: Response
  try {
    response = await transport(MANAGE_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action }),
      ...(controller ? { signal: controller.signal } : {}),
    })
  } catch (failure) {
    const name = (failure as { name?: string } | null)?.name
    throw new Error(
      name === 'AbortError' || name === 'TimeoutError'
        ? clientText(locale, '请求超时，请检查网络后重试。', 'The request timed out. Check your network and try again.')
        : clientText(locale, '无法连接到电脑，请稍后重试。', 'Could not reach the computer. Please try again.'),
    )
  } finally {
    if (timer) clearTimeout(timer)
  }
  let parsed: unknown
  try {
    parsed = await response.json()
  } catch {
    parsed = undefined
  }
  const data =
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined
  const localized =
    data &&
    typeof data.localized === 'object' &&
    data.localized !== null &&
    typeof (data.localized as Record<string, unknown>).zh === 'string' &&
    typeof (data.localized as Record<string, unknown>).en === 'string'
      ? clientText(locale, (data.localized as LocalizedText).zh, (data.localized as LocalizedText).en)
      : undefined
  if (!response.ok) {
    throw new Error(
      localized ??
        (typeof data?.error === 'string' && data.error ? data.error : undefined) ??
        clientText(locale, `请求失败（HTTP ${response.status}）`, `Request failed (HTTP ${response.status})`),
    )
  }
  if (!data) {
    throw new Error(clientText(locale, '电脑返回了无法识别的响应。', 'The computer returned an unrecognized response.'))
  }
  return data as unknown as T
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
  | { phase: 'error'; lan: AndroidLanAvailability; releasesUrl: string }

type LanState =
  | { phase: 'idle' | 'loading' }
  | { phase: 'ready'; download: AndroidLanDownloadInfo }
  | { phase: 'error'; message: string }

type DownloadChannel = 'github' | 'lan'

function RefreshGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  )
}

export function AndroidAppDialog({ locale }: AndroidAppDialogProps): React.ReactElement {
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
          lan: result.lan,
          releasesUrl: result.releasesUrl,
        })
      })
      .catch(() => {
        if (ticket !== requestRef.current) return
        setInfo({ phase: 'error', lan: { available: false }, releasesUrl: ANDROID_APP_RELEASES_URL })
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
  const lanExpired = lanDownload !== undefined && now >= lanDownload.expiresAt
  const qrTarget =
    channel === 'lan'
      ? (lanDownload?.url ?? lastLanDownloadRef.current?.url ?? manifest?.apkUrl ?? '')
      : (manifest?.apkUrl ?? '')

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

  const releasesUrl =
    info.phase === 'available' || info.phase === 'not-published' || info.phase === 'error'
      ? info.releasesUrl
      : ANDROID_APP_RELEASES_URL
  const lanReason =
    (info.phase === 'available' || info.phase === 'not-published' || info.phase === 'error') && info.lan.reason
      ? localizedMessage(info.lan.reason, undefined, locale)
      : undefined
  const lanAvailable = info.phase === 'available' && info.lan.available
  const lanDisabledTitle = lanReason ?? text('开启远程连接后可用', 'Available when Remote Control is on')
  const lanPreparing = channel === 'lan' && lan.phase === 'loading'
  const lanFailed = channel === 'lan' && lan.phase === 'error'
  const lanExpiredOnLan = channel === 'lan' && lanExpired
  const dimmed = lanPreparing || lanFailed || lanExpiredOnLan
  const activeLanDownload = channel === 'lan' && lan.phase === 'ready' && !lanExpired ? lanDownload : undefined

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
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x={6} y={2.5} width={12} height={19} rx={2.6} />
          <path d="M12 18h.01" />
        </svg>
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
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.7}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x={6} y={2.5} width={12} height={19} rx={2.5} />
          <path d="M12 18h.01" />
        </svg>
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

            {info.phase === 'not-published' ? (
              <div className="dsrc-android-state-box" role="status">
                <div className="dsrc-android-state-icon" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.7}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
                  </svg>
                </div>
                <div className="dsrc-android-state-title">{text('暂未发布安装包', 'Not published yet')}</div>
                <div className="dsrc-android-state-desc">
                  {text(
                    '正式版发布后，这里会自动显示下载二维码。',
                    'A download QR code will appear here once released.',
                  )}
                </div>
                <a href={releasesUrl} target="_blank" rel="noopener noreferrer" className="dsrc-android-pill-btn">
                  {text('前往 GitHub Releases', 'Open GitHub Releases')}
                </a>
              </div>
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
                    {text('请检查网络连接后重试。', 'Check your connection and try again.')}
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

            {info.phase === 'available' && manifest ? (
              <>
                <div
                  className="dsrc-android-seg"
                  data-active={channel}
                  role="tablist"
                  aria-label={text('下载方式', 'Download method')}
                >
                  <button
                    type="button"
                    role="tab"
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
                      <span className="dsrc-android-overlay-hint">{text('正在准备局域网通道…', 'Preparing LAN…')}</span>
                    </div>
                  ) : lanExpiredOnLan ? (
                    <div className="dsrc-android-qr-overlay" role="status">
                      <button
                        type="button"
                        className="dsrc-android-overlay-btn"
                        data-action="regenerate-lan-download"
                        onClick={prepareLan}
                      >
                        <RefreshGlyph />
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
                        <RefreshGlyph />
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
                    <span>{text('直接从 GitHub 下载安装包', 'Download directly from GitHub')}</span>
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
                        <RefreshGlyph />
                      </button>
                    </>
                  ) : (
                    <span>{text('局域网临时链接已失效', 'LAN link expired')}</span>
                  )}
                </div>

                <div className="dsrc-android-footer">
                  <span>v{manifest.versionName}</span>
                  <span className="dsrc-android-footer-sep" aria-hidden="true">
                    ·
                  </span>
                  <a href={manifest.apkUrl} target="_blank" rel="noopener noreferrer">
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
