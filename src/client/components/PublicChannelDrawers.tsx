import * as React from 'react'
import { isValidCustomPublicPort, MIN_PUBLIC_PORT, MAX_PUBLIC_PORT } from '../../shared/manage-contract.js'
import {
  checkedAtLabel,
  hostMessage,
  nodeCheckStatus,
  nodeFingerprintGroups,
  nodeHost,
  parsePublicNodeAddress,
  publicDomainHealth,
  publicNodeFingerprint,
  publicNodeProtocolLabel,
  quickPublicFailure,
  relayUnregisterNotice,
  serviceStateLabel,
  sortPublicNodes,
  when,
  type ClientLocale,
  type PublicNode,
  type QuickPublicInstallHint,
  type QuickPublicPhase,
  type Status,
} from '../model.js'
import { handleEditKey, useInlineEdit } from './InlineEdit.js'
import { ConfirmDialog, useText } from './Primitives.js'

const TAILSCALE_DOWNLOAD_URL = 'https://tailscale.com/download'
const CLOUDFLARED_DOWNLOAD_URL =
  'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/'

export function TunnelProgressBar({
  phase,
  canceling,
  onCancel,
  locale,
}: {
  phase: QuickPublicPhase
  canceling: boolean
  onCancel: () => void
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  const s1 = phase === 'probing' ? 'active' : 'done'
  const s2 = phase === 'starting' ? 'active' : phase === 'verifying' ? 'done' : ''
  const s3 = phase === 'verifying' ? 'active' : ''

  return (
    <div className="dsrc-drawer-line">
      <div className="dsrc-steps-bar" role="status">
        <span className={`dsrc-step-pill ${s1}`}>{text('1. 检查工具', '1. Check')}</span>
        <span aria-hidden="true">→</span>
        <span className={`dsrc-step-pill ${s2}`}>{text('2. 建立通道', '2. Connect')}</span>
        <span aria-hidden="true">→</span>
        <span className={`dsrc-step-pill ${s3}`}>{text('3. 核验连接', '3. Verify')}</span>
      </div>
      <button type="button" className="dsrc-ghost-sm" disabled={canceling} onClick={onCancel}>
        {canceling ? text('取消中…', 'Canceling…') : text('取消', 'Cancel')}
      </button>
    </div>
  )
}

function findInstallHint(state: Status, provider: 'tailscale' | 'cloudflared'): QuickPublicInstallHint {
  const fromError = state.quickPublic?.installHints?.find((item) => item.provider === provider)
  if (fromError) return fromError
  const fromStatus = state.installHints?.find((item) => item.provider === provider)
  if (fromStatus) return fromStatus
  return provider === 'tailscale'
    ? {
        provider: 'tailscale',
        label: { zh: 'Tailscale（免费固定地址）', en: 'Tailscale (free stable address)' },
        downloadUrl: TAILSCALE_DOWNLOAD_URL,
        command: 'winget install --id Tailscale.Tailscale -e',
      }
    : {
        provider: 'cloudflared',
        label: { zh: 'cloudflared（免登录临时外网）', en: 'cloudflared (no-login temporary tunnel)' },
        downloadUrl: CLOUDFLARED_DOWNLOAD_URL,
        command: 'winget install --id Cloudflare.cloudflared -e',
      }
}

export function QuickTunnelDrawer({
  provider,
  state,
  isActive,
  isBusy,
  disabled,
  workingAction = '',
  copy,
  act,
  locale,
}: {
  provider: 'tailscale' | 'cloudflared'
  state: Status
  isActive: boolean
  isBusy: boolean
  disabled: boolean
  workingAction?: string
  copy: (value: string, target: string) => Promise<void>
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  const [showInstall, setShowInstall] = React.useState(false)
  const qp = state.quickPublic
  const hint = findInstallHint(state, provider)
  const missingHint = qp?.phase === 'error' && Boolean(qp.installHints?.some((item) => item.provider === provider))
  const failure = quickPublicFailure(qp, locale)
  const providerError = failure?.provider === provider ? failure.reason : ''

  if (isBusy && qp) {
    return (
      <TunnelProgressBar
        phase={qp.phase}
        canceling={workingAction === 'quickPublicStop'}
        onCancel={() => {
          void act('quickPublicStop', { cancel: true })
        }}
        locale={locale}
      />
    )
  }

  if (isActive && qp?.url) {
    return (
      <div className="dsrc-drawer-line">
        <span className="dsrc-drawer-meta">
          <span>
            {provider === 'tailscale'
              ? text('固定域名 · 重启不变', 'Fixed address · Persistent')
              : text('临时域名 · 重启后失效', 'Temporary · Resets on restart')}
          </span>
          <code>{qp.url.replace(/^https?:\/\//, '')}</code>
        </span>
        <div className="dsrc-actions">
          <button
            type="button"
            className="dsrc-ghost-sm"
            onClick={() => {
              void copy(qp.url!, `pub-${provider}`)
            }}
          >
            {text('复制链接', 'Copy')}
          </button>
          <button
            type="button"
            className="dsrc-ghost-sm dsrc-danger"
            disabled={disabled}
            onClick={() => {
              void act('disablePublicAccess')
            }}
          >
            {text('关闭', 'Turn off')}
          </button>
        </div>
      </div>
    )
  }

  if (showInstall || missingHint) {
    return (
      <>
        <div className="dsrc-drawer-line">
          <span className="dsrc-drawer-meta">
            <span>{text('安装命令', 'Install')}</span>
            <code>{hint.command}</code>
          </span>
          <div className="dsrc-actions">
            <button
              type="button"
              className="dsrc-ghost-sm"
              onClick={() => {
                void copy(hint.command, `cli-${provider}`)
              }}
            >
              {text('复制', 'Copy')}
            </button>
            <a className="dsrc-ghost-sm" href={hint.downloadUrl} target="_blank" rel="noreferrer">
              {text('官网下载 ↗', 'Download ↗')}
            </a>
            <button
              type="button"
              className="dsrc-button dsrc-ink-btn"
              disabled={disabled}
              onClick={() => {
                setShowInstall(false)
                void act('quickPublicStart', { provider })
              }}
            >
              {text('重新检测', 'Check again')}
            </button>
            {!missingHint ? (
              <button type="button" className="dsrc-ghost-sm" onClick={() => setShowInstall(false)}>
                {text('返回', 'Back')}
              </button>
            ) : null}
          </div>
        </div>
        {providerError ? <p className="dsrc-error dsrc-drawer-error">{providerError}</p> : null}
      </>
    )
  }

  return (
    <>
      <div className="dsrc-drawer-line">
        <span className="dsrc-drawer-meta">
          {provider === 'tailscale'
            ? text('需本机已登录 Tailscale', 'Requires local Tailscale sign-in')
            : text('免注册账号 · 适合临时外出', 'Zero account · Best for quick trips')}
        </span>
        <div className="dsrc-actions">
          <button type="button" className="dsrc-ghost-sm" onClick={() => setShowInstall(true)}>
            {text('安装引导', 'Install')}
          </button>
          <button
            type="button"
            className="dsrc-button dsrc-ink-btn"
            disabled={disabled}
            onClick={() => {
              void act('quickPublicStart', { provider })
            }}
          >
            {text('开启', 'Enable')}
          </button>
        </div>
      </div>
      {providerError ? <p className="dsrc-error dsrc-drawer-error">{providerError}</p> : null}
    </>
  )
}

export function CustomDomainDrawer({
  state,
  domainInput,
  isActive,
  disabled,
  workingAction,
  workingNode = '',
  act,
  locale,
}: {
  state: Status
  domainInput: React.RefObject<HTMLInputElement | null>
  isActive: boolean
  disabled: boolean
  workingAction: string
  workingNode?: string
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  const domains = state.savedPublicDomains?.length
    ? state.savedPublicDomains
    : state.savedPublicUrl
      ? [state.savedPublicUrl]
      : []
  const activeUrl = isActive ? (state.publicUrl ?? state.savedPublicUrl ?? '') : ''
  const [draft, setDraft] = React.useState('')
  const [confirmRemove, setConfirmRemove] = React.useState<string | null>(null)
  const portEditor = useInlineEdit()
  const portErrorId = React.useId()
  const [portDraft, setPortDraft] = React.useState('')
  const [portError, setPortError] = React.useState('')

  const trimmed = draft.trim()
  const parsedDomain = parsePublicNodeAddress(draft, locale)
  const invalid = trimmed.length > 0 && !parsedDomain.ok
  const cert = state.certificate
  const port = state.publicPort
  const customPort = state.customPublicPort ?? null
  const domainResults = state.routeProbes?.domainResults
  const bestDomain = state.routeProbes?.bestDomain ?? null
  const activeDomainHealth = isActive ? publicDomainHealth(state.publicUrlCheck) : 'ok'
  // Removing a backup entry leaves the running public connection alone; only the active domain falls back to LAN.
  const removingActiveDomain = !!confirmRemove && confirmRemove === activeUrl
  const otherDomainsLeft = confirmRemove ? domains.filter((item) => item !== confirmRemove).length > 0 : false

  const certLabel = cert?.pending
    ? text('证书申请中…', 'Renewing cert…')
    : cert?.error
      ? text('证书异常', 'Cert error')
      : cert?.selfSigned
        ? text('自签证书（不被信任）', 'Self-signed cert')
        : cert?.expiresAt
          ? text(`证书有效至 ${when(cert.expiresAt, locale)}`, `Cert valid ${when(cert.expiresAt, locale)}`)
          : text('自动 HTTPS 证书', 'ACME HTTPS cert')

  const submitDomain = (event: React.FormEvent) => {
    event.preventDefault()
    const parsed = parsePublicNodeAddress(draft, locale)
    if (!trimmed || !parsed.ok || disabled) return
    const action = domains.length === 0 ? 'activatePublicDomain' : 'addCustomDomain'
    void act(action, { publicUrl: parsed.url }).then((ok) => {
      if (ok) setDraft('')
    })
  }

  const startEditPort = () => {
    if (disabled) return
    setPortDraft(String(port))
    setPortError('')
    portEditor.begin()
  }

  const cancelPort = () => {
    setPortError('')
    portEditor.finish()
  }

  const commitPort = async () => {
    if (disabled) return
    const raw = portDraft.trim()
    if (!raw) return cancelPort()
    const parsed = Number(raw)
    if (!/^[0-9]+$/.test(raw) || !isValidCustomPublicPort(parsed)) {
      setPortError(
        text(
          `端口需为 ${MIN_PUBLIC_PORT}–${MAX_PUBLIC_PORT} 之间的整数`,
          `Port must be an integer between ${MIN_PUBLIC_PORT} and ${MAX_PUBLIC_PORT}`,
        ),
      )
      portEditor.input.current?.focus()
      return
    }
    if (parsed === port || (await act('preferences', { publicPort: parsed }))) cancelPort()
    else portEditor.input.current?.focus()
  }

  return (
    <>
      {domains.length ? (
        <div className="dsrc-slim-node-list" data-custom-domains="">
          {domains.map((origin) => {
            const current = origin === activeUrl
            const probe = domainResults?.[origin]
            const isFastest = domains.length > 1 && bestDomain === origin && probe?.ok
            const rowAction = workingNode === origin ? workingAction : ''
            const dotClass = !current
              ? 'dsrc-dev-dot'
              : activeDomainHealth === 'confirmed-failure'
                ? 'dsrc-dev-dot is-danger'
                : activeDomainHealth === 'unverified'
                  ? 'dsrc-dev-dot is-warn'
                  : 'dsrc-dev-dot is-online'
            return (
              <div key={origin} className="dsrc-slim-node-wrap">
                <div className="dsrc-slim-node">
                  <div className="dsrc-slim-node-info">
                    <span className={dotClass} aria-hidden="true" />
                    <span className="dsrc-slim-node-name">{nodeHost(origin)}</span>
                    {isFastest ? <span className="dsrc-best-pill">{text('最快', 'Fastest')}</span> : null}
                    {probe ? (
                      <span
                        className={`dsrc-domain-ms ${probe.ok ? ((probe.ms ?? 999) < 80 ? 'is-ok' : 'is-fair') : 'is-bad'}`}
                      >
                        {probe.ok && probe.ms !== undefined ? `${probe.ms} ms` : text('不可达', 'Unreachable')}
                      </span>
                    ) : null}
                  </div>
                  <div className="dsrc-actions">
                    <button
                      type="button"
                      className="dsrc-ghost-sm"
                      disabled={disabled}
                      onClick={() => {
                        void act('checkPublicUrl', { publicUrl: origin })
                      }}
                    >
                      {rowAction === 'checkPublicUrl' ? text('检测中…', 'Checking…') : text('检测', 'Check')}
                    </button>
                    {current ? (
                      <button
                        type="button"
                        className="dsrc-ghost-sm dsrc-danger"
                        disabled={disabled}
                        onClick={() => {
                          void act('disablePublicAccess')
                        }}
                      >
                        {text('停用', 'Disable')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="dsrc-ghost-sm"
                        disabled={disabled}
                        onClick={() => {
                          void act('activatePublicDomain', { publicUrl: origin })
                        }}
                      >
                        {rowAction === 'activatePublicDomain' ? text('切换中…', 'Switching…') : text('启用', 'Use')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="dsrc-ghost-sm dsrc-danger"
                      disabled={disabled}
                      onClick={() => setConfirmRemove(origin)}
                    >
                      {rowAction === 'removeCustomDomain' ? text('删除中…', 'Removing…') : text('删除', 'Remove')}
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      ) : null}

      {isActive && activeDomainHealth === 'confirmed-failure' && state.publicUrlCheck?.error ? (
        <p role="alert" className="dsrc-error dsrc-drawer-error">
          {hostMessage(state.publicUrlCheck.error, locale, 'Check the domain and its forwarding target.')}
        </p>
      ) : isActive && activeDomainHealth === 'unverified' ? (
        <p role="status" className="dsrc-note dsrc-drawer-error">
          {text(
            '电脑暂时无法验证外网，可用手机流量试连。',
            'This computer cannot verify the public address right now. You can still try connecting over mobile data.',
          )}
        </p>
      ) : null}

      <form className="dsrc-input dsrc-drawer-input" onSubmit={submitDomain} noValidate>
        <input
          ref={domainInput}
          type="url"
          value={draft}
          placeholder="https://dsh.example.com"
          aria-label={text('自定义域名', 'Custom domain')}
          aria-invalid={invalid}
          disabled={disabled}
          onChange={(event) => setDraft(event.currentTarget.value)}
        />
        <button type="submit" className="dsrc-button dsrc-ink-btn" disabled={disabled || !trimmed || invalid}>
          {domains.length === 0
            ? workingAction === 'activatePublicDomain'
              ? text('启用中…', 'Enabling…')
              : text('启用', 'Enable')
            : workingAction === 'addCustomDomain'
              ? text('添加中…', 'Adding…')
              : text('添加', 'Add')}
        </button>
      </form>
      {invalid ? (
        <p className="dsrc-error dsrc-drawer-error">
          {text('请输入不带路径的 https:// 域名。', 'Enter a valid https:// origin without path.')}
        </p>
      ) : null}

      <div className="dsrc-drawer-line">
        <div className="dsrc-drawer-meta">
          <span>{text('转发至', 'Forward to')}</span>
          {portEditor.editing ? (
            <fieldset
              className="dsrc-port-editor"
              aria-label={text('编辑转发端口', 'Edit forwarding port')}
              onKeyDown={(event) => handleEditKey(event, disabled, commitPort, cancelPort)}
            >
              <code>127.0.0.1:</code>
              <input
                type="text"
                inputMode="numeric"
                className="dsrc-port-input"
                ref={portEditor.input}
                aria-invalid={!!portError}
                aria-describedby={portError ? portErrorId : undefined}
                value={portDraft}
                aria-label={text('本机转发端口', 'Local forwarding port')}
                readOnly={disabled}
                onChange={(event) => {
                  setPortDraft(event.currentTarget.value)
                  if (portError) setPortError('')
                }}
              />
              <button
                type="button"
                className="dsrc-ghost-sm dsrc-ink-btn"
                disabled={disabled}
                onClick={() => void commitPort()}
              >
                {text('保存', 'Save')}
              </button>
              <button type="button" className="dsrc-ghost-sm" disabled={disabled} onClick={cancelPort}>
                {text('取消', 'Cancel')}
              </button>
            </fieldset>
          ) : (
            <>
              <button
                type="button"
                className="dsrc-port-chip"
                ref={portEditor.trigger}
                disabled={disabled}
                data-hint={text(
                  '点击修改本机转发端口（按当前配置独立保存，避免桌面版与 dsh web 双开冲突）',
                  'Click to customize local port (saved per profile to avoid multi-instance conflicts)',
                )}
                onClick={startEditPort}
              >
                <code>{`127.0.0.1:${port}`}</code>
              </button>
              {customPort !== null ? (
                <button
                  type="button"
                  className="dsrc-ghost-sm"
                  disabled={disabled}
                  onClick={() => {
                    void act('preferences', { publicPort: null })
                  }}
                >
                  {text('恢复默认', 'Reset')}
                </button>
              ) : null}
            </>
          )}
        </div>
        <div className="dsrc-actions">
          <span
            className="dsrc-muted"
            data-hint={text(
              '通用 ACME 域名证书。仅在 FRP 等不自动托管 HTTPS 的场景下需要续期',
              'Standard ACME cert. Needed only for tools like FRP that do not auto-manage HTTPS.',
            )}
          >
            {certLabel}
          </span>
          {isActive && activeUrl ? (
            <button
              type="button"
              className="dsrc-ghost-sm"
              disabled={disabled || cert?.pending}
              onClick={() => {
                void act('certificate')
              }}
            >
              {cert?.pending ? text('续期中…', 'Renewing…') : text('续期证书', 'Renew')}
            </button>
          ) : null}
        </div>
      </div>
      {cert?.error ? (
        <p role="alert" className="dsrc-error dsrc-drawer-error">
          {hostMessage(cert.error, locale, 'Check the certificate and domain configuration.')}
        </p>
      ) : null}
      {cert?.restartRequired ? (
        <p role="status" className="dsrc-note dsrc-drawer-error">
          {text(
            '证书已更新，请重启或重载隧道/反代客户端以生效。',
            'Certificate updated. Restart or reload your tunnel or proxy client to apply it.',
          )}
        </p>
      ) : null}
      {portError ? (
        <p id={portErrorId} role="alert" className="dsrc-error dsrc-drawer-error">
          {portError}
        </p>
      ) : null}

      <ConfirmDialog
        open={!!confirmRemove}
        title={
          removingActiveDomain
            ? text('删除当前启用域名？', 'Remove active domain?')
            : text('删除自定义域名？', 'Remove custom domain?')
        }
        description={
          confirmRemove
            ? removingActiveDomain
              ? text(
                  `删除 ${confirmRemove} 会停止当前外网连接并切回局域网模式。`,
                  `Removing ${confirmRemove} will turn off public access and switch back to LAN.`,
                )
              : otherDomainsLeft
                ? text(
                    `删除 ${confirmRemove}？其他已保存的域名和当前外网连接都不受影响。`,
                    `Remove ${confirmRemove}? Other saved domains and the current public connection are unaffected.`,
                  )
                : text(
                    `删除 ${confirmRemove}？当前外网连接不受影响。`,
                    `Remove ${confirmRemove}? The current public connection is unaffected.`,
                  )
            : ''
        }
        confirmLabel={text('删除', 'Remove')}
        cancelLabel={text('取消', 'Cancel')}
        danger
        busy={disabled}
        onCancel={() => setConfirmRemove(null)}
        onConfirm={() => {
          const target = confirmRemove
          setConfirmRemove(null)
          if (target) void act('removeCustomDomain', { publicUrl: target })
        }}
      />
    </>
  )
}

export function RelayNodesDrawer({
  state,
  isRelayActive,
  disabled,
  workingAction,
  workingNode,
  act,
  locale,
}: {
  state: Status
  isRelayActive: boolean
  disabled: boolean
  workingAction: string
  workingNode: string
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  const [draft, setDraft] = React.useState('')
  const [draftError, setDraftError] = React.useState('')
  const [confirmRemove, setConfirmRemove] = React.useState<PublicNode | null>(null)

  const entries = state.publicNodes
  const currentId = entries?.current ?? null
  const nodes = sortPublicNodes(entries?.list ?? [], currentId)
  const service = state.serviceNode
  const unregisterNotice = relayUnregisterNotice(state)

  const submitAdd = (event: React.FormEvent) => {
    event.preventDefault()
    const parsed = parsePublicNodeAddress(draft, locale)
    if (!parsed.ok) {
      setDraftError(parsed.error)
      return
    }
    setDraftError('')
    void act('addPublicNode', { url: parsed.url }).then((saved) => {
      if (saved) setDraft('')
    })
  }

  return (
    <>
      {unregisterNotice ? (
        <p role="alert" className="dsrc-error dsrc-drawer-error" data-unregister-notice={unregisterNotice.origin}>
          {hostMessage(
            unregisterNotice.message,
            locale,
            'Removed locally. Verify that the relay also removed this computer.',
          )}
        </p>
      ) : null}
      {nodes.length ? (
        <div className="dsrc-slim-node-list">
          {nodes.map((node) => {
            const current = node.id === currentId
            const active = isRelayActive && current
            const tunnelMatches = Boolean(active && service && service.origin === node.url)
            const connected = tunnelMatches && service?.connected === true
            const serviceStatus = tunnelMatches && service ? serviceStateLabel(service, locale) : null
            const dotClass = !active
              ? 'dsrc-dev-dot'
              : connected
                ? 'dsrc-dev-dot is-online'
                : serviceStatus?.tone === 'danger'
                  ? 'dsrc-dev-dot is-danger'
                  : 'dsrc-dev-dot is-warn'
            const change = node.identityChange
            const rowAction = workingNode === node.id ? workingAction : ''
            const check = nodeCheckStatus(node, locale)
            const fingerprint = publicNodeFingerprint(node)
            return (
              <div key={node.id} className="dsrc-slim-node-wrap">
                <div className="dsrc-slim-node">
                  <div className="dsrc-slim-node-info">
                    <span className={dotClass} aria-hidden="true" />
                    <span className="dsrc-slim-node-name">{node.name?.trim() || nodeHost(node.url)}</span>
                    <span className="dsrc-slim-node-url">{node.url.replace(/^https?:\/\//, '')}</span>
                    {serviceStatus ? (
                      <span className="dsrc-tag" data-tone={serviceStatus.tone}>
                        {serviceStatus.label}
                      </span>
                    ) : null}
                    {node.protocol ? (
                      <span className="dsrc-tag dsrc-node-protocol" data-protocol={node.protocol === 2 ? 'v2' : 'v1'}>
                        {publicNodeProtocolLabel(node.protocol, locale)}
                      </span>
                    ) : null}
                    {node.pending || !node.lastCheckOk ? (
                      <span className="dsrc-tag" data-tone={check.tone}>
                        {check.label}
                      </span>
                    ) : null}
                  </div>
                  <div className="dsrc-actions">
                    <button
                      type="button"
                      className="dsrc-ghost-sm"
                      disabled={disabled}
                      onClick={() => {
                        void act('checkPublicNode', { id: node.id })
                      }}
                    >
                      {rowAction === 'checkPublicNode' ? text('检测中…', 'Checking…') : text('检测', 'Check')}
                    </button>
                    {active ? (
                      <button
                        type="button"
                        className="dsrc-ghost-sm dsrc-danger"
                        disabled={disabled}
                        onClick={() => {
                          void act('disablePublicAccess')
                        }}
                      >
                        {text('断开', 'Disconnect')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="dsrc-ghost-sm"
                        disabled={disabled || !!change}
                        title={
                          change
                            ? text('需先确认身份后才能连接', 'Confirm identity change before connecting')
                            : undefined
                        }
                        onClick={() => {
                          void act('setCurrentPublicNode', { id: node.id, activate: true })
                        }}
                      >
                        {rowAction === 'setCurrentPublicNode'
                          ? text('连接中…', 'Connecting…')
                          : change
                            ? text('需先确认身份', 'Confirm identity')
                            : text('连接', 'Connect')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="dsrc-ghost-sm dsrc-danger"
                      disabled={disabled}
                      onClick={() => setConfirmRemove(node)}
                    >
                      {rowAction === 'removePublicNode' ? text('删除中…', 'Removing…') : text('删除', 'Remove')}
                    </button>
                  </div>
                </div>

                {fingerprint || node.lastCheckAt ? (
                  <div className="dsrc-slim-node-meta">
                    {fingerprint ? (
                      <span title={fingerprint}>
                        {`${text('节点指纹', 'Node fingerprint')} ${nodeFingerprintGroups(fingerprint, locale)}`}
                      </span>
                    ) : null}
                    {node.lastCheckAt ? (
                      <span>{`${text('上次检测', 'Checked')} ${checkedAtLabel(node.lastCheckAt, Date.now(), locale)}`}</span>
                    ) : null}
                    {node.lastCheckError ? (
                      <span className="dsrc-node-error-inline">
                        {hostMessage(node.lastCheckError, locale, 'Check the server address and connection.')}
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {active && !connected && serviceStatus?.reason ? (
                  <p role="alert" className="dsrc-error dsrc-drawer-error">
                    {serviceStatus.reason}
                  </p>
                ) : null}

                {change ? (
                  <div className="dsrc-node-identity" role="alert">
                    <div className="dsrc-node-error">
                      {text(
                        '节点身份已变化，需要重新确认后才会继续通过它连接。',
                        'Node identity changed; reconfirm before connecting through it.',
                      )}
                    </div>
                    <div className="dsrc-node-fingerprints">
                      <div>{`${text('原节点指纹', 'Previous fingerprint')} ${nodeFingerprintGroups(change.from.fingerprint, locale)}`}</div>
                      <div>{`${text('新节点指纹', 'New fingerprint')} ${nodeFingerprintGroups(change.to.fingerprint, locale)}`}</div>
                    </div>
                    <button
                      type="button"
                      className="dsrc-button dsrc-ink-btn"
                      disabled={disabled}
                      onClick={() => {
                        void act('confirmPublicNodeIdentity', { id: node.id })
                      }}
                    >
                      {rowAction === 'confirmPublicNodeIdentity'
                        ? text('正在确认…', 'Confirming…')
                        : text('重新确认', 'Reconfirm')}
                    </button>
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : null}

      <form className="dsrc-input dsrc-drawer-input" onSubmit={submitAdd} noValidate>
        <input
          type="url"
          value={draft}
          placeholder="https://relay.example.com"
          aria-label={text('自建服务器地址', 'Self-hosted server URL')}
          aria-invalid={!!draftError}
          disabled={disabled}
          onChange={(event) => {
            setDraft(event.currentTarget.value)
            if (draftError) setDraftError('')
          }}
        />
        <button type="submit" className="dsrc-button dsrc-ink-btn" disabled={disabled || !draft.trim()}>
          {workingAction === 'addPublicNode' ? text('添加中…', 'Adding…') : text('添加服务器', 'Add')}
        </button>
      </form>
      {draftError ? <p className="dsrc-error dsrc-drawer-error">{draftError}</p> : null}
      <p className="dsrc-muted dsrc-drawer-trust">
        {text(
          '通过 HTTPS 连接该节点。节点或隧道运营者可能看到转发给本机的请求与内容，本插件不提供端到端加密。请只添加你信任的节点。',
          'Traffic connects over HTTPS; the node or tunnel operator can see forwarded content (no end-to-end encryption). Only add nodes you trust.',
        )}
      </p>

      <ConfirmDialog
        open={!!confirmRemove}
        title={text('删除自建服务器？', 'Remove self-hosted server?')}
        description={
          confirmRemove
            ? text(
                `删除 ${confirmRemove.url}？通过该节点配对的设备授权会一并撤销。`,
                `Remove ${confirmRemove.url}? Devices paired through this node will be revoked.`,
              )
            : ''
        }
        confirmLabel={text('删除', 'Remove')}
        cancelLabel={text('取消', 'Cancel')}
        danger
        busy={disabled}
        onCancel={() => setConfirmRemove(null)}
        onConfirm={() => {
          const target = confirmRemove
          setConfirmRemove(null)
          if (target) void act('removePublicNode', { id: target.id })
        }}
      />
    </>
  )
}

export function ProxyDrawer({
  state,
  disabled,
  workingAction,
  act,
  locale,
}: {
  state: Status
  disabled: boolean
  workingAction: string
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  const proxyMode = state.proxyMode ?? 'off'
  const savedProxy = state.manualProxy ?? ''
  const [proxyDraft, setProxyDraft] = React.useState<string | null>(null)
  const proxyValue = proxyDraft ?? savedProxy
  const lanTls = state.lanTls

  return (
    <>
      <div className="dsrc-drawer-line">
        <span className="dsrc-drawer-meta">
          {proxyMode === 'system' && state.systemProxy?.url ? (
            <>
              <span>{text('系统代理', 'System')}</span>
              <code>{state.systemProxy.url}</code>
            </>
          ) : (
            <span>{text('代理策略', 'Proxy mode')}</span>
          )}
        </span>
        <fieldset className="dsrc-mode-switch" aria-label={text('网络代理策略', 'Network proxy mode')}>
          {(
            [
              ['off', text('不使用', 'Off')],
              ['system', text('自动检测', 'Auto')],
              ['manual', text('手动', 'Manual')],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={proxyMode === id}
              disabled={disabled}
              onClick={() => {
                void act('preferences', { proxyMode: id })
              }}
            >
              {label}
            </button>
          ))}
        </fieldset>
      </div>
      {proxyMode === 'manual' ? (
        <form
          className="dsrc-input dsrc-drawer-input"
          onSubmit={(event) => {
            event.preventDefault()
            if (disabled) return
            void act('preferences', { proxyMode: 'manual', proxy: proxyValue.trim() }).then((ok) => {
              if (ok) setProxyDraft(null)
            })
          }}
        >
          <input
            type="url"
            value={proxyValue}
            placeholder="http://127.0.0.1:7890"
            aria-label={text('手动代理地址', 'Manual proxy URL')}
            disabled={disabled}
            onChange={(event) => setProxyDraft(event.currentTarget.value)}
          />
          <button type="submit" className="dsrc-button dsrc-ink-btn" disabled={disabled}>
            {text('保存', 'Save')}
          </button>
        </form>
      ) : null}
      {lanTls ? (
        <div className="dsrc-drawer-line">
          <span className="dsrc-drawer-meta">
            <span>{text('局域网 HTTPS 证书', 'LAN HTTPS cert')}</span>
            {lanTls.expiresAt ? (
              <code>{when(lanTls.expiresAt, locale)}</code>
            ) : lanTls.error ? (
              <span className="dsrc-node-error-inline">
                {hostMessage(lanTls.error, locale, 'Check the LAN certificate and key paths.')}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            className="dsrc-ghost-sm"
            disabled={disabled}
            onClick={() => {
              void act('reloadLanCertificate')
            }}
          >
            {workingAction === 'reloadLanCertificate' ? text('重载中…', 'Reloading…') : text('重载证书', 'Reload cert')}
          </button>
        </div>
      ) : null}
    </>
  )
}
