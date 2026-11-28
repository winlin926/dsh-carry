import type * as React from 'react'
import { address, type ClientLocale, type Status } from '../model.js'
import { ActionFeedback, InlineNotice, useText, type Feedback } from './Primitives.js'

export type ConnectionState = 'ready' | 'blocked' | 'busy' | 'loading' | 'error' | 'off'

interface MainConnectionCardProps {
  state: Status | null
  feedback: Feedback
  workingAction: string
  disabled: boolean
  expired: boolean
  domainBlocked: boolean
  connectionState: ConnectionState
  locale?: ClientLocale
  refresh: () => void
  refreshCode: () => void
  start: () => void
  stopConnection: () => void
  openPublic: (focusDomain?: boolean) => void
  copy: (value: string, target: string) => Promise<void> | void
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
}

/**
 * The pairing hero: QR, status, primary switch, pair link and the small automatic-start control.
 * Everything else about the connection has moved to the summary cards or the public tab.
 */
export function MainConnectionCard({
  state,
  feedback,
  workingAction,
  disabled,
  expired,
  domainBlocked,
  connectionState,
  locale,
  refresh,
  refreshCode,
  start,
  stopConnection,
  openPublic,
  copy,
  act,
}: MainConnectionCardProps): React.ReactElement {
  const text = useText(locale)

  if (!state) {
    return (
      <section className="dsrc-hero-card dsrc-loading" data-section="connection" aria-busy="true">
        <span className="dsrc-loading-mark" aria-hidden="true" />
        <div>
          <strong>{text('正在读取远程连接', 'Reading remote status')}</strong>
          <p className="dsrc-muted">
            {text('如果一直停留在这里，可以重试。', 'Retry if this does not finish.')}
            <button type="button" className="dsrc-ghost" onClick={refresh}>
              {text('重试', 'Retry')}
            </button>
          </p>
        </div>
      </section>
    )
  }

  const online = state.devices.filter((device) => device.online).length
  const firstLink = state.links[0]
  const firstURL = firstLink ? (firstLink.url ?? address(firstLink.base)) : ''
  const others = state.links.slice(1)
  const busy = workingAction === 'start' || workingAction === 'stop' || workingAction === 'refresh'
  const lanCertificate = state.lanTls
  const pendingIdentity = state.publicNodes?.list.find((node) => node.pending && node.identityChange) ?? null

  const strong = !state.local
    ? state.enabled
      ? text('远程连接已开启', 'Remote Control is on')
      : text('远程连接未开启', 'Remote Control is off')
    : busy
      ? text('正在处理…', 'Working…')
      : state.enabled
        ? online
          ? text('设备已连接', 'Device connected')
          : text('等待手机扫码连接', 'Waiting for a scan')
        : domainBlocked
          ? text('需要固定公网域名', 'Fixed domain required')
          : text('远程连接已关闭', 'Remote Control is off')

  const brief = (
    <div className="dsrc-brief">
      <div className="dsrc-hero-status">
        <strong>{strong}</strong>
        <span className="dsrc-tag">{`${text('端口', 'Port')} ${state.gatewayPort}`}</span>
      </div>

      {domainBlocked ? (
        <InlineNotice tone="warn" action={{ label: text('配置域名', 'Set domain'), onClick: () => openPublic(true) }}>
          {text(
            '“公网连接”需要固定公网域名，请先在“网络与公网”里填写。',
            'Public connections need a fixed domain; add it under Network & public.',
          )}
        </InlineNotice>
      ) : null}

      {pendingIdentity ? (
        <InlineNotice tone="danger" action={{ label: text('去确认', 'Review'), onClick: () => openPublic() }}>
          {text(
            `公网节点「${pendingIdentity.name}」的身份已变化，请在“网络与公网”中重新确认；确认前不会通过该节点连接。`,
            `The identity of public node "${pendingIdentity.name}" changed. Reconfirm it under Network & public; it stays unused until then.`,
          )}
        </InlineNotice>
      ) : null}

      {state.pairingFailure ? (
        <InlineNotice tone="danger">
          {text('配对被拒绝', 'Pairing declined')}（{state.pairingFailure.name}）：
          {state.pairingFailure.reason}
        </InlineNotice>
      ) : null}

      {state.error ? <InlineNotice tone="danger">{state.error}</InlineNotice> : null}

      {lanCertificate && (lanCertificate.error || (lanCertificate.expiresAt ?? 0) < Date.now() + 36e5 * 12) ? (
        <InlineNotice tone={lanCertificate.error ? 'danger' : 'warn'}>
          {lanCertificate.error
            ? text(`局域网 HTTPS 异常：${lanCertificate.error}`, `LAN HTTPS problem: ${lanCertificate.error}`)
            : text(
                '局域网证书即将到期，请在外部续期后，在本机连接设置中重载。',
                'The LAN certificate is expiring. Renew it outside, then reload it in advanced network settings.',
              )}
        </InlineNotice>
      ) : null}

      {state.activeMode === 'public' && state.entry === 'lan' ? (
        <InlineNotice tone="warn" action={{ label: text('检查公网', 'Check public'), onClick: () => openPublic() }}>
          {text(
            '正在检测公网入口。当前二维码可在同一 Wi‑Fi 使用。',
            'Probing the public entry. The QR code works on the same Wi‑Fi meanwhile.',
          )}
        </InlineNotice>
      ) : null}

      <div className="dsrc-connection-actions">
        {state.enabled ? (
          <button type="button" className="dsrc-button dsrc-stop" disabled={disabled} onClick={stopConnection}>
            {workingAction === 'stop' ? text('正在关闭…', 'Stopping…') : text('关闭远程连接', 'Turn off')}
          </button>
        ) : (
          <button type="button" className="dsrc-button dsrc-primary" disabled={disabled} onClick={start}>
            {workingAction === 'start'
              ? text('正在开启…', 'Starting…')
              : domainBlocked
                ? text('先配置域名', 'Set domain first')
                : text('开启远程连接', 'Turn on')}
          </button>
        )}
      </div>

      {firstURL && !expired ? (
        <div className="dsrc-url-bar">
          <code>{firstURL}</code>
          <button type="button" className="dsrc-ghost" onClick={() => void copy(firstURL, 'pair')}>
            {text('复制', 'Copy')}
            <ActionFeedback feedback={feedback} target="pair" />
          </button>
        </div>
      ) : null}

      {state.local ? (
        <div className="dsrc-hero-controls">
          <label className="dsrc-toggle">
            <input
              type="checkbox"
              checked={state.autoStart}
              disabled={disabled}
              onChange={(event) => void act('preferences', { autoStart: event.currentTarget.checked })}
            />
            <span>{text('随 DSH 自动开启', 'Start with DSH')}</span>
          </label>
          {others.length ? (
            <details className="dsrc-networks">
              <summary>{`${text('其他网卡', 'Other adapters')}（${others.length}）`}</summary>
              <div className="dsrc-nic-panel">
                {others.map((link) => {
                  const url = link.url ?? address(link.base)
                  const target = `nic:${link.base}`
                  return (
                    <button
                      key={link.base}
                      type="button"
                      className="dsrc-nic-chip"
                      onClick={() => void copy(url, target)}
                    >
                      <span>{url}</span>
                      <ActionFeedback feedback={feedback} target={target} />
                    </button>
                  )
                })}
              </div>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  )

  return (
    <section
      className="dsrc-hero-card"
      data-section="connection"
      data-state={connectionState}
      aria-label={text('远程连接', 'Remote connection')}
    >
      {state.local ? (
        <div className="dsrc-hero-grid">
          <div className="dsrc-scan">
            <div
              className="dsrc-code"
              data-ready={state.enabled && !!state.qr && !expired && !domainBlocked}
              data-expired={expired}
            >
              {state.qr && state.enabled && !expired ? (
                <img src={state.qr} alt={text('连接二维码', 'Pairing QR code')} />
              ) : (
                <span className="dsrc-placeholder">
                  {busy
                    ? text('正在生成二维码', 'Preparing the QR code')
                    : expired
                      ? text('二维码已过期', 'QR code expired')
                      : domainBlocked
                        ? text('需要固定公网域名', 'Fixed domain required')
                        : text('开启后显示二维码', 'Enable to show the QR code')}
                </span>
              )}
            </div>
            <button
              type="button"
              className="dsrc-ghost dsrc-code-refresh"
              disabled={disabled || !state.enabled}
              onClick={refreshCode}
            >
              {text('刷新二维码', 'Refresh code')}
              <ActionFeedback feedback={feedback} target="qr" />
            </button>
            <span className="dsrc-muted dsrc-scan-entry">
              {state.entry === 'public' ? text('公网入口', 'Public entry') : text('局域网入口', 'LAN entry')}
            </span>
          </div>
          {brief}
        </div>
      ) : (
        brief
      )}
    </section>
  )
}
