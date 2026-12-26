import type { ConnectionFace, RemoteRuntime, RemoteSnapshot } from '../remote-runtime.js'
import type {
  KeepAwakeStatus,
  LocalizedText,
  PublicChannelId,
  PublicNode,
  PublicNodeIdentity,
  PublicNodeIdentityChange,
  PublicNodeKind,
  PushStatus,
  QuickPublicInstallHint,
  QuickPublicPhase,
  QuickPublicProvider,
  QuickPublicState,
  RouteProbeResult,
  RouteProbesSnapshot,
  ServiceNodeState,
  ServicePairing,
  Status,
  Way,
} from '../shared/manage-contract.js'

export type {
  KeepAwakeStatus,
  PublicChannelId,
  PublicNode,
  PublicNodeIdentity,
  PublicNodeIdentityChange,
  PublicNodeKind,
  PushStatus,
  QuickPublicInstallHint,
  QuickPublicPhase,
  QuickPublicProvider,
  QuickPublicState,
  RemoteSnapshot,
  RouteProbeResult,
  RouteProbesSnapshot,
  ServiceNodeState,
  ServicePairing,
  Status,
  Way,
}

const ROUTE = '/api/dsh-remote-connect/manage'

export function quickPublicFailure(state: QuickPublicState | undefined, locale?: ClientLocale) {
  if (state?.phase !== 'error') return null
  return {
    provider: state.provider ?? state.installHints?.[0]?.provider ?? 'tailscale',
    reason:
      localizedMessage(state.reasonLocalized, state.reason, locale) ||
      clientText(locale, '外网连接未能开启。', 'Remote access could not start.'),
  }
}

/** Prefer the structured bilingual message from the Host, falling back to the legacy string. */
export function localizedMessage(
  value: LocalizedText | undefined,
  fallback: string | undefined,
  locale?: Pick<ClientLocale, 'resolveText'>,
): string | undefined {
  if (value) return clientText(locale, value.zh, value.en)
  return fallback && hostMessage(fallback, locale)
}

/** Older hosts and tunnel providers return plain strings. Translate diagnostics only, never device names or URLs. */
export function hostMessage(
  message: string,
  locale?: Pick<ClientLocale, 'resolveText'>,
  fallback = 'Could not complete the action. Check the connection and try again.',
): string {
  if (!/\p{Script=Han}/u.test(message) || clientText(locale, 'zh', 'en') === 'zh') return message
  if (/自建服务器已存在/.test(message)) return 'This server has already been added.'
  if (/自建服务器不存在/.test(message)) return 'This server was removed. Select another server.'
  if (/身份无效|身份信息不完整/.test(message))
    return 'The server did not provide a valid identity. Check its address and version.'
  if (/协议降级|协议版本降低/.test(message))
    return 'The server protocol changed. Verify the server identity before reconnecting.'
  if (/等待当前连接操作/.test(message)) return 'Wait for the current connection change to finish.'
  if (/更新电脑端插件/.test(message)) return 'Update the desktop plugin to register this computer.'
  if (/更新自建中继/.test(message)) return 'Update your self-hosted relay to register this computer.'
  if (/主机注册可能仍在/.test(message))
    return 'Removed locally. Check for a remaining registration on the server before adding it again.'
  if (/没有保存凭据/.test(message))
    return 'Restore the credentials file or reset the existing computer registration on the server.'
  if (/签名校验/.test(message)) return 'Registration failed. Check the computer identity file.'
  if (/身份已变化|指纹/.test(message))
    return 'The host identity does not match. Check the fingerprint on your computer.'
  if (/设备名/.test(message)) return 'Check that the device names match and scan again.'
  if (/端口.*占用/.test(message))
    return 'Port ' + (message.match(/\d+/)?.[0] ?? '') + ' is in use. Choose a different port.'
  if (/端口/.test(message)) return 'Check the forwarding port under Custom domain.'
  if (/证书|TLS/.test(message)) return 'Check the HTTPS certificate, domain and expiration date.'
  if (/偏好设置文件已损坏/.test(message))
    return 'Settings were reset because the file was damaged. Your paired devices are unchanged.'
  if (/配置文件/.test(message)) return 'Could not read or save the configuration file. Check file permissions.'
  if (/代理/.test(message)) return 'Check the proxy address and try again.'
  const status = message.match(/HTTP \d{3}/i)?.[0]
  return status ? fallback + ' (' + status + ')' : fallback
}

export function quickPublicFallback(state: QuickPublicState | undefined, locale?: ClientLocale): string {
  if (state?.phase !== 'ready' || state.provider !== 'cloudflared' || !state.reason) return ''
  const reason = state.reasonLocalized
    ? clientText(locale, state.reasonLocalized.zh, state.reasonLocalized.en)
    : clientText(locale, 'Tailscale 不可用。', 'Tailscale is unavailable.')
  return reason + clientText(locale, '已改用 Cloudflare 临时地址。', ' Using a temporary Cloudflare address.')
}

export interface ClientContext {
  // biome-ignore lint/suspicious/noConfusingVoidType: Mirrors the DSH effect callback contract.
  effect(run: () => void | (() => void), label?: string): void
  /** Resolve a service by name regardless of the property inject gate. */
  get?(name: string): unknown
  connection?: unknown
  slots: {
    inject(name: string, setup: () => unknown): void
    register(meta: Record<string, unknown>, render: (props: any) => unknown): unknown
  }
}
type TextPair = { zh: string; en: string }
export interface ClientLocale {
  resolveText(text: TextPair): string
  getSnapshot(): { revision: number }
  subscribe(listener: () => void): () => void
}
export const noSnapshot = () => undefined
export const noop = () => {}

export function clientText(locale: Pick<ClientLocale, 'resolveText'> | undefined, zh: string, en: string): string {
  if (locale) return locale.resolveText({ zh, en })
  const lang =
    typeof globalThis.document !== 'undefined'
      ? globalThis.document.documentElement?.lang || globalThis.navigator?.language || 'zh'
      : 'zh'
  return /^zh(?:-|$)/i.test(lang) ? zh : en
}
export function remoteRuntime(): RemoteRuntime | undefined {
  const page = globalThis.window as
    | (Window & { __DSH_REMOTE_CONTROL__?: boolean; __DSH_RC_CONNECTION__?: RemoteRuntime })
    | undefined
  if (page?.__DSH_REMOTE_CONTROL__ === true) return page.__DSH_RC_CONNECTION__
}

/** Copy a fixed set of fields with values that can safely be shared in a bug report. */
export function remoteDiagnostics(snapshot: RemoteSnapshot): string {
  const { version, entry, route, phase, reason, durationMs } = snapshot
  const safeVersion =
    typeof version === 'string' &&
    version.length <= 32 &&
    /^\d+\.\d+\.\d+(?:-(?:alpha|beta|rc|dev|next)(?:\.\d+)?)?$/.test(version)
      ? version
      : undefined
  return JSON.stringify(
    {
      version: safeVersion,
      entry: entry === 'lan' || entry === 'public' ? entry : undefined,
      route: route === 'lan' || route === 'direct' || route === 'public' ? route : undefined,
      phase:
        phase === 'starting' || phase === 'reconnecting' || phase === 'connected' || phase === 'blocked'
          ? phase
          : undefined,
      reason:
        reason === 'network' ||
        reason === 'host-unavailable' ||
        reason === 'unpaired' ||
        reason === 'lan-unavailable' ||
        reason === 'identity-mismatch'
          ? reason
          : undefined,
      durationMs:
        typeof durationMs === 'number' && Number.isSafeInteger(durationMs) && durationMs >= 0 ? durationMs : undefined,
    },
    null,
    2,
  )
}

export const remoteAdvice: Record<NonNullable<RemoteSnapshot['reason']>, TextPair> = {
  network: {
    zh: '请检查手机的网络。网络恢复后，这页会继续尝试连接。',
    en: 'Check your phone’s network. Leave this page open while it reconnects.',
  },
  'host-unavailable': {
    zh: '请确认电脑已唤醒，DSH 和远程连接都已开启。',
    en: 'Make sure the computer is awake and DSH and Remote Control are running.',
  },
  unpaired: {
    zh: '设备授权已失效。请在电脑上打开远程控制，扫描新的二维码并确认。',
    en: 'This device’s authorization has expired or been revoked. Scan a new QR code and approve it on the computer.',
  },
  'lan-unavailable': {
    zh: '请确认手机和电脑在同一网络，且电脑上已开启远程连接。',
    en: 'Make sure your phone and computer are on the same network and Remote Control is running.',
  },
  'identity-mismatch': {
    zh: '请在电脑上核对连接入口和指纹，然后从电脑面板重新打开连接。',
    en: 'Check the entry address and fingerprint on the computer, then open the connection from its panel.',
  },
}

export function resolveClientLocale(ctx: ClientContext): ClientLocale | undefined {
  try {
    const locale = ctx.get?.('locale') as ClientLocale | undefined
    if (
      typeof locale?.resolveText === 'function' &&
      typeof locale.getSnapshot === 'function' &&
      typeof locale.subscribe === 'function'
    )
      return locale
  } catch {
    /* Older Hosts can use the document or browser locale. */
  }
}

export function isConnectionFace(value: unknown): value is ConnectionFace {
  const connection = value as Partial<ConnectionFace> | undefined
  return (
    typeof connection?.reconnect === 'function' &&
    typeof connection.state?.getSnapshot === 'function' &&
    typeof connection.state.subscribe === 'function' &&
    typeof connection.generation?.getSnapshot === 'function' &&
    typeof connection.generation.subscribe === 'function'
  )
}

/** An insecure origin (a phone on http://LAN-IP) exposes no clipboard API; the legacy command is the only way to copy there. */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      /* the legacy command below is the fallback */
    }
  }
  const area = document.createElement('textarea')
  area.value = text
  // inputmode=none keeps the soft keyboard closed while the selection satisfies execCommand.
  area.setAttribute('inputmode', 'none')
  area.setAttribute('aria-hidden', 'true')
  area.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0'
  document.body.append(area)
  area.focus()
  area.setSelectionRange(0, text.length)
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
  }
}
export interface ManageRequestOptions {
  timeoutMs?: number
  /** Keep HTTP 200 `{ok:false}` payloads for callers with their own result shapes. */
  allowOkFalse?: boolean
}

/** One bounded manage POST shared by the status/action command and the Android download dialog. */
export async function requestManage<T>(
  input: Record<string, unknown>,
  locale?: Pick<ClientLocale, 'resolveText'>,
  options: ManageRequestOptions = {},
): Promise<T> {
  const transport =
    (globalThis as unknown as { __DSH_TRANSPORT__?: { fetch?: typeof fetch } }).__DSH_TRANSPORT__?.fetch ?? fetch
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined
  const timeoutText = clientText(
    locale,
    '和电脑的连接超时，请检查网络后重试。',
    'Connection to the computer timed out. Check your network and try again.',
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller?.abort()
      reject(new Error(timeoutText))
    }, options.timeoutMs ?? 30_000)
  })
  const work = (async (): Promise<T> => {
    let response: Response
    try {
      response = await transport(ROUTE, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
        ...(controller ? { signal: controller.signal } : {}),
      })
    } catch (failure) {
      const name = (failure as { name?: string } | null)?.name
      if (name === 'AbortError' || name === 'TimeoutError' || controller?.signal.aborted) throw new Error(timeoutText)
      if (failure instanceof TypeError || name === 'TypeError' || name === 'NetworkError') {
        throw new Error(
          clientText(
            locale,
            '无法连接到电脑，请检查网络后重试。',
            'Could not reach the computer. Check your network and try again.',
          ),
        )
      }
      throw new Error(
        failure instanceof Error ? failure.message : clientText(locale, '连接失败。', 'Connection failed.'),
      )
    }
    let parsed: unknown
    try {
      parsed = await response.json()
    } catch {
      parsed = undefined
    }
    const data: Record<string, any> =
      parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, any>) : {}
    const localizedMessage =
      data.localized && typeof data.localized.zh === 'string' && typeof data.localized.en === 'string'
        ? clientText(locale, data.localized.zh, data.localized.en)
        : undefined
    if (!response.ok)
      throw new Error(
        localizedMessage ??
          (typeof data.error === 'string' && data.error ? hostMessage(data.error, locale) : undefined) ??
          clientText(locale, `连接失败（HTTP ${response.status}）`, `Connection failed (HTTP ${response.status})`),
      )
    if (parsed === undefined)
      throw new Error(
        clientText(
          locale,
          '连接失败：电脑返回了无法识别的响应。',
          'Connection failed: the computer returned an unrecognized response.',
        ),
      )
    // Node add/probe failures arrive as HTTP 200 with { ok: false, message }; they are errors to the
    // panel, so act() shows the same localized reason a thrown manage action would.
    if (!options.allowOkFalse && data.ok === false && (localizedMessage || typeof data.message === 'string'))
      throw new Error(localizedMessage ?? hostMessage(data.message, locale, 'Check the server address and connection.'))
    return data as T
  })()
  try {
    return await Promise.race([work, timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export async function command(
  input: Record<string, unknown>,
  locale?: Pick<ClientLocale, 'resolveText'>,
): Promise<Status> {
  return await requestManage<Status>(input, locale)
}
export function routeName(route: RemoteSnapshot['route'], locale?: ClientLocale): string | undefined {
  if (route === 'lan') return clientText(locale, '局域网', 'Local network')
  if (route === 'direct') return clientText(locale, 'WebRTC 直连', 'Direct (WebRTC)')
  if (route === 'public') return clientText(locale, '公网转发', 'Public forwarding')
}
export function shortRouteName(route: RemoteSnapshot['route'], locale?: ClientLocale): string | undefined {
  if (route === 'lan') return clientText(locale, '局域网', 'LAN')
  if (route === 'direct') return clientText(locale, '局域网直连', 'Direct LAN')
  if (route === 'public') return clientText(locale, '公网', 'Public')
}
export type LatencyTone = 'good' | 'fair' | 'poor'
export function latencyTone(ms?: number): LatencyTone {
  if (ms === undefined || ms < 100) return 'good'
  if (ms <= 300) return 'fair'
  return 'poor'
}
export const when = (time: number, locale?: Pick<ClientLocale, 'resolveText'>): string =>
  new Date(time).toLocaleString(clientText(locale, 'zh-CN', 'en-US') === 'en-US' ? 'en-US' : 'zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
export const address = (value: string) => {
  try {
    const url = new URL(value)
    return url.origin + (url.pathname === '/' ? '' : url.pathname)
  } catch {
    return value
  }
}
export type PublicNodeAddress = { ok: true; url: string } | { ok: false; error: string }
/** Mirrors the Host's rule so a malformed draft never reaches the manage API. */
export function parsePublicNodeAddress(value: string, locale?: Pick<ClientLocale, 'resolveText'>): PublicNodeAddress {
  const text = value.trim()
  if (!text)
    return { ok: false, error: clientText(locale, '自建服务器地址不能为空。', 'Self-hosted server URL is required.') }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return {
      ok: false,
      error: clientText(locale, '自建服务器地址格式无效，请填写完整的 https:// 地址。', 'Enter a valid https:// URL.'),
    }
  }
  if (url.protocol !== 'https:')
    return {
      ok: false,
      error: clientText(locale, '自建服务器必须使用 https:// 地址。', 'Self-hosted servers must use https://.'),
    }
  if (url.username || url.password)
    return {
      ok: false,
      error: clientText(
        locale,
        '自建服务器地址不能包含账号或密码。',
        'Self-hosted server URL cannot include a username or password.',
      ),
    }
  if (url.pathname !== '/' || url.search || url.hash)
    return {
      ok: false,
      error: clientText(
        locale,
        '自建服务器地址只能是域名，不能带路径、查询参数或锚点。',
        'Self-hosted server URL must be an origin only (no path, query, or hash).',
      ),
    }
  return { ok: true, url: url.origin }
}
/** Host[:port] is the shortest unique label for buttons and confirmations. */
export function nodeHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
export function nodeKindLabel(kind: PublicNodeKind | null, locale?: Pick<ClientLocale, 'resolveText'>): string {
  if (kind === 'gateway') return clientText(locale, '隧道网关', 'Tunnel gateway')
  if (kind === 'service') return clientText(locale, '自建服务器', 'Self-hosted server')
  return clientText(locale, '待确认', 'Unverified')
}
/** The Host shows fingerprints as eight upper-case groups of four digits. */
export function nodeFingerprintGroups(fingerprint: string | null, locale?: Pick<ClientLocale, 'resolveText'>): string {
  if (!fingerprint) return clientText(locale, '尚未上报', 'Not reported')
  const digits = fingerprint.replace(/[^0-9a-f]/gi, '').toUpperCase()
  if (digits.length !== 32) return fingerprint.toUpperCase()
  return digits.match(/.{4}/g)!.join('-')
}
export type NodeTone = 'ok' | 'warn' | 'danger' | 'neutral'
/** Protocol 2 names the node identity; protocol 1 only knows the flat host pair. */
export function publicNodeFingerprint(node: Pick<PublicNode, 'node' | 'fingerprint'>): string | null {
  return node.node?.fingerprint ?? node.fingerprint
}
/** The protocol tag tells a v2 node apart from a v1 single-host gateway without opening the row. */
export function publicNodeProtocolLabel(protocol: number | null, locale?: Pick<ClientLocale, 'resolveText'>): string {
  if (protocol === 2) return 'v2'
  if (protocol === 1) return clientText(locale, '旧版 v1（单主机）', 'Legacy v1 (single host)')
  return clientText(locale, '协议待确认', 'Unknown protocol')
}
export function nodeCheckStatus(
  node: Pick<PublicNode, 'pending' | 'lastCheckAt' | 'lastCheckOk'>,
  locale?: Pick<ClientLocale, 'resolveText'>,
): {
  label: string
  tone: NodeTone
} {
  if (node.pending) return { label: clientText(locale, '待检测确认', 'Pending check'), tone: 'warn' }
  if (node.lastCheckAt === null) return { label: clientText(locale, '尚未检测', 'Not checked'), tone: 'neutral' }
  return node.lastCheckOk
    ? { label: clientText(locale, '检测正常', 'Healthy'), tone: 'ok' }
    : { label: clientText(locale, '检测失败', 'Check failed'), tone: 'danger' }
}
/** Relative wording keeps the list scannable; old probes fall back to the panel's absolute form. */
export function checkedAtLabel(
  at: number | null,
  now = Date.now(),
  locale?: Pick<ClientLocale, 'resolveText'>,
): string {
  if (at === null) return clientText(locale, '尚未检测', 'Never checked')
  const elapsed = Math.max(0, now - at)
  if (elapsed < 60_000) return clientText(locale, '刚刚', 'Just now')
  if (elapsed < 3_600_000) {
    const mins = Math.floor(elapsed / 60_000)
    return clientText(locale, `${mins} 分钟前`, `${mins}m ago`)
  }
  if (elapsed < 86_400_000) {
    const hours = Math.floor(elapsed / 3_600_000)
    return clientText(locale, `${hours} 小时前`, `${hours}h ago`)
  }
  if (elapsed < 7 * 86_400_000) {
    const days = Math.floor(elapsed / 86_400_000)
    return clientText(locale, `${days} 天前`, `${days}d ago`)
  }
  return when(at, locale)
}
/** Relative device activity wording for the authorized devices list; full pairing time sits in the title tooltip. */
export function activeAtLabel(at: number, now = Date.now(), locale?: Pick<ClientLocale, 'resolveText'>): string {
  const mins = Math.max(0, Math.round((now - at) / 60_000))
  if (mins < 2) return clientText(locale, '刚刚活跃', 'Active just now')
  if (mins < 60) return clientText(locale, `${mins} 分钟前使用`, `Used ${mins}m ago`)
  const hours = Math.round(mins / 60)
  if (hours < 24) return clientText(locale, `${hours} 小时前使用`, `Used ${hours}h ago`)
  const days = Math.round(hours / 24)
  return clientText(locale, `${days} 天前使用`, `Used ${days}d ago`)
}
/** The current entry first, then entries awaiting confirmation, then the most recently probed. */
export function sortPublicNodes(nodes: readonly PublicNode[], current: string | null): PublicNode[] {
  const rank = (node: PublicNode) => (node.id === current ? 0 : node.pending ? 1 : 2)
  return [...nodes].sort(
    (left, right) =>
      rank(left) - rank(right) ||
      (right.lastCheckAt ?? 0) - (left.lastCheckAt ?? 0) ||
      right.addedAt - left.addedAt ||
      left.url.localeCompare(right.url),
  )
}
export function serviceStateLabel(
  service: Pick<ServiceNodeState, 'connected' | 'lastError'>,
  locale?: Pick<ClientLocale, 'resolveText'>,
): {
  label: string
  tone: NodeTone
  reason: string
} {
  if (service.connected) return { label: clientText(locale, '已连接', 'Connected'), tone: 'ok', reason: '' }
  if (service.lastError)
    return {
      label: clientText(locale, '未连接', 'Disconnected'),
      tone: 'danger',
      reason: hostMessage(service.lastError, locale, 'Cannot reach the relay. Check its address and network.'),
    }
  return { label: clientText(locale, '正在连接…', 'Connecting…'), tone: 'warn', reason: '' }
}

export interface ActivePublicChannelInfo {
  id: PublicChannelId
  name: string
  short: string
  url: string
  ms?: number
}

/** Resolve the currently active public access channel for header badge, home bar, and network hero. */
export function resolveActivePublicChannel(
  state: Status | null,
  currentNode: PublicNode | null,
  locale?: Pick<ClientLocale, 'resolveText'>,
): ActivePublicChannelInfo | null {
  if (!state?.enabled) return null
  const channelId: PublicChannelId | null =
    state.activePublicChannel !== undefined
      ? state.activePublicChannel
      : state.quickPublic?.phase === 'ready' && state.quickPublic.provider
        ? state.quickPublic.provider
        : state.activeMode === 'public' && currentNode?.kind === 'service'
          ? 'relay'
          : state.activeMode === 'public' && state.publicUrl
            ? 'domain'
            : null
  if (!channelId) return null
  const probes = state.routeProbes
  const probe =
    channelId === 'domain' && probes?.domainResults
      ? probes.domainResults[state.publicUrl || state.savedPublicUrl || '']
      : probes?.results[channelId]
  const probeMs = probe?.ok && probe.kind !== 'edge' ? probe.ms : undefined
  if (channelId === 'tailscale') {
    const url = state.quickPublic?.url || state.publicUrl || ''
    if (!url) return null
    return {
      id: 'tailscale',
      name: clientText(locale, 'Tailscale 固定地址', 'Tailscale'),
      short: 'Tailscale',
      url,
      ms: probeMs,
    }
  }
  if (channelId === 'cloudflared') {
    const url = state.quickPublic?.url || state.publicUrl || ''
    if (!url) return null
    return {
      id: 'cloudflared',
      name: clientText(locale, 'Cloudflare 临时通道', 'Cloudflare'),
      short: 'Cloudflare',
      url,
      ms: probeMs,
    }
  }
  if (channelId === 'relay') {
    const url = state.serviceNode?.origin || currentNode?.url || ''
    if (!url) return null
    return {
      id: 'relay',
      name: clientText(locale, '自建服务器', 'Self-hosted'),
      short: clientText(locale, '自建服务器', 'Self-hosted'),
      url,
      ms: probeMs,
    }
  }
  const url = state.publicUrl || state.savedPublicUrl || ''
  if (!url) return null
  return {
    id: 'domain',
    name: clientText(locale, '自定义域名', 'Custom domain'),
    short: clientText(locale, '自定义域名', 'Domain'),
    url,
    ms: probeMs,
  }
}

export type PublicDomainHealth = 'ok' | 'unverified' | 'confirmed-failure'

/** Classify the active custom domain's probe check into healthy, temporary unreachable, or confirmed failure. */
export function publicDomainHealth(check: Status['publicUrlCheck']): PublicDomainHealth {
  if (!check || check.reachable) return 'ok'
  if (check.failure === 'identity' || check.failure === 'tls' || check.failure === 'incompatible') {
    return 'confirmed-failure'
  }
  return 'unverified'
}

/** Resolve any leftover relay unregistration notice (explicit or legacy shape when the node was removed). */
export function relayUnregisterNotice(state: Status): { origin: string; message: string } | null {
  const svc = state.serviceNode
  if (!svc) return null
  if (svc.unregisterNotice) return svc.unregisterNotice
  const listed = state.publicNodes?.list ?? []
  if (!svc.connected && svc.lastError && !listed.some((node) => node.url === svc.origin)) {
    return { origin: svc.origin, message: svc.lastError }
  }
  return null
}

/** Strip scheme and port from a LAN base URL for compact display inside the NIC popover pill. */
export function shortHostLabel(base: string): string {
  return base.replace(/^https?:\/\//, '').replace(/:\d+$/, '')
}
