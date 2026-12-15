import * as React from 'react'
import {
  quickPublicFailure,
  resolveActivePublicChannel,
  type ClientLocale,
  type PublicChannelId,
  type PublicNode,
  type Status,
} from '../model.js'
import { InlineNotice, useText } from './Primitives.js'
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
  disabled,
  workingAction,
  workingNode,
  copy,
  act,
  locale,
}: PublicTabProps): React.ReactElement {
  const text = useText(locale)
  const identityChanged = !!currentNode?.identityChange
  const domainBlocked = state.mode === 'public' && !state.publicUrl && currentNode?.kind !== 'service'
  const failure = quickPublicFailure(state.quickPublic, locale)

  const [activeMethod, setActiveMethod] = React.useState<PublicMethodRowId | null>(
    () => initialMethod ?? (identityChanged ? 'relay' : domainBlocked ? 'domain' : (failure?.provider ?? null)),
  )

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
  const domReady = chosen?.id === 'domain'
  const relReady = chosen?.id === 'relay'

  const probes = state.routeProbes
  const probing = workingAction === 'probeRoutes'
  const savedDomains = state.savedPublicDomains?.length
    ? state.savedPublicDomains
    : state.savedPublicUrl
      ? [state.savedPublicUrl]
      : []

  const proxyMode = state.proxyMode ?? 'off'
  const proxyLabel =
    proxyMode === 'system'
      ? text('自动检测', 'Auto')
      : proxyMode === 'manual'
        ? text('手动设置', 'Manual')
        : text('不使用', 'Off')

  const onlineLanMs = state.devices.find((d) => d.online && (d.route === 'direct' || d.route === 'lan'))?.latencyMs
  const currentRouteLabel = !state.enabled
    ? text('未开启', 'Off')
    : chosen
      ? chosen.ms !== undefined
        ? `${chosen.short} · ${chosen.ms} ms`
        : chosen.short
      : onlineLanMs !== undefined
        ? text(`局域网 · ${Math.round(onlineLanMs)} ms`, `LAN · ${Math.round(onlineLanMs)} ms`)
        : text('局域网', 'LAN')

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
    isOk: boolean,
    body: React.ReactNode,
    recommended = false,
  ) => {
    const open = activeMethod === id
    const channelId = id === 'proxy' ? null : id
    const probeRes = channelId ? probes?.results[channelId] : undefined
    const isBest = !probing && channelId !== null && probes?.bestId === channelId
    const fasterDomain = channelId === 'domain' && domReady && probes?.bestDomain && probes.bestDomain !== chosen.url
    const isCurrent = channelId !== null && chosen?.id === channelId && !fasterDomain

    let rightText = stateLabel
    let rightTone = isOk ? 'is-ok' : ''
    if (probing && channelId) {
      const canProbe =
        channelId === 'tailscale' ||
        channelId === 'cloudflared' ||
        (channelId === 'domain' && savedDomains.length > 0) ||
        (channelId === 'relay' && (state.publicNodes?.list.some((n) => n.kind === 'service') ?? false))
      if (canProbe) {
        rightText = text('测速中…', 'Testing…')
        rightTone = 'is-probing'
      }
    } else if (probeRes?.ok && probeRes.ms !== undefined) {
      if (probeRes.kind === 'edge') {
        rightText = `${text('边缘估算', 'Edge estimate')} · ${probeRes.ms} ms`
      } else if (!isOk || fasterDomain) {
        rightText = `${probeRes.ms} ms`
      } else {
        rightText = `${stateLabel.split(' · ')[0]} · ${probeRes.ms} ms`
      }
      rightTone = probeRes.ms < 60 ? 'is-ok' : 'is-fair'
    }

    return (
      <div key={id} data-net-row={id}>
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
                {recommended && !isBest ? (
                  <span className="dsrc-net-rec-tag">{text('推荐', 'Recommended')}</span>
                ) : null}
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
        {open ? <div className="dsrc-net-drawer">{body}</div> : null}
      </div>
    )
  }

  const port = state.publicPort
  const tsMs = probes?.results.tailscale?.ok ? probes.results.tailscale.ms : undefined
  const cfMs = probes?.results.cloudflared?.ok ? probes.results.cloudflared.ms : undefined
  const domMs = probes?.results.domain?.ok ? probes.results.domain.ms : undefined
  const relMs = probes?.results.relay?.ok ? probes.results.relay.ms : undefined

  return (
    <div className="dsrc-net-panel" data-section="public-access">
      <div className="dsrc-net-hero">
        <div className="dsrc-net-hero-stats">
          <div className="dsrc-net-stat">
            <span className="dsrc-net-stat-label">{text('外网状态', 'Remote status')}</span>
            <span className={chosen ? 'dsrc-net-stat-val is-ok' : 'dsrc-net-stat-val'}>
              {chosen ? text('已就绪', 'Ready') : state.enabled ? text('仅局域网', 'LAN only') : text('未开启', 'Off')}
            </span>
          </div>
          <div className="dsrc-net-stat">
            <span className="dsrc-net-stat-label">{text('当前入口', 'Active entry')}</span>
            <span className={state.enabled ? 'dsrc-net-stat-val is-ok' : 'dsrc-net-stat-val'}>{currentRouteLabel}</span>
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
                disabled={disabled || probing}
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
                  className="dsrc-button dsrc-primary"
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

      {failure && activeMethod !== failure.provider ? (
        <InlineNotice
          tone="warn"
          action={{ label: text('检查外网', 'Review'), onClick: () => setActiveMethod(failure.provider) }}
        >
          {failure.reason}
        </InlineNotice>
      ) : null}

      {chosen ? (
        <div className="dsrc-net-hero-url">
          <div className="dsrc-url-bar">
            <code>{chosen.url}</code>
            <button
              type="button"
              className="dsrc-button"
              onClick={() => {
                void copy(chosen.url, 'pub-top-url')
              }}
            >
              {text('复制', 'Copy')}
            </button>
          </div>
        </div>
      ) : null}

      {renderRow(
        'tailscale',
        text('Tailscale 固定地址', 'Tailscale fixed tunnel'),
        text('点对点加密直连，地址长期固定', 'Encrypted P2P with a stable URL'),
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
        tsReady,
        <QuickTunnelDrawer
          provider="tailscale"
          state={state}
          isActive={tsReady}
          isBusy={tsBusy}
          disabled={disabled}
          workingAction={workingAction}
          copy={copy}
          act={act}
          locale={locale}
        />,
        true,
      )}

      {renderRow(
        'cloudflared',
        text('Cloudflare 临时通道', 'Cloudflare temp tunnel'),
        text('免注册，一键生成临时公网链接', 'Zero-signup instant temporary public URL'),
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
        cfReady,
        <QuickTunnelDrawer
          provider="cloudflared"
          state={state}
          isActive={cfReady}
          isBusy={cfBusy}
          disabled={disabled}
          workingAction={workingAction}
          copy={copy}
          act={act}
          locale={locale}
        />,
      )}

      {renderRow(
        'domain',
        text('自定义域名', 'Custom domain'),
        text('绑定自有 HTTPS 域名与反向代理', 'Use your own HTTPS domain & reverse proxy'),
        text(
          `将自有 https:// 域名转发到本机 127.0.0.1:${port}，例如：FRP（SakuraFrp / 自建 frp）、ZeroNews、cpolar、花生壳、Cloudflare 固定隧道、Caddy / Nginx 反代或家庭公网 DDNS`,
          `Forward any https:// domain to 127.0.0.1:${port}, e.g. FRP, ZeroNews, cpolar, Cloudflare Named Tunnel, Caddy / Nginx, or DDNS`,
        ),
        domReady
          ? domMs !== undefined
            ? text(`已启用 · ${domMs} ms`, `Active · ${domMs} ms`)
            : text('已启用', 'Active')
          : savedDomains.length > 1
            ? text(`已配置 ${savedDomains.length} 个`, `${savedDomains.length} saved`)
            : savedDomains.length === 1
              ? text('已配置', 'Configured')
              : text('未配置', 'Not set'),
        domReady,
        <CustomDomainDrawer
          state={state}
          domainInput={domainInput}
          isActive={domReady}
          disabled={disabled}
          workingAction={workingAction}
          workingNode={workingNode}
          act={act}
          locale={locale}
        />,
      )}

      {renderRow(
        'relay',
        text('自建服务器', 'Self-hosted server'),
        text('通过私有中继节点转发远程连接', 'Route traffic through a self-hosted relay'),
        text('用自己的服务器中转连接，支持手机端切换多台电脑', 'Own relay server with multi-host switching'),
        relReady
          ? relMs !== undefined
            ? text(`已连接 · ${relMs} ms`, `Connected · ${relMs} ms`)
            : text('已连接', 'Connected')
          : identityChanged
            ? text('身份待确认', 'Review needed')
            : text('未开启', 'Off'),
        relReady,
        <RelayNodesDrawer
          state={state}
          isRelayActive={relReady}
          disabled={disabled}
          workingAction={workingAction}
          workingNode={workingNode}
          act={act}
          locale={locale}
        />,
      )}

      {renderRow(
        'proxy',
        text('电脑出站代理', 'Outbound proxy'),
        text('受限网络下为本机通道配置代理', 'Optional proxy for restricted networks'),
        text('用于检测域名、申请证书和发送手机通知', 'Used for domain checks, cert renewal & Web Push'),
        proxyLabel,
        false,
        <ProxyDrawer state={state} disabled={disabled} workingAction={workingAction} act={act} locale={locale} />,
      )}
    </div>
  )
}
