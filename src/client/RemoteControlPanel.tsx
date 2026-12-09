import * as React from 'react'
import { MainConnectionCard } from './components/MainConnectionCard.js'
import { MobileControlCenter } from './components/MobileControlCenter.js'
import {
  AuthorizedDevicesSection,
  PairingRequestsSection,
  QuickPublicBar,
  ServicePairingsSection,
} from './components/PairingAndDevices.js'
import { PanelHeader } from './components/PanelHeader.js'
import { InlineNotice } from './components/Primitives.js'
import { PublicTab, type PublicMethodRowId } from './components/PublicTab.js'
import { routeName, type ClientLocale } from './model.js'
import { useRemotePanel, type UpdateManagerResolver } from './useRemotePanel.js'

export type { UpdateManagerResolver }

export interface PanelProps {
  manager: UpdateManagerResolver
  locale?: ClientLocale
}

/** Desktop renders the unified Apple Sheet + Settings-style Remote Access tab; phones render the 3-card Mobile Control Center. */
export function RemoteControlPanel({ manager, locale }: PanelProps): React.ReactElement {
  const panel = useRemotePanel(manager, locale)
  const { text, state, remote, statusError, error, notice, toast, showToast, copyFallback, feedback } = panel
  const { workingAction, workingNode, activeTab, setActiveTab, domainInput } = panel
  const { update, expired, domainBlocked, currentNode, connectionState, connectionLabel } = panel
  const { refresh, refreshCode, start, stopConnection, copy, act } = panel
  const [publicMethod, setPublicMethod] = React.useState<PublicMethodRowId | null>(null)
  const connectTabRef = React.useRef<HTMLButtonElement>(null)
  const publicTabRef = React.useRef<HTMLButtonElement>(null)

  const openPublicWithMethod = React.useCallback(
    (method?: string) => {
      if (
        method === 'tailscale' ||
        method === 'cloudflared' ||
        method === 'domain' ||
        method === 'relay' ||
        method === 'proxy'
      ) {
        setPublicMethod(method)
      } else {
        setPublicMethod(null)
      }
      setActiveTab('public')
      if (method === 'domain') {
        setTimeout(() => {
          domainInput.current?.focus({ preventScroll: true })
        }, 60)
      }
    },
    [domainInput, setActiveTab],
  )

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
  const activeRoute = routeName(remote?.route, locale)
  const subtitle = remote
    ? activeRoute
      ? `${text('当前线路', 'Active route')} · ${activeRoute}`
      : remote.entry
        ? `${text('连接入口', 'Entry')} · ${remote.entry === 'lan' ? text('局域网', 'Local network') : text('公网', 'Public')}`
        : text('用手机浏览器继续电脑上的会话与审批。', 'Continue your sessions and review approvals on your phone.')
    : ''

  const isMobileRemote = !!state && !state.local

  const toastBanner = (
    <div className={toast ? 'dsrc-toast is-open' : 'dsrc-toast'} role="status" aria-live="polite">
      {toast}
    </div>
  )

  if (isMobileRemote) {
    return (
      <div className="dsrc dsrc-mobile-root" data-dsh-plugin="dsh-remote-connect">
        {toastBanner}
        <header className="dsrc-head">
          <div className="dsrc-head-left">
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
      {toastBanner}
      <PanelHeader
        state={state}
        currentNode={currentNode}
        store={state?.local ? update : null}
        connectionState={connectionState}
        workingAction={workingAction}
        disabled={disabled}
        onOpenPublic={() => openPublicWithMethod()}
        act={act}
        showToast={showToast}
        locale={locale}
      />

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
            {text('外网访问', 'Remote Access')}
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

      {activeTab === 'connect' || !state?.local ? (
        <div id="dsrc-panel-connect" className="dsrc-tabpanel-anim" role="tabpanel" aria-labelledby="dsrc-tab-connect">
          {state?.local ? (
            <div className="dsrc-unified-home">
              <div className="dsrc-unified-left">
                <MainConnectionCard
                  state={state}
                  remote={remote}
                  statusError={statusError}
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
                  openPublic={openPublicWithMethod}
                  copy={copy}
                  act={act}
                />
              </div>
              <div className="dsrc-unified-right">
                <QuickPublicBar
                  state={state}
                  currentNode={currentNode}
                  disabled={disabled}
                  workingAction={workingAction}
                  onOpenPublic={() => openPublicWithMethod()}
                  act={act}
                  locale={locale}
                />
                <div className="dsrc-right-devices">
                  <PairingRequestsSection state={state} disabled={disabled} act={act} locale={locale} />
                  <ServicePairingsSection
                    state={state}
                    disabled={disabled}
                    workingAction={workingAction}
                    workingNode={workingNode}
                    act={act}
                    locale={locale}
                  />
                  <AuthorizedDevicesSection state={state} disabled={disabled} copy={copy} act={act} locale={locale} />
                </div>
              </div>
            </div>
          ) : (
            <div className="dsrc-unified-home dsrc-unified-loading">
              <MainConnectionCard
                state={state}
                remote={remote}
                statusError={statusError}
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
                openPublic={openPublicWithMethod}
                copy={copy}
                act={act}
              />
            </div>
          )}
        </div>
      ) : (
        <div id="dsrc-panel-public" className="dsrc-tabpanel-anim" role="tabpanel" aria-labelledby="dsrc-tab-public">
          {state ? (
            <PublicTab
              state={state}
              currentNode={currentNode}
              domainInput={domainInput}
              initialMethod={publicMethod}
              disabled={disabled}
              workingAction={workingAction}
              workingNode={workingNode}
              copy={copy}
              act={act}
              locale={locale}
            />
          ) : null}
        </div>
      )}
    </div>
  )
}
