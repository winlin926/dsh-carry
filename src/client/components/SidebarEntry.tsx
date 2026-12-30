import * as React from 'react'
import {
  clientText,
  command,
  remoteRuntime,
  requestManage,
  when,
  type ClientLocale,
  type ServicePairing,
} from '../model.js'
import { mobileSession } from '../mobile-session.js'
import { RemoteControlPanel, type PanelProps } from '../RemoteControlPanel.js'
import { isRemotePanelMounted, subscribeRemotePanelMounted } from '../useRemotePanel.js'
import { PanelIcon, useText } from './Primitives.js'

export interface Waiting {
  enabled: boolean
  busy?: boolean
  revision?: number
  node: { name: string; fingerprint: string; fingerprintGroups: string }
  requests: Array<{ id: string; name: string; via: 'lan' | 'public'; nodeConfirmed: boolean; expiresAt: number }>
  servicePairings?: ServicePairing[]
}

function canCheckPairings(): boolean {
  return document.hidden
    ? typeof Notification !== 'undefined' && Notification.permission === 'granted'
    : !isRemotePanelMounted()
}

/** Only an enabled gateway can receive requests. Older hosts lack the revision-based wait. */
export function watchLocalPairings(
  check: (signal: AbortSignal, since?: number) => Promise<Waiting>,
  receive: (state: Waiting) => void,
) {
  if ((globalThis as { __DSH_REMOTE_CONTROL__?: boolean }).__DSH_REMOTE_CONTROL__ === true) return
  let timer: ReturnType<typeof setTimeout> | undefined
  let current: AbortController | undefined
  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
    current?.abort()
    current = undefined
  }
  const read = async (since?: number) => {
    timer = undefined
    if (!canCheckPairings()) return
    const controller = new AbortController()
    current = controller
    let next: Waiting | undefined
    try {
      next = await check(controller.signal, since)
    } catch {
      // A restarted Host or a legacy version needs a new baseline.
    } finally {
      if (current === controller) current = undefined
    }
    if (controller.signal.aborted || !canCheckPairings()) return
    if (next) {
      if (since === undefined || next.revision !== since || !next.enabled) receive(next)
      if (!next.enabled && !next.busy) return
    }
    const revision = next?.enabled ? next.revision : undefined
    const delay = revision !== undefined ? 250 : document.hidden ? 10_000 : 2500
    timer = setTimeout(() => void read(revision), delay)
  }
  const refresh = () => {
    cancel()
    void read()
  }
  // When remote control is active and already waiting, refocusing the window does not interrupt the wait.
  const onFocus = () => {
    if (!current && timer === undefined) void read()
  }
  refresh()
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('focus', onFocus)
  const unsubscribePanel = subscribeRemotePanelMounted(refresh)
  return {
    refresh,
    stop() {
      cancel()
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', onFocus)
      unsubscribePanel()
    },
  }
}

/** Notify once per pending pairing request if DSH is hidden and browser notifications are already granted. */
export function notifyPendingPairings(
  waiting: Pick<Waiting, 'requests' | 'servicePairings'>,
  notifiedIds: Set<string>,
  locale?: Pick<ClientLocale, 'resolveText'>,
): void {
  const active = new Map<string, string>()
  for (const request of waiting.requests) active.set(`direct:${request.id}`, request.name)
  for (const pairing of waiting.servicePairings ?? []) active.set(`service:${pairing.requestId}`, pairing.deviceName)
  for (const existing of [...notifiedIds]) {
    if (!active.has(existing)) notifiedIds.delete(existing)
  }
  if (typeof document === 'undefined' || !document.hidden) return
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  for (const [key, deviceName] of active) {
    if (notifiedIds.has(key)) continue
    notifiedIds.add(key)
    try {
      new Notification(clientText(locale, '新的配对请求', 'New pairing request'), {
        body: clientText(
          locale,
          `「${deviceName}」请求连接这台电脑。`,
          `“${deviceName}” wants to connect to this computer.`,
        ),
        tag: `dsh-pairing:${key}`,
      })
    } catch {
      /* Ignore Notification constructor errors in restricted webviews. */
    }
  }
}

/** Pairing requests pop up on the computer as they arrive, so they are not missed while the panel is closed. */
export function PairingPrompt({
  waiting,
  onDone,
  locale,
}: {
  waiting: Waiting
  onDone: () => void
  locale?: ClientLocale
}): React.ReactElement {
  const text = useText(locale)
  const dialog = React.useRef<HTMLDialogElement>(null)
  const title = React.useRef<HTMLHeadingElement>(null)
  const [working, setWorking] = React.useState(false)
  const [error, setError] = React.useState('')
  const [ignoredKeys, setIgnoredKeys] = React.useState<ReadonlySet<string>>(() => new Set())
  const servicePairings = waiting.servicePairings ?? []
  // Prefer a request the operator has not dismissed yet; a newer request may follow an ignored one.
  const request = waiting.requests.find((item) => !ignoredKeys.has(`direct:${item.id}`))
  const servicePairing = request
    ? undefined
    : servicePairings.find((item) => !ignoredKeys.has(`service:${item.requestId}`))
  const totalWaiting = waiting.requests.length + servicePairings.length
  const activeKey = request ? `direct:${request.id}` : servicePairing ? `service:${servicePairing.requestId}` : ''

  React.useEffect(() => {
    const pending = new Set<string>([
      ...waiting.requests.map((item) => `direct:${item.id}`),
      ...(waiting.servicePairings ?? []).map((item) => `service:${item.requestId}`),
    ])
    setIgnoredKeys((previous) => {
      if (!previous.size) return previous
      let changed = false
      const next = new Set<string>()
      for (const key of previous) {
        if (pending.has(key)) next.add(key)
        else changed = true
      }
      return changed ? next : previous
    })
  }, [waiting.requests, waiting.servicePairings])

  React.useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (activeKey) {
      setError('')
      if (!element.open) element.showModal()
      title.current?.focus()
    } else if (element.open) element.close()
  }, [activeKey])

  const dismiss = () => {
    if (!activeKey) return
    setIgnoredKeys((previous) => {
      if (previous.has(activeKey)) return previous
      const next = new Set(previous)
      next.add(activeKey)
      return next
    })
  }

  const answer = async (decision: 'approve' | 'reject') => {
    if (!request && !servicePairing) return
    setWorking(true)
    setError('')
    // Approving confirms the same device name and host fingerprint the pairing page displayed; the
    // Host checks both again before the device cookie is issued.
    try {
      if (request) {
        await command(
          decision === 'approve'
            ? { action: 'approve', id: request.id, name: request.name, fingerprint: waiting.node.fingerprint }
            : { action: 'reject', id: request.id },
          locale,
        )
      } else if (servicePairing) {
        await command(
          {
            action: decision === 'approve' ? 'approveServicePairing' : 'rejectServicePairing',
            id: servicePairing.requestId,
          },
          locale,
        )
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : text('操作失败。', 'The request could not be processed.'))
    } finally {
      setWorking(false)
      onDone()
    }
  }

  return (
    <dialog
      className="dsrc-dialog dsrc-prompt"
      ref={dialog}
      aria-labelledby="dsrc-pairing-title"
      onCancel={(event) => {
        if (working) event.preventDefault()
        else dismiss()
      }}
    >
      {request || servicePairing ? (
        <div className="dsrc">
          <h2 id="dsrc-pairing-title" tabIndex={-1} ref={title}>
            {text('新的配对请求', 'New pairing request')}
          </h2>
          <p className="dsrc-prompt-device">{request ? request.name : servicePairing?.deviceName}</p>
          <p className="dsrc-note">
            {request
              ? request.via === 'public'
                ? `${text('外网入口', 'Public entry')} · ${text('安全指纹', 'Security fingerprint')} ${waiting.node.fingerprintGroups} · ${request.nodeConfirmed ? text('设备已确认', 'Device confirmed') : text('待设备确认', 'Waiting for device confirmation')}`
                : text('局域网配对请求', 'Local network pairing request')
              : `${text('自建服务器', 'Self-hosted server')} · ${text('过期时间', 'Expires')} ${when(servicePairing?.expiresAt ?? 0, locale)}`}
          </p>
          {servicePairing && waiting.node.fingerprintGroups ? (
            <div className="dsrc-fp-inline">
              <span>{text('安全指纹', 'Security fingerprint')}</span>
              <code dir="ltr">{waiting.node.fingerprintGroups}</code>
            </div>
          ) : null}
          <p className="dsrc-note">
            {text(
              '请核对设备名称。外网配对还需核对安全指纹。允许后，此设备与电脑权限相同，可管理设置、凭据和插件。请拒绝陌生请求。',
              'Check the device name. For remote access, also compare the security fingerprint. This device will have the same permissions as your computer, including access to settings, credentials, and plugins. Decline unexpected requests.',
            )}
          </p>
          {totalWaiting > 1 ? (
            <p className="dsrc-note">
              {text(`还有 ${totalWaiting - 1} 个请求在等待。`, `Other requests waiting: ${totalWaiting - 1}`)}
            </p>
          ) : null}
          {error ? (
            <div className="dsrc-error" role="alert">
              {error}
            </div>
          ) : null}
          <div className="dsrc-actions dsrc-prompt-actions">
            <button
              type="button"
              className="dsrc-button"
              disabled={working}
              onClick={() => {
                void answer('reject')
              }}
            >
              {text('拒绝', 'Decline')}
            </button>
            <button type="button" className="dsrc-button" disabled={working} onClick={dismiss}>
              {text('稍后处理', 'Later')}
            </button>
            <button
              type="button"
              className="dsrc-button dsrc-primary"
              disabled={working}
              onClick={() => {
                void answer('approve')
              }}
            >
              {text('允许连接', 'Allow connection')}
            </button>
          </div>
        </div>
      ) : null}
    </dialog>
  )
}

export function SidebarEntry({ manager, locale }: PanelProps): React.ReactElement {
  const text = useText(locale)
  const [open, setOpen] = React.useState(false)
  const dialog = React.useRef<HTMLDialogElement>(null)
  const [waiting, setWaiting] = React.useState<Waiting>({
    enabled: false,
    node: { name: '', fingerprint: '', fingerprintGroups: '' },
    requests: [],
    servicePairings: [],
  })

  React.useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    else if (!open && element.open) element.close()
  }, [open])

  React.useEffect(() => {
    const element = dialog.current
    const view = window.visualViewport
    if (!open || !element || !view) return
    // A soft keyboard shrinks the visual viewport without moving the layout viewport, so the dialog
    // is laid out against a height the keyboard then covers. Clamp it to what is actually visible.
    const resetLayout = () => {
      element.style.removeProperty('position')
      element.style.removeProperty('top')
      element.style.removeProperty('left')
      element.style.removeProperty('right')
      element.style.removeProperty('bottom')
      element.style.removeProperty('width')
      element.style.removeProperty('margin')
      element.style.removeProperty('max-height')
    }
    const sync = () => {
      if (view.height >= window.innerHeight - 80) {
        resetLayout()
        return
      }
      element.style.position = 'fixed'
      element.style.top = `${Math.round(view.offsetTop + 8)}px`
      element.style.left = '8px'
      element.style.right = '8px'
      element.style.bottom = 'auto'
      element.style.width = 'auto'
      element.style.margin = '0'
      element.style.maxHeight = `${Math.max(200, Math.round(view.height - 16))}px`
    }
    sync()
    view.addEventListener('resize', sync)
    view.addEventListener('scroll', sync)
    return () => {
      view.removeEventListener('resize', sync)
      view.removeEventListener('scroll', sync)
      resetLayout()
    }
  }, [open])

  const watcher = React.useRef<ReturnType<typeof watchLocalPairings>>(undefined)
  const notifiedIds = React.useRef(new Set<string>())
  React.useEffect(() => {
    watcher.current = watchLocalPairings(
      (signal, since) => requestManage<Waiting>({ action: 'requests', since }, locale, { signal }),
      (next) => {
        notifyPendingPairings(next, notifiedIds.current, locale)
        if (!document.hidden) setWaiting(next)
      },
    )
    return () => watcher.current?.stop()
  }, [locale])

  const label = text('远程控制', 'Remote Control')
  const pending = waiting.requests.length > 0 || (waiting.servicePairings?.length ?? 0) > 0

  return (
    <>
      <button
        type="button"
        className="dsrc-entry"
        title={pending ? text('远程控制 · 有配对请求', 'Remote Control · Pairing request pending') : label}
        aria-label={label}
        onPointerDown={() => {
          const runtime = remoteRuntime()
          if (runtime) mobileSession(runtime).prepare(locale)
        }}
        onClick={() => setOpen(true)}
      >
        <PanelIcon />
        {pending ? <span className="dsrc-entry-dot" /> : null}
      </button>
      <dialog
        className="dsrc-dialog"
        ref={dialog}
        aria-label={label}
        onClose={(event) => {
          if (event.target === event.currentTarget) setOpen(false)
        }}
        onCancel={(event) => {
          if (event.target === event.currentTarget) {
            event.stopPropagation()
            setOpen(false)
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            if (event.defaultPrevented || event.nativeEvent.isComposing) return
            event.stopPropagation()
            setOpen(false)
          }
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            const r = event.currentTarget.getBoundingClientRect()
            if (
              event.clientX < r.left ||
              event.clientX > r.right ||
              event.clientY < r.top ||
              event.clientY > r.bottom
            ) {
              setOpen(false)
            }
          }
        }}
      >
        <button
          type="button"
          className="dsrc-close"
          aria-label={text('关闭远程控制面板', 'Close Remote Control panel')}
          onClick={() => setOpen(false)}
        >
          <svg
            viewBox="0 0 20 20"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="m5 5 10 10M5 15 15 5" />
          </svg>
        </button>
        {open ? <RemoteControlPanel manager={manager} locale={locale} /> : null}
      </dialog>
      <PairingPrompt
        waiting={waiting}
        locale={locale}
        onDone={() => {
          watcher.current?.refresh()
        }}
      />
    </>
  )
}
