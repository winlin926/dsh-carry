import { manualCheckRecovered, manualCheckTarget, panelFeedback } from './panel-feedback.js'
import * as React from 'react'
import { useText } from './components/Primitives.js'
import { activeAtLabel, checkedAtLabel, command, copyText, type ClientLocale, type Status } from './model.js'
import { PluginUpdate, type PluginManagerFace } from './plugin-update.js'

const PACKAGE_NAME = '@winlin926/dsh-carry'
const CONNECTION_ACTIONS = new Set([
  'start',
  'stop',
  'switch',
  'quickPublicStart',
  'quickPublicStop',
  'activatePublicDomain',
  'disablePublicAccess',
])

export function isConnectionAction(action: string): boolean {
  return CONNECTION_ACTIONS.has(action)
}

/**
 * One update card per page: the check cache has to survive closing and reopening the panel, which
 * unmounts the component but keeps the module alive.
 */
let updateStore: PluginUpdate | null = null
let hostVersion: string | null = null
let mountedPanelCount = 0
const panelMountListeners = new Set<() => void>()

export function isRemotePanelMounted(): boolean {
  return mountedPanelCount > 0
}

export function setRemotePanelMounted(mounted: boolean): void {
  const wasMounted = mountedPanelCount > 0
  mountedPanelCount = Math.max(0, mountedPanelCount + (mounted ? 1 : -1))
  if (wasMounted !== mountedPanelCount > 0) {
    for (const listener of panelMountListeners) listener()
  }
}

export function subscribeRemotePanelMounted(listener: () => void): () => void {
  panelMountListeners.add(listener)
  return () => {
    panelMountListeners.delete(listener)
  }
}

/** The plugin manager arrives after the panel mounts (or never), so the prop is a live resolver. */
export type UpdateManagerResolver = {
  (): PluginManagerFace | null
  subscribe?(notify: () => void): (() => void) | undefined
}

type Tab = 'connect' | 'public'

type ConnectionState = 'loading' | 'ready' | 'busy' | 'blocked' | 'error' | 'off'

export function statusSnapshotKey(state: Status | null, now = Date.now()): string {
  if (!state) return ''
  const certificate = state.certificate?.expiresAt
  const lanCertificate = state.lanTls?.expiresAt
  const qrSig = state.qr ? [state.qr.length, state.qr.slice(-24)] : null
  return JSON.stringify([
    { ...state, qr: qrSig },
    state.devices.map((device) => activeAtLabel(device.lastSeenAt, now)),
    state.publicNodes?.list.map((node) => checkedAtLabel(node.lastCheckAt, now)),
    !!state.expiresAt && now >= state.expiresAt,
    !!certificate && now >= certificate,
    !!lanCertificate && now >= lanCertificate,
    !!lanCertificate && lanCertificate - now <= 30 * 24 * 3600_000,
  ])
}

export function panelPollIntervalMs(state: Status | null, working: boolean): number | undefined {
  if (state && !state.enabled && !state.busy && !working && (state.phase === 'off' || state.phase === 'error')) return
  if (
    state?.phase === 'ready' &&
    !state.busy &&
    !working &&
    state.requests.length === 0 &&
    (state.serviceNode?.pendingPairings.length ?? 0) === 0
  ) {
    return 5_000
  }
  return 2_000
}

export function usePanelNotices(locale?: ClientLocale) {
  const text = useText(locale)
  const [error, setError] = React.useState('')
  const [toast, setToast] = React.useState('')
  const [copyFallback, setCopyFallback] = React.useState<string | null>(null)
  const [copiedMainLink, setCopiedMainLink] = React.useState(false)
  const [feedback, setFeedback] = React.useState<{ target: string; text: string } | null>(null)
  const toastTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const copiedTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const showToast = React.useCallback((message: string, durationMs = 2600) => {
    clearTimeout(toastTimer.current)
    setToast(message)
    if (!message) return
    toastTimer.current = setTimeout(() => setToast(''), durationMs)
  }, [])

  const feedbackTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const confirmAction = (target: string, label: string) => {
    clearTimeout(feedbackTimer.current)
    setFeedback({ target, text: label })
    feedbackTimer.current = setTimeout(() => setFeedback(null), 2200)
  }
  const mounted = React.useRef(true)
  const clearError = React.useCallback(() => {
    if (mounted.current) setError('')
  }, [])
  React.useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      clearTimeout(toastTimer.current)
      clearTimeout(copiedTimer.current)
      clearTimeout(feedbackTimer.current)
    }
  }, [])
  const copy = async (value: string, target: string) => {
    setFeedback(null)
    setCopyFallback(null)
    const copied = await copyText(value)
    if (!mounted.current) return
    if (copied) {
      if (target === 'main-url') {
        setCopiedMainLink(true)
        clearTimeout(copiedTimer.current)
        copiedTimer.current = setTimeout(() => {
          if (mounted.current) setCopiedMainLink(false)
        }, 1600)
        return
      }
      if (target === 'diagnostics') return confirmAction(target, text('已复制', 'Copied'))
      const message =
        target === 'fingerprint'
          ? text('已复制安全指纹', 'Fingerprint copied')
          : target.startsWith('pub-')
            ? text('已复制外网地址，已配对设备可直接打开', 'Public URL copied. Paired devices can open it directly.')
            : text('已复制', 'Copied')
      showToast(message, 2200)
      return
    }
    setCopyFallback(value)
  }

  return {
    text,
    mounted,
    error,
    setError,
    clearError,
    toast,
    showToast,
    copyFallback,
    setCopyFallback,
    copiedMainLink,
    feedback,
    copy,
  }
}

export function useRemotePanel(manager: UpdateManagerResolver, locale?: ClientLocale) {
  const {
    text,
    mounted,
    error,
    setError,
    clearError,
    toast,
    showToast,
    copyFallback,
    setCopyFallback,
    copiedMainLink,
    feedback,
    copy,
  } = usePanelNotices(locale)
  // Polling belongs to the mount. Replacing the locale must not invalidate an in-flight action.
  const localeRef = React.useRef(locale)
  localeRef.current = locale
  const textRef = React.useRef(text)
  textRef.current = text
  const [panelStatus, setPanelStatus] = React.useState({ state: null as Status | null, statusError: '', key: '' })
  const { state, statusError } = panelStatus
  const displayed = React.useRef(panelStatus)
  const updateStatus = React.useCallback((state: Status | null, statusError = displayed.current.statusError) => {
    const key = statusSnapshotKey(state)
    if (displayed.current.key === key && displayed.current.statusError === statusError) return false
    const next = { state, statusError, key }
    displayed.current = next
    setPanelStatus(next)
    return true
  }, [])
  /** Target of a failed manual public-URL check; its red notice is dropped as soon as status shows it healthy. */
  const manualCheck = React.useRef<string | null>(null)
  const [workingAction, setWorkingAction] = React.useState('')
  const [workingNode, setWorkingNode] = React.useState('')
  const [activeTab, setActiveTab] = React.useState<Tab>('connect')
  const pollTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const pending = React.useRef<number | null>(null)
  const revision = React.useRef(0)
  const acting = React.useRef(false)
  const renewing = React.useRef(false)

  const renewExpired = React.useCallback(
    (state: Status | null) => {
      if (
        !state?.local ||
        !state.enabled ||
        !state.expiresAt ||
        Date.now() < state.expiresAt ||
        state.busy ||
        acting.current ||
        renewing.current ||
        state.requests.length ||
        state.serviceNode?.pendingPairings.length
      )
        return

      renewing.current = true
      const ticket = ++revision.current
      void command({ action: 'refresh' }, localeRef.current)
        .then(
          (data) => {
            if (mounted.current && ticket === revision.current) updateStatus(data)
          },
          () => {},
        )
        .finally(() => {
          renewing.current = false
        })
    },
    [mounted, updateStatus],
  )

  const refresh = React.useCallback(async () => {
    if (
      !mounted.current ||
      pending.current === revision.current ||
      acting.current ||
      renewing.current ||
      document.hidden
    )
      return
    const ticket = revision.current
    pending.current = ticket
    try {
      const data = await command({ action: 'status' }, localeRef.current)
      // An unchanged poll still retries an expired QR code if a previous renewal failed.
      if (mounted.current && ticket === revision.current) {
        if (manualCheck.current && manualCheckRecovered(data, manualCheck.current)) {
          manualCheck.current = null
          clearError()
        }
        if (!updateStatus(data, '')) renewExpired(data)
      }
    } catch (failure) {
      if (mounted.current && ticket === revision.current) {
        updateStatus(
          displayed.current.state,
          failure instanceof Error ? failure.message : textRef.current('状态读取失败。', 'Failed to read status.'),
        )
      }
    } finally {
      if (pending.current === ticket) pending.current = null
    }
  }, [clearError, mounted, renewExpired, updateStatus])

  const schedulePoll = React.useCallback(
    (delay = displayed.current.statusError ? 2000 : panelPollIntervalMs(displayed.current.state, acting.current)) => {
      clearTimeout(pollTimer.current)
      if (!mounted.current || document.hidden || delay === undefined) return
      const poll = () => void refresh().finally(() => schedulePoll())
      if (delay === 0) poll()
      else pollTimer.current = setTimeout(poll, delay)
    },
    [mounted, refresh],
  )

  React.useEffect(() => {
    setRemotePanelMounted(true)
    const onVisibilityChange = () => schedulePoll(0)
    onVisibilityChange()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', onVisibilityChange)
    return () => {
      setRemotePanelMounted(false)
      revision.current++
      clearTimeout(pollTimer.current)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', onVisibilityChange)
    }
  }, [schedulePoll])

  updateStore ??= new PluginUpdate({
    packageName: PACKAGE_NAME,
    manager,
    installed: () => hostVersion,
  })
  const update = updateStore
  React.useEffect(() => {
    hostVersion = state?.version ?? null
    update.noteInstalled(hostVersion)
  }, [state?.version])
  React.useEffect(() => {
    if (!state?.local) return
    update.setManager(manager)
    void update.check()
    if (!update.manager()) {
      let off: (() => void) | undefined
      const detach = () => {
        off?.()
        off = undefined
      }
      off = manager.subscribe?.(() => {
        if (!update.manager()) return
        detach()
        void update.check()
      })
      return detach
    }
  }, [manager, state?.local])

  const act = async (action: string, fields: Record<string, unknown> = {}) => {
    if (acting.current) return false
    acting.current = true
    const ticket = ++revision.current
    clearTimeout(pollTimer.current)
    let refreshDelay: number | undefined
    const refreshSoon = () => {
      refreshDelay = 200
    }
    setWorkingAction(action)
    setWorkingNode(
      typeof fields.id === 'string' ? fields.id : typeof fields.publicUrl === 'string' ? fields.publicUrl : '',
    )
    setCopyFallback(null)
    setError('')
    manualCheck.current = null
    try {
      const data = await command({ action, ...fields }, locale)
      if (!mounted.current || ticket !== revision.current) return false
      const previous = displayed.current.state
      if (data.links) updateStatus(data, '')
      else if (action === 'stop' && previous) {
        refreshSoon()
        updateStatus({
          ...previous,
          enabled: false,
          activeMode: undefined,
          activePublicChannel: null,
          phase: 'off',
          links: [],
          requests: [],
          qr: undefined,
        })
      }
      panelFeedback(action, fields, data, previous, { text, locale, showToast, setError, refreshSoon })
      manualCheck.current =
        action === 'checkPublicUrl' && (data.checkedPublicUrl ?? data.publicUrlCheck)?.reachable === false
          ? manualCheckTarget(fields, data)
          : null
      return true
    } catch (failure) {
      if (!mounted.current || ticket !== revision.current) return false
      setError(failure instanceof Error ? failure.message : text('操作失败。', 'Action failed.'))
      // The Host records a failed probe too, so show the refreshed row even though the call failed.
      if (
        action === 'stop' ||
        action === 'addPublicNode' ||
        action === 'checkPublicNode' ||
        action === 'quickPublicStart'
      ) {
        refreshSoon()
      }
      return false
    } finally {
      if (ticket === revision.current) {
        acting.current = false
        if (mounted.current) {
          setWorkingAction('')
          setWorkingNode('')
          schedulePoll(refreshDelay)
        }
      }
    }
  }

  const connectionWorking = isConnectionAction(workingAction)
  const expired = !!state?.expiresAt && Date.now() >= state.expiresAt
  const currentNode = state?.publicNodes?.list.find((entry) => entry.id === state?.publicNodes?.current) ?? null
  const publicUrl = state?.publicUrl ?? ''
  const domainBlocked = state?.mode === 'public' && !publicUrl && currentNode?.kind !== 'service'

  const domainInput = React.useRef<HTMLInputElement>(null)

  const pendingPairingsCount = (state?.requests.length ?? 0) + (state?.serviceNode?.pendingPairings.length ?? 0)
  React.useEffect(() => {
    if (expired) renewExpired(state)
  }, [state, expired, renewExpired])

  const start = () => {
    void act('start')
  }

  const refreshCode = () => {
    if (pendingPairingsCount) {
      showToast(
        text(
          '还有配对请求在等待确认，请先处理后再刷新二维码。',
          'Review pending requests before refreshing the QR code.',
        ),
      )
      return
    }
    void act('refresh').then((saved) => {
      if (saved) showToast(text('已刷新配对二维码', 'QR code refreshed'), 2200)
    })
  }

  const stopConnection = () => {
    if (state?.local) void act('stop')
  }

  const connectionState: ConnectionState = !state
    ? 'loading'
    : state.error
      ? 'error'
      : state.busy || connectionWorking
        ? 'busy'
        : state.enabled
          ? 'ready'
          : domainBlocked
            ? 'blocked'
            : 'off'

  return {
    text,
    state,
    statusError,
    error,
    clearError,
    toast,
    showToast,
    copyFallback,
    copiedMainLink,
    feedback,
    workingAction,
    workingNode,
    activeTab,
    setActiveTab,
    domainInput,
    update,
    expired,
    domainBlocked,
    currentNode,
    connectionState,
    refresh,
    refreshCode,
    start,
    stopConnection,
    copy,
    act,
  }
}
