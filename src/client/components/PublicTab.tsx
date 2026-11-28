import * as React from 'react'
import { nodeHost, when, type ClientLocale, type PublicNode, type Status } from '../model.js'
import { PublicNodesSection } from './PublicNodesSection.js'
import { ActionFeedback, CardIcon, NodeIcon, StatusNote, useText, type Feedback } from './Primitives.js'

export type PublicKind = 'domain' | 'relay'

interface PublicTabProps {
  state: Status
  currentNode: PublicNode | null
  publicKind: PublicKind
  setPublicKind: (kind: PublicKind) => void
  domainInput: React.RefObject<HTMLInputElement>
  disabled: boolean
  workingAction: string
  workingNode: string
  feedback: Feedback
  copy: (value: string, target: string) => Promise<void>
  setPublicEnabled: (enabled: boolean) => Promise<void>
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}

/** Everything about reaching this host from outside: fixed domain, self-hosted relay, certificate. */
export function PublicTab({
  state,
  currentNode,
  publicKind,
  setPublicKind,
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
  const [domain, setDomain] = React.useState<string | null>(null)
  const [certOpen, setCertOpen] = React.useState(false)

  const certificate = state.certificate
  const certificateExpired = !!certificate?.expiresAt && certificate.expiresAt <= Date.now()
  const certificateAttention = !!(certificate?.error || certificateExpired || certificate?.pending)
  React.useEffect(() => {
    if (certificateAttention) setCertOpen(true)
  }, [certificateAttention])

  const publicUrl = state.publicUrl ?? ''
  const isServiceNode = currentNode?.kind === 'service'
  const domainDraft = domain ?? publicUrl
  const domainDirty = domain !== null && domainDraft.trim() !== publicUrl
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

  const port = state.publicPort
  const collapsedGateway = isServiceNode && !publicUrl

  const certificateLabel = !publicUrl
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

  const commandsTitle = text(`常用反代 / 隧道接入命令（端口 ${port}）`, `Common tunnel & proxy commands (port ${port})`)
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

  const certificateBody = (
    <>
      <p className="dsrc-note">
        {text(
          'Cloudflare Tunnel、Tailscale 与 Caddy 反代会自动托管 HTTPS，无需在此申请。',
          'Cloudflare Tunnel, Tailscale, and Caddy manage HTTPS automatically; no request is needed here.',
        )}
      </p>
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
          disabled={disabled || !publicUrl || !!certificate?.pending || !state.enabled || state.activeMode !== 'public'}
          title={
            !state.enabled || state.activeMode !== 'public'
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

  const certificateFold = (
    <details className="dsrc-certificate" open={certOpen} onToggle={(event) => setCertOpen(event.currentTarget.open)}>
      <summary>
        <span>{text('本机 HTTPS 证书（自管 / SakuraFrp）', 'Local HTTPS certificate (self-managed / SakuraFrp)')}</span>
        <span className={`dsrc-summary-value${certificateAttention ? ' dsrc-needs-attention' : ''}`}>
          {certificateLabel}
        </span>
      </summary>
      <div className="dsrc-fold-body">{certificateBody}</div>
    </details>
  )

  const buildDomainCard = () => (
    <section className="dsrc-surface dsrc-public-card" data-section="public-domain">
      <div className="dsrc-card-head">
        <CardIcon tone="indigo">
          <NodeIcon />
        </CardIcon>
        <h3>{text('固定公网域名', 'Fixed public domain')}</h3>
        <span className="dsrc-tag">https</span>
      </div>
      <p className="dsrc-note">
        {text(
          '将反代或隧道转发到本机端口，手机从该域名访问。',
          'Point a reverse proxy or tunnel at this host; phones use that domain.',
        )}
      </p>
      <div className="dsrc-field dsrc-domain-field">
        <label htmlFor="dsrc-public-url">{text('域名', 'Domain')}</label>
        <div className="dsrc-input">
          <input
            id="dsrc-public-url"
            ref={domainInput}
            type="url"
            value={domainDraft}
            placeholder="https://dsh.example.com"
            spellCheck={false}
            autoComplete="off"
            disabled={disabled || state.activeMode === 'public'}
            aria-invalid={domainInvalid}
            onChange={(event) => setDomain(event.target.value)}
          />
          <button
            type="button"
            className="dsrc-button"
            disabled={disabled || !domainDirty || domainInvalid || state.activeMode === 'public'}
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
        <p className="dsrc-note">
          {state.activeMode === 'public'
            ? text('如需修改域名，请先关闭远程连接。', 'Disable Remote Control before changing the domain.')
            : `http://127.0.0.1:${port}`}
        </p>
      </div>
      <div className="dsrc-setting-row">
        <button
          type="button"
          className="dsrc-button"
          disabled={disabled || !publicUrl || domainDirty}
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
        <>
          <div className="dsrc-field">
            <span className="dsrc-field-label">{commandsTitle}</span>
            {commandsBody}
          </div>
          <div className="dsrc-field dsrc-certificate-inline">
            <span className="dsrc-field-label">{text('本机 HTTPS 证书', 'Local HTTPS certificate')}</span>
            {certificateBody}
          </div>
        </>
      ) : (
        certificateFold
      )}
    </section>
  )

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
                className="dsrc-button dsrc-sm"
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
      <p className="dsrc-note">
        {text(
          '命令需在电脑终端运行，插件不保存 SSH 密钥或服务器凭据。',
          'Run these in your computer terminal; this plugin does not store SSH keys or server credentials.',
        )}
      </p>
    </div>
  )

  return (
    <div className="dsrc-public-tab">
      <section className="dsrc-public-toolbar" aria-label={text('公网接入方式', 'Public access mode')}>
        <div className="dsrc-toolbar-field">
          <span className="dsrc-field-label">{text('接入方式', 'Access mode')}</span>
          <fieldset className="dsrc-mode">
            <button type="button" aria-pressed={publicKind === 'domain'} onClick={() => setPublicKind('domain')}>
              {text('固定公网域名（反代 / 隧道）', 'Fixed domain (proxy / tunnel)')}
            </button>
            <button type="button" aria-pressed={publicKind === 'relay'} onClick={() => setPublicKind('relay')}>
              {text('自托管中继（remote-server）', 'Self-hosted relay (remote-server)')}
            </button>
          </fieldset>
        </div>
        <div className="dsrc-toolbar-field">
          <label htmlFor="dsrc-line-preference">{text('线路偏好', 'Route preference')}</label>
          <select
            id="dsrc-line-preference"
            value={state.line ?? 'lan'}
            disabled={disabled || !state.local}
            onChange={(event) => {
              void act('preferences', { line: event.target.value })
            }}
          >
            <option value="lan">{text('局域网优先', 'LAN first')}</option>
            <option value="public">{text('公网优先', 'Public first')}</option>
          </select>
        </div>
        {publicUrl || isServiceNode ? (
          <label className="dsrc-check">
            <input
              type="checkbox"
              checked={state.mode === 'public'}
              disabled={disabled || !state.local}
              onChange={(event) => {
                void setPublicEnabled(event.target.checked)
              }}
            />
            {text('启用公网入口', 'Enable public entry')}
          </label>
        ) : null}
      </section>

      {publicKind === 'domain' ? (
        <div className="dsrc-grid-2">
          {buildDomainCard()}
          <section className="dsrc-surface dsrc-public-card" data-section="public-commands">
            <div className="dsrc-card-head">
              <CardIcon tone="teal">
                <NodeIcon />
              </CardIcon>
              <h3>{text('接入命令', 'Access commands')}</h3>
              <span className="dsrc-tag">{`${text('端口', 'Port')} ${port}`}</span>
            </div>
            {commandsBody}
          </section>
        </div>
      ) : (
        <div className="dsrc-relay-body">
          <p className="dsrc-note">
            {text(
              `在下方添加 https:// 节点并「设为当前」，手机就能通过它访问本机；固定公网域名请切换到「固定公网域名」。`,
              'Add an https:// node below and set it current so phones can reach this host through it.',
            )}
          </p>
          <PublicNodesSection
            state={state}
            disabled={disabled}
            workingAction={workingAction}
            workingNode={workingNode}
            act={act}
            locale={locale}
          />
          {isServiceNode && currentNode ? (
            <p className="dsrc-note">
              {text(`当前中继：${nodeHost(currentNode.url)}`, `Current relay: ${nodeHost(currentNode.url)}`)}
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}
