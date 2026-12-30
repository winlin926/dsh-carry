import * as React from 'react'
import {
  publicDomainHealth,
  quickPublicFallback,
  diagnostic,
  quickPublicFailure,
  relayUnregisterNotice,
  resolveActivePublicChannel,
  serviceStateLabel,
  type ClientLocale,
  type PublicChannelId,
  type PublicNode,
  type Status,
} from '../model.js'
import { CopyIcon, InlineNotice, useText } from './Primitives.js'
import {
  CustomDomainDrawer,
  ProxyDrawer,
  QuickTunnelDrawer,
  RelayNodesDrawer,
  TunnelProgressBar,
} from './PublicChannelDrawers.js'

export type PublicMethodRowId = PublicChannelId | 'proxy'

interface PublicTabProps {
  state: Status
  currentNode: PublicNode | null
  domainInput: React.RefObject<HTMLInputElement | null>
  initialMethod?: PublicMethodRowId | null
  actionError?: string
  disabled: boolean
  workingAction: string
  workingNode: string
  copy: (value: string, target: string) => Promise<void>
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}

export function PublicTab({
  state,
  currentNode,
  domainInput,
  initialMethod = null,
  actionError = '',
  disabled,
  workingAction,
  workingNode,
  copy,
  act: runAction,
  locale,
}: PublicTabProps): React.ReactElement {
  const text = useText(locale)
  const lastDrawer = React.useRef<PublicMethodRowId | null>(null)
  const identityChanged = !!currentNode?.identityChange
  const domainBlocked = state.mode === 'public' && !state.publicUrl && currentNode?.kind !== 'service'
  const failure = quickPublicFailure(state.quickPublic, locale)

  const [activeMethod, setActiveMethod] = React.useState<PublicMethodRowId | null>(
    () => initialMethod ?? (identityChanged ? 'relay' : domainBlocked ? 'domain' : (failure?.provider ?? null)),
  )

  const act: PublicTabProps['act'] = (...args) => {
    lastDrawer.current = null
    return runAction(...args)
  }
  const drawerAction: PublicTabProps['act'] = (...args) => {
    lastDrawer.current = activeMethod
    return runAction(...args)
  }
  const drawerError = activeMethod && lastDrawer.current === activeMethod ? actionError : ''

  React.useEffect(() => {
    if (initialMethod === 'domain' && activeMethod === 'domain') domainInput.current?.focus()
  }, [activeMethod, initialMethod, domainInput])

  React.useEffect(() => {
    if (initialMethod) return
    if (identityChanged) setActiveMethod('relay')
    else if (domainBlocked) setActiveMethod('domain')
  }, [identityChanged, domainBlocked, initialMethod])

  const qp = state.quickPublic
  const qpPhase = qp?.phase ?? 'idle'
  const qpInProgress = qpPhase === 'probing' || qpPhase === 'starting' || qpPhase === 'verifying'
  const tsBusy = qpInProgress && qp?.provider !== 'cloudflared'
  const cfBusy = qpInProgress && qp?.provider === 'cloudflared'

  const chosen = resolveActivePublicChannel(state, currentNode, locale)
  const tsReady = chosen?.id === 'tailscale'
  const cfReady = chosen?.id === 'cloudflared'
  const fallback = cfReady && quickPublicFallback(qp, locale)
  const domReady = chosen?.id === 'domain'
  const relReady = chosen?.id === 'relay'

  const relayState = relReady && state.serviceNode ? serviceStateLabel(state.serviceNode, locale) : null
  const relayConnected = relReady && state.serviceNode?.connected === true
  const relayDisconnected = relReady && relayState?.tone === 'danger'
  const relayConnecting = relReady && !relayConnected && !relayDisconnected
  const domainHealth = domReady ? publicDomainHealth(state.publicUrlCheck) : 'ok'
  const domainConfirmedFailure = domainHealth === 'confirmed-failure'
  const domainUnverified = domainHealth === 'unverified'
  const unregisterNotice = relayUnregisterNotice(state)

  const probes = state.routeProbes
  const probing = workingAction === 'probeRoutes'
  const realOkCount = Object.values(probes?.results ?? {}).filter(
    (result) => result?.ok && result.kind === 'real',
  ).length
  const savedDomains = state.savedPublicDomains?.length
    ? state.savedPublicDomains
    : state.savedPublicUrl
      ? [state.savedPublicUrl]
      : []

  const testable = {
    tailscale:
      tsReady || Boolean(state.savedPublicUrl && URL.parse(state.savedPublicUrl)?.hostname.endsWith('.ts.net')),
    cloudflared: cfReady,
    domain: savedDomains.length > 0,
    relay: state.publicNodes?.list.some((n) => n.kind === 'service' && !n.identityChange),
  }
  const proxyMode = state.proxyMode ?? 'off'
  const proxyLabel =
    proxyMode === 'system'
      ? text('自动检测', 'Auto')
      : proxyMode === 'manual'
        ? text('手动设置', 'Manual')
        : text('不使用', 'Off')

  const handleQuickSwitch = (id: PublicChannelId) => {
    if (disabled) return
    if (id === 'tailscale' || id === 'cloudflared') {
      void act('quickPublicStart', { provider: id })
      return
    }
    if (id === 'domain') {
      const target = probes?.bestDomain ?? savedDomains[0]
      if (target) {
        void act('activatePublicDomain', { publicUrl: target })
      } else {
        setActiveMethod('domain')
      }
      return
    }
    const targetNode =
      (currentNode?.kind === 'service' ? currentNode : null) ??
      state.publicNodes?.list.find((n) => n.kind === 'service' && !n.identityChange)
    if (targetNode) {
      void act('setCurrentPublicNode', { id: targetNode.id, activate: true })
    } else {
      setActiveMethod('relay')
    }
  }

  const renderRow = (
    id: PublicMethodRowId,
    title: string,
    desc: string,
    hint: string,
    stateLabel: string,
    tone: 'ok' | 'warn' | 'error' | '',
    body: React.ReactNode,
  ) => {
    const open = activeMethod === id
    const channelId = id === 'proxy' ? null : id
    const probeRes = channelId && probes?.results[channelId]?.kind !== 'edge' ? probes?.results[channelId] : undefined
    const isBest =
      !probing &&
      tone !== 'error' &&
      tone !== 'warn' &&
      realOkCount >= 2 &&
      channelId !== null &&
      probes?.bestId === channelId
    const fasterDomain = channelId === 'domain' && domReady && probes?.bestDomain && probes.bestDomain !== chosen.url
    const isCurrent = channelId !== null && chosen?.id === channelId && !fasterDomain
    const isOk = tone === 'ok'
    const hasProblem = tone === 'error' || tone === 'warn'

    let rightText = stateLabel
    let rightTone = tone ? `is-${tone}` : ''
    if (probing && channelId) {
      if (testable[channelId]) {
        rightText = text('测速中…', 'Testing…')
        rightTone = 'is-probing'
      }
    } else if (!hasProblem && probeRes?.ok && probeRes.ms !== undefined) {
      if (!isOk || fasterDomain) {
        rightText = `${probeRes.ms} ms`
      } else {
        rightText = `${stateLabel.split(' · ')[0]} · ${probeRes.ms} ms`
      }
      rightTone = probeRes.ms < 300 ? 'is-ok' : probeRes.ms < 1000 ? 'is-fair' : 'is-warn'
    }

    return (
      <div key={id} data-net-row={id} className="pub-row-wrap">
        <div className={open ? 'dsrc-net-row-bar is-open' : 'dsrc-net-row-bar'}>
          <button
            type="button"
            className="dsrc-net-row"
            data-net-method={id}
            data-hint={hint}
            aria-expanded={open}
            onClick={() => setActiveMethod(open ? null : id)}
          >
            <span className="dsrc-net-row-main">
              <span className="dsrc-net-row-title">
                <span>{title}</span>
                {isBest ? <span className="dsrc-best-pill">{text('最快', 'Fastest')}</span> : null}
              </span>
              <span className="dsrc-net-row-desc">{desc}</span>
            </span>
            <span className={`dsrc-net-row-right ${rightTone}`}>
              <span>{rightText}</span>
              <span className="dsrc-net-chev" aria-hidden="true">
                ›
              </span>
            </span>
          </button>
          {isBest && !isCurrent && channelId ? (
            <button
              type="button"
              className="dsrc-quick-switch"
              disabled={disabled}
              onClick={() => handleQuickSwitch(channelId)}
            >
              {text('切换', 'Use')}
            </button>
          ) : null}
        </div>
        {open ? (
          <div className="dsrc-net-drawer">
            {body}
            {drawerError ? (
              <p role="alert" className="dsrc-error dsrc-drawer-error">
                {drawerError}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    )
  }

  const port = state.publicPort
  const tsMs = probes?.results.tailscale?.ok ? probes.results.tailscale.ms : undefined
  const cfMs = probes?.results.cloudflared?.ok ? probes.results.cloudflared.ms : undefined
  const domMs = probes?.results.domain?.ok ? probes.results.domain.ms : undefined
  const relMs = probes?.results.relay?.ok ? probes.results.relay.ms : undefined

  const heroDotClass = !chosen
    ? 'dsrc-net-head-dot is-off'
    : relayDisconnected || domainConfirmedFailure
      ? 'dsrc-net-head-dot is-error'
      : relayConnecting || domainUnverified
        ? 'dsrc-net-head-dot is-warn'
        : 'dsrc-net-head-dot'
  const heroTitle = !chosen
    ? text('外网未开启', 'Remote access off')
    : relayDisconnected
      ? text(`外网已断开 · ${chosen.short}`, `Disconnected · ${chosen.short}`)
      : relayConnecting
        ? text(`正在连接 · ${chosen.short}`, `Connecting · ${chosen.short}`)
        : domainConfirmedFailure
          ? text(`外网入口异常 · ${chosen.short}`, `Entry error · ${chosen.short}`)
          : domainUnverified
            ? text(`外网已开启 · ${chosen.short}（暂未验证）`, `Remote access on · ${chosen.short} (unverified)`)
            : text(`外网已开启 · ${chosen.short}`, `Remote access on · ${chosen.short}`)
  const showHeroMs = Boolean(
    chosen?.ms !== undefined && !relayDisconnected && !relayConnecting && !domainConfirmedFailure && !domainUnverified,
  )

  return (
    <div className="dsrc-net-panel" data-section="public-access">
      <div className="dsrc-net-hero">
        <div className="dsrc-net-head-identity">
          <div className="dsrc-net-head-info">
            <div className="dsrc-net-head-title">
              <span className={heroDotClass} aria-hidden="true" />
              <span>{heroTitle}</span>
              {showHeroMs ? <span className="dsrc-net-head-ms">{`· ${chosen!.ms} ms`}</span> : null}
            </div>
            <div className="dsrc-net-head-sub">
              {chosen ? (
                <button
                  type="button"
                  className="dsrc-inline-url-btn"
                  title={text('点击复制外网地址，已配对设备可直接打开', 'Copy the remote address for paired devices')}
                  onClick={() => {
                    void copy(chosen.url, 'pub-top-url')
                  }}
                >
                  <span>{chosen.url}</span>
                  <CopyIcon />
                </button>
              ) : (
                <span>
                  {text(
                    '当前仅限局域网连接，开启后出门用流量也能连',
                    'LAN only right now. Turn it on to connect over mobile data.',
                  )}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="dsrc-actions">
          {qpInProgress ? (
            <TunnelProgressBar
              phase={qpPhase}
              canceling={workingAction === 'quickPublicStop'}
              onCancel={() => {
                void act('quickPublicStop', { cancel: true })
              }}
              locale={locale}
            />
          ) : (
            <>
              <button
                type="button"
                className="dsrc-button"
                disabled={disabled || probing || !Object.values(testable).some(Boolean)}
                data-hint={text(
                  '检测所有已配置外网方式的延迟，并标出最快线路',
                  'Test latency across available routes and highlight the fastest',
                )}
                onClick={() => {
                  void act('probeRoutes')
                }}
              >
                {probing ? text('测速中…', 'Testing…') : text('检测延迟', 'Test latency')}
              </button>
              {chosen ? (
                <button
                  type="button"
                  className="dsrc-button dsrc-stop"
                  disabled={disabled}
                  onClick={() => {
                    void act('disablePublicAccess')
                  }}
                >
                  {text('关闭外网', 'Turn off')}
                </button>
              ) : (
                <button
                  type="button"
                  className="dsrc-button dsrc-cta"
                  disabled={disabled}
                  data-hint={text(
                    '自动选择最省心的免费外网通道，无需手动配置',
                    'Automatically starts the easiest free remote tunnel',
                  )}
                  onClick={() => {
                    void act('quickPublicStart')
                  }}
                >
                  {text('一键开启外网', 'Enable remote access')}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {actionError && !drawerError ? <InlineNotice tone="danger">{actionError}</InlineNotice> : null}
      {fallback ? <p className="dsrc-note dsrc-drawer-error">{fallback}</p> : null}
      {failure && activeMethod !== failure.provider ? (
        <InlineNotice
          tone="warn"
          action={{ label: text('检查外网', 'Review'), onClick: () => setActiveMethod(failure.provider) }}
        >
          {failure.reason}
        </InlineNotice>
      ) : null}

      {relayDisconnected && state.serviceNode?.lastError && activeMethod !== 'relay' ? (
        <InlineNotice
          tone="danger"
          action={{ label: text('查看节点', 'Review'), onClick: () => setActiveMethod('relay') }}
        >
          {relayState?.reason}
        </InlineNotice>
      ) : null}

      {unregisterNotice && activeMethod !== 'relay' ? (
        <InlineNotice
          tone="warn"
          action={{ label: text('查看节点', 'Review'), onClick: () => setActiveMethod('relay') }}
        >
          {diagnostic(
            unregisterNotice.message,
            locale,
            'Removed locally. Verify that the relay also removed this computer.',
          )}
        </InlineNotice>
      ) : null}

      {domainConfirmedFailure && state.publicUrlCheck?.error && activeMethod !== 'domain' ? (
        <InlineNotice
          tone="danger"
          action={{ label: text('查看域名', 'Review'), onClick: () => setActiveMethod('domain') }}
        >
          {diagnostic(state.publicUrlCheck.error, locale, 'Check the domain and its forwarding target.')}
        </InlineNotice>
      ) : null}

      <div className="pub-list-body">
        {renderRow(
          'tailscale',
          text('Tailscale 固定地址', 'Tailscale fixed tunnel'),
          text('固定加密地址，长期稳定直连', 'Fixed encrypted address for stable direct access'),
          text(
            '安装后自动分配固定 HTTPS 地址，适合长期稳定外网直连',
            'Persistent HTTPS address via local Tailscale Funnel',
          ),
          tsBusy
            ? text('开启中…', 'Starting…')
            : tsReady
              ? tsMs !== undefined
                ? text(`已开启 · ${tsMs} ms`, `Active · ${tsMs} ms`)
                : text('已开启', 'Active')
              : text('未开启', 'Off'),
          tsReady ? 'ok' : '',
          <QuickTunnelDrawer
            provider="tailscale"
            state={state}
            isActive={tsReady}
            isBusy={tsBusy}
            disabled={disabled}
            workingAction={workingAction}
            copy={copy}
            act={drawerAction}
            locale={locale}
          />,
        )}

        {renderRow(
          'cloudflared',
          text('Cloudflare 临时通道', 'Cloudflare temp tunnel'),
          text('免注册，一键生成临时链接', 'No signup, one-click temporary link'),
          text(
            '免费免账号一键拉起，适合临时外出使用（重启后地址会变）',
            'Free zero-account temporary tunnel (resets on restart)',
          ),
          cfBusy
            ? text('开启中…', 'Starting…')
            : cfReady
              ? cfMs !== undefined
                ? text(`已开启 · ${cfMs} ms`, `Active · ${cfMs} ms`)
                : text('已开启', 'Active')
              : text('未开启', 'Off'),
          cfReady ? 'ok' : '',
          <QuickTunnelDrawer
            provider="cloudflared"
            state={state}
            isActive={cfReady}
            isBusy={cfBusy}
            disabled={disabled}
            workingAction={workingAction}
            copy={copy}
            act={drawerAction}
            locale={locale}
          />,
        )}

        {renderRow(
          'domain',
          text('自定义域名', 'Custom domain'),
          text('绑定已有域名反代到本机', 'Point your own domain to this computer'),
          text(
            `将自有 https:// 域名转发到本机 127.0.0.1:${port}，例如：FRP（SakuraFrp / 自建 frp）、ZeroNews、cpolar、花生壳、Cloudflare 固定隧道、Caddy / Nginx 反代或家庭公网 DDNS`,
            `Forward any https:// domain to 127.0.0.1:${port}, e.g. FRP, ZeroNews, cpolar, Cloudflare Named Tunnel, Caddy / Nginx, or DDNS`,
          ),
          domReady
            ? domainConfirmedFailure
              ? text('入口异常', 'Entry error')
              : domainUnverified
                ? text('暂未验证', 'Unverified')
                : domMs !== undefined
                  ? text(`已开启 · ${domMs} ms`, `Active · ${domMs} ms`)
                  : text('已开启', 'Active')
            : savedDomains.length > 1
              ? text(`已配置 ${savedDomains.length} 个`, `${savedDomains.length} saved`)
              : savedDomains.length === 1
                ? text('已配置', 'Configured')
                : text('未配置', 'Not set'),
          domReady ? (domainConfirmedFailure ? 'error' : domainUnverified ? 'warn' : 'ok') : '',
          <CustomDomainDrawer
            state={state}
            domainInput={domainInput}
            isActive={domReady}
            disabled={disabled}
            workingAction={workingAction}
            workingNode={workingNode}
            act={drawerAction}
            locale={locale}
          />,
        )}

        {renderRow(
          'relay',
          text('自建服务器', 'Self-hosted server'),
          text('通过个人服务器中转，支持多机切换', 'Forward through your own server with multi-host switching'),
          text('用自己的服务器中转连接，支持手机端切换多台电脑', 'Your own server with multi-host switching'),
          relReady
            ? relayConnected
              ? relMs !== undefined
                ? text(`已连接 · ${relMs} ms`, `Connected · ${relMs} ms`)
                : text('已连接', 'Connected')
              : relayDisconnected
                ? text('已断开', 'Disconnected')
                : text('正在连接…', 'Connecting…')
            : identityChanged
              ? text('身份待确认', 'Review needed')
              : text('未开启', 'Off'),
          relReady ? (relayConnected ? 'ok' : relayDisconnected ? 'error' : 'warn') : '',
          <RelayNodesDrawer
            state={state}
            isRelayActive={relReady}
            disabled={disabled}
            workingAction={workingAction}
            workingNode={workingNode}
            act={drawerAction}
            locale={locale}
          />,
        )}

        {renderRow(
          'proxy',
          text('网络代理', 'Network proxy'),
          text('外网检测或通道异常时走本地代理', 'Use local proxy when remote checks or tunnels fail'),
          text('用于检测域名、申请证书和发送手机通知', 'Used for domain checks, cert renewal & Web Push'),
          proxyLabel,
          '',
          <ProxyDrawer
            state={state}
            disabled={disabled}
            workingAction={workingAction}
            act={drawerAction}
            locale={locale}
          />,
        )}
      </div>
    </div>
  )
}
