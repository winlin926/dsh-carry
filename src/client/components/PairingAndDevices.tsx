import * as React from 'react'
import {
  activeAtLabel,
  latencyTone,
  quickPublicFailure,
  resolveActivePublicChannel,
  shortRouteName,
  when,
  type ClientLocale,
  type PublicNode,
  type QuickPublicProvider,
  type Status,
} from '../model.js'
import { NameEditor, useInlineEdit } from './InlineEdit.js'
import { PairingOnboardingIllustration } from './PairingOnboardingIllustration.js'
import {
  ConfirmDialog,
  GlobeIcon,
  InlineNotice,
  MoreIcon,
  PencilIcon,
  PhoneGlyphIcon,
  ShieldIcon,
  TrashIcon,
  useText,
} from './Primitives.js'

interface SharedSectionProps {
  state: Status
  disabled: boolean
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}

export function QuickPublicBar({
  state,
  currentNode,
  disabled,
  workingAction = '',
  onOpenPublic,
  act,
  locale,
}: {
  state: Status
  currentNode: PublicNode | null
  disabled: boolean
  workingAction?: string
  onOpenPublic: (provider?: QuickPublicProvider) => void
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  const chosen = resolveActivePublicChannel(state, currentNode, locale)
  const failure = quickPublicFailure(state.quickPublic, locale)
  const qpPhase = state.quickPublic?.phase
  const busy = qpPhase === 'probing' || qpPhase === 'starting' || qpPhase === 'verifying'
  const canceling = workingAction === 'quickPublicStop'

  const sub = busy
    ? text('正在建立加密通道…', 'Opening tunnel…')
    : chosen
      ? chosen.ms !== undefined
        ? `${chosen.name} · ${chosen.ms} ms`
        : chosen.name
      : state.enabled
        ? text('当前仅局域网可用', 'LAN only')
        : text('在其他网络上使用手机连接', 'Connect from another network')

  if (failure) {
    return (
      <div className="dsrc-right-public-notice">
        <InlineNotice
          tone="warn"
          action={{ label: text('检查外网', 'Review'), onClick: () => onOpenPublic(failure.provider) }}
        >
          {failure.reason}
        </InlineNotice>
      </div>
    )
  }

  return (
    <div className="dsrc-right-public-bar" data-section="summary">
      <div className="dsrc-public-lead">
        <span className={chosen ? 'dsrc-sf-badge is-live' : 'dsrc-sf-badge'} aria-hidden="true">
          <GlobeIcon />
        </span>
        <div className="dsrc-right-public-info">
          <span className="dsrc-right-public-title">{text('外网访问', 'Remote access')}</span>
          <span className="dsrc-right-public-sub">{sub}</span>
        </div>
      </div>
      {busy ? (
        <button
          type="button"
          className="dsrc-button"
          disabled={canceling}
          onClick={() => {
            void act('quickPublicStop', { cancel: true })
          }}
        >
          {canceling ? text('取消中…', 'Canceling…') : text('取消', 'Cancel')}
        </button>
      ) : chosen ? (
        <button type="button" className="dsrc-button" onClick={() => onOpenPublic()}>
          {text('管理', 'Manage')}
        </button>
      ) : (
        <button
          type="button"
          className="dsrc-summary-cta"
          disabled={disabled}
          onClick={() => {
            void act('quickPublicStart')
          }}
        >
          {text('一键开启外网', 'Enable remote')}
        </button>
      )}
    </div>
  )
}

export function PairingRequestsSection({
  state,
  disabled,
  act,
  locale,
}: SharedSectionProps): React.ReactElement | null {
  const text = useText(locale)
  if (!state.local || !state.requests.length) return null

  return (
    <section className="dsrc-surface dsrc-requests" data-section="requests">
      <div className="dsrc-card-head">
        <h3>{text('待确认配对', 'Pairing requests')}</h3>
        <span className="dsrc-tag dsrc-pending">{String(state.requests.length)}</span>
      </div>
      {state.requests.map((request) => (
        <div key={request.id} className="dsrc-device dsrc-row">
          <div className="dsrc-device-main">
            <div className="dsrc-device-name">
              <span>{request.name}</span>
              <span className="dsrc-tag" data-way={request.via}>
                {request.via === 'public' ? text('外网入口', 'Public') : text('局域网', 'LAN')}
              </span>
              {request.via === 'public' ? (
                <span className="dsrc-tag">
                  {request.nodeConfirmed
                    ? text('手机已确认本机', 'Confirmed on phone')
                    : text('手机未确认', 'Waiting for phone')}
                </span>
              ) : null}
            </div>
            {request.via === 'public' ? (
              <div className="dsrc-fingerprint-callout">
                <span className="dsrc-kv-label">{text('安全指纹', 'Fingerprint')}</span>
                <code>{state.node.fingerprintGroups}</code>
              </div>
            ) : (
              <div className="dsrc-muted">{text('同一 Wi‑Fi 配对请求', 'Same Wi-Fi pairing')}</div>
            )}
          </div>
          <div className="dsrc-actions">
            <button
              type="button"
              className="dsrc-button"
              disabled={disabled}
              onClick={() => {
                void act('reject', { id: request.id })
              }}
            >
              {text('拒绝', 'Decline')}
            </button>
            <button
              type="button"
              className="dsrc-button dsrc-primary"
              disabled={disabled}
              onClick={() => {
                void act('approve', { id: request.id, name: request.name, fingerprint: state.node.fingerprint })
              }}
            >
              {text('允许连接', 'Allow')}
            </button>
          </div>
        </div>
      ))}
    </section>
  )
}

/** Devices waiting on this Host to confirm a pairing with the self-hosted public node. */
export function ServicePairingsSection({
  state,
  disabled,
  workingAction,
  workingNode,
  act,
  locale,
}: SharedSectionProps & {
  workingAction: string
  workingNode: string
}): React.ReactElement | null {
  const text = useText(locale)
  const pairings = state.serviceNode?.pendingPairings ?? []
  if (!state.local || !pairings.length) return null

  return (
    <section className="dsrc-surface dsrc-requests" data-section="service-pairings">
      <div className="dsrc-card-head">
        <h3>{text('待确认配对', 'Pairing requests')}</h3>
        <span className="dsrc-tag dsrc-pending">{String(pairings.length)}</span>
      </div>
      {pairings.map((pairing) => (
        <div key={pairing.requestId} className="dsrc-device dsrc-row">
          <div className="dsrc-device-main">
            <div className="dsrc-device-name">
              <span>{pairing.deviceName}</span>
              <span className="dsrc-tag" data-way="public">
                {text('自建服务器', 'Self-hosted')}
              </span>
            </div>
            {state.node.fingerprintGroups ? (
              <div className="dsrc-fingerprint-callout">
                <span className="dsrc-kv-label">{text('安全指纹', 'Fingerprint')}</span>
                <code>{state.node.fingerprintGroups}</code>
              </div>
            ) : null}
            <div className="dsrc-muted">{`${text('过期时间', 'Expires')} ${when(pairing.expiresAt, locale)}`}</div>
          </div>
          <div className="dsrc-actions">
            <button
              type="button"
              className="dsrc-button"
              disabled={disabled}
              aria-label={text(`拒绝设备 ${pairing.deviceName}`, `Decline ${pairing.deviceName}`)}
              onClick={() => {
                void act('rejectServicePairing', { id: pairing.requestId })
              }}
            >
              {workingNode === pairing.requestId && workingAction === 'rejectServicePairing'
                ? text('正在拒绝…', 'Declining…')
                : text('拒绝', 'Decline')}
            </button>
            <button
              type="button"
              className="dsrc-button dsrc-primary"
              disabled={disabled}
              aria-label={text(`确认设备 ${pairing.deviceName}`, `Approve ${pairing.deviceName}`)}
              onClick={() => {
                void act('approveServicePairing', { id: pairing.requestId })
              }}
            >
              {workingNode === pairing.requestId && workingAction === 'approveServicePairing'
                ? text('正在确认…', 'Approving…')
                : text('允许连接', 'Allow')}
            </button>
          </div>
        </div>
      ))}
    </section>
  )
}

export function AuthorizedDevicesSection({
  state,
  disabled,
  workingAction = '',
  workingNode = '',
  copy,
  act,
  locale,
}: SharedSectionProps & {
  workingAction?: string
  workingNode?: string
  copy?: (value: string, target: string) => Promise<void>
}): React.ReactElement {
  const text = useText(locale)
  const [confirmRevokeAll, setConfirmRevokeAll] = React.useState(false)
  const [showFingerprint, setShowFingerprint] = React.useState(false)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const menuRef = React.useRef<HTMLDivElement>(null)
  const hasMenu = Boolean(state.node.fingerprintGroups || state.devices.length)
  const directRequests = state.local ? state.requests : []
  const servicePairings = state.local ? (state.serviceNode?.pendingPairings ?? []) : []
  const pendingCount = directRequests.length + servicePairings.length
  const hasAny = pendingCount > 0 || state.devices.length > 0

  React.useEffect(() => {
    if (!menuOpen) return
    const onOutsideClick = (event: MouseEvent) => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) return
      setMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setMenuOpen(false)
      menuRef.current?.querySelector('button')?.focus()
    }
    document.addEventListener('click', onOutsideClick, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('click', onOutsideClick, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [menuOpen])

  return (
    <section className="dsrc-device-card" data-section="devices">
      <div className="dsrc-card-head">
        <h3>{text('设备', 'Devices')}</h3>
        {state.devices.length ? <span className="dsrc-count-quiet">{String(state.devices.length)}</span> : null}
        {pendingCount > 0 ? (
          <span className="dsrc-pending-badge">{text(`${pendingCount} 待确认`, `${pendingCount} pending`)}</span>
        ) : null}
        <span className="dsrc-spacer" aria-hidden="true" />
        {hasMenu ? (
          <div className="dsrc-menu-wrap" ref={menuRef}>
            <button
              type="button"
              className="dsrc-icon-btn dsrc-devices-menu-btn"
              aria-label={text('更多操作', 'More actions')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title={text('更多操作', 'More actions')}
              onClick={(event) => {
                event.stopPropagation()
                setMenuOpen((open) => !open)
              }}
            >
              <MoreIcon />
            </button>
            {menuOpen ? (
              <div className="dsrc-menu-pop" role="menu">
                {state.node.fingerprintGroups ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="dsrc-menu-item dsrc-fp-toggle"
                    aria-expanded={showFingerprint}
                    onClick={() => {
                      setShowFingerprint((open) => !open)
                      setMenuOpen(false)
                    }}
                  >
                    <ShieldIcon />
                    <span>
                      {showFingerprint
                        ? text('收起安全指纹', 'Hide fingerprint')
                        : text('查看安全指纹', 'View fingerprint')}
                    </span>
                  </button>
                ) : null}
                {state.devices.length ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="dsrc-menu-item is-danger dsrc-revoke"
                    disabled={disabled}
                    onClick={() => {
                      setMenuOpen(false)
                      setConfirmRevokeAll(true)
                    }}
                  >
                    <TrashIcon />
                    <span>{text('撤销全部', 'Revoke all')}</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {showFingerprint && state.node.fingerprintGroups ? (
        <div className="dsrc-fp-inline" data-section="fingerprint">
          <code title={state.node.fingerprint}>{state.node.fingerprintGroups}</code>
          {copy ? (
            <button
              type="button"
              className="dsrc-mini-btn"
              onClick={() => {
                void copy(state.node.fingerprintGroups, 'fingerprint')
              }}
            >
              {text('复制', 'Copy')}
            </button>
          ) : null}
        </div>
      ) : null}

      {hasAny ? (
        <div className="dsrc-device-list">
          {directRequests.map((request) => (
            <div key={`req:${request.id}`} className="dsrc-device-row is-pending" data-pending-id={request.id}>
              <div className="dsrc-device-left">
                <span className="dsrc-dev-glyph is-pending" aria-hidden="true">
                  <PhoneGlyphIcon />
                  <span className="dsrc-dev-glyph-dot is-pending" />
                </span>
                <div className="dsrc-device-info dsrc-pending-info">
                  <strong>{request.name}</strong>
                  <span className="dsrc-pending-sub">
                    {request.via === 'public'
                      ? `${text('外网配对请求', 'Public pairing')} · ${
                          request.nodeConfirmed
                            ? text('手机已确认', 'Phone confirmed')
                            : text('待手机确认', 'Waiting on phone')
                        }`
                      : text('同一 Wi-Fi 配对请求', 'Same Wi-Fi pairing')}
                  </span>
                  {request.via === 'public' && state.node.fingerprintGroups ? (
                    <span className="dsrc-pending-fp" title={state.node.fingerprint}>
                      {`${text('指纹', 'FP')} ${state.node.fingerprintGroups}`}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="dsrc-pending-ops">
                <button
                  type="button"
                  className="dsrc-pending-btn"
                  disabled={disabled}
                  onClick={() => {
                    void act('reject', { id: request.id })
                  }}
                >
                  {text('拒绝', 'Decline')}
                </button>
                <button
                  type="button"
                  className="dsrc-pending-btn is-approve"
                  disabled={disabled}
                  onClick={() => {
                    void act('approve', { id: request.id, name: request.name, fingerprint: state.node.fingerprint })
                  }}
                >
                  {text('允许', 'Allow')}
                </button>
              </div>
            </div>
          ))}
          {servicePairings.map((pairing) => (
            <div
              key={`svc:${pairing.requestId}`}
              className="dsrc-device-row is-pending"
              data-pending-id={pairing.requestId}
            >
              <div className="dsrc-device-left">
                <span className="dsrc-dev-glyph is-pending" aria-hidden="true">
                  <PhoneGlyphIcon />
                  <span className="dsrc-dev-glyph-dot is-pending" />
                </span>
                <div className="dsrc-device-info dsrc-pending-info">
                  <strong>{pairing.deviceName}</strong>
                  <span className="dsrc-pending-sub">{text('自建服务器配对请求', 'Self-hosted pairing')}</span>
                  {state.node.fingerprintGroups ? (
                    <span className="dsrc-pending-fp" title={state.node.fingerprint}>
                      {`${text('指纹', 'FP')} ${state.node.fingerprintGroups}`}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="dsrc-pending-ops">
                <button
                  type="button"
                  className="dsrc-pending-btn"
                  disabled={disabled}
                  aria-label={text(`拒绝设备 ${pairing.deviceName}`, `Decline ${pairing.deviceName}`)}
                  onClick={() => {
                    void act('rejectServicePairing', { id: pairing.requestId })
                  }}
                >
                  {workingNode === pairing.requestId && workingAction === 'rejectServicePairing'
                    ? text('拒绝中…', 'Declining…')
                    : text('拒绝', 'Decline')}
                </button>
                <button
                  type="button"
                  className="dsrc-pending-btn is-approve"
                  disabled={disabled}
                  aria-label={text(`确认设备 ${pairing.deviceName}`, `Approve ${pairing.deviceName}`)}
                  onClick={() => {
                    void act('approveServicePairing', { id: pairing.requestId })
                  }}
                >
                  {workingNode === pairing.requestId && workingAction === 'approveServicePairing'
                    ? text('确认中…', 'Approving…')
                    : text('允许', 'Allow')}
                </button>
              </div>
            </div>
          ))}
          {state.devices.map((device) => (
            <DeviceRow key={device.id} device={device} disabled={disabled} act={act} locale={locale} />
          ))}
        </div>
      ) : state.enabled ? (
        <PairingOnboardingIllustration locale={locale} />
      ) : (
        <div className="dsrc-empty-centered">
          <span className="dsrc-empty-icon">
            <PhoneGlyphIcon />
          </span>
          <span>{text('尚未配对手机', 'No phones paired')}</span>
          <span className="dsrc-note">
            {text('在电脑上确认配对后，可在这里管理设备。', 'Approve a pairing request to manage devices here.')}
          </span>
        </div>
      )}

      {state.repairRequired ? (
        <InlineNotice tone="warn">
          {text(
            `有 ${state.repairRequired} 台设备是通过旧公网入口授权的，升级后已标记为需要重新配对；旧授权不再放行。`,
            `${state.repairRequired} device(s) paired through the legacy public entry require re-pairing and are no longer admitted.`,
          )}
        </InlineNotice>
      ) : null}

      <ConfirmDialog
        open={confirmRevokeAll}
        title={text('撤销全部设备？', 'Revoke all devices?')}
        description={text(
          `确定撤销全部 ${state.devices.length} 台设备的授权？所有已授权手机都需要重新配对。`,
          `Revoke authorization for all ${state.devices.length} devices? All paired phones will need to pair again.`,
        )}
        confirmLabel={text('撤销全部', 'Revoke all')}
        cancelLabel={text('取消', 'Cancel')}
        danger
        busy={disabled}
        onCancel={() => setConfirmRevokeAll(false)}
        onConfirm={() => {
          setConfirmRevokeAll(false)
          void act('revokeAll')
        }}
      />
    </section>
  )
}

export function DeviceRow({
  device,
  disabled,
  act,
  locale,
}: {
  device: Status['devices'][number]
  disabled: boolean
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  const route = shortRouteName(device.route, locale)
  const hasLatency =
    device.online && typeof device.latencyMs === 'number' && Number.isFinite(device.latencyMs) && device.latencyMs > 0
  const editor = useInlineEdit()
  const [confirmRevoke, setConfirmRevoke] = React.useState(false)

  const ms = hasLatency ? Math.round(device.latencyMs!) : null
  const onlineLabel = route
    ? ms !== null
      ? `${route} · ${ms} ms`
      : route
    : ms !== null
      ? `${ms} ms`
      : text('在线', 'Online')
  const pillTone = latencyTone(ms ?? undefined)
  const pairedTitle = text(`配对于 ${when(device.createdAt, locale)}`, `Paired ${when(device.createdAt, locale)}`)

  return (
    <div className="dsrc-device-row">
      <div className="dsrc-device-left">
        <span className={device.online ? 'dsrc-dev-glyph is-online' : 'dsrc-dev-glyph'} aria-hidden="true">
          <PhoneGlyphIcon />
          {device.online ? <span className="dsrc-dev-glyph-dot" /> : null}
        </span>
        <div className="dsrc-device-info">
          {!editor.editing ? (
            <>
              <strong>{device.name}</strong>
              {device.requiresRepair ? (
                <span className="dsrc-tag dsrc-pending">{text('需重新配对', 'Re-pair required')}</span>
              ) : null}
              {device.ephemeral ? <span className="dsrc-tag">{text('临时', 'Temporary')}</span> : null}
            </>
          ) : (
            <NameEditor
              kind="device"
              name={device.name}
              disabled={disabled}
              editor={editor}
              locale={locale}
              onSave={(name) => act('rename', { id: device.id, name })}
            />
          )}
        </div>
      </div>
      <div className="dsrc-device-right" hidden={editor.editing}>
        {device.online ? (
          <span className="dsrc-device-pill" data-tone={pillTone} title={pairedTitle}>
            {onlineLabel}
          </span>
        ) : (
          <span className="dsrc-device-meta-right dsrc-device-time" title={pairedTitle}>
            {activeAtLabel(device.lastSeenAt, Date.now(), locale)}
          </span>
        )}
        <div className="dsrc-icon-ops">
          <button
            type="button"
            className="dsrc-icon-btn"
            title={text('重命名', 'Rename')}
            aria-label={text('重命名 ', 'Rename ') + device.name}
            disabled={disabled}
            ref={editor.trigger}
            onClick={editor.begin}
          >
            <PencilIcon />
          </button>
          <button
            type="button"
            className="dsrc-icon-btn is-danger dsrc-revoke"
            title={text('撤销授权', 'Revoke')}
            aria-label={text('撤销授权 ', 'Revoke access for ') + device.name}
            disabled={disabled}
            onClick={() => setConfirmRevoke(true)}
          >
            <TrashIcon />
          </button>
        </div>
      </div>
      <ConfirmDialog
        open={confirmRevoke}
        title={text('撤销设备授权？', 'Revoke device?')}
        description={text(
          `撤销“${device.name}”的授权？这台设备需要重新扫码配对。`,
          `Revoke authorization for "${device.name}"? This device will need to pair again.`,
        )}
        confirmLabel={text('确认撤销', 'Revoke')}
        cancelLabel={text('取消', 'Cancel')}
        danger
        busy={disabled}
        onCancel={() => setConfirmRevoke(false)}
        onConfirm={() => {
          setConfirmRevoke(false)
          void act('revoke', { id: device.id })
        }}
      />
    </div>
  )
}
