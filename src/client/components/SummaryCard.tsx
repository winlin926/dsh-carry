import type * as React from 'react'
import { useText } from './Primitives.js'
import type { ClientLocale, PublicNode, Status } from '../model.js'

export interface PublicSummaryCardProps {
  state: Status | null
  shown: string | undefined
  currentNode: PublicNode | null
  publicUrl: string
  locale?: ClientLocale
  onOpenPublic: () => void
}

/** Compact answer to “is this reachable from elsewhere”, with the way into the public tab. */
export function PublicSummaryCard({
  state,
  shown,
  currentNode,
  publicUrl,
  locale,
  onOpenPublic,
}: PublicSummaryCardProps): React.ReactElement {
  const text = useText(locale)
  const service = currentNode?.kind === 'service'
  const entry = !state?.enabled
    ? { text: text('未开启', 'Off'), tone: 'neutral' }
    : shown === 'public'
      ? { text: service ? text('中继入口', 'Relay entry') : text('公网入口', 'Public entry'), tone: 'ok' }
      : { text: text('局域网直连', 'LAN direct'), tone: 'ok' }
  const publicState =
    state?.quickPublic?.phase === 'ready'
      ? state.quickPublic.provider === 'tailscale'
        ? { text: text('Tailscale 公网', 'Tailscale public'), tone: 'ok' }
        : { text: text('临时公网', 'Temporary public'), tone: 'ok' }
      : service
        ? { text: text('中继已启用', 'Relay on'), tone: 'ok' }
        : publicUrl
          ? { text: text('固定公网', 'Fixed public'), tone: 'ok' }
          : { text: text('未配置', 'Not set'), tone: 'warn' }
  const line =
    state?.line === 'public'
      ? { text: text('公网优先', 'Public first'), tone: 'neutral' }
      : { text: text('局域网优先', 'LAN first'), tone: 'neutral' }

  return (
    <section className="dsrc-surface dsrc-bento-card" data-section="public-summary">
      <header className="dsrc-card-head">
        <span className="dsrc-card-title">{text('公网与线路', 'Public & routing')}</span>
        <button type="button" className="dsrc-link-btn" onClick={onOpenPublic}>
          {text('配置公网 →', 'Configure →')}
        </button>
      </header>
      <dl className="dsrc-kv-grid">
        <div className="dsrc-kv-box">
          <dt>{text('当前入口', 'Entry')}</dt>
          <dd data-tone={entry.tone}>{entry.text}</dd>
        </div>
        <div className="dsrc-kv-box">
          <dt>{text('公网状态', 'Public')}</dt>
          <dd data-tone={publicState.tone}>{publicState.text}</dd>
        </div>
        <div className="dsrc-kv-box">
          <dt>{text('线路偏好', 'Line')}</dt>
          <dd data-tone={line.tone}>{line.text}</dd>
        </div>
      </dl>
    </section>
  )
}
