import * as React from 'react'
import { noop, resolveActivePublicChannel, type ClientLocale, type PublicNode, type Status } from '../model.js'
import { updateCard, type PluginUpdate, type UpdateSnapshot } from '../plugin-update.js'
import { useText } from './Primitives.js'

const NO_UPDATE = {} as UpdateSnapshot

export interface PanelHeaderProps {
  state: Status | null
  currentNode: PublicNode | null
  store: PluginUpdate | null
  connectionState: string
  workingAction: string
  disabled: boolean
  onOpenPublic: () => void
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  showToast: (message: string, durationMs?: number) => void
  locale?: ClientLocale
}

/** Desktop header: title + compact version/update pill + inline editable computer name + clickable route badge. */
export function PanelHeader({
  state,
  currentNode,
  store,
  connectionState,
  workingAction,
  disabled,
  onOpenPublic,
  act,
  showToast,
  locale,
}: PanelHeaderProps): React.ReactElement {
  const text = useText(locale)
  const updateState = React.useSyncExternalStore(
    React.useCallback((notify: () => void) => store?.subscribe(notify) ?? noop, [store]),
    () => store?.snapshot() ?? NO_UPDATE,
  )

  const currentAlias = state?.hostAlias?.trim() || state?.node.name || ''
  const [aliasDraft, setAliasDraft] = React.useState(currentAlias)
  const [editing, setEditing] = React.useState(false)

  React.useEffect(() => {
    if (!editing) setAliasDraft(currentAlias)
  }, [currentAlias, editing])

  const commitAlias = () => {
    setEditing(false)
    const trimmed = aliasDraft.trim()
    if (!trimmed) {
      setAliasDraft(currentAlias)
      return
    }
    if (trimmed !== currentAlias) {
      void act('preferences', { hostAlias: trimmed })
    }
  }

  const chosen = resolveActivePublicChannel(state, currentNode, locale)
  const routeInline = !state?.enabled ? '' : chosen ? chosen.short : text('局域网', 'LAN')

  const shortConnLabel = !state
    ? text('读取中', 'Loading')
    : state.busy || workingAction === 'start' || workingAction === 'stop'
      ? text('处理中', 'Working')
      : state.enabled
        ? text('已开启', 'On')
        : state.error
          ? text('连接失败', 'Error')
          : text('已关闭', 'Off')

  // Compact version / plugin-update pill wired to the real PluginUpdate store.
  const card = store ? updateCard(updateState, locale) : null
  const updBusy = Boolean(updateState.busy)
  const versionText = state?.version || card?.version || ''
  let verLabel = versionText ? `v${versionText}` : ''
  let verTone: 'neutral' | 'warn' | 'ok' = 'neutral'
  let verHint = text('点击检查插件更新', 'Click to check for updates')
  let showDot = false

  if (store && card) {
    if (updateState.phase === 'checking') {
      verLabel = text('检查更新中…', 'Checking…')
    } else if (updateState.phase === 'updating') {
      verLabel = text('正在升级…', 'Updating…')
      verTone = 'warn'
    } else if (updateState.confirm) {
      verLabel = text(
        `确认升级 v${updateState.latest ?? card.version}`,
        `Confirm v${updateState.latest ?? card.version}`,
      )
      verTone = 'warn'
      verHint = text('再次点击确认升级', 'Click again to confirm upgrade')
      showDot = true
    } else if (updateState.phase === 'available') {
      verLabel = text(`可更新 v${updateState.latest ?? ''}`, `Update v${updateState.latest ?? ''}`)
      verTone = 'warn'
      verHint = card.detail || text('点击立即升级到最新版本', 'Click to upgrade now')
      showDot = true
    } else if (updateState.phase === 'installed') {
      verLabel = `v${updateState.installed ?? versionText} · ${text('已更新', 'Updated')}`
      verTone = 'ok'
      verHint = card.detail || text('重启 DSH 后生效', 'Restart DSH to apply')
    } else if (updateState.phase === 'error' || updateState.phase === 'unsupported') {
      verHint = card.detail || card.status
    }
  }

  const handleVersionClick = () => {
    if (!store || updBusy) return
    if (updateState.confirm) {
      void store.update()
    } else if (updateState.phase === 'available') {
      store.ask()
    } else if (updateState.phase === 'unsupported' && card) {
      showToast(card.detail || card.status, 3400)
    } else {
      void store.check(true).then(() => {
        const snap = store.snapshot()
        const nextCard = updateCard(snap, locale)
        if (snap.phase === 'current') {
          showToast(
            text(`已是最新版本 v${snap.installed ?? versionText}`, `Up to date (v${snap.installed ?? versionText})`),
          )
        } else if (snap.phase === 'error' || snap.phase === 'unsupported') {
          showToast(nextCard.detail || nextCard.status, 3400)
        }
      })
    }
  }

  return (
    <header className="dsrc-head">
      <div className="dsrc-head-left">
        <h2>{text('远程控制', 'Remote Control')}</h2>
        {state?.local && verLabel ? (
          <button
            type="button"
            className="dsrc-ver-pill"
            data-tone={verTone}
            data-phase={updateState.phase ?? 'idle'}
            disabled={updBusy}
            data-hint={verHint}
            onClick={handleVersionClick}
          >
            {showDot ? <span className="dsrc-ver-dot" aria-hidden="true" /> : null}
            <span>{verLabel}</span>
          </button>
        ) : null}
        {state?.local && currentAlias ? (
          <input
            type="text"
            className="dsrc-head-alias"
            value={aliasDraft}
            maxLength={40}
            disabled={disabled}
            aria-label={text('电脑名称', 'Computer name')}
            data-hint={text('这台电脑的名称，点击可直接修改', 'Computer name — click to edit')}
            onFocus={() => setEditing(true)}
            onChange={(event) => setAliasDraft(event.currentTarget.value)}
            onBlur={commitAlias}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === 'Enter') {
                event.preventDefault()
                event.currentTarget.blur()
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                setAliasDraft(currentAlias)
                setEditing(false)
                event.currentTarget.blur()
              }
            }}
          />
        ) : null}
      </div>
      <button
        type="button"
        className="dsrc-badge"
        data-state={connectionState}
        data-hint={
          chosen
            ? text('当前通过外网连接，点击管理外网方式', 'Connected via public route — click to manage')
            : text('当前走局域网连接，点击配置外网访问', 'Connected via LAN — click to set up remote access')
        }
        onClick={onOpenPublic}
      >
        <span className="dsrc-dot" />
        <span>{shortConnLabel}</span>
        {routeInline ? (
          <>
            <span className="dsrc-badge-sep">·</span>
            <span>{routeInline}</span>
          </>
        ) : null}
      </button>
    </header>
  )
}
