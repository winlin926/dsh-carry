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
import { clientText, copyText, localizedMessage, type ClientLocale } from '../model.js'
import { InlineNotice, useText } from './Primitives.js'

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

export function formatAndroidSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${Math.round(bytes)} B`
}

export function shortAndroidDigest(value: string): string {
  return value.length > 20 ? `${value.slice(0, 16)}…` : value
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
  | { phase: 'error'; message: string; lan: AndroidLanAvailability; releasesUrl: string }

type LanState =
  | { phase: 'idle' | 'loading' }
  | { phase: 'ready'; download: AndroidLanDownloadInfo }
  | { phase: 'error'; message: string }

export function AndroidAppDialog({ locale }: AndroidAppDialogProps): React.ReactElement {
  const text = useText(locale)
  const [open, setOpen] = React.useState(false)
  const [info, setInfo] = React.useState<InfoState>({ phase: 'idle' })
  const [lan, setLan] = React.useState<LanState>({ phase: 'idle' })
  const [qrDataUrl, setQrDataUrl] = React.useState('')
  const [qrError, setQrError] = React.useState('')
  const [copied, setCopied] = React.useState('')
  const [now, setNow] = React.useState(() => Date.now())
  const requestRef = React.useRef(0)
  const lanRequestRef = React.useRef(0)
  const dialogRef = React.useRef<HTMLDialogElement>(null)
  const closeRef = React.useRef<HTMLButtonElement>(null)
  const titleId = React.useId()
  const descId = React.useId()

  const loadInfo = React.useCallback(() => {
    const ticket = ++requestRef.current
    lanRequestRef.current += 1
    setInfo({ phase: 'loading' })
    setLan({ phase: 'idle' })
    setCopied('')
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
          message: clientText(locale, result.localized.zh, result.localized.en),
          lan: result.lan,
          releasesUrl: result.releasesUrl,
        })
      })
      .catch((failure) => {
        if (ticket !== requestRef.current) return
        setInfo({
          phase: 'error',
          message:
            failure instanceof Error
              ? failure.message
              : clientText(
                  locale,
                  '获取 Android App 信息失败，请稍后重试。',
                  'Could not load Android App information. Please try again.',
                ),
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
    setQrDataUrl('')
    setQrError('')
    setCopied('')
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
  const lanActive = lanDownload !== undefined && !lanExpired
  const qrTarget = lanDownload && !lanExpired ? lanDownload.url : (manifest?.apkUrl ?? '')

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
              '二维码生成失败，请使用下方 GitHub 链接下载。',
              'Could not generate the QR code. Use the GitHub link below instead.',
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
          setLan({ phase: 'ready', download: result })
          return
        }
        setLan({
          phase: 'error',
          message:
            localizedMessage(result?.localized, undefined, locale) ??
            clientText(locale, '准备局域网下载失败，请重试。', 'Could not prepare the LAN download. Please try again.'),
        })
      })
      .catch((failure) => {
        if (ticket !== lanRequestRef.current) return
        setLan({
          phase: 'error',
          message:
            failure instanceof Error
              ? failure.message
              : clientText(
                  locale,
                  '准备局域网下载失败，请重试。',
                  'Could not prepare the LAN download. Please try again.',
                ),
        })
      })
  }

  const copyDigest = (value: string) => {
    void copyText(value).then((ok) => setCopied(ok ? 'copied' : 'failed'))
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

  const onDialogKeyDown = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent?.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    closeDialog()
  }

  return (
    <>
      <button
        type="button"
        className="dsrc-android-app-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={text('下载 Android App', 'Download the Android App')}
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
        <span>Android App</span>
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
          <div className="dsrc-android-dialog-body">
            <header className="dsrc-android-head">
              <span className="dsrc-android-eyebrow">Android App</span>
              <h3 id={titleId}>{text('下载 Android App', 'Download the Android App')}</h3>
              <p id={descId}>
                {text(
                  '用手机扫码安装。可通过 GitHub 直连下载，或在远程连接开启后通过电脑局域网高速中转。',
                  'Scan with your phone to install. Download directly from GitHub, or use the computer LAN relay when Remote Control is on.',
                )}
              </p>
            </header>

            {info.phase === 'loading' || info.phase === 'idle' ? (
              <div className="dsrc-android-state" role="status" aria-live="polite">
                <span className="dsrc-loading-mark" aria-hidden="true" />
                <span>{text('正在获取 Android App 信息…', 'Loading Android App information…')}</span>
              </div>
            ) : null}

            {info.phase === 'error' ? (
              <>
                <InlineNotice tone="danger" action={{ label: text('重试', 'Retry'), onClick: loadInfo }}>
                  {info.message}
                </InlineNotice>
                <p className="dsrc-android-fallback">
                  {text('也可以直接前往 GitHub Releases 查看：', 'You can also check GitHub Releases directly:')}{' '}
                  <a href={releasesUrl} target="_blank" rel="noopener noreferrer">
                    GitHub Releases
                  </a>
                </p>
              </>
            ) : null}

            {info.phase === 'not-published' ? (
              <div className="dsrc-android-empty" role="status">
                <strong>{text('正式签名包尚未发布', 'Signed release not published yet')}</strong>
                <p>
                  {text(
                    '正式签名包尚未发布。发布后这里会显示版本信息与下载二维码，请先关注 GitHub Releases。',
                    'No signed Android package has been published yet. Version details and a download QR code will appear here after release; check GitHub Releases for now.',
                  )}
                </p>
                {lanReason ? <p className="dsrc-android-lan-unavailable">{lanReason}</p> : null}
                <a
                  href={releasesUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dsrc-button dsrc-android-link-btn"
                >
                  {text('前往 GitHub Releases', 'Open GitHub Releases')}
                </a>
              </div>
            ) : null}

            {info.phase === 'available' && manifest ? (
              <>
                <dl className="dsrc-android-meta">
                  <div>
                    <dt>{text('版本', 'Version')}</dt>
                    <dd>
                      v{manifest.versionName}
                      <span className="dsrc-android-code"> ({manifest.versionCode})</span>
                    </dd>
                  </div>
                  <div>
                    <dt>{text('大小', 'Size')}</dt>
                    <dd>{formatAndroidSize(manifest.size)}</dd>
                  </div>
                  <div>
                    <dt>SHA-256</dt>
                    <dd>
                      <code title={manifest.sha256}>{shortAndroidDigest(manifest.sha256)}</code>
                      <button
                        type="button"
                        className="dsrc-android-copy"
                        title={manifest.sha256}
                        onClick={() => copyDigest(manifest.sha256)}
                      >
                        {copied === 'copied'
                          ? text('已复制', 'Copied')
                          : copied === 'failed'
                            ? text('复制失败', 'Copy failed')
                            : text('复制完整摘要', 'Copy full digest')}
                      </button>
                    </dd>
                  </div>
                </dl>
                <p className="dsrc-android-notes">{clientText(locale, manifest.notes.zh, manifest.notes.en)}</p>

                {lan.phase === 'error' ? <InlineNotice tone="warn">{lan.message}</InlineNotice> : null}

                <div className="dsrc-android-qr-card" data-mode={lanActive ? 'lan' : 'github'}>
                  <div className="dsrc-android-qr-head">
                    <strong>
                      {lanActive
                        ? text('电脑局域网高速下载', 'Fast download over computer LAN')
                        : text('GitHub 直连下载', 'Direct GitHub download')}
                    </strong>
                    {lanActive ? (
                      <span className="dsrc-android-pill is-lan">{text('局域网', 'LAN')}</span>
                    ) : (
                      <span className="dsrc-android-pill">GitHub</span>
                    )}
                  </div>
                  <div className="dsrc-android-qr-box">
                    {qrDataUrl ? (
                      <img
                        src={qrDataUrl}
                        alt={
                          lanActive
                            ? text('局域网下载二维码', 'LAN download QR code')
                            : text('GitHub 直连下载二维码', 'GitHub direct download QR code')
                        }
                      />
                    ) : qrError ? null : (
                      <div className="dsrc-android-qr-placeholder" role="status">
                        {text('正在生成二维码…', 'Generating QR code…')}
                      </div>
                    )}
                  </div>
                  {qrError ? (
                    <p className="dsrc-android-qr-error" role="alert">
                      {qrError}
                    </p>
                  ) : null}
                  {lanExpired ? (
                    <p className="dsrc-android-qr-error" role="status">
                      {text(
                        '局域网下载链接已过期，请重新生成或使用 GitHub 直连。',
                        'The LAN download link expired. Generate a new link or use the GitHub direct download.',
                      )}
                    </p>
                  ) : null}
                  {lanActive ? (
                    <>
                      <p className="dsrc-android-expiry">
                        {text(
                          `有效期至 ${formatExpiryTime(lanDownload.expiresAt, locale)}（30 分钟内有效，仅限本机局域网）`,
                          `Valid until ${formatExpiryTime(lanDownload.expiresAt, locale)} (within 30 minutes, this LAN only)`,
                        )}
                      </p>
                      <p className="dsrc-android-hint">
                        {text(
                          '请确保手机与电脑连接到同一局域网。链接仅供本次下载使用，过期或重新生成后旧二维码立即失效。',
                          'Make sure your phone and computer are on the same LAN. The link is for this download only; old QR codes expire or are replaced immediately.',
                        )}
                      </p>
                    </>
                  ) : (
                    <p className="dsrc-android-hint">
                      {text(
                        '扫码打开 GitHub Release 下载 APK；如手机访问 GitHub 较慢，可在下方切换到电脑局域网中转。',
                        'Scan to open the GitHub release APK. If GitHub is slow on your phone, switch to the computer LAN relay below.',
                      )}
                    </p>
                  )}
                </div>

                {lanAvailable ? (
                  <div className="dsrc-android-lan-actions">
                    <button
                      type="button"
                      className="dsrc-button dsrc-primary dsrc-android-lan-btn"
                      data-action="prepare-lan-download"
                      disabled={lan.phase === 'loading'}
                      aria-busy={lan.phase === 'loading'}
                      onClick={prepareLan}
                    >
                      {lan.phase === 'loading'
                        ? text('正在准备局域网下载…', 'Preparing LAN download…')
                        : lanDownload
                          ? text('重新生成局域网下载链接', 'Generate a new LAN download link')
                          : text('通过电脑局域网中转下载', 'Download via computer LAN relay')}
                    </button>
                    {lanActive ? (
                      <button
                        type="button"
                        className="dsrc-button dsrc-android-direct-btn"
                        onClick={() => setLan({ phase: 'idle' })}
                      >
                        {text('改用 GitHub 直连', 'Use GitHub direct download')}
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <p className="dsrc-android-lan-unavailable">
                    {lanReason ??
                      text(
                        '开启远程连接并连接局域网后，可使用电脑局域网高速中转下载。',
                        'Turn on Remote Control while connected to a LAN to use the faster LAN relay download.',
                      )}
                  </p>
                )}

                <div className="dsrc-android-footer">
                  <a href={manifest.apkUrl} target="_blank" rel="noopener noreferrer">
                    {text('打开 GitHub 直连下载', 'Open direct GitHub download')}
                  </a>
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
