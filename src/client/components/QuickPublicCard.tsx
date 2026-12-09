import type * as React from 'react'
import type { ClientLocale, QuickPublicInstallHint, Status } from '../model.js'
import { ActionFeedback, CardIcon, NodeIcon, useText } from './Primitives.js'

interface QuickPublicCardProps {
  state: Status
  disabled: boolean
  workingAction: string
  feedback: { target: string; text: string } | null
  copy: (value: string, target: string) => Promise<void>
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}

const DEFAULT_DOWNLOAD_URLS: Record<QuickPublicInstallHint['provider'], string> = {
  tailscale: 'https://tailscale.com/download',
  cloudflared: 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/',
}

/** One-click public entry: Tailscale Funnel first, a temporary cloudflared tunnel as the fallback. */
export function QuickPublicCard({
  state,
  disabled,
  workingAction,
  feedback,
  copy,
  act,
  locale,
}: QuickPublicCardProps): React.ReactElement {
  const text = useText(locale)
  const qp = state.quickPublic
  const phase = qp?.phase ?? 'idle'
  const busy = phase === 'probing' || phase === 'starting' || phase === 'verifying'

  if (busy) {
    const s1 = phase === 'probing' ? 'active' : 'done'
    const s2 = phase === 'starting' ? 'active' : phase === 'verifying' ? 'done' : ''
    const s3 = phase === 'verifying' ? 'active' : ''
    return (
      <section className="dsrc-quick-card" data-section="quick-public" aria-live="polite">
        <div className="dsrc-quick-head">
          <div className="dsrc-quick-left">
            <CardIcon tone="indigo">
              <NodeIcon />
            </CardIcon>
            <div className="dsrc-quick-title-wrap">
              <h3>{text('正在开启外网连接…', 'Opening public access…')}</h3>
              <div className="dsrc-steps-bar">
                <span className={`dsrc-step-pill ${s1}`}>{text('1. 检查网络工具', '1. Check network tool')}</span>
                <span aria-hidden="true">→</span>
                <span className={`dsrc-step-pill ${s2}`}>{text('2. 建立加密通道', '2. Open encrypted tunnel')}</span>
                <span aria-hidden="true">→</span>
                <span className={`dsrc-step-pill ${s3}`}>{text('3. 核验本机连接', '3. Verify this computer')}</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            className="dsrc-button"
            disabled={!!workingAction}
            onClick={() => void act('quickPublicStop', { cancel: true })}
          >
            {workingAction === 'quickPublicStop' ? text('正在取消…', 'Canceling…') : text('取消', 'Cancel')}
          </button>
        </div>
      </section>
    )
  }

  if (phase === 'ready' && qp?.url) {
    const isTemp = qp.provider === 'cloudflared'
    const url = qp.url
    return (
      <section className="dsrc-quick-card" data-section="quick-public">
        <div className="dsrc-quick-head">
          <div className="dsrc-quick-left">
            <CardIcon tone="teal">
              <NodeIcon />
            </CardIcon>
            <div className="dsrc-quick-title-wrap">
              <div className="dsrc-quick-title-row">
                <h3>
                  {isTemp
                    ? text('临时外网通道已就绪', 'Temporary public access ready')
                    : text('Tailscale 固定外网已就绪', 'Tailscale public access ready')}
                </h3>
                <span className="dsrc-tag dsrc-tag-teal">
                  {isTemp ? text('临时外网通道', 'Temporary tunnel') : text('Tailscale 固定地址', 'Tailscale fixed')}
                </span>
                <span className="dsrc-tag">
                  {isTemp ? text('关闭或重启后失效', 'Cleared on stop/restart') : text('重启后地址不变', 'Persistent')}
                </span>
              </div>
              <span className="dsrc-quick-sub">
                {isTemp
                  ? text(
                      '临时外网地址 · 关闭远程连接或重启 DSH 后需重新扫码',
                      'Temporary address · Rescan after stopping remote control or restarting DSH',
                    )
                  : text(
                      '已保存为固定外网地址，重启后地址不变。',
                      'Saved as your fixed public address across restarts.',
                    )}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="dsrc-button dsrc-stop"
            disabled={disabled}
            onClick={() => void act('quickPublicStop')}
          >
            {text('关闭外网连接', 'Turn off public access')}
          </button>
        </div>
        <div className="dsrc-url-bar">
          <code>{url}</code>
          <div className="dsrc-action-with-feedback">
            <button
              type="button"
              className="dsrc-button"
              onClick={() => {
                void copy(url, 'quick-url')
              }}
            >
              {text('复制', 'Copy')}
            </button>
            <ActionFeedback feedback={feedback} target="quick-url" />
          </div>
        </div>
      </section>
    )
  }

  const hints = qp?.installHints ?? []
  const failed = phase === 'error'
  const tailscaleHint = hints.find((hint) => hint.provider === 'tailscale')
  const cloudflaredHint = hints.find((hint) => hint.provider === 'cloudflared')

  const hintLabel = (hint: QuickPublicInstallHint): string =>
    typeof hint.label === 'string' ? hint.label : text(hint.label.zh, hint.label.en)

  return (
    <section className="dsrc-quick-card" data-section="quick-public">
      <div className="dsrc-quick-head">
        <div className="dsrc-quick-left">
          <CardIcon tone={failed ? 'warm' : hints.length ? 'slate' : 'teal'}>
            <NodeIcon />
          </CardIcon>
          <div className="dsrc-quick-title-wrap">
            <div className="dsrc-quick-title-row">
              <h3>
                {hints.length
                  ? text('选择一个免费外网工具即可开启', 'Pick a free network tool to get started')
                  : text('一键免费开启外网', 'Enable free remote access')}
              </h3>
              {!hints.length ? <span className="dsrc-tag">{text('免域名 · 免服务器', 'No domain or VPS')}</span> : null}
            </div>
            {!failed || hints.length ? (
              <span className="dsrc-quick-sub">
                {qp?.reason ||
                  text(
                    '优先使用本机 Tailscale 固定地址；未安装或未登录时自动启用免费临时外网通道。',
                    'Uses your local Tailscale fixed address first, or automatically opens a free temporary tunnel.',
                  )}
              </span>
            ) : null}
          </div>
        </div>
        <button
          type="button"
          className="dsrc-button dsrc-primary"
          disabled={disabled}
          onClick={() => void act('quickPublicStart')}
        >
          {hints.length || failed ? text('重新检测', 'Check again') : text('一键开启外网', 'Enable remote access')}
        </button>
      </div>
      {failed && !hints.length && qp?.reason ? (
        <p className="dsrc-error" role="alert">
          {qp.reason}
        </p>
      ) : null}
      {hints.length ? (
        <>
          <div className="dsrc-install-cards">
            <article className="dsrc-install-card dsrc-install-card-recommended">
              <div className="dsrc-install-card-head">
                <strong>Tailscale</strong>
                <span className="dsrc-tag dsrc-tag-teal">{text('推荐', 'Recommended')}</span>
              </div>
              <p className="dsrc-install-card-desc">
                {text('免费固定地址，装一次长期省心', 'Free fixed address, set up once')}
              </p>
              <p className="dsrc-muted">
                {text(
                  '1. 安装并登录账号 → 2. 回到此处点击「重新检测」',
                  '1. Install & sign in → 2. Return here and click "Check again"',
                )}
              </p>
              <div className="dsrc-install-card-actions">
                <a
                  className="dsrc-button dsrc-primary"
                  href={tailscaleHint?.downloadUrl || DEFAULT_DOWNLOAD_URLS.tailscale}
                  target="_blank"
                  rel="noreferrer"
                >
                  {text('打开官方下载页 ↗', 'Open official download ↗')}
                </a>
              </div>
            </article>

            <article className="dsrc-install-card">
              <div className="dsrc-install-card-head">
                <strong>{text('Cloudflare 轻量组件', 'Cloudflare Tunnel (cloudflared)')}</strong>
                <span className="dsrc-tag">{text('免注册账号', 'No account')}</span>
              </div>
              <p className="dsrc-install-card-desc">
                {text('免注册账号，适合临时外出', 'No account needed, great for quick trips')}
              </p>
              <p className="dsrc-muted">
                {text(
                  '1. 下载安装组件 → 2. 回到此处点击「重新检测」',
                  '1. Download & install → 2. Return here and click "Check again"',
                )}
              </p>
              <div className="dsrc-install-card-actions">
                <a
                  className="dsrc-button"
                  href={cloudflaredHint?.downloadUrl || DEFAULT_DOWNLOAD_URLS.cloudflared}
                  target="_blank"
                  rel="noreferrer"
                >
                  {text('打开官方下载页 ↗', 'Open official download ↗')}
                </a>
              </div>
            </article>
          </div>

          <details className="dsrc-cli-disclosure" data-section="install-cli">
            <summary>
              <span>{text('我是开发者，复制终端命令安装', 'Developer option: copy terminal install commands')}</span>
            </summary>
            <div className="dsrc-cmd-list">
              {hints.map((hint, index) => (
                <div key={`${hint.provider}-${hint.command}`} className="dsrc-cmd-item">
                  <span className="dsrc-field-label">{hintLabel(hint)}</span>
                  <div className="dsrc-cmd-row">
                    <code className="dsrc-cmd-code">{hint.command}</code>
                    <div className="dsrc-action-with-feedback">
                      <button
                        type="button"
                        className="dsrc-button"
                        onClick={() => {
                          void copy(hint.command, `qp-hint-${index}`)
                        }}
                      >
                        {text('复制', 'Copy')}
                      </button>
                      <ActionFeedback feedback={feedback} target={`qp-hint-${index}`} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </details>
        </>
      ) : null}
    </section>
  )
}
