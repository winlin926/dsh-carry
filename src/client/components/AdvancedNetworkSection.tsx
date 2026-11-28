import * as React from 'react'
import { when, type ClientLocale, type Status } from '../model.js'
import { CardIcon, GearIcon, StatusNote, useText, type Feedback } from './Primitives.js'

interface AdvancedNetworkSectionProps {
  state: Status
  disabled: boolean
  workingAction: string
  feedback: Feedback
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}

/** Outbound proxy, LAN HTTPS certificate and the phone entry link. Rare enough to stay folded. */
export function AdvancedNetworkSection({
  state,
  disabled,
  workingAction,
  feedback,
  act,
  locale,
}: AdvancedNetworkSectionProps): React.ReactElement {
  const text = useText(locale)
  const [proxy, setProxy] = React.useState<string | null>(null)
  const [open, setOpen] = React.useState(false)

  const proxyMode = state.proxyMode ?? 'off'
  const proxyLabel =
    proxyMode === 'system'
      ? text('自动检测', 'Auto-detect')
      : proxyMode === 'manual'
        ? text('手动设置', 'Manual')
        : text('不使用', 'Off')

  if (!state.local) {
    return (
      <section className="dsrc-surface" data-section="settings-readonly" aria-label={text('本机设置', 'Host settings')}>
        <div className="dsrc-card-head">
          <CardIcon tone="slate">
            <GearIcon />
          </CardIcon>
          <h3>{text('连接设置', 'Connection settings')}</h3>
        </div>
        <div className="dsrc-setting-row">
          <StatusNote
            label={text('连接方式', 'Connection mode')}
            value={state.mode === 'public' ? text('公网连接', 'Public connection') : text('同一 Wi‑Fi', 'Same Wi-Fi')}
          />
          {state.mode === 'public' ? (
            <StatusNote
              label={text('线路偏好', 'Route preference')}
              value={state.line === 'public' ? text('公网优先', 'Public first') : text('局域网优先', 'LAN first')}
            />
          ) : null}
        </div>
        <p className="dsrc-note">
          {text(
            '固定域名、公网节点、开机自启与证书管理只能在电脑端 DSH 修改。',
            'Fixed domains, public nodes, startup preferences, and certificates can only be changed on the computer.',
          )}
        </p>
      </section>
    )
  }

  const proxyDraft = proxy ?? state.manualProxy ?? ''
  const proxyDirty = proxy !== null && proxyDraft.trim() !== (state.manualProxy ?? '')
  let proxyInvalid = false
  if (proxyDraft.trim()) {
    try {
      const url = new URL(proxyDraft.trim())
      proxyInvalid = !['http:', 'https:'].includes(url.protocol) || !!url.username || !!url.password
    } catch {
      proxyInvalid = true
    }
  }

  const lanCertificate = state.lanTls
  const lanCertificateExpired = !!lanCertificate?.expiresAt && lanCertificate.expiresAt <= Date.now()
  const lanCertificateDue = !!lanCertificate?.expiresAt && lanCertificate.expiresAt - Date.now() <= 30 * 24 * 3600_000

  return (
    <details
      className="dsrc-surface dsrc-preferences"
      data-section="advanced-network"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <span className="dsrc-settings-title">
          <CardIcon tone="slate">
            <GearIcon />
          </CardIcon>
          {text('电脑出站代理与高级网络', 'Desktop proxy & advanced network')}
        </span>
        <span className="dsrc-summary-value">{`${text('代理', 'Proxy')}：${proxyLabel}`}</span>
      </summary>
      <div className="dsrc-preferences-body">
        <section className="dsrc-setting-group" aria-label={text('电脑网络代理', 'Computer outbound proxy')}>
          <div className="dsrc-setting-heading">
            <h3>{text('电脑网络代理', 'Computer outbound proxy')}</h3>
            <span className="dsrc-setting-kicker">
              {text('仅用于域名检测与证书请求', 'Domain checks & certificates only')}
            </span>
          </div>
          <fieldset className="dsrc-mode" aria-label={text('代理方式', 'Proxy mode')}>
            {(
              [
                ['off', text('不使用', 'Off')],
                ['system', text('自动检测', 'Auto-detect')],
                ['manual', text('手动设置', 'Manual')],
              ] as const
            ).map(([id, name]) => (
              <button
                key={id}
                type="button"
                aria-pressed={proxyMode === id}
                disabled={disabled}
                onClick={() => {
                  void act('preferences', { proxyMode: id })
                }}
              >
                {name}
              </button>
            ))}
          </fieldset>
          {proxyMode === 'system' ? (
            <p className="dsrc-note">
              {state.systemProxy
                ? text(
                    `已检测：${state.systemProxy.url} · ${state.systemProxy.source}`,
                    `Detected: ${state.systemProxy.url} · ${state.systemProxy.source}`,
                  )
                : text('未检测到系统代理，将直接连接。', 'No system proxy detected; connecting directly.')}
            </p>
          ) : null}
          {proxyMode === 'manual' ? (
            <div className="dsrc-field dsrc-proxy-field">
              <div className="dsrc-input">
                <input
                  aria-label={text('电脑端代理地址', 'Computer proxy URL')}
                  placeholder="http://127.0.0.1:7890"
                  value={proxyDraft}
                  aria-invalid={proxyInvalid}
                  disabled={disabled}
                  onChange={(event) => setProxy(event.target.value)}
                />
                <button
                  type="button"
                  className="dsrc-button"
                  disabled={disabled || !proxyDirty || proxyInvalid}
                  onClick={() => {
                    void act('preferences', { proxy: proxyDraft.trim() }).then((saved) => {
                      if (saved) setProxy(null)
                    })
                  }}
                >
                  {text('保存', 'Save')}
                </button>
              </div>
              {proxyInvalid ? (
                <p className="dsrc-error">
                  {text(
                    '代理需为不带用户名和密码的 HTTP(S) 地址。',
                    'Proxy must be an HTTP(S) URL without credentials.',
                  )}
                </p>
              ) : null}
              {!proxyDraft.trim() ? (
                <p className="dsrc-note">{text('留空并保存可移除手动代理。', 'Leave empty and save to clear.')}</p>
              ) : null}
            </div>
          ) : null}
          <p className="dsrc-note">
            {text(
              '仅用于电脑的域名检测和证书请求，不改变手机连接。',
              'Used only for domain checks and certificate requests on this computer.',
            )}
          </p>
        </section>

        {lanCertificate ? (
          <section className="dsrc-setting-group" aria-label={text('局域网 HTTPS', 'LAN HTTPS')}>
            <div className="dsrc-setting-heading">
              <h3>{text('局域网 HTTPS', 'LAN HTTPS')}</h3>
              <span className="dsrc-setting-kicker">{text('固定域名与外部证书', 'Fixed domain & external cert')}</span>
            </div>
            <StatusNote
              label={text('入口', 'Entry')}
              value={
                lanCertificate.origin ?? text('开启连接并验证证书后显示', 'Shown after starting and verifying cert')
              }
            />
            <div className="dsrc-setting-row">
              <StatusNote
                label={text('证书', 'Certificate')}
                value={
                  lanCertificateExpired
                    ? text('证书已过期', 'Certificate expired')
                    : lanCertificate.expiresAt
                      ? text(
                          `有效至 ${when(lanCertificate.expiresAt, locale)}`,
                          `Valid until ${when(lanCertificate.expiresAt, locale)}`,
                        )
                      : text('尚未读取', 'Not loaded')
                }
                tone={
                  lanCertificateExpired
                    ? 'danger'
                    : lanCertificateDue
                      ? 'warn'
                      : lanCertificate.expiresAt
                        ? 'ok'
                        : 'neutral'
                }
              />
              <button
                type="button"
                className="dsrc-button"
                disabled={disabled || !state.enabled || state.activeMode !== 'lan'}
                onClick={() => {
                  void act('reloadLanCertificate')
                }}
              >
                {workingAction === 'reloadLanCertificate'
                  ? text('正在重载…', 'Reloading…')
                  : text('重载证书', 'Reload cert')}
              </button>
            </div>
            {lanCertificate.error ? (
              <p className="dsrc-error" role="alert">
                {lanCertificate.error}
              </p>
            ) : null}
            <p className="dsrc-note">
              {text(
                '证书由外部签发和续期；更新文件后在本机重载。域名、证书路径和固定端口在插件配置中设置。',
                'Certificates are issued and renewed externally; reload here after updating files. Domain, paths, and port are set in plugin config.',
              )}
            </p>
            <p className="dsrc-note">{state.lanHint}</p>
          </section>
        ) : null}

        <div className="dsrc-field dsrc-browser-entry">
          <span className="dsrc-field-label">{text('手机入口', 'Browser entry')}</span>
          {state.links[0]?.url ? (
            <a className="dsrc-button" href={state.links[0].url} target="_blank" rel="noreferrer">
              {text('在浏览器打开', 'Open in browser')}
            </a>
          ) : (
            <p className="dsrc-note">
              {text(
                '开启远程连接后，这里会给出手机要打开的地址。',
                'Enable Remote Control to generate the pairing link.',
              )}
            </p>
          )}
          <p className="dsrc-note">
            {text('手机使用电脑当前版本的 DSH 界面。', 'The phone uses this host’s live DSH interface.')}
          </p>
        </div>
        {feedback ? null : null}
      </div>
    </details>
  )
}
