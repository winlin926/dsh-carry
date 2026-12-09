import * as React from 'react'
import {
  activeAtLabel,
  resolveActivePublicChannel,
  shortRouteName,
  when,
  type ClientLocale,
  type PublicNode,
  type Status,
} from '../model.js'
import {
  ConfirmDialog,
  DeviceIcon,
  GlobeIcon,
  InlineNotice,
  PhoneGlyphIcon,
  ShieldIcon,
  useText,
} from './Primitives.js'

interface SharedSectionProps {
  state: Status
  disabled: boolean
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}

/** Top recessed bar in the right zone of the unified home sheet: shows remote access state and 1-click enable/manage CTA. */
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
  onOpenPublic: () => void
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  const chosen = resolveActivePublicChannel(state, currentNode, locale)
  const qpPhase = state.quickPublic?.phase
  const busy = qpPhase === 'probing' || qpPhase === 'starting' || qpPhase === 'verifying'
  const canceling = workingAction === 'quickPublicStop'

  const sub = busy
    ? text('正在建立加密通道…', 'Opening tunnel…')
    : chosen
      ? chosen.ms !== undefined
        ? `${chosen.name} · ${chosen.ms} ms`
        : chosen.name
      : text('当前仅局域网可用', 'LAN only')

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
        <button type="button" className="dsrc-button" onClick={onOpenPublic}>
          {text('管理 →', 'Manage →')}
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

/** Authorized devices section with inline collapsible security fingerprint and clean monochrome phone rows. */
export function AuthorizedDevicesSection({
  state,
  disabled,
  copy,
  act,
  locale,
}: SharedSectionProps & {
  copy?: (value: string, target: string) => Promise<void>
}): React.ReactElement {
  const text = useText(locale)
  const [confirmRevokeAll, setConfirmRevokeAll] = React.useState(false)
  const [showFingerprint, setShowFingerprint] = React.useState(false)

  return (
    <section className="dsrc-device-card" data-section="devices">
      <div className="dsrc-card-head">
        <h3>{text('已授权设备', 'Authorized devices')}</h3>
        {state.devices.length ? <span className="dsrc-count-quiet">{String(state.devices.length)}</span> : null}
        <span className="dsrc-spacer" aria-hidden="true" />
        {state.node.fingerprintGroups ? (
          <button
            type="button"
            className="dsrc-ghost-sm dsrc-fp-toggle"
            aria-expanded={showFingerprint}
            data-hint={text(
              '首次外网扫码配对时，用于核对手机页面显示的是同一台电脑',
              'Verify this computer during initial public QR pairing',
            )}
            onClick={() => setShowFingerprint((open) => !open)}
          >
            <ShieldIcon className="dsrc-inline-icon" />
            <span>{showFingerprint ? text('收起指纹', 'Hide ID') : text('安全指纹', 'Fingerprint')}</span>
          </button>
        ) : null}
        {state.devices.length ? (
          <button
            type="button"
            className="dsrc-ghost-sm dsrc-danger"
            disabled={disabled}
            onClick={() => setConfirmRevokeAll(true)}
          >
            {text('撤销全部', 'Revoke all')}
          </button>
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

      {state.devices.length ? (
        <div className="dsrc-device-list">
          {state.devices.map((device) => (
            <DeviceRow key={device.id} device={device} disabled={disabled} act={act} locale={locale} />
          ))}
        </div>
      ) : (
        <div className="dsrc-empty-centered">
          <span className="dsrc-empty-icon">
            <DeviceIcon />
          </span>
          <span>{text('暂无已授权设备', 'No authorized devices')}</span>
          <span className="dsrc-note">
            {text('手机扫码确认后会显示在这里。', 'Paired devices appear here after approval.')}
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
  act: (action: string, fields?: Record<string, unknown>) => Promise<unknown>
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  const route = shortRouteName(device.route, locale)
  const hasLatency =
    device.online && typeof device.latencyMs === 'number' && Number.isFinite(device.latencyMs) && device.latencyMs > 0
  const [name, setName] = React.useState<string | null>(null)
  const [confirmRevoke, setConfirmRevoke] = React.useState(false)
  const renameInput = React.useRef<HTMLInputElement>(null)
  const finished = React.useRef(false)

  React.useEffect(() => {
    if (name !== null) renameInput.current?.focus()
  }, [name])

  const finish = (save: boolean) => {
    if (finished.current) return
    finished.current = true
    const next = save ? name?.trim() : ''
    setName(null)
    if (next && next !== device.name) void act('rename', { id: device.id, name: next })
  }

  const subtitle = device.online
    ? [
        text('在线', 'Online'),
        route
          ? hasLatency
            ? `${route} ${Math.round(device.latencyMs!)} ms`
            : route
          : hasLatency
            ? `${Math.round(device.latencyMs!)} ms`
            : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : activeAtLabel(device.lastSeenAt, Date.now(), locale)

  return (
    <div className="dsrc-device-row">
      <div className="dsrc-device-left">
        <span className={device.online ? 'dsrc-dev-glyph is-online' : 'dsrc-dev-glyph'} aria-hidden="true">
          <PhoneGlyphIcon />
          {device.online ? <span className="dsrc-dev-glyph-dot" /> : null}
        </span>
        <div className="dsrc-device-info">
          {name === null ? (
            <>
              <strong>{device.name}</strong>
              {device.requiresRepair ? (
                <span className="dsrc-tag dsrc-pending">{text('需重新配对', 'Re-pair required')}</span>
              ) : null}
              {device.ephemeral ? <span className="dsrc-tag">{text('临时', 'Temporary')}</span> : null}
            </>
          ) : (
            <input
              ref={renameInput}
              className="dsrc-rename"
              aria-label={text(`重命名 ${device.name}`, `Rename ${device.name}`)}
              maxLength={40}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => finish(true)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return
                if (event.key === 'Enter' || event.key === 'Escape') {
                  event.preventDefault()
                  if (event.key === 'Escape') event.stopPropagation()
                  finish(event.key === 'Enter')
                }
              }}
            />
          )}
          <span
            className="dsrc-device-time"
            title={text(`配对于 ${when(device.createdAt, locale)}`, `Paired ${when(device.createdAt, locale)}`)}
          >
            {subtitle}
          </span>
        </div>
      </div>
      <div className="dsrc-device-ops">
        <button
          type="button"
          className="dsrc-ghost-sm"
          disabled={disabled}
          onClick={() => {
            finished.current = false
            setName(device.name)
          }}
        >
          {text('重命名', 'Rename')}
        </button>
        <button
          type="button"
          className="dsrc-ghost-sm dsrc-danger"
          disabled={disabled}
          onClick={() => setConfirmRevoke(true)}
        >
          {text('撤销', 'Revoke')}
        </button>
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
