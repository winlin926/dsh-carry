import type * as React from 'react'
import type { ClientLocale, Status } from '../model.js'
import { CardIcon, NodeIcon, useText } from './Primitives.js'

type Tone = 'neutral' | 'ok' | 'warn' | 'danger'

/** Scenario-based connectivity summary: same Wi-Fi guidance with one-click public CTA, or active remote access channel. */
export function SummaryCard({
  state,
  locale,
  onOpenPublic,
}: {
  state: Status
  locale?: ClientLocale
  onOpenPublic: () => void
}): React.ReactElement {
  const text = useText(locale)
  const currentNode = state.publicNodes?.list.find((entry) => entry.id === state.publicNodes?.current) ?? null
  const publicUrl = state.publicUrl ?? ''
  const isServiceNode = currentNode?.kind === 'service'
  const shown = state.enabled ? (state.entry ?? state.activeMode) : state.mode
  const viaDomain = shown === 'public' && !isServiceNode
  const certificate = state.certificate
  const certificateExpired = !!certificate?.expiresAt && certificate.expiresAt <= Date.now()
  const quick = state.quickPublic
  const quickReady = quick?.phase === 'ready' && !!quick.provider

  let channelLabel = ''
  let tone: Tone = 'neutral'
  let issueNote = ''

  if (quickReady && quick?.provider) {
    channelLabel =
      quick.provider === 'tailscale'
        ? text('Tailscale 固定地址', 'Tailscale fixed address')
        : text('临时外网通道', 'Temporary public tunnel')
    if (viaDomain && state.publicUrlCheck && !state.publicUrlCheck.reachable) {
      tone = 'danger'
      issueNote = text('外网连通性检测未通过', 'Public connectivity check failed')
    } else {
      tone = 'ok'
    }
  } else if (isServiceNode && currentNode) {
    channelLabel = text('自托管中继', 'Self-hosted relay')
    tone = state.serviceNode && !state.serviceNode.connected && state.serviceNode.lastError ? 'danger' : 'ok'
  } else if (publicUrl) {
    channelLabel = text('自定义域名', 'Custom domain')
    if (viaDomain && (certificate?.error || certificateExpired)) {
      tone = 'warn'
      issueNote = text('证书需要处理', 'Certificate needs attention')
    } else if (viaDomain && state.publicUrlCheck && !state.publicUrlCheck.reachable) {
      tone = 'danger'
      issueNote = text('外网连通性检测未通过', 'Public connectivity check failed')
    } else {
      tone = 'ok'
    }
  }

  const publicActive = Boolean(channelLabel)

  return (
    <section className="dsrc-surface dsrc-bento-card" data-section="public-summary">
      <div className="dsrc-bento-head">
        <div className="dsrc-card-head">
          <CardIcon tone="teal">
            <NodeIcon />
          </CardIcon>
          <h3>{text('连接范围', 'Access scope')}</h3>
          {publicActive ? (
            <span className="dsrc-tag" data-tone={tone}>
              {channelLabel}
            </span>
          ) : null}
        </div>
        {publicActive ? (
          <button type="button" className="dsrc-link-btn" onClick={onOpenPublic}>
            {text('管理外网', 'Manage public')} →
          </button>
        ) : null}
      </div>

      {publicActive ? (
        <div className="dsrc-summary-body">
          <p className="dsrc-summary-scope">
            {text(
              '当前范围：任何网络均可连接（同一 Wi‑Fi 自动走高速直连）',
              'Scope: Connect from any network (uses fast direct LAN on same Wi-Fi)',
            )}
          </p>
          {issueNote ? (
            <p className="dsrc-muted" data-tone={tone}>
              {issueNote}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="dsrc-summary-body">
          <p className="dsrc-summary-scope">
            {text('当前范围：同一 Wi‑Fi 扫码即连', 'Scope: Same Wi-Fi scan to connect')}
          </p>
          <button type="button" className="dsrc-summary-cta" onClick={onOpenPublic}>
            {text('离开 Wi‑Fi 也要用？一键免费开启外网 →', 'Need access away from Wi-Fi? Enable free remote access →')}
          </button>
        </div>
      )}
    </section>
  )
}
