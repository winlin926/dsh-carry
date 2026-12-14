import * as React from 'react'
import type { ClientLocale } from '../model.js'
import { updateCard, type PluginUpdate } from '../plugin-update.js'
import { ConfirmDialog, RefreshIcon, useText } from './Primitives.js'

interface PanelHeaderProps {
  version?: string
  store: PluginUpdate | null
  locale?: ClientLocale
  showToast: (message: string, durationMs?: number) => void
  children?: React.ReactNode
}

export function PanelHeader({ version, store, locale, showToast, children }: PanelHeaderProps): React.ReactElement {
  const text = useText(locale)
  return (
    <header className="dsrc-desktop-head">
      <div className="dsrc-title-group">
        <h2>{text('远程控制', 'Remote Control')}</h2>
        {store ? <VersionButton store={store} version={version} locale={locale} showToast={showToast} /> : null}
      </div>
      {children}
    </header>
  )
}

export function VersionButton({
  store,
  version,
  locale,
  showToast,
}: PanelHeaderProps & { store: PluginUpdate }): React.ReactElement | null {
  const text = useText(locale)
  const snapshot = React.useSyncExternalStore(
    React.useCallback((notify: () => void) => store.subscribe(notify), [store]),
    () => store.snapshot(),
  )
  const card = updateCard(snapshot, locale)
  const { phase, busy, installed, latest, confirm, statusCode } = snapshot
  const current = installed || version
  const available = phase === 'available'
  const restart = statusCode === 'installed-restart'
  const title =
    available && current
      ? text(`当前版本 v${current}`, `Installed v${current}`)
      : busy || restart
        ? card.status
        : phase === 'unsupported' || phase === 'error'
          ? card.detail || card.status
          : card.action
  const label =
    available && latest
      ? text(`更新到 v${latest}`, `Update v${latest}`)
      : restart
        ? text('重启 DSH 后生效', 'Restart DSH to apply')
        : phase === 'updating'
          ? text('更新中…', 'Updating…')
          : current
            ? `v${current}`
            : card.status

  const shortLabel = available ? text('更新', 'Update') : restart ? text('需重启', 'Restart') : null
  const check = async () => {
    const result = await store.check(true)
    const next = updateCard(result, locale)
    if (result.phase === 'error' || result.phase === 'unsupported') showToast(next.detail || next.status, 4500)
    else if (result.phase === 'current') showToast(next.status)
  }

  return (
    <>
      <button
        type="button"
        className="dsrc-version"
        data-phase={phase}
        disabled={busy}
        title={title ?? undefined}
        aria-label={[label, title].filter(Boolean).join(' · ')}
        aria-haspopup={available ? 'dialog' : undefined}
        aria-busy={busy}
        onClick={() => {
          if (available) store.ask()
          else if (restart) showToast(card.status, 4200)
          else void check()
        }}
      >
        <RefreshIcon className="dsrc-inline-icon" />
        <span className={shortLabel ? 'dsrc-version-full' : undefined}>{label}</span>
        {shortLabel ? (
          <span className="dsrc-version-short" aria-hidden="true">
            {shortLabel}
          </span>
        ) : null}
      </button>
      <ConfirmDialog
        open={confirm}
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
  )
}
