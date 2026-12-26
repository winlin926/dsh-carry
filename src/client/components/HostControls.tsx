import type * as React from 'react'
import {
  localizedMessage,
  publicDomainHealth,
  resolveActivePublicChannel,
  type ClientLocale,
  type PublicNode,
  type Status,
} from '../model.js'
import { NameEditor, useInlineEdit } from './InlineEdit.js'
import { DeviceIcon, useText } from './Primitives.js'

interface HostControlsProps {
  state: Status
  currentNode: PublicNode | null
  disabled: boolean
  workingAction: string
  connectionState: string
  domainBlocked: boolean
  onOpenPublic: () => void
  start: () => void
  stopConnection: () => void
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  locale?: ClientLocale
}

export function HostControls({
  state,
  currentNode,
  disabled,
  workingAction,
  connectionState,
  domainBlocked,
  onOpenPublic,
  start,
  stopConnection,
  act,
  locale,
}: HostControlsProps): React.ReactElement {
  const text = useText(locale)
  const name = state.hostAlias?.trim() || state.node.name
  const editor = useInlineEdit()

  const { enabled } = state
  const keepAwake = Boolean(state.keepAwake)
  const awakeUnsupported = state.keepAwakeState?.supported === false
  const awakeError = localizedMessage(state.keepAwakeState?.errorLocalized, state.keepAwakeState?.error, locale)
  const awakeTone = keepAwake && enabled ? 'is-active' : keepAwake && !enabled ? 'is-armed' : ''

  const channel = resolveActivePublicChannel(state, currentNode, locale)
  const domain = channel?.id === 'domain' ? publicDomainHealth(state.publicUrlCheck) : 'ok'
  const relayPending = channel?.id === 'relay' && !state.serviceNode?.connected
  const lanBase = state.links?.[0]?.base
  let lanEndpoint = ''
  if (lanBase) {
    try {
      lanEndpoint = new URL(lanBase).host
    } catch {
      lanEndpoint = lanBase.replace(/^https?:\/\//, '').replace(/\/$/, '')
    }
  }
  const useLanOnly = !enabled && domainBlocked
  const status =
    connectionState === 'busy'
      ? text('正在处理…', 'Working…')
      : useLanOnly
        ? text('仅使用局域网', 'Use LAN only')
        : connectionState === 'error'
          ? text('连接异常', 'Connection error')
          : relayPending
            ? state.serviceNode?.lastError
              ? text('自建服务器已断开', 'Relay disconnected')
              : text('连接中…', 'Connecting…')
            : domain !== 'ok'
              ? domain === 'unverified'
                ? text('外网暂未验证', 'Public address unverified')
                : text('外网入口异常', 'Public access unavailable')
              : enabled
                ? channel
                  ? channel.ms !== undefined
                    ? `${channel.short} · ${channel.ms} ms`
                    : channel.short
                  : lanEndpoint
                    ? text(`局域网已就绪 · ${lanEndpoint}`, `LAN ready · ${lanEndpoint}`)
                    : text('局域网已就绪', 'LAN ready')
                : text('连接已关闭', 'Connection off')

  const awakeTip = text(
    '默认关闭。开启后在连接运行期间防止电脑自动休眠断连，仍可正常熄屏与锁屏；合盖或关闭连接后自动恢复系统默认休眠策略。',
    'Off by default. Prevents idle sleep while connected; screen still dims and locks normally. Closing the lid or turning off Remote Control restores default sleep.',
  )
  const awakeTitle = awakeError ? `${awakeTip}\n${awakeError}` : awakeTip

  return (
    <section
      className="dsrc-host"
      data-section="host"
      data-state={connectionState}
      aria-label={text('本机连接', 'This computer')}
    >
      <div className="dsrc-host-identity">
        <span className="dsrc-host-icon" aria-hidden="true">
          <DeviceIcon />
        </span>
        <div className="dsrc-host-info">
          {editor.editing ? (
            <NameEditor
              kind="host"
              name={name}
              disabled={disabled}
              editor={editor}
              locale={locale}
              onSave={(hostAlias) => act('preferences', { hostAlias })}
            />
          ) : (
            <button
              type="button"
              ref={editor.trigger}
              className="dsrc-host-name"
              disabled={disabled}
              aria-label={text('修改电脑名称，', 'Rename computer, ') + name}
              title={name}
              onClick={editor.begin}
            >
              <span>{name}</span>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m15 5 4 4M4 20l4.5-1L20 7.5a2.83 2.83 0 0 0-4-4L4.5 15z" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="dsrc-host-status"
            disabled={useLanOnly && disabled}
            onClick={useLanOnly ? () => void act('disablePublicAccess') : onOpenPublic}
            title={useLanOnly ? text('仅使用局域网', 'Use LAN only') : text('管理外网访问', 'Manage remote access')}
          >
            <span>{status}</span>
          </button>
        </div>
      </div>
      <div className="dsrc-host-actions">
        <div
          className={awakeTone ? `dsrc-host-awake ${awakeTone}` : 'dsrc-host-awake'}
          data-section="keep-awake"
          data-active={keepAwake && enabled ? 'true' : 'false'}
          title={awakeTitle}
        >
          <span className="dsrc-host-awake-label">
            <span>{keepAwake && !enabled ? text('防休眠 · 待命', 'Awake · Armed') : text('防休眠', 'Keep awake')}</span>
          </span>
          <label className="dsrc-switch-label" aria-label={text('防休眠开关', 'Toggle keep awake')}>
            <input
              type="checkbox"
              role="switch"
              data-action="toggle-keep-awake"
              aria-checked={keepAwake}
              checked={keepAwake}
              disabled={disabled || awakeUnsupported}
              onChange={(event) => {
                void act('keepAwake', { enabled: event.target.checked })
              }}
            />
            <span className="dsrc-switch" aria-hidden="true" />
          </label>
        </div>
        <span className="dsrc-host-divider" aria-hidden="true" />
        <button
          type="button"
          className={enabled ? 'dsrc-button dsrc-power' : 'dsrc-button dsrc-power dsrc-primary'}
          disabled={disabled}
          onClick={enabled ? stopConnection : start}
        >
          {enabled
            ? workingAction === 'stop'
              ? text('关闭中…', 'Stopping…')
              : text('关闭连接', 'Turn off')
            : workingAction === 'start'
              ? text('开启中…', 'Starting…')
              : domainBlocked
                ? text('配置域名', 'Set domain')
                : text('开启连接', 'Enable')}
        </button>
      </div>
    </section>
  )
}
