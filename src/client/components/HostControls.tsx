import type * as React from 'react'
import { resolveActivePublicChannel, type ClientLocale, type PublicNode, type Status } from '../model.js'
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
  const channel = resolveActivePublicChannel(state, currentNode, locale)
  const online = state.devices.filter((device) => device.online).length
  const route = channel?.short ?? text('局域网', 'LAN')
  const status =
    connectionState === 'busy'
      ? text('正在处理…', 'Working…')
      : connectionState === 'error'
        ? text('连接异常', 'Connection error')
        : enabled
          ? text(`${route}已开启`, `${route} enabled`)
          : domainBlocked
            ? text('需要配置域名', 'Domain required')
            : text('连接已关闭', 'Connection off')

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
            onClick={onOpenPublic}
            title={text('管理外网访问', 'Manage remote access')}
          >
            <span className="dsrc-dot" aria-hidden="true" />
            <span>
              {status}
              {enabled && online > 0 ? text(` · ${online} 台在线`, ` · ${online} online`) : ''}
            </span>
          </button>
        </div>
      </div>
      <div className="dsrc-host-actions">
        <label
          className="dsrc-switch-label"
          title={text('下次启动 DSH 时自动开启远程连接', 'Turn on Remote Control when DSH starts')}
        >
          <span>{text('随 DSH 启动', 'Start with DSH')}</span>
          <input
            type="checkbox"
            role="switch"
            aria-checked={state.autoStart}
            checked={state.autoStart}
            disabled={disabled}
            onChange={(event) => {
              void act('preferences', { autoStart: event.target.checked })
            }}
          />
          <span className="dsrc-switch" aria-hidden="true" />
        </label>
        <button
          type="button"
          className={enabled ? 'dsrc-button dsrc-power' : 'dsrc-button dsrc-power dsrc-primary'}
          disabled={disabled}
          onClick={enabled ? stopConnection : start}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth={2}
            aria-hidden="true"
          >
            <path d="M12 3v9M6.5 5.9a8.5 8.5 0 1 0 11 0" />
          </svg>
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
