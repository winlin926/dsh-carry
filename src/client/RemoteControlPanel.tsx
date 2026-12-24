import * as React from 'react'
import { HostControls } from './components/HostControls.js'
import { MainConnectionCard, ConnectionLoading } from './components/MainConnectionCard.js'
import { MobileControlCenter } from './components/MobileControlCenter.js'
import { AuthorizedDevicesSection, QuickPublicBar } from './components/PairingAndDevices.js'
import { PanelHeader, type GlobalStatusBadge } from './components/PanelHeader.js'
import { CheckIcon, GitHubIcon, InlineNotice } from './components/Primitives.js'
import { PublicTab, type PublicMethodRowId } from './components/PublicTab.js'
import type { ClientLocale } from './model.js'
import { useRemotePanel, type UpdateManagerResolver } from './useRemotePanel.js'

export type { UpdateManagerResolver }

export interface PanelProps {
  manager: UpdateManagerResolver
  locale?: ClientLocale
}

export function RemoteControlPanel({ manager, locale }: PanelProps): React.ReactElement {
  const panel = useRemotePanel(manager, locale)
  const { text, state, remote, statusError, error, toast, showToast, copyFallback, copiedMainLink, feedback } = panel
  const { workingAction, workingNode, activeTab, setActiveTab, domainInput } = panel
  const { update, expired, domainBlocked, currentNode, connectionState, connectionLabel } = panel
  const { refresh, refreshCode, start, stopConnection, copy, act, clearError } = panel
  const [publicMethod, setPublicMethod] = React.useState<PublicMethodRowId | null>(null)
  const connectTabRef = React.useRef<HTMLButtonElement>(null)
  const publicTabRef = React.useRef<HTMLButtonElement>(null)

  const openPublicWithMethod = (method: PublicMethodRowId | null = null) => {
    setPublicMethod(method)
    setActiveTab('public')
    publicTabRef.current?.focus()
  }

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
    setPublicMethod(null)
    setActiveTab(next)
    ;(next === 'connect' ? connectTabRef : publicTabRef).current?.focus()
  }

  const disabled = !!workingAction || !!state?.busy
  const isMobileRemote = !!state && !state.local
  const isMobileOnline = Boolean(state?.enabled && !statusError && (remote === null || remote.phase === 'connected'))
  const mobileStatusLabel = isMobileOnline
    ? text('已连接', 'Connected')
    : remote?.phase === 'reconnecting'
      ? text('正在重连…', 'Reconnecting…')
      : connectionLabel

  const onlineCount = state ? state.devices.filter((device) => device.online).length : 0
  const pendingCount = state ? state.requests.length + (state.serviceNode?.pendingPairings.length ?? 0) : 0
  const globalStatus: GlobalStatusBadge | null = state?.local
    ? pendingCount > 0
      ? { cls: 'is-pending', text: text(`${pendingCount} 个待确认配对`, `${pendingCount} pending`) }
      : !state.enabled
        ? { cls: '', text: text('连接已关闭', 'Connection off') }
        : onlineCount > 0
          ? { cls: 'is-live', text: text(`${onlineCount} 台设备在线`, `${onlineCount} online`) }
          : { cls: 'is-live', text: text('等待手机扫码', 'Ready to scan') }
    : null

  const messages = (
    <>
      <div className={toast ? 'dsrc-toast is-open' : 'dsrc-toast'} role="status" aria-live="polite">
        {toast ? (
          <>
            <span className="dsrc-toast-icon" aria-hidden="true">
              <CheckIcon />
            </span>
            <span>{toast}</span>
          </>
        ) : null}
      </div>
      {state && statusError ? (
        <InlineNotice tone="warn" action={{ label: text('重试', 'Retry'), onClick: () => void refresh() }}>
          {text('状态更新失败，当前显示上次结果。', 'Status refresh failed; showing the last result. ')}
          {statusError}
        </InlineNotice>
      ) : null}
      {error && error !== state?.error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {copyFallback !== null ? (
        <div className="dsrc-panel-message" data-tone="info" role="status">
          {text('浏览器不允许自动复制，请选中下方内容手动复制。', 'Select the text below to copy it manually.')}
          <textarea
            className="dsrc-copy-fallback"
            readOnly
            aria-label={text('待复制内容，可全选复制', 'Text to copy')}
            value={copyFallback}
            onFocus={(event) => event.currentTarget.select()}
          />
        </div>
      ) : null}
    </>
  )

  if (isMobileRemote) {
    return (
      <div className="dsrc dsrc-mobile-root dsrc-m-mc" data-dsh-plugin="dsh-remote-connect">
        <header className="dsrc-m-head">
          <div className="dsrc-m-title-group">
            <h2>{text('远程控制', 'Remote Control')}</h2>
            {state?.version ? <span className="dsrc-ver-pill">{`v${state.version}`}</span> : null}
            <a
              className="dsrc-gh-icon-btn dsrc-m-gh-btn"
              href="https://github.com/winlin926/dsh-carry"
              target="_blank"
              rel="noopener noreferrer"
              title="GitHub"
              aria-label="GitHub"
            >
              <GitHubIcon />
            </a>
          </div>
          <span
            className={isMobileOnline ? 'dsrc-m-status-pill is-live' : 'dsrc-m-status-pill is-busy'}
            data-state={connectionState}
            role="status"
          >
            <span className="dsrc-m-status-dot" aria-hidden="true" />
            <span>{mobileStatusLabel}</span>
          </span>
        </header>

        {messages}
        <MobileControlCenter
          state={state}
          remote={remote}
          statusError={statusError}
          error={error}
          onClearError={clearError}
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
    <div className="dsrc dsrc-desktop" data-dsh-plugin="dsh-remote-connect">
      <PanelHeader
        version={state?.version}
        store={state?.local ? update : null}
        globalStatus={globalStatus}
        showToast={showToast}
        locale={locale}
      >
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
              onClick={() => openPublicWithMethod()}
              onKeyDown={onTabKeyDown}
            >
              {text('外网访问', 'Remote Access')}
            </button>
          </div>
        ) : null}
      </PanelHeader>
      <div className="dsrc-desktop-body" key={activeTab}>
        {messages}
        {!state ? (
          <ConnectionLoading statusError={statusError} refresh={refresh} locale={locale} />
        ) : activeTab === 'connect' ? (
          <div
            id="dsrc-panel-connect"
            className="dsrc-tabpanel-anim"
            role="tabpanel"
            aria-labelledby="dsrc-tab-connect"
          >
            <div className="dsrc-unified-home">
              <HostControls
                state={state}
                currentNode={currentNode}
                connectionState={connectionState}
                workingAction={workingAction}
                disabled={disabled}
                domainBlocked={domainBlocked}
                onOpenPublic={() => openPublicWithMethod()}
                start={domainBlocked ? () => openPublicWithMethod('domain') : start}
                stopConnection={stopConnection}
                act={act}
                locale={locale}
              />
              <div className="dsrc-unified-left">
                <MainConnectionCard
                  state={state}
                  workingAction={workingAction}
                  disabled={disabled}
                  expired={expired}
                  domainBlocked={domainBlocked}
                  connectionState={connectionState}
                  currentNode={currentNode}
                  copiedMainLink={copiedMainLink}
                  locale={locale}
                  refreshCode={refreshCode}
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
                  onOpenPublic={openPublicWithMethod}
                  act={act}
                  locale={locale}
                />
                <div className="dsrc-right-devices dsrc-devices-section">
                  <AuthorizedDevicesSection
                    state={state}
                    disabled={disabled}
                    workingAction={workingAction}
                    workingNode={workingNode}
                    copy={copy}
                    act={act}
                    locale={locale}
                  />
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div id="dsrc-panel-public" className="dsrc-tabpanel-anim" role="tabpanel" aria-labelledby="dsrc-tab-public">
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
          </div>
        )}
        {state?.local && state.usage && (
          <section style={{ fontSize: 13, lineHeight: 1.6, padding: '12px 4px', overflowWrap: 'anywhere' }}>
            <strong>{text('今日使用 · 本机', 'Today on this host')}</strong>
            {' · '}
            {text('浏览器', 'Browser')} {state.usage.browser ? '✓' : '—'} · Android App {state.usage.app ? '✓' : '—'}
            {state.usage.origin ? (
              <div>
                <p style={{ margin: '4px 0 8px' }}>
                  {text(
                    `帮助改进 Carry？允许后，今后打开手机主页时向 ${state.usage.origin} 发送日期、客户端类型和每日更换的随机码，用于统计活跃主机。服务器可见连接 IP。不发送对话或文件。可随时关闭。`,
                    `Help improve Carry? Future mobile page loads send the date, client type and a daily random code to ${state.usage.origin} to count active hosts. The server sees your IP. No chats or files. Turn off anytime.`,
                  )}
                </p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {[true, false].map((enabled) => (
                    <button
                      key={String(enabled)}
                      type="button"
                      className="dsrc-button"
                      aria-pressed={state.usage?.choice === enabled}
                      disabled={disabled || state.usage?.choice === enabled}
                      onClick={() => void act('usage', { enabled })}
                    >
                      {state.usage?.choice === enabled ? '✓ ' : ''}
                      {enabled ? text('允许共享', 'Allow sharing') : text('仅本机', 'Local only')}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <span> · {text('仅本机', 'Local only')}</span>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
