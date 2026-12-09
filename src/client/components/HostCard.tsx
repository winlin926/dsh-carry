import * as React from 'react'
import { command, latencyTone, noop, type ClientLocale, type RemoteSnapshot, type Status } from '../model.js'
import { updateCard, type PluginUpdate, type UpdateSnapshot } from '../plugin-update.js'
import { ActionFeedback, CardIcon, GearIcon, InfoTip, StatusNote, UpdateIcon, useText } from './Primitives.js'

/** Read by a panel without an update store (the phone); it never reaches the screen. */
const NO_UPDATE = {} as UpdateSnapshot

/** True only when the phone opened this panel from the active self-hosted relay origin (never LAN or gateway). */
export function canSwitchRelayHost(state: Status, pageOrigin = globalThis.location?.origin): boolean {
  if (state.local) return false
  const relayOrigin = state.serviceNode?.origin
  if (!relayOrigin || !pageOrigin) return false
  try {
    return new URL(relayOrigin).origin === new URL(pageOrigin).origin
  } catch {
    return false
  }
}

/**
 * This computer: editable computer name, collapsible security fingerprint, and plugin version/update controls.
 * Only the computer panel wires the update store; a phone session gets the read-only facts.
 */
export function HostCard({
  state,
  remote,
  store,
  feedback,
  copy,
  locale,
  act,
  disabled = false,
}: {
  state: Status
  remote?: RemoteSnapshot | null
  store: PluginUpdate | null
  feedback: { target: string; text: string } | null
  copy: (value: string, target: string) => Promise<void>
  locale?: ClientLocale
  act?: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  disabled?: boolean
}): React.ReactElement {
  const text = useText(locale)
  const updateState = React.useSyncExternalStore(
    React.useCallback((notify: () => void) => store?.subscribe(notify) ?? noop, [store]),
    () => store?.snapshot() ?? NO_UPDATE,
  )
  const node = state.node
  const currentAlias = state.hostAlias?.trim() || node.name
  const [editingAlias, setEditingAlias] = React.useState<string | null>(null)
  const [optimisticAlias, setOptimisticAlias] = React.useState<string | null>(null)
  const [savingAlias, setSavingAlias] = React.useState(false)
  const [showFingerprint, setShowFingerprint] = React.useState(false)
  const aliasInput = React.useRef<HTMLInputElement>(null)
  const aliasFinished = React.useRef(false)

  React.useEffect(() => {
    if (editingAlias !== null) aliasInput.current?.focus()
  }, [editingAlias])

  React.useEffect(() => {
    if (optimisticAlias !== null && currentAlias === optimisticAlias) setOptimisticAlias(null)
  }, [currentAlias, optimisticAlias])

  const displayName = optimisticAlias ?? currentAlias

  const finishAlias = (save: boolean) => {
    if (aliasFinished.current) return
    aliasFinished.current = true
    const next = save ? (editingAlias?.trim() ?? '') : ''
    setEditingAlias(null)
    if (!next || next === displayName) return
    setOptimisticAlias(next)
    setSavingAlias(true)
    const saveOp = act
      ? act('preferences', { hostAlias: next })
      : command({ action: 'preferences', hostAlias: next }, locale).then(
          () => true,
          () => false,
        )
    void saveOp
      .then((ok) => {
        if (!ok) setOptimisticAlias(null)
      })
      .finally(() => {
        setSavingAlias(false)
      })
  }

  const hostRows = (
    <div className="dsrc-host-rows">
      <div className="dsrc-host-row">
        <span className="dsrc-kv-label">{text('这台电脑名称', 'Computer name')}</span>
        <span className="dsrc-host-val">
          {state.local && editingAlias !== null ? (
            <input
              ref={aliasInput}
              className="dsrc-rename dsrc-host-alias-input"
              aria-label={text('编辑这台电脑名称', 'Edit computer name')}
              maxLength={40}
              value={editingAlias}
              onChange={(event) => setEditingAlias(event.target.value)}
              onBlur={() => finishAlias(true)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return
                if (event.key === 'Enter' || event.key === 'Escape') {
                  event.preventDefault()
                  if (event.key === 'Escape') event.stopPropagation()
                  finishAlias(event.key === 'Enter')
                }
              }}
            />
          ) : (
            <>
              <span className="dsrc-host-name">{displayName}</span>
              {state.local ? (
                <button
                  type="button"
                  className="dsrc-mini-btn"
                  disabled={disabled || savingAlias}
                  onClick={() => {
                    aliasFinished.current = false
                    setEditingAlias(displayName)
                  }}
                >
                  {savingAlias ? text('保存中…', 'Saving…') : text('修改', 'Rename')}
                </button>
              ) : null}
            </>
          )}
        </span>
      </div>
      <div className="dsrc-host-row">
        <span className="dsrc-kv-label">{text('安全验证', 'Security')}</span>
        <span className="dsrc-host-val">
          <button
            type="button"
            className="dsrc-mini-btn"
            aria-expanded={showFingerprint}
            onClick={() => setShowFingerprint((open) => !open)}
          >
            {showFingerprint
              ? text('收起安全指纹', 'Hide fingerprint')
              : text('查看安全指纹', 'View security fingerprint')}
          </button>
          <InfoTip
            text={text(
              '仅在首次外网扫码配对时，用于核对手机页面显示的是同一台电脑。',
              'Used only during initial public QR pairing to verify your phone is connecting to this computer.',
            )}
          />
        </span>
      </div>
      {showFingerprint ? (
        <div className="dsrc-fingerprint-box">
          <code title={node.fingerprint}>{node.fingerprintGroups}</code>
          {store ? (
            <span className="dsrc-action-with-feedback">
              <button
                type="button"
                className="dsrc-mini-btn"
                onClick={() => {
                  void copy(node.fingerprintGroups, 'fingerprint')
                }}
              >
                {text('复制', 'Copy')}
              </button>
              <ActionFeedback feedback={feedback} target="fingerprint" />
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )

  if (!state.local) {
    const directMs =
      typeof remote?.directLatencyMs === 'number' &&
      Number.isFinite(remote.directLatencyMs) &&
      remote.directLatencyMs > 0
        ? Math.round(remote.directLatencyMs)
        : undefined
    const upstreamMs =
      typeof remote?.upstreamLatencyMs === 'number' &&
      Number.isFinite(remote.upstreamLatencyMs) &&
      remote.upstreamLatencyMs > 0
        ? Math.round(remote.upstreamLatencyMs)
        : undefined
    const routeLatencies: Array<{ key: string; label: string; ms: number }> = []
    if (directMs !== undefined)
      routeLatencies.push({ key: 'direct', label: text('局域网直连', 'Direct LAN'), ms: directMs })
    if (upstreamMs !== undefined) routeLatencies.push({ key: 'public', label: text('公网', 'Public'), ms: upstreamMs })

    return (
      <section
        className="dsrc-surface dsrc-bento-card"
        data-section="settings-readonly"
        aria-label={text('本机设置', 'Host settings')}
      >
        <div className="dsrc-bento-head">
          <div className="dsrc-card-head">
            <CardIcon tone="slate">
              <GearIcon />
            </CardIcon>
            <h3>{text('本机信息', 'This host')}</h3>
            <InfoTip
              text={text(
                '固定域名、公网节点、开机自启与证书管理只能在电脑端 DSH 修改。',
                'Fixed domains, public nodes, startup preferences, and certificates can only be changed on the computer.',
              )}
            />
          </div>
          {canSwitchRelayHost(state) ? (
            <a href="/hosts" className="dsrc-switch-host-link" data-action="switch-host">
              {text('切换电脑 →', 'Switch host →')}
            </a>
          ) : null}
        </div>
        {hostRows}
        {routeLatencies.length ? (
          <div className="dsrc-host-row" data-section="mobile-latency">
            <span className="dsrc-kv-label">{text('线路延迟', 'Route latency')}</span>
            <span className="dsrc-latency-row">
              {routeLatencies.map((item) => (
                <span key={item.key} className="dsrc-latency-pill" data-tone={latencyTone(item.ms)} data-way={item.key}>
                  <span className="dsrc-latency-dot" aria-hidden="true" />
                  <span>{item.label}</span>
                  <span className="dsrc-latency-ms">{`${item.ms} ms`}</span>
                </span>
              ))}
            </span>
          </div>
        ) : null}
        <div className="dsrc-setting-row">
          <StatusNote
            label={text('连接方式', 'Connection mode')}
            value={state.mode === 'public' ? text('公网连接', 'Public connection') : text('同一 Wi‑Fi', 'Same Wi‑Fi')}
          />
          {state.mode === 'public' ? (
            <StatusNote
              label={text('线路偏好', 'Route preference')}
              value={state.line === 'public' ? text('公网优先', 'Public first') : text('局域网优先', 'LAN first')}
            />
          ) : null}
        </div>
      </section>
    )
  }

  const card = updateCard(updateState, locale)
  const working = updateState.busy
  const detailInline =
    updateState.phase === 'available' ||
    updateState.phase === 'updating' ||
    updateState.phase === 'installed' ||
    updateState.phase === 'error'
  const actOnCard = () => {
    if (updateState.confirm) void store?.update()
    else if (updateState.phase === 'available') store?.ask()
    else void store?.check(true)
  }

  return (
    <section className="dsrc-surface dsrc-bento-card" data-section="host" data-phase={updateState.phase}>
      <div className="dsrc-bento-head">
        <div className="dsrc-card-head">
          <CardIcon tone="slate">
            <UpdateIcon />
          </CardIcon>
          <h3>{text('本机与版本', 'This host & version')}</h3>
          {card.detail && !detailInline ? <InfoTip text={card.detail} /> : null}
          <span
            className="dsrc-tag"
            data-tone={card.tone}
            title={text(`当前版本 ${card.version}`, `Version ${card.version}`)}
          >
            {`v${card.version}`}
          </span>
        </div>
        {updateState.confirm ? (
          <button type="button" className="dsrc-button" disabled={working} onClick={() => store?.cancel()}>
            {text('取消', 'Cancel')}
          </button>
        ) : null}
        {card.action ? (
          <button
            type="button"
            className={updateState.confirm ? 'dsrc-button dsrc-primary' : 'dsrc-mini-btn'}
            disabled={working}
            onClick={actOnCard}
          >
            {working
              ? updateState.phase === 'checking'
                ? text('正在检查…', 'Checking…')
                : text('正在更新…', 'Updating…')
              : card.action}
          </button>
        ) : null}
      </div>
      {hostRows}
      <p className="dsrc-update-status" data-tone={card.tone} role="status">
        {working && !card.action ? text('正在处理，请不要关闭 DSH…', 'Working, keep DSH open…') : card.status}
      </p>
      {card.detail && detailInline ? <p className="dsrc-muted">{card.detail}</p> : null}
    </section>
  )
}
