import * as React from 'react'
import { address, nodeHost, type ClientLocale, type PublicNode, type RemoteSnapshot, type Status } from '../model.js'
import { ActionFeedback, InlineNotice, useText } from './Primitives.js'

interface MainConnectionCardProps {
  state: Status | null
  remote: RemoteSnapshot | null
  statusError: string
  feedback: { target: string; text: string } | null
  workingAction: string
  disabled: boolean
  expired: boolean
  domainBlocked: boolean
  connectionState: string
  connectionLabel: string
  shown: 'lan' | 'public' | undefined
  currentNode: PublicNode | null
  locale?: ClientLocale
  refresh: () => Promise<void>
  refreshCode: () => void
  start: () => void
  stopConnection: () => void
  openPublic: (focus?: boolean) => void
  copy: (value: string, target: string) => Promise<void>
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
}

/** Hero card: the pairing QR code, the on/off switch, the pairing link and the startup preference. */
export function MainConnectionCard(props: MainConnectionCardProps): React.ReactElement {
  const {
    state,
    remote,
    statusError,
    feedback,
    workingAction,
    disabled,
    expired,
    domainBlocked,
    connectionState,
    connectionLabel,
    shown,
    currentNode,
    locale,
    refresh,
    refreshCode,
    start,
    stopConnection,
    openPublic,
    copy,
    act,
  } = props
  const text = useText(locale)
  const [showNics, setShowNics] = React.useState(false)

  if (!state) {
    return (
      <section className="dsrc-surface dsrc-loading" aria-busy={!statusError} role="status">
        <span className="dsrc-loading-mark" aria-hidden="true" />
        <div>
          <h3>
            {statusError
              ? text('暂时无法读取状态', 'Status unavailable')
              : text('正在读取远程连接', 'Checking Remote Control')}
          </h3>
          <p className="dsrc-note">
            {statusError ||
              text(
                '正在获取连接方式、二维码与授权设备…',
                'Loading the connection details, QR code, and authorized devices…',
              )}
          </p>
        </div>
        {statusError ? (
          <button
            type="button"
            className="dsrc-button"
            onClick={() => {
              void refresh()
            }}
          >
            {text('重试', 'Retry')}
          </button>
        ) : null}
      </section>
    )
  }

  const identityChangePending = currentNode?.identityChange ?? null
  const lanCertificate = state.lanTls
  const lanCertificateDue = !!lanCertificate?.expiresAt && lanCertificate.expiresAt - Date.now() <= 30 * 24 * 3600_000
  const firstURL = state.links[0]?.url
  const otherLinks = state.links.slice(1)
  const online = state.devices.filter((device) => device.online).length

  const strong = remote
    ? connectionLabel
    : state.busy
      ? text('正在启动连接…', 'Starting the connection…')
      : state.enabled
        ? online
          ? text(`${online} 台设备在线`, `${online} device${online === 1 ? '' : 's'} online`)
          : text('等待扫码连接', 'Waiting for a scan')
        : domainBlocked
          ? text('还差一个固定公网域名', 'Set up a fixed public domain')
          : text('远程连接已关闭', 'Remote Control is off')

  const brief = (
    <div className="dsrc-hero-main">
      <div className="dsrc-hero-top">
        <div className="dsrc-hero-status">
          <strong>{strong}</strong>
          <span className={state.enabled ? 'dsrc-tag dsrc-tag-teal' : 'dsrc-tag'}>
            {state.enabled ? `${text('端口', 'Port')} ${state.gatewayPort}` : text('未监听', 'Not listening')}
          </span>
        </div>
        {state.enabled ? (
          <button type="button" className="dsrc-button dsrc-stop" disabled={disabled} onClick={stopConnection}>
            {workingAction === 'stop'
              ? text('正在关闭…', 'Disabling…')
              : text('关闭远程连接', 'Disable Remote Control')}
          </button>
        ) : (
          <button type="button" className="dsrc-button dsrc-primary" disabled={disabled} onClick={start}>
            {state.busy || workingAction === 'start'
              ? text('正在开启…', 'Enabling…')
              : domainBlocked
                ? text('先配置域名', 'Set up a domain')
                : text('开启远程连接', 'Enable Remote Control')}
          </button>
        )}
      </div>

      {state.local ? (
        firstURL && !expired ? (
          <div className="dsrc-url-bar">
            <code title={firstURL}>{address(firstURL)}</code>
            <div className="dsrc-action-with-feedback">
              <button
                type="button"
                className="dsrc-button"
                onClick={() => {
                  void copy(firstURL, firstURL)
                }}
              >
                {text('复制', 'Copy')}
              </button>
              <ActionFeedback feedback={feedback} target={firstURL} />
            </div>
          </div>
        ) : (
          <div className="dsrc-url-bar">
            <code className="dsrc-url-placeholder">
              {text('开启远程连接后生成配对地址', 'Turn on Remote Control to get the pairing address')}
            </code>
            <button type="button" className="dsrc-button" disabled>
              {text('复制', 'Copy')}
            </button>
          </div>
        )
      ) : null}

      {state.local ? (
        <>
          <div className="dsrc-hero-controls">
            <label className="dsrc-switch-label">
              <input
                type="checkbox"
                checked={state.autoStart}
                disabled={disabled}
                onChange={(event) => {
                  void act('preferences', { autoStart: event.target.checked })
                }}
              />
              <span className="dsrc-switch" aria-hidden="true" />
              <span>{text('随 DSH 自动开启', 'Enable when DSH starts')}</span>
            </label>
            {otherLinks.length ? (
              <button
                type="button"
                className="dsrc-mini-btn"
                aria-expanded={showNics}
                onClick={() => setShowNics(!showNics)}
              >
                {text(
                  `手机扫不开？换一个地址（${otherLinks.length}）`,
                  `Can't connect after scanning? Try another address (${otherLinks.length})`,
                )}
                <span aria-hidden="true">{showNics ? '▴' : '▾'}</span>
              </button>
            ) : null}
          </div>
          {showNics && otherLinks.length ? (
            <div className="dsrc-nic-panel">
              {otherLinks.map((link) => (
                <span key={link.base} className="dsrc-action-with-feedback">
                  <button
                    type="button"
                    className="dsrc-nic-chip"
                    aria-label={text(`用 ${address(link.base)} 显示二维码`, `Show QR code for ${address(link.base)}`)}
                    disabled={disabled}
                    onClick={() => {
                      void act('selectLanAddress', { base: link.base })
                    }}
                  >
                    {address(link.base)}
                  </button>
                  <button
                    type="button"
                    className="dsrc-mini-btn"
                    aria-label={text(
                      `复制 ${address(link.base)} 的配对链接`,
                      `Copy pairing link for ${address(link.base)}`,
                    )}
                    disabled={!link.url || expired}
                    onClick={() => {
                      if (link.url) void copy(link.url, link.base)
                    }}
                  >
                    {text('复制', 'Copy')}
                  </button>
                  <ActionFeedback feedback={feedback} target={link.base} />
                </span>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      {state.local && domainBlocked ? (
        <InlineNotice
          tone="warn"
          action={{ label: text('配置域名', 'Configure domain'), onClick: () => openPublic(true) }}
        >
          {text(
            '“公网连接”需要固定公网域名，请在“网络与公网”里填写。',
            'Public connection requires a fixed public domain under Network & public.',
          )}
        </InlineNotice>
      ) : null}

      {identityChangePending && currentNode ? (
        <div className="dsrc-pane-message">
          <InlineNotice tone="danger" action={{ label: text('查看节点', 'Review node'), onClick: () => openPublic() }}>
            {text(
              `当前公网节点「${currentNode.name?.trim() || nodeHost(currentNode.url)}」的身份已变化，请在“网络与公网 → 自托管中继”中重新确认；确认前不会通过该节点连接。`,
              `Identity changed for "${currentNode.name?.trim() || nodeHost(currentNode.url)}". Reconfirm it under Network & public → Self-hosted relay before reconnecting.`,
            )}
          </InlineNotice>
        </div>
      ) : null}

      {state.local && shown === 'lan' && lanCertificate ? (
        <InlineNotice tone={lanCertificate.error || lanCertificateDue ? 'warn' : 'info'}>
          {lanCertificate.error ||
            (lanCertificateDue
              ? text(
                  '局域网证书即将到期，请在外部续期后，到“网络与公网”底部的高级网络设置中重载。',
                  'The LAN certificate is expiring soon. Renew it externally, then reload it under Network & public → advanced network.',
                )
              : text(
                  '使用局域网 HTTPS。请将域名解析到电脑的局域网地址，并使用手机信任的证书。',
                  'Using LAN HTTPS. Point the domain to this computer and trust the certificate on your phone.',
                ))}
        </InlineNotice>
      ) : null}

      {state.error && !identityChangePending ? (
        <div className="dsrc-pane-message">
          <InlineNotice tone="danger">{state.error}</InlineNotice>
        </div>
      ) : null}

      {state.pairingFailure ? (
        <div className="dsrc-pane-message">
          <InlineNotice tone="danger">
            {text(
              `配对被拒绝${state.pairingFailure.name ? `（${state.pairingFailure.name}）` : ''}：${state.pairingFailure.reason}`,
              `Pairing declined${state.pairingFailure.name ? ` (${state.pairingFailure.name})` : ''}: ${state.pairingFailure.reason}`,
            )}
          </InlineNotice>
        </div>
      ) : null}

      {state.local && state.activeMode === 'public' && state.entry === 'lan' && !identityChangePending ? (
        <InlineNotice tone="warn" action={{ label: text('检查设置', 'Check settings'), onClick: () => openPublic() }}>
          {state.publicUrlCheck?.error ??
            state.serviceNode?.lastError ??
            text(
              '正在检测公网入口。当前二维码可在同一 Wi‑Fi 使用。',
              'Checking public entry. The QR code works on the same Wi-Fi.',
            )}
        </InlineNotice>
      ) : null}
    </div>
  )

  return (
    <section className="dsrc-hero-card" data-section="connection" data-state={connectionState}>
      {state.local ? (
        <div className="dsrc-hero-grid">
          <div className="dsrc-hero-qr-col">
            {state.qr && !expired ? (
              <div className="dsrc-hero-qr-box" data-ready="true">
                <img
                  src={state.qr}
                  alt={text('远程连接配对二维码', 'Remote Control pairing QR code')}
                  draggable={false}
                />
              </div>
            ) : (
              <div className="dsrc-hero-qr-box">
                <div className="dsrc-placeholder">
                  {expired
                    ? text('正在更新二维码…', 'Refreshing QR code…')
                    : state.busy
                      ? text('连接就绪后显示二维码', 'The QR code appears when the connection is ready')
                      : domainBlocked
                        ? text(
                            '配置域名并开启后显示二维码',
                            'Set up a domain and enable the connection to show the QR code',
                          )
                        : text('开启连接后显示配对二维码', 'Enable the connection to show the pairing QR code')}
                </div>
              </div>
            )}
            <div className="dsrc-hero-qr-foot">
              <span className="dsrc-action-with-feedback">
                <button
                  type="button"
                  className="dsrc-mini-btn"
                  disabled={disabled || !state.qr || expired}
                  onClick={refreshCode}
                >
                  {workingAction === 'refresh' ? text('正在刷新…', 'Refreshing…') : text('刷新二维码', 'Refresh code')}
                </button>
                <ActionFeedback feedback={feedback} target="qr" />
              </span>
              {state.enabled && state.qr && !expired ? (
                <span>
                  {state.entry === 'public' ? text('公网入口', 'Public entry') : text('局域网入口', 'LAN entry')}
                </span>
              ) : null}
            </div>
          </div>
          {brief}
        </div>
      ) : (
        brief
      )}
    </section>
  )
}
