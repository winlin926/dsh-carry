import * as React from 'react'
import { useText } from './components/Primitives.js'
import {
  activeAtLabel,
  checkedAtLabel,
  command,
  copyText,
  hostMessage,
  localizedMessage,
  remoteRuntime,
  type ClientLocale,
  type Status,
} from './model.js'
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

function updateStoreFor(manager: UpdateManagerResolver): PluginUpdate {
  updateStore ??= new PluginUpdate({ packageName: PACKAGE_NAME, manager, installed: () => hostVersion })
  return updateStore
}

/** The plugin manager arrives after the panel mounts (or never), so the prop is a live resolver. */
export type UpdateManagerResolver = () => PluginManagerFace | null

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

export function panelPollIntervalMs(state: Status | null, working: boolean): number {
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

export function useRemotePanel(manager: UpdateManagerResolver, locale?: ClientLocale) {
  const text = useText(locale)
  const textRef = React.useRef(text)
  textRef.current = text
  const runtime = remoteRuntime()
  const remote = React.useSyncExternalStore(
    runtime?.subscribe ?? (() => () => {}),
    runtime?.getSnapshot ?? (() => null),
    () => null,
  )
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
  const [error, setError] = React.useState('')
  const [workingAction, setWorkingAction] = React.useState('')
  const [workingNode, setWorkingNode] = React.useState('')
  const [toast, setToast] = React.useState('')
  const [copyFallback, setCopyFallback] = React.useState<string | null>(null)
  const [copiedMainLink, setCopiedMainLink] = React.useState(false)
  const [feedback, setFeedback] = React.useState<{ target: string; text: string } | null>(null)
  const [activeTab, setActiveTab] = React.useState<Tab>('connect')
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
  const refreshTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pollTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const mounted = React.useRef(true)
  const clearError = React.useCallback(() => {
    if (mounted.current) setError('')
  }, [])
  const pending = React.useRef<number | null>(null)
  const revision = React.useRef(0)
  const acting = React.useRef(false)
  const workingRef = React.useRef(false)
  workingRef.current = Boolean(workingAction)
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
      void command({ action: 'refresh' }, locale)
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
    [locale, updateStatus],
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
      const data = await command({ action: 'status' }, locale)
      // An unchanged poll still retries an expired QR code if a previous renewal failed.
      if (mounted.current && ticket === revision.current && !updateStatus(data, '')) renewExpired(data)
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
  }, [locale, renewExpired, updateStatus])

  const schedulePoll = React.useCallback(() => {
    clearTimeout(pollTimer.current)
    pollTimer.current = undefined
    if (!mounted.current || document.hidden) return
    const delayMs = panelPollIntervalMs(displayed.current.state, acting.current || workingRef.current)
    pollTimer.current = setTimeout(() => {
      if (!mounted.current) return
      void refresh().finally(() => {
        schedulePoll()
      })
    }, delayMs)
  }, [refresh])

  React.useEffect(() => {
    setRemotePanelMounted(true)
    return () => setRemotePanelMounted(false)
  }, [])

  React.useEffect(() => {
    mounted.current = true
    const runAndReschedule = () => {
      clearTimeout(pollTimer.current)
      pollTimer.current = undefined
      if (!mounted.current || document.hidden) return
      void refresh().finally(() => {
        schedulePoll()
      })
    }
    const onVisibilityChange = () => {
      if (document.hidden) {
        clearTimeout(pollTimer.current)
        pollTimer.current = undefined
      } else {
        runAndReschedule()
      }
    }
    runAndReschedule()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      mounted.current = false
      revision.current++
      clearTimeout(toastTimer.current)
      clearTimeout(copiedTimer.current)
      clearTimeout(feedbackTimer.current)
      clearTimeout(refreshTimer.current)
      clearTimeout(pollTimer.current)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [refresh, schedulePoll])

  const update = updateStoreFor(manager)
  const [managerReady, setManagerReady] = React.useState(() => {
    try {
      return manager() !== null
    } catch {
      return false
    }
  })
  React.useEffect(() => {
    update.setManager(manager)
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const probe = () => {
      if (cancelled) return
      let ready = false
      try {
        ready = manager() !== null
      } catch {
        ready = false
      }
      setManagerReady((previous) => (previous === ready ? previous : ready))
      if (!ready) timer = setTimeout(probe, 2000)
    }
    probe()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [manager, update])
  React.useEffect(() => {
    hostVersion = state?.version ?? null
    update.noteInstalled(hostVersion)
  }, [state?.version, update])
  // Opening the panel (or the manager becoming available) checks once; failures are never cached,
  // while successful results keep polls and reopenings quiet for ten minutes.
  React.useEffect(() => {
    if (!state?.local) return
    // A ready manager, or a store that has never succeeded (checkedAt stays null on failure), should check.
    if (managerReady || update.snapshot().checkedAt === null) void update.check()
  }, [state?.local, managerReady, update])

  const act = async (action: string, fields: Record<string, unknown> = {}) => {
    if (acting.current) return false
    acting.current = true
    workingRef.current = true
    const ticket = ++revision.current
    clearTimeout(refreshTimer.current)
    clearTimeout(pollTimer.current)
    pollTimer.current = undefined
    const refreshSoon = () => {
      refreshTimer.current = setTimeout(() => {
        if (ticket === revision.current) {
          clearTimeout(pollTimer.current)
          pollTimer.current = undefined
          void refresh().finally(() => {
            schedulePoll()
          })
        }
      }, 200)
    }
    setWorkingAction(action)
    setWorkingNode(
      typeof fields.id === 'string' ? fields.id : typeof fields.publicUrl === 'string' ? fields.publicUrl : '',
    )
    setCopyFallback(null)
    setError('')
    try {
      const data = await command({ action, ...fields }, locale)
      if (!mounted.current || ticket !== revision.current) return false
      if (data.links) updateStatus(data)
      if (action === 'start') {
        showToast(text('远程连接已开启', 'Remote connection enabled'))
      } else if (action === 'keepAwake') {
        if (fields.enabled === true) {
          if (data.keepAwakeState?.error) {
            showToast(
              localizedMessage(data.keepAwakeState.errorLocalized, data.keepAwakeState.error, locale) ?? '',
              4200,
            )
          } else {
            showToast(
              data.enabled
                ? text('防休眠已开启', 'Keep awake on')
                : text('防休眠已待命 · 连接开启后生效', 'Keep awake armed'),
            )
          }
        } else {
          showToast(text('防休眠已关闭', 'Keep awake off'))
        }
      } else if (action === 'certificate')
        showToast(
          text('证书申请或续期已开始，状态会自动更新。', 'Certificate request started; status updates automatically.'),
        )
      else if (action === 'reloadLanCertificate')
        showToast(
          text(
            '局域网 HTTPS 证书已重载，新连接将使用更新后的证书。',
            'LAN HTTPS certificate reloaded for new connections.',
          ),
        )
      else if (action === 'switch')
        showToast(
          text(
            '已提交切换，当前访问即将断开。请使用新入口重新连接。',
            'Switch queued; reconnect through the new entry.',
          ),
        )
      else if (action === 'selectLanAddress')
        showToast(
          fields.base === null
            ? text('已切回外网二维码', 'Switched back to public QR code')
            : fields.base
              ? text(`已切换二维码入口为 ${String(fields.base)}`, `Switched QR entry to ${String(fields.base)}`)
              : text('已切换为局域网二维码（仅同一 Wi-Fi 可用）', 'Switched to LAN QR code (same Wi-Fi only)'),
        )
      else if (action === 'addCustomDomain') showToast(text('已添加到自定义域名列表。', 'Custom domain added.'))
      else if (action === 'removeCustomDomain') showToast(text('已移除自定义域名。', 'Custom domain removed.'))
      else if (action === 'activatePublicDomain')
        showToast(text('自定义域名已保存并启用。', 'Custom domain saved & enabled.'))
      else if (action === 'disablePublicAccess')
        showToast(text('已关闭外网连接，回到局域网模式。', 'Public access turned off; back to LAN.'))
      else if (action === 'checkPublicUrl') {
        const chk = data.checkedPublicUrl ?? data.publicUrlCheck
        if (chk?.reachable) showToast(text('域名可用', 'Domain reachable'))
        else
          setError(
            chk?.error
              ? hostMessage(chk.error, locale, 'Check the domain and forwarding settings.')
              : text('电脑暂时无法验证外网，可用手机流量试连。', 'Try the public address using mobile data.'),
          )
      } else if (action === 'probeRoutes') {
        const probes = data.routeProbes
        const bestId = probes?.bestId
        const bestMs = bestId ? probes?.results[bestId]?.ms : undefined
        const labels: Record<string, string> = {
          tailscale: text('Tailscale 固定地址', 'Tailscale'),
          cloudflared: text('Cloudflare 临时通道', 'Cloudflare'),
          domain: text('自定义域名', 'Custom domain'),
          relay: text('自建服务器', 'Self-hosted server'),
        }
        if (bestId && bestMs !== undefined) {
          showToast(
            text(
              `测速完成，当前最快：${labels[bestId]}（${bestMs} ms）`,
              `Fastest route: ${labels[bestId]} (${bestMs} ms)`,
            ),
          )
        } else {
          showToast(text('测速完成，暂无可用外网线路。', 'Latency test completed; no reachable public route.'))
        }
      } else if (action === 'stop' || action === 'quickPublicStop') {
        const previous = displayed.current.state
        if (action === 'stop' && previous) {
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
        if (fields.cancel === true) {
          if (data.quickPublic?.phase === 'idle') showToast(text('已取消开启外网。', 'Remote access setup canceled.'))
        } else if (data.quickPublic?.phase !== 'error') {
          showToast(
            previous?.quickPublic?.provider === 'cloudflared'
              ? text(
                  '临时外网地址已失效，下次开启后需用新二维码重新配对。',
                  'Temporary public address expired. Scan the new QR code next time.',
                )
              : text('远程连接已关闭，设备授权保留。', 'Remote Control is disabled. Paired devices retained.'),
          )
        }
      } else if (['preferences', 'rename', 'renameSelf'].includes(action)) {
        showToast(
          action === 'preferences'
            ? fields.hostAlias !== undefined
              ? text('电脑名称已保存', 'Computer name saved')
              : fields.publicPort !== undefined
                ? fields.publicPort === null
                  ? text(`转发端口已恢复默认（${data.publicPort}）`, `Port reset to default (${data.publicPort})`)
                  : text(
                      `转发端口已更新为 127.0.0.1:${data.publicPort}`,
                      `Forward port updated to 127.0.0.1:${data.publicPort}`,
                    )
                : text('设置已保存。', 'Settings saved.')
            : text('设备名称已更新。', 'Device renamed.'),
        )
        refreshSoon()
      } else if (['approve', 'reject', 'revoke', 'revokeAll', 'checkPublicNode'].includes(action)) {
        if (action === 'checkPublicNode') showToast(text('节点检测正常。', 'Node healthy.'))
        refreshSoon()
      } else if (action === 'addPublicNode') {
        showToast(text('节点已添加并通过检测。', 'Node added and verified.'))
        refreshSoon()
      } else if (action === 'setCurrentPublicNode') {
        showToast(text('已切换当前使用的自建服务器。', 'Switched self-hosted server.'))
      } else if (action === 'confirmPublicNodeIdentity') {
        showToast(text('节点身份已确认，正在重新检测。', 'Node identity confirmed; probing again.'))
        refreshSoon()
      } else if (action === 'removePublicNode') {
        if (data.serviceNode?.unregisterNotice) return true
        showToast(
          text(
            '自建服务器已删除，通过它的设备授权已撤销。',
            'Public node removed and its authorized devices were revoked.',
          ),
        )
      } else if (action === 'approveServicePairing') {
        showToast(
          text('设备已确认，可以通过该节点继续连接。', 'Device approved. It can now connect through this node.'),
        )
      } else if (action === 'rejectServicePairing') {
        showToast(text('已拒绝该设备的配对请求。', 'Pairing request declined.'))
      } else if (action === 'quickPublicStart') {
        showToast(
          text('正在开启外网通道：检测工具、建立通道、核验连接…', 'Opening remote tunnel: check, connect, verify…'),
        )
      }
      return true
    } catch (failure) {
      if (!mounted.current || ticket !== revision.current) return false
      setError(failure instanceof Error ? failure.message : text('操作失败。', 'Action failed.'))
      // The Host records a failed probe too, so show the refreshed row even though the call failed.
      if (action === 'addPublicNode' || action === 'checkPublicNode' || action === 'quickPublicStart') {
        refreshSoon()
      }
      return false
    } finally {
      if (ticket === revision.current) {
        acting.current = false
        workingRef.current = false
        if (mounted.current) {
          setWorkingAction('')
          setWorkingNode('')
          schedulePoll()
        }
      }
    }
  }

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
      if (target === 'diagnostics') confirmAction(target, text('已复制', 'Copied'))
      const message =
        target === 'fingerprint'
          ? text('已复制安全指纹', 'Fingerprint copied')
          : target === 'diagnostics'
            ? text('已复制诊断摘要', 'Diagnostics copied')
            : target.startsWith('pub-')
              ? text('已复制外网地址，已配对设备可直接打开', 'Public URL copied. Paired devices can open it directly.')
              : text('已复制', 'Copied')
      showToast(message, 2200)
      return
    }
    setCopyFallback(value)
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

  const connectionState: ConnectionState = remote
    ? remote.phase === 'connected'
      ? 'ready'
      : remote.phase === 'blocked'
        ? 'blocked'
        : 'busy'
    : !state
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

  const connectionLabel = remote
    ? {
        starting: text('正在连接', 'Connecting'),
        reconnecting: text('正在重新连接', 'Reconnecting'),
        connected: text('已连接', 'Connected'),
        blocked: text('连接受限', 'Access blocked'),
      }[remote.phase]
    : state?.enabled
      ? text('已连接', 'Connected')
      : text('未连接', 'Disconnected')

  return {
    text,
    state,
    remote,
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
    connectionLabel,
    refresh,
    refreshCode,
    start,
    stopConnection,
    copy,
    act,
  }
}
