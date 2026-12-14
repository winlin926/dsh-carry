import * as React from 'react'
import { address, nodeHost, shortHostLabel, type ClientLocale, type PublicNode, type Status } from '../model.js'
import type { PublicMethodRowId } from './PublicTab.js'
import { CopyIcon, InlineNotice, RefreshIcon, useText } from './Primitives.js'

interface MainConnectionCardProps {
  state: Status
  workingAction: string
  disabled: boolean
  expired: boolean
  domainBlocked: boolean
  connectionState: string
  currentNode: PublicNode | null
  locale?: ClientLocale
  refreshCode: () => void
  openPublic: (method?: PublicMethodRowId) => void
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

export function ConnectionLoading({
  statusError,
  refresh,
  locale,
}: {
  statusError: string
  refresh: () => Promise<void>
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  return (
    <section className="dsrc-loading" aria-busy={!statusError} role="status">
      {!statusError ? <span className="dsrc-loading-mark" aria-hidden="true" /> : null}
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

export function MainConnectionCard(props: MainConnectionCardProps): React.ReactElement {
  const {
    state,
    workingAction,
    disabled,
    expired,
    domainBlocked,
    connectionState,
    currentNode,
    locale,
    refreshCode,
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
      popoverAnchorRef.current?.querySelector('button')?.focus()
    }
    document.addEventListener('click', onOutsideClick, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('click', onOutsideClick, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [showNics])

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
  const pending = state.requests.length || state.serviceNode?.pendingPairings.length
  const ready = state.enabled && state.qr && !expired
  const placeholder = !state.enabled
    ? domainBlocked
      ? text('配置域名后即可配对', 'Set a domain to pair a phone')
      : text('开启连接后，用手机扫码配对', 'Enable the connection to pair a phone')
    : expired && pending
      ? text('请先处理待确认的配对请求', 'Review pending requests first')
      : expired
        ? text('正在刷新二维码…', 'Refreshing QR code…')
        : text('正在准备二维码…', 'Preparing QR code…')

  return (
    <section
      className="dsrc-pairing"
      data-section="connection"
      data-state={connectionState}
      aria-label={text('手机配对', 'Pair a phone')}
    >
      {ready ? (
        <div className="dsrc-qr-code">
          <img src={state.qr} alt={text('远程连接配对二维码', 'Remote Control pairing QR code')} draggable={false} />
        </div>
      ) : (
        <div className="dsrc-pairing-empty">
          <svg
            viewBox="0 0 112 86"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="7" y="15" width="79" height="51" rx="6" fill="var(--rc-paper)" />
            <path d="M34 75h20m-10-9v9" />
            <g stroke="var(--rc-accent)">
              <path d="M27 37v-9h9m10 0h9v9M27 46v9h9m10 0h9v-9" />
              <path d="M34 35h3v3h-3zm11 0h3v3h-3zm-11 10h3v3h-3zm11 0v3h4" />
              <rect x="67" y="29" width="33" height="50" rx="6" fill="var(--rc-paper)" />
              <path d="M80 35h7M81 73h5" />
            </g>
          </svg>
          <h3>{text('手机配对', 'Pair a phone')}</h3>
          <p role="status">{placeholder}</p>
        </div>
      )}
      {ready ? (
        <>
          <div className="dsrc-qr-caption">
            {state.entry === 'public'
              ? text('可跨网络扫码', 'Scan from any network')
              : text('连接同一 Wi-Fi 后扫码', 'Scan on the same Wi-Fi')}
          </div>
          <button
            type="button"
            className="dsrc-button dsrc-primary dsrc-copy-link dsrc-qr-cta-single"
            disabled={!firstURL || disabled}
            onClick={() => {
              if (firstURL) void copy(firstURL, 'main-url')
            }}
          >
            <CopyIcon className="dsrc-inline-icon" />
            <span>{text('复制配对链接', 'Copy pairing link')}</span>
          </button>
          <div className="dsrc-qr-sublinks" ref={popoverAnchorRef}>
            <button
              type="button"
              className="dsrc-qr-sublink dsrc-refresh-qr"
              title={text('刷新二维码', 'Refresh QR code')}
              aria-label={
                workingAction === 'refresh' ? text('刷新中…', 'Refreshing…') : text('刷新二维码', 'Refresh QR code')
              }
              aria-busy={workingAction === 'refresh'}
              disabled={disabled}
              onClick={refreshCode}
            >
              <RefreshIcon className="dsrc-inline-icon" />
              <span>
                {workingAction === 'refresh' ? text('刷新中…', 'Refreshing…') : text('刷新二维码', 'Refresh QR')}
              </span>
            </button>
            {hasAltLinks && firstLink ? (
              <>
                <span className="dsrc-qr-subdot" aria-hidden="true">
                  ·
                </span>
                <button
                  type="button"
                  className="dsrc-qr-sublink dsrc-nic-trigger"
                  aria-expanded={showNics}
                  disabled={disabled}
                  aria-label={
                    text('切换扫码地址，当前为 ', 'Change QR address, currently ') + shortHostLabel(firstLink.base)
                  }
                  title={text(
                    `当前 ${shortHostLabel(firstLink.base)}，手机扫不开时可切换其他局域网地址`,
                    `Current: ${shortHostLabel(firstLink.base)}. Switch local network address if scan fails`,
                  )}
                  onClick={(event) => {
                    event.stopPropagation()
                    setShowNics((open) => !open)
                  }}
                >
                  <span>{text('切换地址', 'Change address')}</span>
                  <svg
                    viewBox="0 0 16 16"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path d="m4 6 4 4 4-4" />
                  </svg>
                </button>
              </>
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
                    aria-pressed={item.active}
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
        </>
      ) : null}
      {identityChangePending && currentNode ? (
        <InlineNotice tone="danger" action={{ label: text('查看节点', 'Review'), onClick: () => openPublic('relay') }}>
          {text(
            `当前公网节点「${currentNode.name?.trim() || nodeHost(currentNode.url)}」的身份已变化，请在“外网访问 → 自建服务器”中重新确认。`,
            `Identity changed for "${currentNode.name?.trim() || nodeHost(currentNode.url)}". Reconfirm under Remote Access → Self-hosted server.`,
          )}
        </InlineNotice>
      ) : null}

      {(state.entry ?? state.activeMode ?? state.mode) === 'lan' &&
      lanCertificate &&
      (lanCertificate.error || lanCertificateDue) ? (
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
            text('正在检测外网入口，当前二维码可同一 Wi‑Fi 使用。', 'Checking public entry; QR works on same Wi-Fi.')}
        </InlineNotice>
      ) : null}
    </section>
  )
}
