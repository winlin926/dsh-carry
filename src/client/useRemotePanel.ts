import * as React from 'react'
import { useText } from './components/Primitives.js'
import {
  activeAtLabel,
  checkedAtLabel,
  command,
  copyText,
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
  const qp = state.quickPublic
  const svc = state.serviceNode
  const nodes = state.publicNodes
  const push = state.push
  return JSON.stringify([
    state.enabled,
    state.busy,
    state.mode,
    state.activeMode,
    state.activePublicChannel,
    state.line,
    state.entry,
    state.autoStart,
    state.proxyConfigured,
    state.proxyMode,
    state.manualProxy,
    state.systemProxy?.url,
    state.systemProxy?.source,
    state.publicUrl,
    state.savedPublicUrl,
    state.savedPublicDomains,
    state.publicPort,
    state.customPublicPort,
    state.repairRequired,
    state.phase,
    state.error,
    state.gatewayPort,
    state.local,
    state.expiresAt,
    state.lanHint,
    state.version,
    state.currentDeviceId,
    state.hostAlias,
    qrSig,
    state.node.name,
    state.node.kind,
    state.node.protocol,
    state.node.fingerprint,
    state.node.fingerprintGroups,
    state.pairingFailure ? [state.pairingFailure.at, state.pairingFailure.name, state.pairingFailure.reason] : null,
    state.publicUrlCheck
      ? [
          state.publicUrlCheck.at,
          state.publicUrlCheck.reachable,
          state.publicUrlCheck.status,
          state.publicUrlCheck.failure,
          state.publicUrlCheck.error,
        ]
      : null,
    state.certificate
      ? [
          state.certificate.domain,
          state.certificate.expiresAt,
          state.certificate.renewAt,
          state.certificate.selfSigned,
          state.certificate.pending,
          state.certificate.restartRequired,
          state.certificate.error,
        ]
      : null,
    state.lanTls ? [state.lanTls.origin, state.lanTls.expiresAt, state.lanTls.error] : null,
    state.links.length,
    state.links.map((link) => [link.base, link.url ?? '']),
    state.requests.length,
    state.requests.map((req) => [req.id, req.name, req.via, req.nodeConfirmed, req.expiresAt]),
    state.devices.map((dev) => [
      dev.id,
      dev.name,
      dev.createdAt,
      dev.lastSeenAt,
      dev.online,
      dev.via,
      dev.route,
      dev.latencyMs,
      dev.requiresRepair,
      dev.ephemeral,
      activeAtLabel(dev.lastSeenAt, now),
    ]),
    qp ? [qp.phase, qp.provider, qp.url, qp.reason, qp.installHints?.length ?? 0] : null,
    state.routeProbes
      ? [
          state.routeProbes.testedAt,
          state.routeProbes.bestId,
          state.routeProbes.bestDomain,
          state.routeProbes.domainResults
            ? Object.entries(state.routeProbes.domainResults).map(([k, v]) => [k, v.ok, v.ms, v.error])
            : null,
        ]
      : null,
    svc
      ? [
          svc.origin,
          svc.connected,
          svc.lastError,
          svc.pendingPairings.map((p) => [p.requestId, p.deviceName, p.expiresAt]),
        ]
      : null,
    nodes
      ? [
          nodes.current,
          nodes.pendingReview,
          nodes.list.map((node) => [
            node.id,
            node.url,
            node.kind,
            node.name,
            node.version,
            node.protocol,
            node.hostId,
            node.fingerprint,
            node.node?.id,
            node.node?.fingerprint,
            node.addedAt,
            node.lastCheckAt,
            node.lastCheckOk,
            node.lastCheckError,
            node.pending,
            node.identityChange?.detectedAt,
            node.identityChange?.to.fingerprint,
            checkedAtLabel(node.lastCheckAt, now),
          ]),
        ]
      : null,
    push
      ? [
          push.supported,
          push.secureContextRequired,
          push.vapidPublicKey,
          push.subscription?.enabled,
          push.subscription?.approvals,
          push.subscription?.taskComplete,
          push.pendingAttention?.approvals,
          push.pendingAttention?.questions,
          push.pendingAttention?.lastTurnEndedAt,
        ]
      : null,
    !!state.expiresAt && now >= state.expiresAt,
    !!certificate && now >= certificate,
    !!lanCertificate && now >= lanCertificate,
    !!lanCertificate && lanCertificate - now <= 30 * 24 * 3600_000,
  ])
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
  const [notice, setNotice] = React.useState('')
  const [toast, setToast] = React.useState('')
  const [copyFallback, setCopyFallback] = React.useState<string | null>(null)
  const [feedback, setFeedback] = React.useState<{ target: string; text: string } | null>(null)
  const [activeTab, setActiveTab] = React.useState<Tab>('connect')
  const quickNotice = React.useRef(false)

  const toastTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const showToast = React.useCallback((message: string, durationMs = 2600) => {
    clearTimeout(toastTimer.current)
    setToast(message)
    if (!message) return
    toastTimer.current = setTimeout(() => setToast(''), durationMs)
  }, [])
  React.useEffect(() => () => clearTimeout(toastTimer.current), [])

  const feedbackTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const confirmAction = (target: string, label: string) => {
    clearTimeout(feedbackTimer.current)
    setFeedback({ target, text: label })
    feedbackTimer.current = setTimeout(() => setFeedback(null), 2200)
  }
  React.useEffect(() => () => clearTimeout(feedbackTimer.current), [])

  const mounted = React.useRef(true)
  const pending = React.useRef(false)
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
    if (pending.current || acting.current || document.hidden) return
    pending.current = true
    const ticket = revision.current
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
      pending.current = false
    }
  }, [locale, renewExpired, updateStatus])

  React.useEffect(() => {
    setRemotePanelMounted(true)
    return () => setRemotePanelMounted(false)
  }, [])

  React.useEffect(() => {
    mounted.current = true
    const update = () => {
      void refresh()
    }
    update()
    const timer = setInterval(update, 2000)
    document.addEventListener('visibilitychange', update)
    return () => {
      mounted.current = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [refresh])

  const update = updateStoreFor(manager)
  React.useEffect(() => {
    hostVersion = state?.version ?? null
    update.noteInstalled(hostVersion)
  }, [state?.version, update])
  // Opening the panel checks once; the store's ten-minute cache keeps polls and reopenings quiet.
  React.useEffect(() => {
    if (state?.local) void update.check()
  }, [state?.local, update])

  const act = async (action: string, fields: Record<string, unknown> = {}) => {
    if (acting.current) return false
    acting.current = true
    revision.current++
    setWorkingAction(action)
    setWorkingNode(
      typeof fields.id === 'string' ? fields.id : typeof fields.publicUrl === 'string' ? fields.publicUrl : '',
    )
    quickNotice.current = false
    setNotice('')
    setCopyFallback(null)
    setError('')
    try {
      const data = await command({ action, ...fields }, locale)
      if (data.links) updateStatus(data)
      if (action === 'certificate')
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
          text(`已切换二维码入口为 ${String(fields.base ?? '')}`, `Switched QR entry to ${String(fields.base ?? '')}`),
        )
      else if (action === 'addCustomDomain') showToast(text('已添加到自定义域名列表。', 'Custom domain added.'))
      else if (action === 'removeCustomDomain') showToast(text('已移除自定义域名。', 'Custom domain removed.'))
      else if (action === 'activatePublicDomain')
        showToast(text('自定义域名已保存并启用。', 'Custom domain saved & enabled.'))
      else if (action === 'disablePublicAccess')
        showToast(text('已关闭外网连接，回到局域网模式。', 'Public access turned off; back to LAN.'))
      else if (action === 'checkPublicUrl') {
        const chk = data.checkedPublicUrl ?? data.publicUrlCheck
        showToast(
          chk?.reachable
            ? text(`连通性检测通过（HTTP ${chk.status ?? 200}）。`, `Reachable (HTTP ${chk.status ?? 200}).`)
            : text(chk?.error || '域名暂不可达，请检查转发配置。', chk?.error || 'Domain unreachable.'),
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
            state?.quickPublic?.provider === 'cloudflared'
              ? text(
                  '临时公网地址已失效，下次开启后需用新二维码重新配对。',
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
        setTimeout(() => {
          void refresh()
        }, 200)
      } else if (['approve', 'reject', 'revoke', 'revokeAll', 'checkPublicNode'].includes(action)) {
        if (action === 'checkPublicNode') showToast(text('节点检测正常。', 'Node healthy.'))
        setTimeout(() => {
          void refresh()
        }, 200)
      } else if (action === 'addPublicNode') {
        showToast(text('节点已添加并通过检测。', 'Node added and verified.'))
        setTimeout(() => {
          void refresh()
        }, 200)
      } else if (action === 'setCurrentPublicNode') {
        showToast(text('已切换当前使用的自建服务器。', 'Switched self-hosted server.'))
      } else if (action === 'confirmPublicNodeIdentity') {
        showToast(text('节点身份已确认，正在重新检测。', 'Node identity confirmed; probing again.'))
        setTimeout(() => {
          void refresh()
        }, 200)
      } else if (action === 'removePublicNode') {
        showToast(
          text(
            '公网节点已删除，通过它的设备授权已撤销。',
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
        quickNotice.current = true
        showToast(
          text('正在开启外网通道：检测工具、建立通道、核验连接…', 'Opening remote tunnel: check, connect, verify…'),
        )
      }
      return true
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : text('操作失败。', 'Action failed.'))
      // The Host records a failed probe too, so show the refreshed row even though the call failed.
      if (action === 'addPublicNode' || action === 'checkPublicNode' || action === 'quickPublicStart') {
        setTimeout(() => {
          void refresh()
        }, 200)
      }
      return false
    } finally {
      acting.current = false
      setWorkingAction('')
      setWorkingNode('')
    }
  }

  const copy = async (value: string, target: string) => {
    setFeedback(null)
    setCopyFallback(null)
    quickNotice.current = false
    setNotice('')
    if (await copyText(value)) {
      confirmAction(target, text('已复制', 'Copied'))
      const message =
        target === 'main-url'
          ? text('已复制配对链接', 'Pairing link copied')
          : target === 'fingerprint'
            ? text('已复制安全指纹', 'Fingerprint copied')
            : target === 'diagnostics'
              ? text('已复制诊断摘要', 'Diagnostics copied')
              : target.startsWith('pub-')
                ? text('已复制外网地址', 'Public URL copied')
                : text('已复制', 'Copied')
      showToast(message, 2200)
      return
    }
    setCopyFallback(value)
    setNotice(
      text(
        '浏览器不允许自动复制，请选中下方内容手动复制。',
        'Automatic copying is unavailable. Select the text below to copy it manually.',
      ),
    )
  }

  const connectionWorking = isConnectionAction(workingAction)
  const expired = !!state?.expiresAt && Date.now() >= state.expiresAt
  const currentNode = state?.publicNodes?.list.find((entry) => entry.id === state?.publicNodes?.current) ?? null
  const publicUrl = state?.publicUrl ?? ''
  const domainBlocked = state?.mode === 'public' && !publicUrl && currentNode?.kind !== 'service'

  const domainInput = React.useRef<HTMLInputElement>(null)
  const openPublic = React.useCallback((focus = false) => {
    setActiveTab('public')
    if (focus) {
      setTimeout(() => {
        domainInput.current?.focus({ preventScroll: true })
        domainInput.current?.scrollIntoView({
          block: 'nearest',
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        })
      }, 80)
    }
  }, [])
  React.useEffect(() => {
    if (domainBlocked) setActiveTab('public')
  }, [domainBlocked])

  const quickPhase = state?.quickPublic?.phase
  React.useEffect(() => {
    if (!quickNotice.current) return
    if (quickPhase === 'ready' || quickPhase === 'error' || quickPhase === 'idle') {
      quickNotice.current = false
      setNotice('')
    }
  }, [quickPhase])

  const pendingPairingsCount = (state?.requests.length ?? 0) + (state?.serviceNode?.pendingPairings.length ?? 0)
  React.useEffect(() => {
    if (expired) renewExpired(state)
  }, [state, expired, renewExpired])

  const setPublicEnabled = async (publicEnabled: boolean) => {
    const mode = publicEnabled ? 'public' : 'lan'
    if (publicEnabled && !publicUrl && currentNode?.kind !== 'service') {
      openPublic(true)
      return
    }
    if ((await act('preferences', { mode })) && state?.enabled) await act('switch')
  }

  const start = () => {
    if (domainBlocked) {
      setNotice(text('请先填写并保存固定公网域名。', 'Enter and save the public domain first.'))
      openPublic(true)
      return
    }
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
    setFeedback(null)
    void act('refresh').then((saved) => {
      if (saved) {
        confirmAction('qr', text('已刷新', 'Refreshed'))
        showToast(text('已刷新配对二维码', 'QR code refreshed'), 2200)
      }
    })
  }

  const stopConnection = () => {
    if (!state) return
    if (
      !state.local &&
      !confirm(
        text(
          '关闭远程连接会立即断开这台手机，并且只能在电脑上重新开启。继续？',
          'This phone will disconnect immediately. Remote Control can then be enabled from the computer. Continue?',
        ),
      )
    ) {
      return
    }
    void act('stop')
  }

  const online = state?.devices.filter((device) => device.online).length ?? 0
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
    : !state
      ? statusError
        ? text('读取失败', 'Status unavailable')
        : text('正在读取', 'Checking status')
      : state.error
        ? text('连接失败', 'Connection failed')
        : state.busy || connectionWorking
          ? text('正在处理', 'Working')
          : state.enabled
            ? online
              ? text('设备已连接', 'Device connected')
              : text('等待手机扫码', 'Waiting for a scan')
            : domainBlocked
              ? text('需要配置域名', 'Domain required')
              : text('未开启', 'Off')

  const connectPill = !state
    ? { text: text('读取中', 'Reading'), tone: 'neutral' }
    : state.enabled
      ? state.entry === 'public'
        ? { text: text('公网', 'Public'), tone: 'ok' }
        : { text: text('局域网', 'Local network'), tone: 'ok' }
      : { text: text('未开启', 'Off'), tone: 'neutral' }
  const qp = state?.quickPublic
  const publicPill =
    qp?.phase === 'ready' && qp.provider === 'cloudflared'
      ? { text: text('临时公网', 'Temporary'), tone: 'ok' }
      : qp?.phase === 'ready' && qp.provider === 'tailscale'
        ? { text: 'Tailscale', tone: 'ok' }
        : state?.publicUrl || currentNode?.kind === 'service'
          ? { text: text('已配置', 'Configured'), tone: 'ok' }
          : { text: text('未配置', 'Not set'), tone: 'neutral' }

  return {
    text,
    state,
    remote,
    statusError,
    error,
    notice,
    toast,
    showToast,
    copyFallback,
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
    connectPill,
    publicPill,
    refresh,
    refreshCode,
    start,
    stopConnection,
    openPublic,
    setPublicEnabled,
    copy,
    act,
  }
}
