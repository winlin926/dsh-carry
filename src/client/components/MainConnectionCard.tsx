import * as React from 'react'
import {
  address,
  nodeHost,
  shortHostLabel,
  type ClientLocale,
  type PublicNode,
  type RemoteSnapshot,
  type Status,
} from '../model.js'
import { CopyIcon, InlineNotice, RefreshIcon, useText } from './Primitives.js'

interface MainConnectionCardProps {
  state: Status | null
  remote: RemoteSnapshot | null
  statusError: string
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
  openPublic: (method?: string) => void
  copy: (value: string, target: string) => Promise<void>
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
}

export type LanAddressKind = 'lan' | 'virtual'

/** Classify an interface URL so standard Wi-Fi LAN subnets appear ahead of virtual/proxy interfaces. */
export function classifyLanAddress(base: string): { kind: LanAddressKind; rank: number } {
  let host = base
  try {
    host = new URL(base).hostname
  } catch {
    /* keep raw string */
  }
  const clean = host.replace(/^\[|\]$/g, '')
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean)
  if (!ipv4) {
    // IPv6 literals are typically virtual/link-local in LAN pickers; hostnames (e.g. LAN TLS domains) are standard.
    return clean.includes(':') ? { kind: 'virtual', rank: 15 } : { kind: 'lan', rank: 0 }
  }
  const a = Number(ipv4[1])
  const b = Number(ipv4[2])
  if (a === 192 && b === 168) return { kind: 'lan', rank: 0 }
  if (a === 10) return { kind: 'lan', rank: 1 }
  if (a === 172 && b >= 16 && b <= 31) return { kind: 'lan', rank: 2 }
  if (a === 198 && (b === 18 || b === 19)) return { kind: 'virtual', rank: 10 }
  if (a === 100) return { kind: 'virtual', rank: 11 }
  if (a === 169 && b === 254) return { kind: 'virtual', rank: 12 }
  return { kind: 'virtual', rank: 14 }
}

/** Sort alternate LAN links with standard private Wi-Fi subnets first while preserving relative order per tier. */
export function sortAlternateLinks(links: Status['links']): Array<Status['links'][number] & { kind: LanAddressKind }> {
  return links
    .map((link, index) => ({ ...link, index, ...classifyLanAddress(link.base) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ base, url, kind }) => ({ base, url, kind }))
}

/** Left zone of the unified Apple sheet: status header, large borderless QR card, floating NIC popover, primary copy + ghost refresh, and auto-start switch. */
export function MainConnectionCard(props: MainConnectionCardProps): React.ReactElement {
  const {
    state,
    remote,
    statusError,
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
  const popoverAnchorRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!showNics) return
    const onOutsideClick = (event: MouseEvent) => {
      if (popoverAnchorRef.current && event.target instanceof Node && popoverAnchorRef.current.contains(event.target)) {
        return
      }
      setShowNics(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setShowNics(false)
    }
    document.addEventListener('click', onOutsideClick, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('click', onOutsideClick, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [showNics])

  if (!state) {
    return (
      <section className="dsrc-loading" aria-busy={!statusError} role="status">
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
  const firstLink = state.links[0]
  const firstURL = firstLink?.url
  const sortedAlternates = sortAlternateLinks(state.links.slice(1))
  const allNicOptions = firstLink
    ? [
        { ...firstLink, kind: classifyLanAddress(firstLink.base).kind, active: true },
        ...sortedAlternates.map((l) => ({ ...l, active: false })),
      ]
    : []
  const hasAltLinks = state.entry !== 'public' && allNicOptions.length > 1
  const online = state.devices.filter((device) => device.online).length

  const strong = remote
    ? connectionLabel
    : state.busy
      ? text('正在启动…', 'Starting…')
      : state.enabled
        ? online
          ? text(`${online} 台设备在线`, `${online} online`)
          : text('等待扫码', 'Waiting for scan')
        : domainBlocked
          ? text('需要配置域名', 'Domain required')
          : text('远程连接已关闭', 'Remote Control is off')

  return (
    <section className="dsrc-qr-vertical" data-section="connection" data-state={connectionState}>
      <div className="dsrc-qr-top-bar">
        <div className="dsrc-hero-status">
          <span
            className={state.enabled && online ? 'dsrc-hero-online-dot' : 'dsrc-hero-online-dot is-off'}
            aria-hidden="true"
          />
          <strong>{strong}</strong>
        </div>
        {state.enabled ? (
          <button type="button" className="dsrc-button dsrc-stop" disabled={disabled} onClick={stopConnection}>
            {workingAction === 'stop' ? text('关闭中…', 'Stopping…') : text('关闭连接', 'Turn off')}
          </button>
        ) : (
          <button type="button" className="dsrc-button dsrc-primary" disabled={disabled} onClick={start}>
            {state.busy || workingAction === 'start'
              ? text('开启中…', 'Starting…')
              : domainBlocked
                ? text('配置域名', 'Set domain')
                : text('开启连接', 'Enable')}
          </button>
        )}
      </div>

      {state.local ? (
        <>
          <div className="dsrc-hero-qr-box" data-ready={state.qr && !expired ? 'true' : undefined}>
            {state.qr && !expired ? (
              <img
                src={state.qr}
                alt={text('远程连接配对二维码', 'Remote Control pairing QR code')}
                draggable={false}
              />
            ) : (
              <div className="dsrc-placeholder">
                {expired
                  ? text('正在更新二维码…', 'Refreshing QR code…')
                  : state.busy
                    ? text('连接就绪后显示二维码', 'QR code appears when ready')
                    : domainBlocked
                      ? text('配置域名后显示二维码', 'Set a domain to show QR code')
                      : text('开启连接后显示配对二维码', 'Enable to show QR code')}
              </div>
            )}
          </div>

          {state.enabled ? (
            <div className="dsrc-qr-caption-row" ref={popoverAnchorRef}>
              <span>
                {state.entry === 'public'
                  ? text('外网扫码入口', 'Public QR entry')
                  : text('同一 Wi‑Fi 扫码', 'Same Wi-Fi')}
              </span>
              {hasAltLinks && firstLink ? (
                <button
                  type="button"
                  className="dsrc-nic-trigger"
                  aria-expanded={showNics}
                  title={text('手机扫不开时可切换本机其他局域网地址', 'Switch local network address if scan fails')}
                  onClick={(event) => {
                    event.stopPropagation()
                    setShowNics((open) => !open)
                  }}
                >
                  <span>{shortHostLabel(firstLink.base)}</span>
                  <span aria-hidden="true">{showNics ? '▴' : '▾'}</span>
                </button>
              ) : null}
              {showNics && hasAltLinks ? (
                <div className="dsrc-nic-popover">
                  <div className="dsrc-nic-pop-head">{text('选择扫码网络地址', 'Choose local QR address')}</div>
                  {allNicOptions.map((item) => (
                    <button
                      key={item.base}
                      type="button"
                      className={item.active ? 'dsrc-nic-pop-item is-active' : 'dsrc-nic-pop-item'}
                      data-kind={item.kind}
                      aria-label={text(`用 ${address(item.base)} 显示二维码`, `Show QR code for ${address(item.base)}`)}
                      disabled={disabled}
                      onClick={(event) => {
                        event.stopPropagation()
                        setShowNics(false)
                        if (!item.active) void act('selectLanAddress', { base: item.base })
                      }}
                    >
                      <span className="dsrc-nic-pop-ip">{item.base.replace(/^https?:\/\//, '')}</span>
                      <span className="dsrc-nic-pop-right">
                        <span className="dsrc-nic-badge" data-kind={item.kind}>
                          {item.kind === 'lan' ? text('局域网', 'LAN') : text('虚拟/代理', 'Virtual')}
                        </span>
                        {item.active ? (
                          <span className="dsrc-nic-pop-check" aria-hidden="true">
                            ✓
                          </span>
                        ) : null}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="dsrc-qr-actions-centered">
            <button
              type="button"
              className="dsrc-button dsrc-primary"
              disabled={!state.enabled || !firstURL || expired}
              onClick={() => {
                if (firstURL) void copy(firstURL, 'main-url')
              }}
            >
              <CopyIcon className="dsrc-inline-icon" />
              <span>{text('复制配对链接', 'Copy pairing link')}</span>
            </button>
            <button
              type="button"
              className="dsrc-button dsrc-ghost"
              disabled={disabled || !state.enabled || !state.qr || expired}
              onClick={refreshCode}
            >
              <RefreshIcon className="dsrc-inline-icon" />
              <span>
                {workingAction === 'refresh' ? text('刷新中…', 'Refreshing…') : text('刷新二维码', 'Refresh QR')}
              </span>
            </button>
          </div>

          <div className="dsrc-qr-footer">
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
              <span>{text('随 DSH 自动开启', 'Start with DSH')}</span>
            </label>
          </div>

          {domainBlocked ? (
            <InlineNotice
              tone="warn"
              action={{ label: text('配置域名', 'Configure'), onClick: () => openPublic('domain') }}
            >
              {text(
                '当前模式需要固定公网域名，请在“外网访问”中填写。',
                'Public mode requires a fixed domain under Remote Access.',
              )}
            </InlineNotice>
          ) : null}

          {identityChangePending && currentNode ? (
            <InlineNotice
              tone="danger"
              action={{ label: text('查看节点', 'Review'), onClick: () => openPublic('relay') }}
            >
              {text(
                `当前公网节点「${currentNode.name?.trim() || nodeHost(currentNode.url)}」的身份已变化，请在“外网访问 → 自建服务器”中重新确认。`,
                `Identity changed for "${currentNode.name?.trim() || nodeHost(currentNode.url)}". Reconfirm under Remote Access → Self-hosted server.`,
              )}
            </InlineNotice>
          ) : null}

          {shown === 'lan' && lanCertificate && (lanCertificate.error || lanCertificateDue) ? (
            <InlineNotice tone="warn" action={{ label: text('去重载', 'Reload'), onClick: () => openPublic('proxy') }}>
              {lanCertificate.error ||
                text(
                  '局域网 HTTPS 证书即将到期，请续期后在“外网访问 → 电脑出站代理”中重载。',
                  'LAN HTTPS certificate expires soon. Renew and reload under Remote Access.',
                )}
            </InlineNotice>
          ) : null}

          {state.error && !identityChangePending ? <InlineNotice tone="danger">{state.error}</InlineNotice> : null}

          {state.pairingFailure ? (
            <InlineNotice tone="danger">
              {text(
                `配对被拒绝${state.pairingFailure.name ? `（${state.pairingFailure.name}）` : ''}：${state.pairingFailure.reason}`,
                `Pairing declined${state.pairingFailure.name ? ` (${state.pairingFailure.name})` : ''}: ${state.pairingFailure.reason}`,
              )}
            </InlineNotice>
          ) : null}

          {state.activeMode === 'public' && state.entry === 'lan' && !identityChangePending ? (
            <InlineNotice tone="warn" action={{ label: text('检查', 'Check'), onClick: () => openPublic() }}>
              {state.publicUrlCheck?.error ??
                state.serviceNode?.lastError ??
                text(
                  '正在检测外网入口，当前二维码可同一 Wi‑Fi 使用。',
                  'Checking public entry; QR works on same Wi-Fi.',
                )}
            </InlineNotice>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
