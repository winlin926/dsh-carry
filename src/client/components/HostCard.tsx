import * as React from 'react'
import type { ClientLocale, Status } from '../model.js'
import { updateCard, type PluginUpdate, type UpdateSnapshot } from '../plugin-update.js'
import { ActionFeedback, useText, type Feedback } from './Primitives.js'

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

interface HostCardProps {
  state: Status | null
  store: PluginUpdate | null
  locale?: ClientLocale
  feedback: Feedback
  copy: (value: string, target: string) => Promise<void> | void
}

/** Host identity and the plugin version live together: both answer "which copy am I looking at?". */
export function HostCard({ state, store, locale, feedback, copy }: HostCardProps): React.ReactElement {
  const text = useText(locale)
  const snapshot: UpdateSnapshot | null = React.useSyncExternalStore(
    React.useCallback((notify: () => void) => (store ? store.subscribe(notify) : () => {}), [store]),
    () => (store ? store.snapshot() : null),
    () => null,
  )
  const card = snapshot ? localizedCardText(snapshot, text) : null
  const working = !!snapshot?.busy

  return (
    <section className="dsrc-surface dsrc-host-card" data-section="host">
      <div className="dsrc-card-head">
        <h3>{text('本机与版本', 'This host & version')}</h3>
        <span className="dsrc-spacer" aria-hidden="true" />
        {card?.version ? <span className="dsrc-tag">{`v${card.version}`}</span> : null}
        {store && card?.action ? (
          <button
            type="button"
            className="dsrc-button dsrc-ghost dsrc-sm"
            disabled={working}
            onClick={() => {
              if (snapshot?.confirm) void store.update()
              else if (snapshot?.phase === 'available') store.ask()
              else void store.check(true)
            }}
          >
            {working ? text('正在更新…', 'Updating…') : card.action}
          </button>
        ) : null}
      </div>

      {state ? (
        <div className="dsrc-host-rows">
          <div className="dsrc-host-row">
            <span className="dsrc-field-label">{text('主机', 'Host')}</span>
            <strong>{state.node.name}</strong>
            <span className="dsrc-tag">
              {state.node.kind === 'gateway' ? text('网关', 'Gateway') : text('中继', 'Relay')}
            </span>
          </div>
          <div className="dsrc-host-row">
            <span className="dsrc-field-label">{text('指纹', 'Fingerprint')}</span>
            <code>{state.node.fingerprintGroups}</code>
            <button
              type="button"
              className="dsrc-ghost dsrc-sm"
              onClick={() => void copy(state.node.fingerprint, 'fingerprint')}
            >
              {text('复制', 'Copy')}
              <ActionFeedback feedback={feedback} target="fingerprint" />
            </button>
          </div>
        </div>
      ) : null}

      {card ? (
        <p className="dsrc-update-status" data-tone={card.tone} role="status" data-section="plugin-update">
          {working && !card.action ? text('正在处理，请不要关闭 DSH…', 'Working, keep DSH open…') : card.status}
        </p>
      ) : null}
    </section>
  )
}
