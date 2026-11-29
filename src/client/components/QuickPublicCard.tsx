import type * as React from 'react'
import type { ClientLocale, Status } from '../model.js'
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
              <h3>{text('正在开启公网…', 'Opening public access…')}</h3>
              <div className="dsrc-steps-bar">
                <span className={`dsrc-step-pill ${s1}`}>{text('1. 检测环境', '1. Probing')}</span>
                <span aria-hidden="true">→</span>
                <span className={`dsrc-step-pill ${s2}`}>{text('2. 建立通道', '2. Starting')}</span>
                <span aria-hidden="true">→</span>
                <span className={`dsrc-step-pill ${s3}`}>{text('3. 验证指纹', '3. Verifying')}</span>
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
                    ? text('临时公网已就绪', 'Temporary public access ready')
                    : text('Tailscale 固定公网已就绪', 'Tailscale public access ready')}
                </h3>
                <span className="dsrc-tag dsrc-tag-teal">{isTemp ? 'cloudflared' : 'tailscale funnel'}</span>
                <span className="dsrc-tag">
                  {isTemp ? text('关闭或重启后失效', 'Cleared on stop/restart') : text('已保存为固定域名', 'Saved')}
                </span>
              </div>
              <span className="dsrc-quick-sub">
                {isTemp
                  ? text(
                      '授权仅存内存，Cookie 最长 24 小时；要长期固定地址且免费，装一次 Tailscale 后再点一键配置即可。',
                      'In-memory auth only (24h max cookie). Install Tailscale once for a free stable address.',
                    )
                  : text('已写入固定公网域名，重启后域名不变。', 'Saved as your fixed public domain across restarts.')}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="dsrc-button dsrc-stop"
            disabled={disabled}
            onClick={() => void act('quickPublicStop')}
          >
            {isTemp ? text('停止临时公网', 'Stop tunnel') : text('关闭 Funnel', 'Stop Funnel')}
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
                  ? text('未检测到 Tailscale 或 cloudflared', 'Neither Tailscale nor cloudflared found')
                  : text('一键开启公网', 'One-click public access')}
              </h3>
              {!hints.length ? <span className="dsrc-tag">{text('免域名 · 免服务器', 'No domain or VPS')}</span> : null}
            </div>
            {!failed || hints.length ? (
              <span className="dsrc-quick-sub">
                {qp?.reason ||
                  text(
                    '优先检测本机 Tailscale 拿固定域名；未登录时自动降级为 cloudflared 临时公网。',
                    'Uses local Tailscale Funnel first; falls back to a temporary cloudflared tunnel.',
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
          {hints.length || failed ? text('重新检测', 'Retry') : text('一键开启公网', 'Open public access')}
        </button>
      </div>
      {failed && !hints.length && qp?.reason ? (
        <p className="dsrc-error" role="alert">
          {qp.reason}
        </p>
      ) : null}
      {hints.length ? (
        <div className="dsrc-cmd-list">
          {hints.map((hint, index) => (
            <div key={hint.command} className="dsrc-cmd-item">
              <span className="dsrc-field-label">{hint.label}</span>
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
      ) : null}
    </section>
  )
}
