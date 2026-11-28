import type * as React from 'react'
import type { ClientLocale, Status } from '../model.js'
import { CardIcon, NodeIcon, useText } from './Primitives.js'

type Tone = 'neutral' | 'ok' | 'warn' | 'danger'

/** Three facts about reaching this computer: the entry in use, whether public access is set up, and the route preference. */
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

  let publicStatus: { value: string; tone: Tone } = { value: text('未配置', 'Not set'), tone: 'neutral' }
  const quick = state.quickPublic
  if (quick?.phase === 'ready' && quick.provider) {
    publicStatus =
      viaDomain && state.publicUrlCheck && !state.publicUrlCheck.reachable
        ? { value: text('公网检测未通过', 'Public check failed'), tone: 'danger' }
        : {
            value: quick.provider === 'cloudflared' ? text('临时公网', 'Temporary') : 'Tailscale',
            tone: 'ok',
          }
  } else if (state.mode === 'public' && !publicUrl && !isServiceNode) {
    publicStatus = { value: text('需配置公网域名', 'Domain required'), tone: 'warn' }
  } else if (viaDomain && (certificate?.error || certificateExpired)) {
    publicStatus = { value: text('证书需处理', 'Certificate issue'), tone: 'warn' }
  } else if (viaDomain && state.publicUrlCheck && !state.publicUrlCheck.reachable) {
    publicStatus = { value: text('公网检测未通过', 'Public check failed'), tone: 'danger' }
  } else if (publicUrl || (isServiceNode && currentNode)) {
    publicStatus = { value: text('已配置', 'Configured'), tone: 'ok' }
  }

  const cells = [
    {
      label: text('当前入口', 'Entry'),
      value:
        shown === 'public'
          ? quick?.phase === 'ready' && quick.provider === 'cloudflared'
            ? text('临时公网', 'Temporary')
            : quick?.phase === 'ready' && quick.provider === 'tailscale'
              ? text('Tailscale 公网', 'Tailscale')
              : isServiceNode
                ? text('自托管中继', 'Self-hosted relay')
                : text('公网', 'Public')
          : text('局域网', 'Local network'),
      tone: 'neutral' as Tone,
    },
    { label: text('公网状态', 'Public access'), value: publicStatus.value, tone: publicStatus.tone },
    {
      label: text('线路偏好', 'Route preference'),
      value: state.line === 'public' ? text('公网优先', 'Public first') : text('局域网优先', 'LAN first'),
      tone: 'neutral' as Tone,
    },
  ]

  return (
    <section className="dsrc-surface dsrc-bento-card" data-section="public-summary">
      <div className="dsrc-bento-head">
        <div className="dsrc-card-head">
          <CardIcon tone="teal">
            <NodeIcon />
          </CardIcon>
          <h3>{text('公网与线路', 'Public access & routing')}</h3>
        </div>
        <button type="button" className="dsrc-link-btn" onClick={onOpenPublic}>
          {text('配置公网', 'Set up public')} →
        </button>
      </div>
      <dl className="dsrc-kv-grid">
        {cells.map((cell) => (
          <div key={cell.label} className="dsrc-kv-box">
            <dt className="dsrc-kv-label">{cell.label}</dt>
            <dd className="dsrc-kv-val" data-tone={cell.tone}>
              {cell.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
