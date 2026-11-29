import { when, type ClientLocale, type Status } from '../model.js'
import { InfoTip, StatusNote, useText } from './Primitives.js'

interface PublicCertificateProps {
  state: Status
  disabled: boolean
  workingAction: string
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
  fixedPublicUrl: string
  quickReady: boolean
  collapsedGateway: boolean
  certificateExpired: boolean
  certificateAttention: boolean
  certOpen: boolean
  setCertOpen: (open: boolean) => void
}

export function PublicCertificate({
  state,
  disabled,
  workingAction,
  act,
  locale,
  fixedPublicUrl,
  quickReady,
  collapsedGateway,
  certificateExpired,
  certificateAttention,
  certOpen,
  setCertOpen,
}: PublicCertificateProps) {
  const text = useText(locale)
  const certificate = state.certificate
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

  return collapsedGateway ? (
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
  )
}
