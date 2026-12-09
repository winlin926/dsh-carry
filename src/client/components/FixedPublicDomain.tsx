import * as React from 'react'
import { normalizePublicUrl } from '../../public-url.js'
import type { ClientLocale, Status } from '../model.js'
import { CardIcon, GearIcon, InfoTip, StatusNote, useText } from './Primitives.js'
import { PublicCertificate } from './PublicCertificate.js'
import { TunnelCommandsCard } from './TunnelCommandsCard.js'

interface FixedPublicDomainProps {
  state: Status
  disabled: boolean
  workingAction: string
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
  domainInput: React.RefObject<HTMLInputElement | null>
  feedback: { target: string; text: string } | null
  copy: (value: string, target: string) => Promise<void>
  visible: boolean
  quickReady: boolean
  collapsedGateway: boolean
}

export function FixedPublicDomain({
  state,
  disabled,
  workingAction,
  act,
  locale,
  domainInput,
  feedback,
  copy,
  visible,
  quickReady,
  collapsedGateway,
}: FixedPublicDomainProps) {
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
  const qp = state.quickPublic
  const quickTempReady = quickReady && qp?.provider === 'cloudflared'
  const fixedPublicUrl =
    state.savedPublicUrl !== undefined ? (state.savedPublicUrl ?? '') : quickTempReady ? '' : publicUrl
  const domainDraft = domain ?? fixedPublicUrl
  const domainDirty = domain !== null && domainDraft.trim() !== fixedPublicUrl
  let domainInvalid = false
  if (domainDirty) {
    try {
      normalizePublicUrl(domainDraft)
    } catch {
      domainInvalid = true
    }
  }

  // Keep the draft and certificate disclosure state when the relay view is selected.
  if (!visible) return null

  const port = state.publicPort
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
              '请输入不带路径、账号或密码的公网 HTTPS 域名。',
              'Enter a public HTTPS domain without a path or credentials.',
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

      <PublicCertificate
        state={state}
        disabled={disabled}
        workingAction={workingAction}
        act={act}
        locale={locale}
        fixedPublicUrl={fixedPublicUrl}
        quickReady={quickReady}
        collapsedGateway={collapsedGateway}
        certificateExpired={certificateExpired}
        certificateAttention={certificateAttention}
        certOpen={certOpen}
        setCertOpen={setCertOpen}
      />
    </>
  )

  return (
    <div className="dsrc-pro-domain-stack">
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
              {text('固定公网域名设置（自建反代 / 隧道网关）', 'Fixed public domain (self-managed proxy or tunnel)')}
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
      <TunnelCommandsCard state={state} locale={locale} feedback={feedback} copy={copy} />
    </div>
  )
}
