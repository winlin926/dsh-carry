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

export interface GlobalStatusBadge {
  cls: '' | 'is-live' | 'is-pending'
  text: string
}

interface PanelHeaderProps extends PanelMetaProps {
  globalStatus?: GlobalStatusBadge | null
  children?: React.ReactNode
}

function useUpdateSnapshot(store: PluginUpdate | null): UpdateSnapshot | null {
  const subscribe = React.useCallback((notify: () => void) => (store ? store.subscribe(notify) : () => {}), [store])
  return React.useSyncExternalStore(subscribe, () => (store ? store.snapshot() : null))
}

export function PanelHeader({
  version,
  store,
  locale,
  showToast,
  globalStatus,
  children,
}: PanelHeaderProps): React.ReactElement {
  const text = useText(locale)
  const snapshot = useUpdateSnapshot(store)
  const card = snapshot ? updateCard(snapshot, locale) : null
  const available = snapshot?.phase === 'available'
  const restart = snapshot?.statusCode === 'installed-restart'
  const current = snapshot?.installed || version
  const latest = snapshot?.latest
  const pillLabel = available
    ? latest
      ? text(`更新 v${latest}`, `Update v${latest}`)
      : text('发现更新', 'Update')
    : restart
      ? text('需重启', 'Restart')
      : current
        ? `v${current}`
        : ''
  const pillTitle = available
    ? current
      ? text(`发现新版本 v${latest ?? ''}（当前 v${current}）`, `Update available (installed v${current})`)
      : text('点击更新插件', 'Click to update')
    : restart || snapshot?.busy
      ? card?.status
      : text('检查更新', 'Check for updates')

  const check = async () => {
    if (!store) return
    const result = await store.check(true)
    const next = updateCard(result, locale)
    if (result.phase === 'error' || result.phase === 'unsupported') showToast(next.detail || next.status, 4500)
    else if (result.phase === 'current') showToast(next.status)
  }

  const onVersionClick = () => {
    if (!store || !snapshot) return
    if (available) store.ask()
    else if (restart) showToast(card?.status ?? pillLabel, 4200)
    else void check()
  }

  return (
    <header className="dsrc-desktop-head">
      <div className="dsrc-head-top">
        <div className="dsrc-title-group">
          <h2>{text('远程控制', 'Remote Control')}</h2>
          {store && snapshot && pillLabel ? (
            <button
              type="button"
              className={`dsrc-ver-pill${snapshot.busy ? ' is-checking' : ''}${available ? ' is-available' : ''}`}
              data-phase={restart ? 'installed-restart' : snapshot.phase}
              disabled={snapshot.busy}
              title={pillTitle ?? undefined}
              aria-label={available ? pillLabel : `${pillLabel} · ${text('检查更新', 'Check for updates')}`}
              aria-haspopup={available ? 'dialog' : undefined}
              aria-busy={snapshot.busy}
              onClick={onVersionClick}
            >
              <span>{pillLabel}</span>
              {!available && !restart ? <RefreshIcon /> : null}
            </button>
          ) : version ? (
            <span className="dsrc-ver-pill">{`v${version}`}</span>
          ) : null}
          <a
            className="dsrc-gh-icon-btn"
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="GitHub"
            aria-label="GitHub"
          >
            <GitHubIcon />
          </a>
        </div>
      </div>

      {children ? (
        <div className="dsrc-tabs-row">
          {children}
          {globalStatus ? (
            <span className={globalStatus.cls ? `dsrc-global-status ${globalStatus.cls}` : 'dsrc-global-status'}>
              <span className="dsrc-global-status-dot" aria-hidden="true" />
              <span>{globalStatus.text}</span>
            </span>
          ) : null}
        </div>
      ) : null}

      {store && snapshot && card ? (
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
      ) : null}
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
