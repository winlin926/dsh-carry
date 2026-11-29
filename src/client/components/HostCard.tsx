import * as React from 'react'
import { noop, type ClientLocale, type Status } from '../model.js'
import { updateCard, type PluginUpdate, type UpdateSnapshot } from '../plugin-update.js'
import { ActionFeedback, CardIcon, GearIcon, InfoTip, StatusNote, UpdateIcon, useText } from './Primitives.js'

function localizedCardText(snapshot: UpdateSnapshot, text: (zh: string, en: string) => string) {
  const card = updateCard(snapshot)
  const version = snapshot.installed ?? text('未知', 'Unknown')
  let action = card.action
  if (action === '确认更新') action = text('确认更新', 'Confirm update')
  else if (action === '重新检查') action = text('重新检查', 'Retry check')
  else if (action === '检查更新') action = text('检查更新', 'Check for updates')
  else if (action && snapshot.latest) action = text(`更新到 ${snapshot.latest}`, `Update to ${snapshot.latest}`)

  let status = card.status
  if (status === '尚未检查更新') status = text('尚未检查更新', 'Not checked yet')
  else if (status === '正在检查更新…') status = text('正在检查更新…', 'Checking for updates…')
  else if (status === '已是最新版本') status = text('已是最新版本', 'Up to date')
  else if (status === '请通过 DSH 插件管理器手动更新')
    status = text('请通过 DSH 插件管理器手动更新', 'Update manually through DSH Plugin Manager')
  else if (status === '检查更新失败') status = text('检查更新失败', 'Update check failed')
  else if (status === '更新失败') status = text('更新失败', 'Update failed')
  else if (status === '更新结果不确定') status = text('更新结果不确定', 'Update status uncertain')
  else if (snapshot.phase === 'available' && snapshot.confirm && snapshot.latest)
    status = text(`确认更新到 ${snapshot.latest}？`, `Update to ${snapshot.latest}?`)
  else if (snapshot.phase === 'available' && snapshot.latest)
    status = text(`可更新到 ${snapshot.latest}`, `Update available: ${snapshot.latest}`)
  else if (snapshot.phase === 'updating' && snapshot.latest)
    status = text(`正在更新到 ${snapshot.latest}…`, `Updating to ${snapshot.latest}…`)
  else if (snapshot.phase === 'installed' && snapshot.installed)
    status = status.includes('重启')
      ? text(
          `已更新到 ${snapshot.installed}，重启 DSH 后生效`,
          `Updated to ${snapshot.installed} (restart DSH to apply)`,
        )
      : text(`已更新到 ${snapshot.installed}`, `Updated to ${snapshot.installed}`)

  return { ...card, version, status, action }
}

/** Read by a panel without an update store (the phone); it never reaches the screen. */
const NO_UPDATE = {} as UpdateSnapshot

/**
 * This computer: host name, fingerprint and plugin version, with the update controls merged in.
 * Only the computer panel wires the update store; a phone session gets the read-only facts.
 */
export function HostCard({
  state,
  store,
  feedback,
  copy,
  locale,
}: {
  state: Status
  store: PluginUpdate | null
  feedback: { target: string; text: string } | null
  copy: (value: string, target: string) => Promise<void>
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  const updateState = React.useSyncExternalStore(
    React.useCallback((notify: () => void) => store?.subscribe(notify) ?? noop, [store]),
    () => store?.snapshot() ?? NO_UPDATE,
  )
  const node = state.node

  const hostRows = (
    <div className="dsrc-host-rows">
      <div className="dsrc-host-row">
        <span className="dsrc-kv-label">{text('主机', 'Host')}</span>
        <span className="dsrc-host-val">
          {node.name}
          <span className="dsrc-tag">
            {node.kind === 'gateway' ? text('隧道网关', 'Tunnel gateway') : text('自托管服务', 'Self-hosted relay')}
          </span>
        </span>
      </div>
      <div className="dsrc-host-row">
        <span className="dsrc-kv-label">{text('主机指纹', 'Host fingerprint')}</span>
        <span className="dsrc-host-val">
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
        </span>
      </div>
    </div>
  )

  if (!state.local) {
    return (
      <section
        className="dsrc-surface dsrc-bento-card"
        data-section="settings-readonly"
        aria-label={text('本机设置', 'Host settings')}
      >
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
        {hostRows}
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

  const card = localizedCardText(updateState, text)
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
