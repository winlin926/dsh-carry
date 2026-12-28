import * as React from 'react'
import { clientText, command, remoteRuntime, when, type ClientLocale, type ServicePairing } from '../model.js'
import { mobileSession } from '../mobile-session.js'
import { RemoteControlPanel, type PanelProps } from '../RemoteControlPanel.js'
import { isRemotePanelMounted, subscribeRemotePanelMounted } from '../useRemotePanel.js'
import { PanelIcon, useText } from './Primitives.js'

export interface Waiting {
  enabled: boolean
  node: { name: string; fingerprint: string; fingerprintGroups: string }
  requests: Array<{ id: string; name: string; via: 'lan' | 'public'; nodeConfirmed: boolean; expiresAt: number }>
  servicePairings?: ServicePairing[]
}

function canCheckPairings(): boolean {
  return document.hidden
    ? typeof Notification !== 'undefined' && Notification.permission === 'granted'
    : !isRemotePanelMounted()
}

/** The panel polls only in the foreground. Hidden pages need just the lightweight requests endpoint. */
export function watchLocalPairings(check: () => void): (() => void) | undefined {
  if ((globalThis as { __DSH_REMOTE_CONTROL__?: boolean }).__DSH_REMOTE_CONTROL__ === true) return
  let timer: ReturnType<typeof setInterval> | undefined
  const sync = () => {
    clearInterval(timer)
    if (!canCheckPairings()) return
    if (!document.hidden) check()
    timer = setInterval(
      () => {
        if (canCheckPairings()) check()
      },
      document.hidden ? 10_000 : 2500,
    )
  }
  sync()
  document.addEventListener('visibilitychange', sync)
  const unsubscribePanel = subscribeRemotePanelMounted(sync)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', sync)
    unsubscribePanel()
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
      new Notification(clientText(locale, '新的手机配对请求', 'New phone pairing request'), {
        body: clientText(
          locale,
          `「${deviceName}」正在等待本机确认连接。`,
          `"${deviceName}" is waiting for approval on this computer.`,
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
                ? `${text('外网入口', 'Public entry')} · ${text('主机指纹', 'Host fingerprint')} ${waiting.node.fingerprintGroups} · ${request.nodeConfirmed ? text('手机已确认本机', 'Confirmed on the phone') : text('手机尚未确认本机', 'Waiting for phone confirmation')}`
                : text('局域网配对请求', 'Local network pairing request')
              : `${text('自建服务器', 'Self-hosted server')} · ${text('过期时间', 'Expires')} ${when(servicePairing?.expiresAt ?? 0, locale)}`}
          </p>
          {servicePairing && waiting.node.fingerprintGroups ? (
            <div className="dsrc-fp-inline">
              <span>{text('主机指纹', 'Host fingerprint')}</span>
              <code dir="ltr">{waiting.node.fingerprintGroups}</code>
            </div>
          ) : null}
          <p className="dsrc-note">
            {text(
              '请核对设备名。外网配对还要核对主机指纹。允许后，这台设备拥有与本机相同的权限，可以管理设置、凭据和插件。不是你发起的请求请拒绝。',
              'Check the device name. For a public connection, also compare the host fingerprint. Approval grants the same permissions as on this computer, including access to settings, credentials, and plugins. Decline requests you did not initiate.',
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

  const checking = React.useRef<{ hidden: boolean } | null>(null)
  const notifiedIds = React.useRef(new Set<string>())
  const check = React.useCallback(async () => {
    if (!canCheckPairings() || checking.current?.hidden === document.hidden) return
    const request = { hidden: document.hidden }
    checking.current = request
    try {
      const next = (await command({ action: 'requests' }, locale)) as unknown as Waiting
      if (checking.current !== request || request.hidden !== document.hidden) return
      notifyPendingPairings(next, notifiedIds.current, locale)
      if (!document.hidden && !isRemotePanelMounted()) setWaiting(next)
    } catch {
      /* the Host is restarting: ask again on the next tick */
    } finally {
      if (checking.current === request) checking.current = null
    }
  }, [locale])
  React.useEffect(() => {
    const stop = watchLocalPairings(check)
    return () => {
      checking.current = null
      stop?.()
    }
  }, [check])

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
          void check()
        }}
      />
    </>
  )
}
