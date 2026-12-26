import * as React from 'react'
import type { ClientLocale } from '../model.js'
import { updateCard, type PluginUpdate, type UpdateSnapshot } from '../plugin-update.js'
import { AndroidAppDialog } from './AndroidAppDialog.js'
import { ConfirmDialog, GitHubIcon, RefreshIcon, useText } from './Primitives.js'

const GITHUB_URL = 'https://github.com/winlin926/dsh-carry'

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
  const failed = snapshot?.phase === 'error'
  const failedLabel =
    snapshot?.statusCode === 'uncertain'
      ? text('更新结果不确定', 'Update uncertain')
      : snapshot?.statusCode === 'update-failed'
        ? text('更新失败', 'Update failed')
        : text('更新检查失败', 'Update check failed')
  const current = snapshot?.installed || version
  const latest = snapshot?.latest
  const pillLabel = snapshot?.busy
    ? snapshot.phase === 'updating'
      ? text('正在安装…', 'Installing…')
      : text('正在检查…', 'Checking…')
    : available
      ? latest
        ? text(`更新 v${latest}`, `Update v${latest}`)
        : text('发现更新', 'Update')
      : failed
        ? current
          ? text(`${failedLabel}（v${current}）`, `${failedLabel} (v${current})`)
          : failedLabel
        : restart
          ? text('重启 DSH 后生效', 'Restart DSH to apply')
          : current
            ? `v${current}`
            : ''
  const pillTitle = available
    ? current
      ? text(`发现新版本 v${latest ?? ''}（当前 v${current}）`, `Update available (installed v${current})`)
      : text('点击更新插件', 'Click to update')
    : failed
      ? card?.detail || card?.status || text('检查更新失败，点击重试', 'Update check failed. Click to retry.')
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
              className={`dsrc-ver-pill${snapshot.busy ? ' is-checking' : ''}${available ? ' is-available' : ''}${failed ? ' is-error' : ''}`}
              data-phase={restart ? 'installed-restart' : snapshot.phase}
              disabled={snapshot.busy}
              title={pillTitle ?? undefined}
              aria-label={
                failed
                  ? `${pillLabel} · ${text('点击重试', 'Click to retry')}`
                  : available || restart || snapshot.busy
                    ? pillLabel
                    : `${pillLabel} · ${text('检查更新', 'Check for updates')}`
              }
              aria-haspopup={available ? 'dialog' : undefined}
              aria-live="polite"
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

      {children || globalStatus || store ? (
        <div className="dsrc-tabs-row">
          {children}
          <div className="dsrc-tabs-right">
            {globalStatus ? (
              <span className={globalStatus.cls ? `dsrc-global-status ${globalStatus.cls}` : 'dsrc-global-status'}>
                <span className="dsrc-global-status-dot" aria-hidden="true" />
                <span>{globalStatus.text}</span>
              </span>
            ) : null}
            {store ? <AndroidAppDialog locale={locale} version={version} /> : null}
          </div>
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
