import * as React from 'react'
import type { ClientLocale } from '../model.js'
import { updateCard, type PluginUpdate, type UpdateSnapshot } from '../plugin-update.js'
import { ConfirmDialog, FeedbackIcon, GitHubIcon, RefreshIcon, useText } from './Primitives.js'

const GITHUB_URL = 'https://github.com/winlin926/dsh-carry'
const FEEDBACK_URL = 'https://github.com/winlin926/dsh-carry/issues'

interface PanelMetaProps {
  version?: string
  store: PluginUpdate | null
  locale?: ClientLocale
  showToast: (message: string, durationMs?: number) => void
}

interface PanelHeaderProps extends PanelMetaProps {
  children?: React.ReactNode
}

function useUpdateSnapshot(store: PluginUpdate | null): UpdateSnapshot | null {
  const subscribe = React.useCallback((notify: () => void) => (store ? store.subscribe(notify) : () => {}), [store])
  return React.useSyncExternalStore(subscribe, () => (store ? store.snapshot() : null))
}

export function PanelHeader({ store, locale, showToast, children }: PanelHeaderProps): React.ReactElement {
  const text = useText(locale)
  const snapshot = useUpdateSnapshot(store)
  const available = snapshot?.phase === 'available'
  const restart = snapshot?.statusCode === 'installed-restart'
  const label = available
    ? snapshot.latest
      ? text(`更新 v${snapshot.latest}`, `Update v${snapshot.latest}`)
      : text('更新', 'Update')
    : text('需重启', 'Restart')
  const hint = () => {
    if (!store || !snapshot) return
    if (available) store.ask()
    else if (restart) showToast(updateCard(snapshot, locale).status, 4200)
  }

  return (
    <header className="dsrc-desktop-head">
      <div className="dsrc-title-group">
        <h2>{text('远程控制', 'Remote Control')}</h2>
        {store && snapshot && (available || restart) ? (
          <button
            type="button"
            className="dsrc-ver-bare"
            data-phase={available ? 'available' : 'installed-restart'}
            disabled={snapshot.busy}
            onClick={hint}
          >
            {label}
          </button>
        ) : null}
      </div>
      {children}
    </header>
  )
}

export function PanelFooter({ version, store, locale, showToast }: PanelMetaProps): React.ReactElement {
  const text = useText(locale)
  const snapshot = useUpdateSnapshot(store)
  const card = snapshot ? updateCard(snapshot, locale) : null
  const feedback = text('问题反馈', 'Feedback')
  const available = snapshot?.phase === 'available'
  const restart = snapshot?.statusCode === 'installed-restart'
  const current = snapshot?.installed || version
  const latest = snapshot?.latest
  const label = available
    ? latest
      ? text(`发现新版本 v${latest} · 点击更新`, `Update available: v${latest}`)
      : text('发现新版本 · 点击更新', 'Update available')
    : current && (snapshot?.phase === 'idle' || snapshot?.phase === 'current')
      ? text(`v${current} · 检查更新`, `v${current} · Check updates`)
      : (card?.status ?? '')
  const title =
    available && current
      ? text(`当前版本 v${current}`, `Installed v${current}`)
      : restart || snapshot?.busy
        ? card?.status
        : snapshot?.phase === 'unsupported' || snapshot?.phase === 'error'
          ? card?.detail || card?.status
          : undefined
  const check = async () => {
    if (!store) return
    const result = await store.check(true)
    const next = updateCard(result, locale)
    if (result.phase === 'error' || result.phase === 'unsupported') showToast(next.detail || next.status, 4500)
    else if (result.phase === 'current') showToast(next.status)
  }
  const click = () => {
    if (!store) return
    if (available) store.ask()
    else if (restart) showToast(card?.status ?? label, 4200)
    else void check()
  }

  return (
    <footer className="dsrc-meta-footer">
      {store && snapshot && card ? (
        <>
          <button
            type="button"
            className="dsrc-meta-ver"
            data-phase={snapshot.phase}
            disabled={snapshot.busy}
            title={title ?? undefined}
            aria-label={title && title !== label ? `${label} · ${title}` : label}
            aria-haspopup={available ? 'dialog' : undefined}
            aria-busy={snapshot.busy}
            onClick={click}
          >
            {!available ? <RefreshIcon /> : null}
            <span>{label}</span>
          </button>
          <ConfirmDialog
            open={snapshot.confirm}
            title={card.status}
            description={card.detail}
            confirmLabel={text('确认更新', 'Confirm update')}
            cancelLabel={text('取消', 'Cancel')}
            onCancel={() => store.cancel()}
            onConfirm={() => {
              void store.update().then((result) => {
                const next = updateCard(result, locale)
                showToast(result.phase === 'error' ? next.detail || next.status : next.status, 4800)
              })
            }}
          />
        </>
      ) : null}
      <div className="dsrc-meta-links">
        <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" aria-label="GitHub" title="GitHub">
          <GitHubIcon />
          <span>GitHub</span>
        </a>
        <a href={FEEDBACK_URL} target="_blank" rel="noopener noreferrer" aria-label={feedback} title={feedback}>
          <FeedbackIcon />
          <span>{feedback}</span>
        </a>
      </div>
    </footer>
  )
}
