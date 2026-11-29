import * as React from 'react'
import { when, type ClientLocale, type PublicNode, type Status } from '../model.js'
import { AdvancedNetworkSection } from './AdvancedNetworkSection.js'
import { PublicNodesSection } from './PublicNodesSection.js'
import { QuickPublicCard } from './QuickPublicCard.js'
import { ActionFeedback, CardIcon, GearIcon, InfoTip, NodeIcon, StatusNote, useText } from './Primitives.js'

/** Fixed public domain behind a self-managed proxy or tunnel, or a self-hosted relay node. */
export type PublicKind = 'domain' | 'relay'

interface PublicTabProps {
  state: Status
  currentNode: PublicNode | null
  domainInput: React.RefObject<HTMLInputElement | null>
  disabled: boolean
  workingAction: string
  workingNode: string
  feedback: { target: string; text: string } | null
  copy: (value: string, target: string) => Promise<void>
  setPublicEnabled: (enabled: boolean) => Promise<void>
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}

/** The "Network & public" tab of the computer panel: how this computer is reached from outside the LAN. */
export function PublicTab({
  state,
  currentNode,
  domainInput,
  disabled,
  workingAction,
  workingNode,
  feedback,
  copy,
  setPublicEnabled,
  act,
  locale,
}: PublicTabProps): React.ReactElement {
  const text = useText(locale)
  const [kind, setKind] = React.useState<PublicKind>('domain')
  const [domain, setDomain] = React.useState<string | null>(null)
  const [certOpen, setCertOpen] = React.useState(false)

  // A node whose identity changed has to be reconfirmed before anything connects through it again.
  const identityChanged = !!currentNode?.identityChange
  React.useEffect(() => {
    if (identityChanged) setKind('relay')
  }, [identityChanged])

  const certificate = state.certificate
  const certificateExpired = !!certificate?.expiresAt && certificate.expiresAt <= Date.now()
  const certificateAttention = !!(certificate?.error || certificateExpired || certificate?.pending)
  React.useEffect(() => {
    if (certificateAttention) setCertOpen(true)
  }, [certificateAttention])

  const publicUrl = state.publicUrl ?? ''
  const qp = state.quickPublic
  const quickReady = qp?.phase === 'ready'
  const quickTempReady = quickReady && qp?.provider === 'cloudflared'
  const fixedPublicUrl =
    state.savedPublicUrl !== undefined ? (state.savedPublicUrl ?? '') : quickTempReady ? '' : publicUrl
  const isServiceNode = currentNode?.kind === 'service'
  const domainDraft = domain ?? fixedPublicUrl
  const domainDirty = domain !== null && domainDraft.trim() !== fixedPublicUrl
  let domainInvalid = false
  if (domainDirty && domainDraft.trim()) {
    try {
      const url = new URL(domainDraft.trim())
      domainInvalid =
        url.protocol !== 'https:' ||
        url.pathname !== '/' ||
        !!url.username ||
        !!url.password ||
        !!url.search ||
        !!url.hash ||
        !url.hostname.includes('.')
    } catch {
      domainInvalid = true
    }
  }

  const certificateLabel = quickReady
    ? text('由隧道自动托管 HTTPS', 'HTTPS managed by the tunnel')
    : !fixedPublicUrl
      ? text('配置域名后可管理', 'Available after setting a domain')
      : !certificate
        ? text('正在读取证书状态', 'Reading certificate status')
        : certificate.pending
          ? text('正在申请或续期', 'Issuing or renewing')
          : certificateExpired
            ? text('证书已过期', 'Certificate expired')
            : certificate.selfSigned
              ? text('自签占位证书（frpc）', 'Self-signed placeholder (frpc)')
              : certificate.expiresAt
                ? text(
                    `有效至 ${when(certificate.expiresAt, locale)}`,
                    `Valid until ${when(certificate.expiresAt, locale)}`,
                  )
                : text('尚未申请', 'Not issued')

  const port = state.publicPort
  // A self-hosted relay already carries the public entry; the fixed-domain form only matters once a domain exists.
  const collapsedGateway = isServiceNode && !publicUrl
  const tunnelCommands = [
    {
      id: 'cmd-ssh',
      label: text('SSH 反向隧道（搭配 VPS Caddy）', 'SSH reverse tunnel (with VPS Caddy)'),
      cmd: `ssh -NT -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -R 127.0.0.1:${port}:127.0.0.1:${port} user@your-vps`,
    },
    {
      id: 'cmd-cf',
      label: text(
        `Cloudflare Named Tunnel（转发到 http://127.0.0.1:${port}）`,
        `Cloudflare Named Tunnel (route to http://127.0.0.1:${port})`,
      ),
      cmd: 'cloudflared tunnel run <tunnel-name>',
    },
    {
      id: 'cmd-ts-serve',
      label: text('Tailscale Serve（仅 Tailnet 内）', 'Tailscale Serve (Tailnet only)'),
      cmd: `tailscale serve --bg http://127.0.0.1:${port}`,
    },
    {
      id: 'cmd-ts-funnel',
      label: text('Tailscale Funnel（公网 HTTPS）', 'Tailscale Funnel (public HTTPS)'),
      cmd: `tailscale funnel --bg http://127.0.0.1:${port}`,
    },
  ]

  const commandsBody = (
    <div className="dsrc-cmd-list">
      {tunnelCommands.map((item) => (
        <div key={item.id} className="dsrc-cmd-item">
          <span className="dsrc-field-label">{item.label}</span>
          <div className="dsrc-cmd-row">
            <code className="dsrc-cmd-code">{item.cmd}</code>
            <div className="dsrc-action-with-feedback">
              <button
                type="button"
                className="dsrc-button"
                onClick={() => {
                  void copy(item.cmd, item.id)
                }}
              >
                {text('复制', 'Copy')}
              </button>
              <ActionFeedback feedback={feedback} target={item.id} />
            </div>
          </div>
        </div>
      ))}
    </div>
  )

  const certTitle = text('本机 HTTPS 证书（自管 / SakuraFrp）', 'Local HTTPS certificate (self-managed / SakuraFrp)')
  const certTip = (
    <InfoTip
      text={text(
        'Cloudflare Tunnel、Tailscale 与 Caddy 反代会自动托管 HTTPS，无需在此申请。',
        'Cloudflare Tunnel, Tailscale, and Caddy manage HTTPS automatically; no request is needed here.',
      )}
    />
  )
  const certificateBody = (
    <>
      <div className="dsrc-setting-row">
        <StatusNote
          label={text('HTTPS 证书', 'HTTPS certificate')}
          value={certificateLabel}
          tone={
            certificateExpired || certificate?.error
              ? 'danger'
              : certificate?.pending
                ? 'warn'
                : certificate?.expiresAt && !certificate.selfSigned
                  ? 'ok'
                  : 'neutral'
          }
        />
        <button
          type="button"
          className="dsrc-button"
          disabled={
            disabled ||
            !fixedPublicUrl ||
            !!certificate?.pending ||
            quickReady ||
            !state.enabled ||
            state.activeMode !== 'public'
          }
          title={
            quickReady
              ? text('当前隧道已托管 HTTPS，无需申请证书', 'The tunnel already manages HTTPS')
              : !state.enabled || state.activeMode !== 'public'
                ? text('开启公网连接后可申请证书', 'Enable public connection first to request a certificate')
                : undefined
          }
          onClick={() => {
            void act('certificate')
          }}
        >
          {certificate?.pending || workingAction === 'certificate'
            ? text('正在申请…', 'Requesting…')
            : certificateExpired
              ? text('立即续期', 'Renew now')
              : certificate?.expiresAt
                ? text('申请 / 续期证书', 'Request / renew')
                : text('申请证书', 'Request certificate')}
        </button>
      </div>
      {certificate?.error ? (
        <p className="dsrc-error">{`${text('证书错误：', 'Certificate error: ')}${certificate.error}`}</p>
      ) : null}
    </>
  )

  const forwardHint = quickTempReady
    ? text(
        '当前正在使用临时公网；如需改用固定域名，请先停止临时公网。',
        'Stop the temporary tunnel before configuring a fixed public domain.',
      )
    : state.activeMode === 'public'
      ? text('如需修改域名，请先关闭远程连接。', 'Disable Remote Control before changing the domain.')
      : text(
          `将反代或隧道（Cloudflare / Tailscale / Caddy / SSH -R / frp）转发到本机端口 ${port}。`,
          `Forward your reverse proxy or tunnel (Cloudflare, Tailscale, Caddy, SSH -R, or frp) to local port ${port}.`,
        )

  const gatewayConfig = (
    <>
      <div className="dsrc-field dsrc-domain-field">
        <div className="dsrc-field-head">
          <label htmlFor="dsrc-public-url">{text('公网 HTTPS 地址', 'Public HTTPS address')}</label>
          <InfoTip text={forwardHint} />
        </div>
        <div className="dsrc-input">
          <input
            id="dsrc-public-url"
            ref={domainInput}
            type="url"
            value={domainDraft}
            placeholder="https://dsh.example.com"
            spellCheck={false}
            autoComplete="off"
            disabled={disabled || state.activeMode === 'public' || quickTempReady}
            aria-invalid={domainInvalid}
            onChange={(event) => setDomain(event.target.value)}
          />
          <button
            type="button"
            className="dsrc-button"
            disabled={disabled || !domainDirty || domainInvalid || state.activeMode === 'public' || quickTempReady}
            onClick={() => {
              void act('preferences', { publicUrl: domainDraft.trim() }).then((saved) => {
                if (saved) setDomain(null)
              })
            }}
          >
            {text('保存', 'Save')}
          </button>
        </div>
        {domainInvalid ? (
          <p className="dsrc-error">
            {text(
              '请输入不带路径、账号或密码的 https:// 域名。',
              'Enter an https:// domain without path or credentials.',
            )}
          </p>
        ) : null}
      </div>

      <div className="dsrc-setting-row">
        <button
          type="button"
          className="dsrc-button"
          disabled={disabled || !fixedPublicUrl || domainDirty || quickTempReady}
          onClick={() => {
            void act('checkPublicUrl')
          }}
        >
          {workingAction === 'checkPublicUrl'
            ? text('正在检测…', 'Checking…')
            : state.publicUrlCheck
              ? text('重新检测', 'Check again')
              : text('检测连通性', 'Check connectivity')}
        </button>
        <StatusNote
          label={text('域名', 'Domain')}
          value={
            state.publicUrlCheck
              ? state.publicUrlCheck.reachable
                ? `${text('可访问', 'Reachable')}${state.publicUrlCheck.status ? ` · HTTP ${state.publicUrlCheck.status}` : ''}`
                : `${text('无法访问', 'Unreachable')}${state.publicUrlCheck.error ? ` · ${state.publicUrlCheck.error}` : ''}`
              : text('尚未检测', 'Not checked')
          }
          tone={state.publicUrlCheck ? (state.publicUrlCheck.reachable ? 'ok' : 'danger') : 'neutral'}
        />
      </div>

      {collapsedGateway ? (
        <div className="dsrc-field dsrc-certificate">
          <span className="dsrc-field-label">{certTitle}</span>
          {certTip}
          {certificateBody}
        </div>
      ) : (
        <details
          className="dsrc-networks dsrc-certificate"
          open={certOpen}
          onToggle={(event) => setCertOpen(event.currentTarget.open)}
        >
          <summary className="dsrc-cert-summary">
            <span>{certTitle}</span>
            {certTip}
            <span className={`dsrc-summary-value${certificateAttention ? ' dsrc-needs-attention' : ''}`}>
              {certificateLabel}
            </span>
          </summary>
          <div className="dsrc-field">{certificateBody}</div>
        </details>
      )}
    </>
  )

  return (
    <div className="dsrc-stack">
      <QuickPublicCard state={state} disabled={disabled} feedback={feedback} copy={copy} act={act} locale={locale} />
      <div className="dsrc-public-toolbar">
        <div className="dsrc-toolbar-field">
          <span className="dsrc-field-label">{text('接入方式', 'Access method')}</span>
          <fieldset className="dsrc-mode-switch" aria-label={text('公网接入方式', 'Public access method')}>
            <button type="button" aria-pressed={kind === 'domain'} onClick={() => setKind('domain')}>
              {text('固定公网域名（反代 / 隧道）', 'Fixed public domain (proxy / tunnel)')}
            </button>
            <button type="button" aria-pressed={kind === 'relay'} onClick={() => setKind('relay')}>
              {text('自托管中继（remote-server）', 'Self-hosted relay (remote-server)')}
            </button>
          </fieldset>
        </div>
        {publicUrl || isServiceNode || quickReady || state.mode === 'public' ? (
          <div className="dsrc-toolbar-field">
            {quickReady ? null : (
              <label className="dsrc-check">
                <input
                  type="checkbox"
                  checked={state.mode === 'public'}
                  disabled={disabled}
                  onChange={(event) => {
                    void setPublicEnabled(event.target.checked)
                  }}
                />
                {text('启用公网入口', 'Enable public entry')}
              </label>
            )}
            {state.mode === 'public' || quickReady ? (
              <>
                <span className="dsrc-field-label">{text('线路偏好', 'Route preference')}</span>
                <fieldset
                  className="dsrc-mode-switch"
                  aria-label={text('线路偏好', 'Route preference')}
                  disabled={disabled}
                >
                  <button
                    type="button"
                    aria-pressed={(state.line ?? 'lan') === 'lan'}
                    onClick={() => {
                      void act('preferences', { line: 'lan' })
                    }}
                  >
                    {text('局域网优先', 'LAN first')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={(state.line ?? 'lan') === 'public'}
                    onClick={() => {
                      void act('preferences', { line: 'public' })
                    }}
                  >
                    {text('公网优先', 'Public first')}
                  </button>
                </fieldset>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {kind === 'domain' ? (
        <div className="dsrc-grid-2">
          <section className="dsrc-surface dsrc-public-card" data-section="public-domain">
            <div className="dsrc-card-head">
              <CardIcon tone="indigo">
                <GearIcon />
              </CardIcon>
              <h3>{text('固定公网域名', 'Fixed public domain')}</h3>
              <InfoTip
                text={text(
                  '手机首次从公网配对时，页面先显示本机身份与主机指纹；在本机面板确认同一设备名与指纹后，才会下发设备授权。',
                  'For public pairing, the phone displays host identity and fingerprint first; verify them here before approving.',
                )}
              />
            </div>
            {collapsedGateway ? (
              <details className="dsrc-networks">
                <summary>
                  {text(
                    '固定公网域名设置（自建反代 / 隧道网关）',
                    'Fixed public domain (self-managed proxy or tunnel)',
                  )}
                </summary>
                <div className="dsrc-field">{gatewayConfig}</div>
              </details>
            ) : (
              gatewayConfig
            )}
            <div className="dsrc-setting-row">
              <StatusNote
                label={text('本机身份', 'Host identity')}
                value={`${state.node.name} · ${state.node.kind === 'gateway' ? text('隧道网关', 'Tunnel gateway') : text('自托管服务', 'Self-hosted relay')}`}
              />
              <StatusNote label={text('主机指纹', 'Host fingerprint')} value={state.node.fingerprintGroups} />
            </div>
          </section>
          <section className="dsrc-surface dsrc-public-card" data-section="tunnel-commands">
            <div className="dsrc-card-head">
              <CardIcon tone="teal">
                <NodeIcon />
              </CardIcon>
              <h3>{text('常用反代 / 隧道接入命令', 'Common tunnel & proxy commands')}</h3>
              <InfoTip
                text={text(
                  '命令需在电脑终端运行，插件不保存 SSH 密钥或服务器凭据。',
                  'Run these in your computer terminal; this plugin does not store SSH keys or server credentials.',
                )}
              />
              <span className="dsrc-tag">{`${text('端口', 'Port')} ${port}`}</span>
            </div>
            {commandsBody}
          </section>
        </div>
      ) : (
        <div className="dsrc-public-relay">
          <PublicNodesSection
            state={state}
            disabled={disabled}
            workingAction={workingAction}
            workingNode={workingNode}
            act={act}
            locale={locale}
          />
          {state.mode === 'public' && isServiceNode ? (
            <p className="dsrc-note">
              {text(
                '升级后的自托管节点支持局域网直连和公网自动切换。',
                'Upgraded self-hosted nodes support LAN direct + public failover.',
              )}
            </p>
          ) : null}
        </div>
      )}

      <AdvancedNetworkSection
        state={state}
        disabled={disabled}
        workingAction={workingAction}
        act={act}
        locale={locale}
      />
    </div>
  )
}
