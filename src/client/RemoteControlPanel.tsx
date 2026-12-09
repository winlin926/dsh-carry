import * as React from 'react'
import {
  AuthorizedDevicesSection,
  PairingRequestsSection,
  ServicePairingsSection,
} from './components/PairingAndDevices.js'
import { HostCard } from './components/HostCard.js'
import { MainConnectionCard } from './components/MainConnectionCard.js'
import { MobileControlCenter } from './components/MobileControlCenter.js'
import { ActionFeedback, InlineNotice } from './components/Primitives.js'
import { PublicTab } from './components/PublicTab.js'
import { SummaryCard } from './components/SummaryCard.js'
import { remoteAdvice, remoteDiagnostics, routeName, type ClientLocale } from './model.js'
import { useRemotePanel, type UpdateManagerResolver } from './useRemotePanel.js'

export type { UpdateManagerResolver }

export interface PanelProps {
  manager: UpdateManagerResolver
  locale?: ClientLocale
}

/** Two tabs on the computer; a phone session gets the connection view only and never the settings. */
export function RemoteControlPanel({ manager, locale }: PanelProps): React.ReactElement {
  const panel = useRemotePanel(manager, locale)
  const { text, state, remote, statusError, error, notice, copyFallback, feedback, workingAction, workingNode } = panel
  const { activeTab, setActiveTab, domainInput, connectPill, publicPill } = panel
  const { update, expired, domainBlocked, currentNode, connectionState, connectionLabel } = panel
  const { refresh, refreshCode, start, stopConnection, openPublic, setPublicEnabled, copy, act } = panel
  const connectTabRef = React.useRef<HTMLButtonElement>(null)
  const publicTabRef = React.useRef<HTMLButtonElement>(null)

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const next =
      event.key === 'ArrowRight' || event.key === 'ArrowLeft'
        ? activeTab === 'connect'
          ? 'public'
          : 'connect'
        : event.key === 'Home'
          ? 'connect'
          : event.key === 'End'
            ? 'public'
            : null
    if (!next) return
    event.preventDefault()
    setActiveTab(next)
    ;(next === 'connect' ? connectTabRef : publicTabRef).current?.focus()
  }

  const disabled = !!workingAction || !!state?.busy
  const shown = state?.enabled ? (state.entry ?? state.activeMode) : state?.mode
  const advise =
    remote?.reason && Object.hasOwn(remoteAdvice, remote.reason)
      ? remoteAdvice[remote.reason]
      : remoteAdvice['host-unavailable']
  const activeRoute = routeName(remote?.route, locale)
  // Only the phone needs a route line: the computer reads the entry from the tab pills instead.
  const subtitle = remote
    ? activeRoute
      ? `${text('当前线路', 'Active route')} · ${activeRoute}`
      : remote.entry
        ? `${text('连接入口', 'Entry')} · ${remote.entry === 'lan' ? text('局域网', 'Local network') : text('公网', 'Public')}`
        : text('用手机浏览器继续电脑上的会话与审批。', 'Continue your sessions and review approvals on your phone.')
    : ''

  const isMobileRemote = !!state && !state.local

  if (isMobileRemote) {
    return (
      <div className="dsrc dsrc-mobile-root" data-dsh-plugin="dsh-remote-connect">
        <header className="dsrc-head">
          <div>
            <h2>{text('远程控制', 'Remote Control')}</h2>
            {subtitle ? <p className="dsrc-sub">{subtitle}</p> : null}
          </div>
        </header>

        {statusError ? (
          <InlineNotice tone="warn" action={{ label: text('重试', 'Retry'), onClick: () => void refresh() }}>
            {text('状态更新失败，当前显示上次结果。', 'Status refresh failed; showing the last result. ')}
            {statusError}
          </InlineNotice>
        ) : null}
        {error && error !== state.error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
        {notice ? (
          <div className="dsrc-panel-message" data-tone="info" role="status">
            {notice}
            {copyFallback !== null ? (
              <textarea
                className="dsrc-copy-fallback"
                readOnly
                aria-label={text('待复制内容，可全选复制', 'Text to copy')}
                value={copyFallback}
                onFocus={(event) => event.currentTarget.select()}
              />
            ) : null}
          </div>
        ) : null}

        <MobileControlCenter
          state={state}
          remote={remote}
          disabled={disabled}
          workingAction={workingAction}
          feedback={feedback}
          connectionState={connectionState}
          connectionLabel={connectionLabel}
          copy={copy}
          act={act}
          locale={locale}
        />
      </div>
    )
  }

  return (
    <div className="dsrc" data-dsh-plugin="dsh-remote-connect">
      <header className="dsrc-head">
        <div>
          <h2>{text('远程控制', 'Remote Control')}</h2>
          {subtitle ? <p className="dsrc-sub">{subtitle}</p> : null}
        </div>
        <span className="dsrc-badge" data-state={connectionState} role="status">
          <span className="dsrc-dot" />
          {connectionLabel}
        </span>
      </header>

      {state?.local ? (
        <div className="dsrc-tabs" role="tablist" aria-label={text('远程控制分区', 'Remote Control sections')}>
          <button
            ref={connectTabRef}
            type="button"
            role="tab"
            id="dsrc-tab-connect"
            className="dsrc-tab"
            aria-selected={activeTab === 'connect'}
            aria-controls="dsrc-panel-connect"
            tabIndex={activeTab === 'connect' ? 0 : -1}
            onClick={() => setActiveTab('connect')}
            onKeyDown={onTabKeyDown}
          >
            {text('连接与设备', 'Connection & Devices')}
            <span className="dsrc-tab-pill" data-tone={connectPill.tone}>
              {connectPill.text}
            </span>
          </button>
          <button
            ref={publicTabRef}
            type="button"
            role="tab"
            id="dsrc-tab-public"
            className="dsrc-tab"
            aria-selected={activeTab === 'public'}
            aria-controls="dsrc-panel-public"
            tabIndex={activeTab === 'public' ? 0 : -1}
            onClick={() => setActiveTab('public')}
            onKeyDown={onTabKeyDown}
          >
            {text('网络与公网', 'Network & Public')}
            <span className="dsrc-tab-pill" data-tone={publicPill.tone}>
              {publicPill.text}
            </span>
          </button>
        </div>
      ) : null}

      {state && statusError ? (
        <InlineNotice tone="warn" action={{ label: text('重试', 'Retry'), onClick: () => void refresh() }}>
          {text('状态更新失败，当前显示上次结果。', 'Status refresh failed; showing the last result. ')}
          {statusError}
        </InlineNotice>
      ) : null}
      {error && error !== state?.error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? (
        <div className="dsrc-panel-message" data-tone="info" role="status">
          {notice}
          {copyFallback !== null ? (
            <textarea
              className="dsrc-copy-fallback"
              readOnly
              aria-label={text('待复制内容，可全选复制', 'Text to copy')}
              value={copyFallback}
              onFocus={(event) => event.currentTarget.select()}
            />
          ) : null}
        </div>
      ) : null}

      {remote ? (
        <section
          className="dsrc-panel-message"
          aria-label={text('连接诊断', 'Connection diagnostics')}
          data-section="remote-diagnostics"
        >
          {remote.phase === 'reconnecting' || remote.phase === 'blocked' ? (
            <p role="status">{text(advise.zh, advise.en)}</p>
          ) : null}
          <div className="dsrc-action-with-feedback">
            <button
              type="button"
              className="dsrc-button"
              onClick={() => {
                void copy(remoteDiagnostics(remote), 'diagnostics')
              }}
            >
              {text('复制诊断摘要', 'Copy connection diagnostics')}
            </button>
            <ActionFeedback feedback={feedback} target="diagnostics" />
          </div>
        </section>
      ) : null}

      {activeTab === 'connect' || !state?.local ? (
        <div id="dsrc-panel-connect" role="tabpanel" aria-labelledby="dsrc-tab-connect">
          <div className={state?.local ? 'dsrc-panel' : 'dsrc-stack'}>
            <MainConnectionCard
              state={state}
              remote={remote}
              statusError={statusError}
              feedback={feedback}
              workingAction={workingAction}
              disabled={disabled}
              expired={expired}
              domainBlocked={domainBlocked}
              connectionState={connectionState}
              connectionLabel={connectionLabel}
              shown={shown}
              currentNode={currentNode}
              locale={locale}
              refresh={refresh}
              refreshCode={refreshCode}
              start={start}
              stopConnection={stopConnection}
              openPublic={openPublic}
              copy={copy}
              act={act}
            />
            <div className="dsrc-device-stack">
              {state ? <PairingRequestsSection state={state} disabled={disabled} act={act} locale={locale} /> : null}
              {state ? (
                <ServicePairingsSection
                  state={state}
                  disabled={disabled}
                  workingAction={workingAction}
                  workingNode={workingNode}
                  act={act}
                  locale={locale}
                />
              ) : null}
              {state ? <AuthorizedDevicesSection state={state} disabled={disabled} act={act} locale={locale} /> : null}
            </div>
            {state ? (
              <>
                {state.local ? (
                  <SummaryCard state={state} locale={locale} onOpenPublic={() => setActiveTab('public')} />
                ) : null}
                <HostCard
                  state={state}
                  remote={remote}
                  store={state?.local ? update : null}
                  feedback={feedback}
                  copy={copy}
                  locale={locale}
                  act={act}
                  disabled={disabled}
                />
              </>
            ) : null}
          </div>
        </div>
      ) : (
        <div id="dsrc-panel-public" role="tabpanel" aria-labelledby="dsrc-tab-public">
          {state ? (
            <PublicTab
              state={state}
              currentNode={currentNode}
              domainInput={domainInput}
              disabled={disabled}
              workingAction={workingAction}
              workingNode={workingNode}
              feedback={feedback}
              copy={copy}
              setPublicEnabled={setPublicEnabled}
              act={act}
              locale={locale}
            />
          ) : null}
        </div>
      )}
    </div>
  )
}
