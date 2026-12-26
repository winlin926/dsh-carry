import * as React from 'react'
import {
  address,
  diagnostic,
  localizedMessage,
  nodeHost,
  publicDomainHealth,
  resolveActivePublicChannel,
  shortHostLabel,
  type ClientLocale,
  type PublicNode,
  type Status,
} from '../model.js'
import type { PublicMethodRowId } from './PublicTab.js'
import { ChevronDownIcon, GlobeIcon, InlineNotice, RefreshIcon, WifiIcon, useText } from './Primitives.js'

interface MainConnectionCardProps {
  state: Status
  workingAction: string
  disabled: boolean
  expired: boolean
  domainBlocked: boolean
  connectionState: string
  currentNode: PublicNode | null
  copiedMainLink?: boolean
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
  const c = Number(ipv4[3])
  const d = Number(ipv4[4])
  if (a === 192 && b === 168 && c === 137 && d === 1) return { kind: 'virtual', rank: 13 }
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
    copiedMainLink = false,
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
  const isPublic = state.entry === 'public'
  const hasAltLinks = !isPublic && allNicOptions.length > 1
  const pending = state.requests.length || state.serviceNode?.pendingPairings.length
  const hasQr = Boolean(state.enabled && state.qr)
  const refreshing = workingAction === 'refresh'
  const isPublicActive = state.enabled && state.activeMode === 'public' && !identityChangePending
  // The channel the Host reports is the truth: a leftover `currentNode.kind === 'service'` from a previous
  // relay selection must not turn a running quick tunnel (or a custom domain) into a relay card.
  const activeChannel = isPublicActive ? resolveActivePublicChannel(state, currentNode, locale)?.id : undefined
  const domainHealth = activeChannel === 'domain' ? publicDomainHealth(state.publicUrlCheck) : 'ok'
  const confirmedDomainFailure = domainHealth === 'confirmed-failure'
  const tempDomainUnreachable = domainHealth === 'unverified'
  const isRelayMode = activeChannel === 'relay'
  const relayDisconnected = Boolean(
    isRelayMode && state.serviceNode && !state.serviceNode.connected && state.serviceNode.lastError,
  )
  const relayConnecting = Boolean(
    isRelayMode && (!state.serviceNode || (!state.serviceNode.connected && !state.serviceNode.lastError)),
  )
  const refreshButton = (touch: boolean) => (
    <button
      type="button"
      className={touch ? 'dsrc-qr-tool-refresh dsrc-qr-copy-btn' : 'dsrc-qr-hover-refresh dsrc-refresh-qr'}
      title={text('刷新二维码', 'Refresh QR code')}
      aria-label={refreshing ? text('刷新中…', 'Refreshing…') : text('刷新二维码', 'Refresh QR code')}
      aria-busy={refreshing}
      disabled={disabled}
      onClick={refreshCode}
    >
      <RefreshIcon />
      {touch ? text('刷新二维码', 'Refresh QR') : null}
    </button>
  )
  const placeholder = !state.enabled
    ? domainBlocked
      ? text('选择仅使用局域网，或配置外网域名', 'Choose LAN only or set a public domain')
      : text('开启连接后，用手机扫码配对', 'Enable the connection to pair a phone')
    : confirmedDomainFailure || relayDisconnected
      ? text('已停用外网二维码', 'The public QR was withdrawn')
      : expired && pending
        ? text('请先处理待确认的配对请求', 'Review pending requests first')
        : expired
          ? text('正在刷新二维码…', 'Refreshing QR code…')
          : text('正在准备二维码…', 'Preparing QR code…')

  const lanScopeLabel = text('仅同一 Wi-Fi 可用', 'Same Wi-Fi only')
  const modePill = !state.enabled ? (
    <span className="dsrc-qr-mode-pill">{text('未开启', 'Off')}</span>
  ) : isPublic ? (
    <button
      type="button"
      className="dsrc-qr-mode-pill is-public"
      title={text('管理外网访问', 'Manage remote access')}
      onClick={() => openPublic()}
    >
      <GlobeIcon />
      <span>{text('外网入口', 'Public')}</span>
    </button>
  ) : hasAltLinks && firstLink ? (
    <button
      type="button"
      className="dsrc-qr-mode-pill dsrc-nic-trigger"
      aria-expanded={showNics}
      disabled={disabled}
      aria-label={text('切换扫码地址，当前为 ', 'Change QR address, currently ') + shortHostLabel(firstLink.base)}
      title={text(
        `当前 ${shortHostLabel(firstLink.base)}，点击切换局域网扫码地址`,
        `Current: ${shortHostLabel(firstLink.base)}. Click to switch local QR address`,
      )}
      onClick={(event) => {
        event.stopPropagation()
        setShowNics((open) => !open)
      }}
    >
      <WifiIcon />
      <span>{lanScopeLabel}</span>
      <ChevronDownIcon />
    </button>
  ) : (
    <span className="dsrc-qr-mode-pill">
      <WifiIcon />
      <span>{lanScopeLabel}</span>
    </span>
  )

  return (
    <section
      className="dsrc-pairing"
      data-section="connection"
      data-state={connectionState}
      aria-label={text('手机配对', 'Pair a phone')}
    >
      <div className="dsrc-qr-topbar" ref={popoverAnchorRef}>
        <h3>{text('扫码配对', 'Pair a phone')}</h3>
        {modePill}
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

      {hasQr ? (
        <>
          <div className={expired ? 'dsrc-qr-code is-expired' : 'dsrc-qr-code'}>
            <img src={state.qr} alt={text('远程连接配对二维码', 'Remote Control pairing QR code')} draggable={false} />
            {expired ? (
              <div className="dsrc-qr-expired-overlay">
                <button
                  type="button"
                  className="dsrc-qr-expired-btn dsrc-refresh-qr"
                  disabled={disabled}
                  aria-label={refreshing ? text('刷新中…', 'Refreshing…') : text('刷新二维码', 'Refresh QR code')}
                  aria-busy={refreshing}
                  onClick={refreshCode}
                >
                  <RefreshIcon />
                  <span>{refreshing ? text('刷新中…', 'Refreshing…') : text('点击刷新', 'Refresh')}</span>
                </button>
                <span className="dsrc-qr-expired-hint">
                  {pending
                    ? text('请先处理待确认的配对请求', 'Review pending requests first')
                    : text('二维码已过期', 'QR code expired')}
                </span>
              </div>
            ) : (
              refreshButton(false)
            )}
          </div>
          <div className="dsrc-qr-actions">
            <button
              type="button"
              className={
                copiedMainLink ? 'dsrc-qr-copy-btn dsrc-copy-link is-copied' : 'dsrc-qr-copy-btn dsrc-copy-link'
              }
              disabled={!firstURL || disabled || expired}
              onClick={() => {
                if (firstURL) void copy(firstURL, 'main-url')
              }}
            >
              <span>
                {copiedMainLink ? text('已复制配对链接', 'Link copied') : text('复制配对链接', 'Copy pairing link')}
              </span>
            </button>
            {!expired && refreshButton(true)}
          </div>
        </>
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
          <p role="status">{placeholder}</p>
        </div>
      )}

      {identityChangePending && currentNode ? (
        <InlineNotice tone="danger" action={{ label: text('查看节点', 'Review'), onClick: () => openPublic('relay') }}>
          {text(
            `当前自建服务器「${currentNode.name?.trim() || nodeHost(currentNode.url)}」的身份已变化，请在“外网访问 → 自建服务器”中重新确认。`,
            `Identity changed for "${currentNode.name?.trim() || nodeHost(currentNode.url)}". Reconfirm under Remote Access → Self-hosted server.`,
          )}
        </InlineNotice>
      ) : null}

      {(state.entry ?? state.activeMode ?? state.mode) === 'lan' &&
      lanCertificate &&
      (lanCertificate.error || lanCertificateDue) ? (
        <InlineNotice tone="warn" action={{ label: text('去重载', 'Reload'), onClick: () => openPublic('proxy') }}>
          {(lanCertificate.error &&
            diagnostic(lanCertificate.error, locale, 'Check the LAN certificate and key paths.')) ||
            text(
              '局域网 HTTPS 证书即将到期，请续期后在“外网访问 → 网络代理”中重载。',
              'LAN HTTPS certificate expires soon. Renew and reload under Remote Access.',
            )}
        </InlineNotice>
      ) : null}

      {state.error && !identityChangePending ? (
        <InlineNotice tone="danger">{localizedMessage(state.errorLocalized, state.error, locale)}</InlineNotice>
      ) : null}

      {state.pairingFailure ? (
        <InlineNotice tone="danger">
          {text(
            `配对被拒绝${state.pairingFailure.name ? `（${state.pairingFailure.name}）` : ''}：${state.pairingFailure.reason}`,
            `Pairing declined${state.pairingFailure.name ? ` (${state.pairingFailure.name})` : ''}. ${state.pairingFailure.reasonLocalized?.en ?? diagnostic(state.pairingFailure.reason, locale, 'Check the pairing details and scan again.')}`,
          )}
        </InlineNotice>
      ) : null}

      {isPublicActive && (confirmedDomainFailure || relayDisconnected) ? (
        <InlineNotice
          tone="danger"
          action={{ label: text('检查外网', 'Review'), onClick: () => openPublic(isRelayMode ? 'relay' : 'domain') }}
        >
          {relayDisconnected
            ? text('自建服务器已断开，正在重连。', 'Relay disconnected. Reconnecting…')
            : text('外网验证失败，正在重试。', 'Public verification failed. Retrying…')}
          {!hasQr ? text('请检查外网配置。', ' Check remote access settings.') : null}
        </InlineNotice>
      ) : isPublicActive && state.manualLanQr && state.entry === 'lan' ? (
        <InlineNotice
          tone="info"
          action={{
            label: text('切回外网二维码', 'Use public QR'),
            onClick: () => void act('selectLanAddress', { base: null }),
          }}
        >
          {tempDomainUnreachable
            ? text('外网暂未验证。', 'Public address unverified.')
            : text('当前使用局域网二维码。', 'Showing the LAN QR code.')}
        </InlineNotice>
      ) : isPublicActive && state.entry === 'public' && tempDomainUnreachable ? (
        <InlineNotice
          tone="warn"
          action={
            state.lanAvailable
              ? { label: text('使用局域网二维码', 'Use LAN QR'), onClick: () => void act('selectLanAddress') }
              : undefined
          }
        >
          {text(
            '电脑暂时无法验证外网，可用手机流量试连。',
            'This computer cannot verify the public address. Try mobile data.',
          )}
          {state.lanAvailable ? text('局域网码仅同一 Wi-Fi 可用。', ' LAN QR works on the same Wi-Fi only.') : null}
        </InlineNotice>
      ) : isPublicActive && state.entry === 'lan' ? (
        <InlineNotice tone="info">
          {relayConnecting
            ? text('正在连接自建服务器…', 'Connecting to the relay…')
            : text('正在检测外网入口…', 'Checking public access…')}
        </InlineNotice>
      ) : null}
    </section>
  )
}
