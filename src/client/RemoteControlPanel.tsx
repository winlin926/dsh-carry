import * as React from 'react'
import { HostControls } from './components/HostControls.js'
import { MainConnectionCard, ConnectionLoading } from './components/MainConnectionCard.js'
import { MobileControlCenter } from './components/MobileControlCenter.js'
import { AuthorizedDevicesSection, QuickPublicBar } from './components/PairingAndDevices.js'
import { PanelHeader, type GlobalStatusBadge } from './components/PanelHeader.js'
import { CheckIcon, InlineNotice } from './components/Primitives.js'
import { PublicTab, type PublicMethodRowId } from './components/PublicTab.js'
import type { RemoteRuntime } from '../remote-runtime.js'
import { mobileSession } from './mobile-session.js'
import { keepAwakeFeedback } from './panel-feedback.js'
import { remoteRuntime, type ClientLocale, type Status } from './model.js'
import { usePanelNotices, useRemotePanel, type UpdateManagerResolver } from './useRemotePanel.js'

export type { UpdateManagerResolver }

export interface PanelProps {
  manager: UpdateManagerResolver
  locale?: ClientLocale
}

function UsageConsentDialog({
  open,
  disabled,
  titleLead,
  titleBody,
  subtitle,
  allowLabel,
  declineLabel,
  onAllow,
  onDecline,
}: {
  open: boolean
  disabled: boolean
  titleLead: string
  titleBody: string
  subtitle: string
  allowLabel: string
  declineLabel: string
  onAllow: () => void
  onDecline: () => void
}): React.ReactElement | null {
  const dialogRef = React.useRef<HTMLDialogElement>(null)
  const allowRef = React.useRef<HTMLButtonElement>(null)
  const titleId = React.useId()
  const descId = React.useId()

  React.useEffect(() => {
    const el = dialogRef.current
    if (!open || !el) return
    const opener = document.activeElement
    if (typeof el.showModal === 'function') {
      if (!el.open) el.showModal()
    } else {
      el.setAttribute('open', '')
    }
    allowRef.current?.focus()
    return () => {
      if (el.open) el.close?.()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [open])

  if (!open) return null

  return (
    <dialog
      ref={dialogRef}
      className="dsrc-confirm-dialog dsrc-usage-dialog"
      data-section="usage-consent"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (!disabled) onDecline()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        if (!disabled) onDecline()
      }}
      onClick={(event) => {
        if (disabled || event.target !== event.currentTarget) return
        const el = dialogRef.current
        if (!el) return
        const rect = el.getBoundingClientRect()
        const outside =
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        if (outside) onDecline()
      }}
    >
      <div className="dsrc-usage-modal-body">
        <h3 id={titleId} className="dsrc-usage-title">
          {titleLead}
          <br />
          {titleBody}
        </h3>
        <p id={descId} className="dsrc-usage-sub">
          {subtitle}
        </p>
        <div className="dsrc-usage-actions">
          <button
            ref={allowRef}
            type="button"
            className="dsrc-usage-btn is-primary"
            data-action="usage-allow"
            disabled={disabled}
            onClick={onAllow}
          >
            {allowLabel}
          </button>
          <button
            type="button"
            className="dsrc-usage-btn"
            data-action="usage-decline"
            disabled={disabled}
            onClick={onDecline}
          >
            {declineLabel}
          </button>
        </div>
      </div>
    </dialog>
  )
}

export function shouldShowTopError(
  error: string,
  state: Pick<Status, 'error'> | null,
  activeTab: 'connect' | 'public',
  identityChanged: boolean,
): boolean {
  if (!error) return false
  if (activeTab !== 'connect') return true
  if (!state || identityChanged) return true
  return error !== state.error
}

function PanelMessages({
  text,
  toast,
  error,
  copyFallback,
  hasState,
  statusError,
  refresh,
}: Pick<ReturnType<typeof usePanelNotices>, 'text' | 'toast' | 'error' | 'copyFallback'> & {
  hasState: boolean
  statusError: string
  refresh?: () => void
}) {
  return (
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
      {statusError ? (
        <InlineNotice tone="warn" action={refresh && { label: text('重试', 'Retry'), onClick: () => void refresh() }}>
          {hasState && text('状态更新失败，当前显示上次结果。', 'Status refresh failed. Showing the last result. ')}
          {statusError}
        </InlineNotice>
      ) : null}
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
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
}

export function RemoteControlPanel(props: PanelProps): React.ReactElement {
  const runtime = remoteRuntime()
  return runtime ? <PhonePanel runtime={runtime} locale={props.locale} /> : <HostPanel {...props} />
}

function PhonePanel({ runtime, locale }: { runtime: RemoteRuntime; locale?: ClientLocale }) {
  const session = mobileSession(runtime)
  const subscribe = React.useCallback((fn: () => void) => session.subscribe(fn, locale), [session, locale])
  const { state, remote, workingAction, statusError } = React.useSyncExternalStore(
    subscribe,
    session.getSnapshot,
    session.getSnapshot,
  )
  const notices = usePanelNotices(locale)
  const { mounted, text, setError, showToast } = notices
  const act = async (action: string, fields: Record<string, unknown> = {}) => {
    notices.clearError()
    notices.setCopyFallback(null)
    try {
      const result = await session.act(action, fields)
      if (!result) return false
      if (mounted.current && 'node' in result) {
        if (action === 'keepAwake') keepAwakeFeedback(fields.enabled === true, result, { text, locale, showToast })
        if (action === 'renameSelf') showToast(text('设备名称已更新。', 'Device renamed.'))
      }
      return true
    } catch (error) {
      if (mounted.current) setError(error instanceof Error ? error.message : text('操作失败。', 'Action failed.'))
      return false
    }
  }
  return (
    <MobileControlCenter
      state={state}
      remote={remote}
      runtime={runtime}
      statusError={statusError}
      error={notices.error}
      onClearError={notices.clearError}
      disabled={!state || state.busy || !!workingAction || !!statusError || remote.phase !== 'connected'}
      workingAction={workingAction}
      feedback={notices.feedback}
      copy={notices.copy}
      act={act}
      locale={locale}
    >
      <PanelMessages
        {...notices}
        hasState={!!state}
        statusError={statusError}
        refresh={session.ended ? undefined : session.refresh}
      />
    </MobileControlCenter>
  )
}

function HostPanel({ manager, locale }: PanelProps): React.ReactElement {
  const panel = useRemotePanel(manager, locale)
  const { text, state, statusError, error, toast, showToast, copyFallback, copiedMainLink, feedback } = panel
  const { workingAction, workingNode, activeTab, setActiveTab, domainInput } = panel
  const { update, expired, domainBlocked, currentNode, connectionState } = panel
  const { refresh, refreshCode, start, stopConnection, copy, act, clearError } = panel
  const [publicMethod, setPublicMethod] = React.useState<PublicMethodRowId | null>(null)
  const [usageDismissed, setUsageDismissed] = React.useState(false)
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
  const usagePromptOpen = Boolean(
    !usageDismissed && state?.local && state.usage?.origin && (state.usage.prompt ?? state.usage.choice === undefined),
  )
  const decideUsage = (enabled: boolean) => {
    setUsageDismissed(true)
    void act('usage', { enabled })
  }
  const onlineCount = state ? state.devices.filter((device) => device.online).length : 0
  const pendingCount = state ? state.requests.length + (state.serviceNode?.pendingPairings.length ?? 0) : 0
  const globalStatus: GlobalStatusBadge | null = state?.local
    ? pendingCount > 0
      ? { cls: 'is-pending', text: text(`${pendingCount} 个待确认配对`, `${pendingCount} pending`) }
      : !state.enabled
        ? { cls: '', text: text('连接已关闭', 'Connection off') }
        : onlineCount > 0
          ? { cls: 'is-live', text: text(`${onlineCount} 台设备在线`, `${onlineCount} online`) }
          : state.qr
            ? { cls: 'is-live', text: text('等待手机扫码', 'Ready to scan') }
            : null
    : null

  const messages = (
    <PanelMessages
      text={text}
      toast={toast}
      hasState={!!state}
      statusError={state ? statusError : ''}
      refresh={refresh}
      copyFallback={copyFallback}
      error={
        (!state?.local || activeTab !== 'public') &&
        shouldShowTopError(error, state, activeTab, !!currentNode?.identityChange)
          ? error
          : ''
      }
    />
  )

  if (state && !state.local) {
    return (
      <MobileControlCenter
        state={state}
        remote={null}
        statusError={statusError}
        error={error}
        onClearError={clearError}
        disabled={disabled}
        workingAction={workingAction}
        feedback={feedback}
        copy={copy}
        act={act}
        locale={locale}
      >
        {messages}
      </MobileControlCenter>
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
              actionError={error}
              disabled={disabled}
              workingAction={workingAction}
              workingNode={workingNode}
              copy={copy}
              act={act}
              locale={locale}
            />
          </div>
        )}
      </div>
      <UsageConsentDialog
        open={usagePromptOpen}
        disabled={disabled}
        titleLead={text('感谢您使用 DSH Carry！', 'Thanks for using DSH Carry! ')}
        titleBody={text('愿意帮助我们把它做得更好吗？', 'Would you like to help us improve it?')}
        subtitle={text('仅用于匿名日活统计。', 'Only used for anonymous daily active user statistics.')}
        allowLabel={text('好的', 'Sure')}
        declineLabel={text('暂不', 'Not now')}
        onAllow={() => decideUsage(true)}
        onDecline={() => decideUsage(false)}
      />
    </div>
  )
}
