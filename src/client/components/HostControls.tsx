import * as React from 'react'
import {
  localizedMessage,
  resolveActivePublicChannel,
  type ClientLocale,
  type PublicNode,
  type Status,
} from '../model.js'
import { NameEditor, useInlineEdit } from './InlineEdit.js'
import { DeviceIcon, InfoIcon, useText } from './Primitives.js'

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
  const [awakeTipOpen, setAwakeTipOpen] = React.useState(false)
  const awakeTipRef = React.useRef<HTMLSpanElement>(null)

  React.useEffect(() => {
    if (!awakeTipOpen) return
    const onOutsideClick = (event: MouseEvent) => {
      if (awakeTipRef.current && event.target instanceof Node && awakeTipRef.current.contains(event.target)) return
      setAwakeTipOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setAwakeTipOpen(false)
      awakeTipRef.current?.querySelector('button')?.focus()
    }
    document.addEventListener('click', onOutsideClick, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('click', onOutsideClick, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [awakeTipOpen])

  const { enabled } = state
  const keepAwake = Boolean(state.keepAwake)
  const awakeUnsupported = state.keepAwakeState?.supported === false
  const awakeError = localizedMessage(state.keepAwakeState?.errorLocalized, state.keepAwakeState?.error, locale)
  const awakeTone = keepAwake && enabled ? 'is-active' : keepAwake && !enabled ? 'is-armed' : ''

  const channel = resolveActivePublicChannel(state, currentNode, locale)
  const status =
    connectionState === 'busy'
      ? text('正在处理…', 'Working…')
      : connectionState === 'error'
        ? text('连接异常', 'Connection error')
        : enabled
          ? channel
            ? channel.ms !== undefined
              ? `${channel.short} · ${channel.ms} ms`
              : channel.short
            : text('局域网已就绪', 'LAN ready')
          : domainBlocked
            ? text('需要配置域名', 'Domain required')
            : text('连接已关闭', 'Connection off')

  const baseTipText = text(
    '默认关闭。开启后在连接运行期间防止电脑自动休眠断连，仍可正常熄屏与锁屏；合盖或关闭连接后自动恢复系统默认休眠策略。',
    'Off by default. Prevents idle sleep while connected; screen still dims and locks normally. Closing the lid or turning off Remote Control restores default sleep.',
  )
  const tipText = awakeError ? `${baseTipText}\n${awakeError}` : baseTipText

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
            <span>{status}</span>
          </button>
        </div>
      </div>
      <div className="dsrc-host-actions">
        <div
          className={awakeTone ? `dsrc-host-awake ${awakeTone}` : 'dsrc-host-awake'}
          data-section="keep-awake"
          data-active={keepAwake && enabled ? 'true' : 'false'}
        >
          <span className="dsrc-host-awake-label">
            <span>{keepAwake && !enabled ? text('防休眠 · 待命', 'Awake · Armed') : text('防休眠', 'Keep awake')}</span>
          </span>
          <span className="dsrc-awake-tip-wrap" ref={awakeTipRef}>
            <button
              type="button"
              className="dsrc-awake-tip-btn"
              aria-label={text('防休眠说明', 'About keep awake')}
              aria-expanded={awakeTipOpen}
              onClick={(event) => {
                event.stopPropagation()
                setAwakeTipOpen((open) => !open)
              }}
            >
              <InfoIcon />
            </button>
            {awakeTipOpen ? (
              <span className="dsrc-awake-popover" role="tooltip">
                {tipText}
              </span>
            ) : null}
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
                setAwakeTipOpen(false)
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
