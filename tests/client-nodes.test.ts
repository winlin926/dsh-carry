import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { notifyPendingPairings } from '../src/client/components/SidebarEntry.js'
import {
  apply,
  checkedAtLabel,
  clientText,
  command,
  nodeCheckStatus,
  nodeFingerprintGroups,
  nodeHost,
  nodeKindLabel,
  parsePublicNodeAddress,
  publicNodeFingerprint,
  publicNodeProtocolLabel,
  remoteDiagnostics,
  serviceStateLabel,
  sortPublicNodes,
  watchLocalPairings,
  when,
} from '../src/client/index.js'
import type { PublicNode } from '../src/client/index.js'
import { updateCard, type UpdateSnapshot } from '../src/client/plugin-update.js'
import { setRemotePanelMounted } from '../src/client/useRemotePanel.js'
import { pairingPage } from '../src/pages.js'

const CLIENT_DIR = new URL('../src/client/', import.meta.url)
function collectClientSource(dir: URL): string {
  const chunks: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const next = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir)
    if (entry.isDirectory()) chunks.push(collectClientSource(next))
    else if (/\.(?:tsx?|css)$/u.test(entry.name)) chunks.push(readFileSync(next, 'utf8'))
  }
  return chunks.join('\n')
}
// The manage contract moved to src/shared; client assertions cover both the panel and that shared source.
const SOURCE =
  collectClientSource(CLIENT_DIR) + readFileSync(new URL('../src/shared/manage-contract.ts', import.meta.url), 'utf8')
const FINGERPRINT = 'e5029063f54829c639dac06e7a3de8cd'
const OTHER_FINGERPRINT = '0f1e2d3c4b5a69788796a5b4c3d2e1f0'
const makeNode = (overrides: Partial<PublicNode> = {}): PublicNode => ({
  id: 'node-1',
  url: 'https://node.example.com',
  kind: 'gateway',
  name: '节点一',
  version: '0.5.1',
  protocol: 1,
  capabilities: ['remote-control'],
  hostId: 'host-1',
  fingerprint: FINGERPRINT,
  node: null,
  identityChange: null,
  addedAt: 1_700_000_000_000,
  lastCheckAt: 1_700_000_500_000,
  lastCheckOk: true,
  lastCheckError: null,
  pending: false,
  ...overrides,
})

describe('parsePublicNodeAddress', () => {
  it('rejects an empty draft before any manage call', () => {
    expect(parsePublicNodeAddress('')).toEqual({ ok: false, error: '自建服务器地址不能为空。' })
    expect(parsePublicNodeAddress('   ')).toEqual({ ok: false, error: '自建服务器地址不能为空。' })
  })

  it('requires a complete URL with a scheme', () => {
    expect(parsePublicNodeAddress('node.example.com')).toEqual({
      ok: false,
      error: '自建服务器地址格式无效，请填写完整的 https:// 地址。',
    })
    expect(parsePublicNodeAddress('https://')).toEqual({
      ok: false,
      error: '自建服务器地址格式无效，请填写完整的 https:// 地址。',
    })
  })

  it('rejects insecure, credentialed and path-bearing addresses with the Host wording', () => {
    expect(parsePublicNodeAddress('http://node.example.com')).toEqual({
      ok: false,
      error: '自建服务器必须使用 https:// 地址。',
    })
    expect(parsePublicNodeAddress('https://user:secret@node.example.com')).toEqual({
      ok: false,
      error: '自建服务器地址不能包含账号或密码。',
    })
    expect(parsePublicNodeAddress('https://node.example.com/panel')).toEqual({
      ok: false,
      error: '自建服务器地址只能是域名，不能带路径、查询参数或锚点。',
    })
    expect(parsePublicNodeAddress('https://node.example.com/?a=1')).toEqual({
      ok: false,
      error: '自建服务器地址只能是域名，不能带路径、查询参数或锚点。',
    })
    expect(parsePublicNodeAddress('https://node.example.com/#top')).toEqual({
      ok: false,
      error: '自建服务器地址只能是域名，不能带路径、查询参数或锚点。',
    })
  })

  it('normalizes a valid address to its origin, keeping a non-default port', () => {
    expect(parsePublicNodeAddress('https://node.example.com')).toEqual({ ok: true, url: 'https://node.example.com' })
    expect(parsePublicNodeAddress(' https://node.example.com/ ')).toEqual({ ok: true, url: 'https://node.example.com' })
    expect(parsePublicNodeAddress('https://node.example.com:8443')).toEqual({
      ok: true,
      url: 'https://node.example.com:8443',
    })
  })
})

describe('nodeHost', () => {
  it('labels a node by host and port so two entries on one host stay distinguishable', () => {
    expect(nodeHost('https://node.example.com')).toBe('node.example.com')
    expect(nodeHost('https://node.example.com:8443')).toBe('node.example.com:8443')
    expect(nodeHost('not a url')).toBe('not a url')
  })
})

describe('nodeKindLabel', () => {
  it('maps the protocol kinds to the panel wording', () => {
    expect(nodeKindLabel('gateway')).toBe('隧道网关')
    expect(nodeKindLabel('service')).toBe('自建服务器')
    expect(nodeKindLabel(null)).toBe('待确认')
  })
})

describe('nodeFingerprintGroups', () => {
  it('formats 32 hex digits as eight upper-case groups of four', () => {
    expect(nodeFingerprintGroups(FINGERPRINT)).toBe('E502-9063-F548-29C6-39DA-C06E-7A3D-E8CD')
    expect(nodeFingerprintGroups('E502-9063-F548-29C6-39DA-C06E-7A3D-E8CD')).toBe(
      'E502-9063-F548-29C6-39DA-C06E-7A3D-E8CD',
    )
  })

  it('falls back without inventing groups', () => {
    expect(nodeFingerprintGroups(null)).toBe('尚未上报')
    expect(nodeFingerprintGroups('')).toBe('尚未上报')
    expect(nodeFingerprintGroups('not-a-fingerprint')).toBe('NOT-A-FINGERPRINT')
  })
})

describe('publicNodeFingerprint', () => {
  it('prefers the node identity and falls back to the legacy flat fingerprint', () => {
    const identity = { id: 'v'.repeat(43), fingerprint: OTHER_FINGERPRINT, publicKey: 'k'.repeat(43) }
    expect(publicNodeFingerprint(makeNode({ protocol: 2, node: identity, hostId: null, fingerprint: null }))).toBe(
      OTHER_FINGERPRINT,
    )
    expect(publicNodeFingerprint(makeNode({ protocol: 1 }))).toBe(FINGERPRINT)
    expect(publicNodeFingerprint(makeNode({ protocol: null, fingerprint: null }))).toBeNull()
  })
})

describe('publicNodeProtocolLabel', () => {
  it('distinguishes a v2 node identity from the legacy single-host protocol', () => {
    expect(publicNodeProtocolLabel(2)).toBe('v2')
    expect(publicNodeProtocolLabel(1)).toBe('旧版 v1（单主机）')
    expect(publicNodeProtocolLabel(null)).toBe('协议待确认')
  })
})

describe('checkedAtLabel', () => {
  const now = 1_700_000_000_000

  it('describes a never-checked entry', () => {
    expect(checkedAtLabel(null, now)).toBe('尚未检测')
  })

  it('handles clock skew without a negative wording', () => {
    expect(checkedAtLabel(now, now)).toBe('刚刚')
    expect(checkedAtLabel(now + 5_000, now)).toBe('刚刚')
  })

  it('steps through relative units at the exact boundaries', () => {
    expect(checkedAtLabel(now - 59_999, now)).toBe('刚刚')
    expect(checkedAtLabel(now - 60_000, now)).toBe('1 分钟前')
    expect(checkedAtLabel(now - 59 * 60_000, now)).toBe('59 分钟前')
    expect(checkedAtLabel(now - 60 * 60_000, now)).toBe('1 小时前')
    expect(checkedAtLabel(now - 23 * 3_600_000, now)).toBe('23 小时前')
    expect(checkedAtLabel(now - 24 * 3_600_000, now)).toBe('1 天前')
    expect(checkedAtLabel(now - 7 * 86_400_000 + 1, now)).toBe('6 天前')
  })

  it('falls back to the panel absolute format after a week', () => {
    const at = now - 7 * 86_400_000
    expect(checkedAtLabel(at, now)).toBe(when(at))
  })
})

describe('nodeCheckStatus', () => {
  it('reports pending, never checked, healthy and failed probes', () => {
    expect(nodeCheckStatus(makeNode({ pending: true }))).toEqual({ label: '待检测确认', tone: 'warn' })
    expect(nodeCheckStatus(makeNode({ lastCheckAt: null, lastCheckOk: false }))).toEqual({
      label: '尚未检测',
      tone: 'neutral',
    })
    expect(nodeCheckStatus(makeNode())).toEqual({ label: '检测正常', tone: 'ok' })
    expect(nodeCheckStatus(makeNode({ lastCheckAt: 1_700_000_000_000, lastCheckOk: false }))).toEqual({
      label: '检测失败',
      tone: 'danger',
    })
  })

  it('lets pending win over a stale check result', () => {
    expect(nodeCheckStatus(makeNode({ pending: true, lastCheckOk: false, lastCheckAt: 1 })).label).toBe('待检测确认')
  })
})

describe('sortPublicNodes', () => {
  it('puts the current node first, then entries awaiting confirmation', () => {
    const nodes = [
      makeNode({ id: 'checked-new', lastCheckAt: 900 }),
      makeNode({ id: 'current', lastCheckAt: 100 }),
      makeNode({ id: 'pending', pending: true, lastCheckAt: 950 }),
    ]
    expect(sortPublicNodes(nodes, 'current').map((node) => node.id)).toEqual(['current', 'pending', 'checked-new'])
  })

  it('orders the remaining entries by most recent check, then by added time', () => {
    const nodes = [
      makeNode({ id: 'old', lastCheckAt: 100 }),
      makeNode({ id: 'never-a', lastCheckAt: null, addedAt: 10 }),
      makeNode({ id: 'new', lastCheckAt: 900 }),
      makeNode({ id: 'never-b', lastCheckAt: null, addedAt: 20 }),
    ]
    expect(sortPublicNodes(nodes, null).map((node) => node.id)).toEqual(['new', 'old', 'never-b', 'never-a'])
  })

  it('keeps a deterministic order for equal entries and never mutates the input', () => {
    const nodes = [
      makeNode({ id: 'b', url: 'https://b.example.com' }),
      makeNode({ id: 'a', url: 'https://a.example.com' }),
    ]
    const sorted = sortPublicNodes(nodes, null)
    expect(sorted.map((node) => node.id)).toEqual(['a', 'b'])
    expect(nodes.map((node) => node.id)).toEqual(['b', 'a'])
    expect(sorted).not.toBe(nodes)
  })
})

describe('serviceStateLabel', () => {
  it('separates connected, connecting and failed states with the Host reason', () => {
    expect(serviceStateLabel({ connected: true })).toEqual({ label: '已连接', tone: 'ok', reason: '' })
    expect(serviceStateLabel({ connected: false })).toEqual({ label: '正在连接…', tone: 'warn', reason: '' })
    expect(serviceStateLabel({ connected: false, lastError: '节点身份校验失败。' })).toEqual({
      label: '未连接',
      tone: 'danger',
      reason: '节点身份校验失败。',
    })
  })
})

describe('connection way copy', () => {
  it('keeps the old network wording out of the panel', () => {
    expect(SOURCE).not.toContain('任意网络')
  })
})

describe('node interactions use the documented manage actions', () => {
  it('wires every node control to its manage action', () => {
    for (const action of [
      'addPublicNode',
      'checkPublicNode',
      'setCurrentPublicNode',
      'removePublicNode',
      'confirmPublicNodeIdentity',
      'approveServicePairing',
      'rejectServicePairing',
    ]) {
      expect(SOURCE).toContain(action)
    }
  })
})

describe('public node identity copy', () => {
  it('states the trust boundary of a public node verbatim', () => {
    expect(SOURCE).toContain(
      '通过 HTTPS 连接该节点。节点或隧道运营者可能看到转发给本机的请求与内容，本插件不提供端到端加密。请只添加你信任的节点。',
    )
  })

  it('explains an identity change and offers re-confirmation instead of pretending it is healthy', () => {
    expect(SOURCE).toContain('节点身份已变化，需要重新确认')
    expect(SOURCE).toContain('原节点指纹')
    expect(SOURCE).toContain('新节点指纹')
    expect(SOURCE).toContain('重新确认')
    expect(SOURCE).toContain('当前自建服务器')
  })

  it('shows the v2 node fingerprint and protocol label rather than the legacy host identity', () => {
    expect(SOURCE).toContain('节点指纹')
    expect(SOURCE).toContain('旧版 v1（单主机）')
    expect(SOURCE).toContain('publicNodeProtocolLabel')
  })

  it('cannot set a node with a pending identity change as the current one', () => {
    expect(SOURCE).toContain('需先确认身份')
    expect(SOURCE).toContain('disabled={disabled || !!change}')
  })
})

describe('pairing page', () => {
  const page = pairingPage()

  it('derives the target host fingerprint locally from the QR public key', () => {
    expect(page).toContain('crypto.subtle.digest')
    expect(page).toContain("params.get('key')")
    expect(page).toContain('二维码中的主机指纹与这台电脑不一致')
    expect(page).toContain('目标主机指纹')
    expect(page).toContain('确认是本机')
  })

  it('shows the node type without any short verification code', () => {
    expect(page).toContain('隧道网关')
    expect(page).toContain('自建服务器')
    expect(page).not.toContain('verificationCode')
    expect(page).not.toContain('8 位')
    expect(page).not.toContain('短码')
  })
})

describe('sidebar pairing approvals', () => {
  it('only watches on the local page, including a foreground return', () => {
    vi.useFakeTimers()
    const page = Object.assign(new EventTarget(), { hidden: false })
    vi.stubGlobal('document', page)
    const check = vi.fn()
    try {
      vi.stubGlobal('__DSH_REMOTE_CONTROL__', true)
      expect(watchLocalPairings(check)).toBeUndefined()
      expect(vi.getTimerCount()).toBe(0)
      vi.advanceTimersByTime(60_000)
      page.dispatchEvent(new Event('visibilitychange'))
      expect(check).not.toHaveBeenCalled()

      vi.stubGlobal('__DSH_REMOTE_CONTROL__', undefined)
      const stop = watchLocalPairings(check)!
      expect(check).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(2500)
      expect(check).toHaveBeenCalledTimes(2)
      page.hidden = true
      vi.advanceTimersByTime(2500)
      page.hidden = false
      page.dispatchEvent(new Event('visibilitychange'))
      expect(check).toHaveBeenCalledTimes(3)
      stop()
      page.dispatchEvent(new Event('visibilitychange'))
      expect(check).toHaveBeenCalledTimes(3)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('polls hidden desktops every ten seconds with permission, including while the full panel sleeps', () => {
    vi.useFakeTimers()
    const page = Object.assign(new EventTarget(), { hidden: true })
    const notifications = { permission: 'default' }
    vi.stubGlobal('document', page)
    vi.stubGlobal('Notification', notifications)
    const check = vi.fn()
    const stop = watchLocalPairings(check)!
    try {
      vi.advanceTimersByTime(20_000)
      expect(check).not.toHaveBeenCalled()
      notifications.permission = 'granted'
      setRemotePanelMounted(true)
      vi.advanceTimersByTime(9999)
      expect(check).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(check).toHaveBeenCalledTimes(1)
      setRemotePanelMounted(false)
      vi.advanceTimersByTime(10_000)
      expect(check).toHaveBeenCalledTimes(2)
      page.hidden = false
      page.dispatchEvent(new Event('visibilitychange'))
      expect(check).toHaveBeenCalledTimes(3)
      vi.advanceTimersByTime(2500)
      expect(check).toHaveBeenCalledTimes(4)
    } finally {
      stop()
      setRemotePanelMounted(false)
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('pauses sidebar polling while the desktop panel is mounted and notifies once when hidden', () => {
    vi.useFakeTimers()
    const page = Object.assign(new EventTarget(), { hidden: false })
    vi.stubGlobal('document', page)
    const check = vi.fn()
    try {
      vi.stubGlobal('__DSH_REMOTE_CONTROL__', undefined)
      setRemotePanelMounted(true)
      const stop = watchLocalPairings(check)!
      expect(check).not.toHaveBeenCalled()
      vi.advanceTimersByTime(5000)
      expect(check).not.toHaveBeenCalled()
      setRemotePanelMounted(false)
      expect(check).toHaveBeenCalledTimes(1)
      stop()

      const created: Array<{ title: string; options: unknown }> = []
      class FakeNotification {
        static permission = 'granted'
        constructor(title: string, options?: unknown) {
          created.push({ title, options })
        }
      }
      vi.stubGlobal('Notification', FakeNotification)
      const notified = new Set<string>()
      const waiting = {
        requests: [
          { id: 'r1', name: 'iPhone', via: 'lan' as const, nodeConfirmed: true, expiresAt: Date.now() + 60_000 },
        ],
        servicePairings: [],
      }
      const zhLocale = { resolveText: ({ zh }: { zh: string; en: string }) => zh }
      page.hidden = false
      notifyPendingPairings(waiting, notified, zhLocale)
      expect(created).toHaveLength(0)

      page.hidden = true
      notifyPendingPairings(waiting, notified, zhLocale)
      notifyPendingPairings(waiting, notified, zhLocale)
      expect(created).toHaveLength(1)
      expect(created[0]!.title).toBe('新的手机配对请求')
    } finally {
      setRemotePanelMounted(false)
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })
})

describe('remote panel', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('uses the Host language, falling back to the document then the browser', () => {
    const doc = { documentElement: { lang: 'zh-CN' } }
    vi.stubGlobal('document', doc)
    vi.stubGlobal('navigator', { language: 'en-US' })
    expect(clientText(undefined, '远程控制', 'Remote Control')).toBe('远程控制')
    expect(clientText({ resolveText: (words) => words.en }, '远程控制', 'Remote Control')).toBe('Remote Control')
    doc.documentElement.lang = ''
    expect(clientText(undefined, '远程控制', 'Remote Control')).toBe('Remote Control')
  })

  it('binds the Host session connection on the remote page and returns its cleanup', () => {
    const unbind = vi.fn()
    const bindConnection = vi.fn(() => unbind)
    const page = { __DSH_REMOTE_CONTROL__: false, __DSH_RC_CONNECTION__: { bindConnection } }
    vi.stubGlobal('window', page)
    const connection = {
      state: { getSnapshot: () => 'connected', subscribe: () => unbind },
      generation: { getSnapshot: () => ({}), subscribe: () => unbind },
      reconnect: vi.fn(),
    }
    const effect = vi.fn<Parameters<typeof apply>[0]['effect']>()
    apply({ effect, connection, slots: { inject: vi.fn(), register: vi.fn() } })
    const bind = effect.mock.calls.find(([, label]) => label === 'remote-control connection')![0]
    expect(bind()).toBeUndefined()
    expect(bindConnection).not.toHaveBeenCalled()
    page.__DSH_REMOTE_CONTROL__ = true
    expect(bind()).toBe(unbind)
    expect(bindConnection).toHaveBeenCalledExactlyOnceWith(connection)
    expect(connection.reconnect).not.toHaveBeenCalled()
  })

  it('restores only a listed session and leaves an already retained main view alone', () => {
    const runtime: { sessionDraft?: (id: string, text?: string) => string | undefined } = {}
    const page = Object.assign(new EventTarget(), { __DSH_REMOTE_CONTROL__: true, __DSH_RC_CONNECTION__: runtime })
    vi.stubGlobal('window', page)
    const openSession = vi.fn()
    const row = { id: 'chat', retainedBy: { mainView: 0 } }
    const binding = { ctx: {} }
    const sessions = { binding: () => binding, list: { getSnapshot: () => ({ phase: 'ready', byId: { chat: row } }) } }
    const editor = { draft: '', phase: 'plain', attachmentIds: [], occurrences: [] }
    const initialize = vi.fn(() => 'applied')
    const conversation = {
      input: { for: () => ({ state: { getSnapshot: () => editor } }), requestDraftInitialization: initialize },
    }
    const effect = vi.fn<Parameters<typeof apply>[0]['effect']>()
    const get = (name: string) =>
      name === 'sessions'
        ? sessions
        : name === 'uiWorkspace'
          ? { openSession }
          : name === 'conversation'
            ? conversation
            : undefined
    apply({ effect, get, slots: { inject: vi.fn(), register: vi.fn() } })
    const dispose = effect.mock.calls.find(([, label]) => label === 'remote-control session restore')![0]()
    const request = (detail: string) =>
      page.dispatchEvent(new CustomEvent('dsh-rc-restore-session', { detail, cancelable: true }))
    expect(request('deleted')).toBe(true)
    expect(request('chat')).toBe(false)
    expect(runtime.sessionDraft?.('chat', 'draft')).toBe('blocked')
    expect(initialize).not.toHaveBeenCalled()
    row.retainedBy.mainView = 1
    expect(request('chat')).toBe(false)
    expect(openSession).toHaveBeenCalledExactlyOnceWith('chat')
    expect(runtime.sessionDraft?.('chat', 'draft')).not.toBe('restored')
    expect(initialize).toHaveBeenCalledWith(binding, { prompt: 'draft', whenDraftExists: 'keep' })
    editor.draft = 'draft'
    initialize.mockReturnValue('preserved')
    expect(runtime.sessionDraft?.('chat', 'other')).toBe('preserved')
    expect(runtime.sessionDraft?.('chat', 'draft')).toBe('restored')
    editor.phase = 'sending'
    expect(JSON.parse(runtime.sessionDraft!('chat')!)).toMatchObject({ draft: 'draft', busy: true })
    dispose?.()
    expect(runtime.sessionDraft).toBeUndefined()
    expect(request('chat')).toBe(true)
  })

  it('copies only valid diagnostic data and keeps entry distinct from active route', () => {
    const safe = { version: '0.7.0', entry: 'public', route: 'direct', phase: 'connected', durationMs: 40 } as const
    const extra = { url: 'https://private.example', fingerprint: FINGERPRINT, ticket: 'pair-1', cookie: 'session' }
    expect(JSON.parse(remoteDiagnostics({ ...safe, ...extra }))).toEqual(safe)
    const malformed = {
      ...extra,
      version: extra.ticket,
      entry: extra.url,
      route: extra.url,
      phase: 'reconnecting',
      reason: extra.fingerprint,
      durationMs: Infinity,
    }
    expect(JSON.parse(remoteDiagnostics(malformed as Parameters<typeof remoteDiagnostics>[0]))).toEqual({
      phase: 'reconnecting',
    })
  })
})

describe('command', () => {
  const transport = globalThis as unknown as { __DSH_TRANSPORT__?: { fetch?: typeof fetch } }
  const original = transport.__DSH_TRANSPORT__
  afterEach(() => {
    if (original === undefined) delete transport.__DSH_TRANSPORT__
    else transport.__DSH_TRANSPORT__ = original
  })
  const respond = (body: unknown, status = 200) => {
    transport.__DSH_TRANSPORT__ = {
      fetch: async () =>
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
    }
  }

  it('turns an HTTP 200 node failure into the thrown Chinese reason', async () => {
    respond({ ok: false, message: '该自建服务器已存在。' })
    await expect(command({ action: 'addPublicNode', url: 'https://node.example.com' })).rejects.toThrow(
      '该自建服务器已存在。',
    )
  })

  it('renders a structured node error in English independently of the original wording', async () => {
    respond({ ok: false, code: 'duplicate', message: '地址重复', localized: { zh: '地址重复', en: 'Already added.' } })
    await expect(command({ action: 'addPublicNode' }, { resolveText: ({ en }) => en })).rejects.toThrow(
      'Already added.',
    )
  })

  it('passes a successful payload through', async () => {
    respond({ ok: true, node: { id: 'node-1' } })
    const result = (await command({ action: 'checkPublicNode', id: 'node-1' })) as unknown as { ok: boolean }
    expect(result.ok).toBe(true)
  })

  it('keeps the HTTP error wording and prefers localized errors when present', async () => {
    respond({ error: '当前没有连接自建服务器。' }, 400)
    await expect(command({ action: 'approveServicePairing', id: 'pair-1' })).rejects.toThrow('当前没有连接自建服务器。')

    const en = { resolveText: ({ en }: { zh: string; en: string }) => en }
    respond(
      {
        error: '仅支持在本机修改此项设置。',
        code: 'LOCAL_ONLY',
        localized: { zh: '仅支持在本机修改此项设置。', en: 'This setting can only be changed on the computer.' },
      },
      403,
    )
    await expect(command({ action: 'preferences', autoStart: true }, en)).rejects.toThrow(
      'This setting can only be changed on the computer.',
    )
    await expect(command({ action: 'preferences', autoStart: true })).rejects.toThrow('仅支持在本机修改此项设置。')
  })

  it('turns non-JSON error and success responses into localized connection failures', async () => {
    const en = { resolveText: ({ en }: { zh: string; en: string }) => en }
    transport.__DSH_TRANSPORT__ = {
      fetch: async () =>
        new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }),
    }
    await expect(command({ action: 'status' })).rejects.toThrow('连接失败（HTTP 502）')
    await expect(command({ action: 'status' }, en)).rejects.toThrow('Connection failed (HTTP 502)')

    transport.__DSH_TRANSPORT__ = {
      fetch: async () => new Response('<html>ok</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    }
    await expect(command({ action: 'status' })).rejects.toThrow('连接失败：电脑返回了无法识别的响应。')
    await expect(command({ action: 'status' }, en)).rejects.toThrow(
      'Connection failed: the computer returned an unrecognized response.',
    )
  })

  it('rejects null and non-object management responses', async () => {
    for (const body of ['null', 'false', '42', '"text"', '[]']) {
      transport.__DSH_TRANSPORT__ = {
        fetch: async () => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }),
      }
      await expect(command({ action: 'status' })).rejects.toThrow('无法识别的响应')
    }
  })
})

describe('panel UX regressions', () => {
  it('wires settings-style public access rows, route latency probing, and seamless channel switching', () => {
    expect(SOURCE).toContain('const port = state.publicPort')
    expect(SOURCE).toContain('probeRoutes')
    expect(SOURCE).toContain('activatePublicDomain')
    expect(SOURCE).toContain('disablePublicAccess')
    expect(SOURCE).not.toContain('cloudflared tunnel --url')
  })

  it('removes the duplicate browser entry row and replaces window.confirm with ConfirmDialog', () => {
    expect(SOURCE).not.toContain('dsrc-browser-entry')
    expect(SOURCE).not.toContain('href={state.links[0].base}')
    expect(SOURCE).not.toContain('enablePublic: true')
    const pairingSrc = readFileSync(new URL('../src/client/components/PairingAndDevices.tsx', import.meta.url), 'utf8')
    const drawersSrc = readFileSync(
      new URL('../src/client/components/PublicChannelDrawers.tsx', import.meta.url),
      'utf8',
    )
    expect(pairingSrc).toContain('<ConfirmDialog')
    expect(pairingSrc).not.toMatch(/\bconfirm\s*\(/)
    expect(drawersSrc).toContain('<ConfirmDialog')
    expect(drawersSrc).not.toMatch(/\bconfirm\s*\(/)
  })

  it('guards QR refresh against pending service-node pairings and prompts for them in the sidebar', () => {
    expect(SOURCE).toContain('state?.serviceNode?.pendingPairings.length')
    expect(SOURCE).toContain('servicePairings?: ServicePairing[]')
    expect(SOURCE).toContain("decision === 'approve' ? 'approveServicePairing' : 'rejectServicePairing'")
  })

  it('marks ephemeral devices and keeps temporary tunnel domains out of fixed-domain inputs', () => {
    expect(SOURCE).toContain('ephemeral?: boolean')
    expect(SOURCE).toContain(
      "device.ephemeral ? <span className=\"dsrc-tag\">{text('临时', 'Temporary')}</span> : null",
    )
    expect(SOURCE).toContain('savedPublicUrl?: string | null')
  })
})

describe('client locale localization', () => {
  const en = { resolveText: ({ en }: { zh: string; en: string }) => en }

  it('localizes public node validation, metadata, health, and service states when an English locale is given', () => {
    expect(parsePublicNodeAddress('', en)).toEqual({ ok: false, error: 'Self-hosted server URL is required.' })
    expect(parsePublicNodeAddress('http://node.example.com', en)).toEqual({
      ok: false,
      error: 'Self-hosted servers must use https://.',
    })
    expect(nodeKindLabel('gateway', en)).toBe('Tunnel gateway')
    expect(nodeKindLabel('service', en)).toBe('Self-hosted server')
    expect(nodeKindLabel(null, en)).toBe('Unverified')
    expect(nodeFingerprintGroups(null, en)).toBe('Not reported')
    expect(publicNodeProtocolLabel(1, en)).toBe('Legacy v1 (single host)')
    expect(publicNodeProtocolLabel(null, en)).toBe('Unknown protocol')
    expect(nodeCheckStatus({ pending: true, lastCheckAt: null, lastCheckOk: false }, en)).toEqual({
      label: 'Pending check',
      tone: 'warn',
    })
    expect(nodeCheckStatus({ pending: false, lastCheckAt: 1_700_000_000_000, lastCheckOk: true }, en)).toEqual({
      label: 'Healthy',
      tone: 'ok',
    })
    expect(checkedAtLabel(null, 1_700_000_000_000, en)).toBe('Never checked')
    expect(checkedAtLabel(1_699_999_990_000, 1_700_000_000_000, en)).toBe('Just now')
    expect(checkedAtLabel(1_699_999_700_000, 1_700_000_000_000, en)).toBe('5m ago')
    expect(serviceStateLabel({ connected: true }, en)).toEqual({
      label: 'Connected',
      tone: 'ok',
      reason: '',
    })
    expect(serviceStateLabel({ connected: false }, en)).toEqual({
      label: 'Connecting…',
      tone: 'warn',
      reason: '',
    })
  })

  it('keeps default zh output in headless Node even when navigator.language is en-US, while respecting DOM lang', () => {
    try {
      vi.stubGlobal('navigator', { language: 'en-US' })
      expect(clientText(undefined, '中文', 'English')).toBe('中文')
      expect(parsePublicNodeAddress('')).toEqual({ ok: false, error: '自建服务器地址不能为空。' })

      vi.stubGlobal('document', { documentElement: { lang: 'en-US' } })
      expect(clientText(undefined, '中文', 'English')).toBe('English')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('NodeRow per-action busy state and English i18n', () => {
  const en = { resolveText: ({ en }: { zh: string; en: string }) => en }

  it('isolates per-action busy labels on relay node rows in PublicChannelDrawers', () => {
    expect(SOURCE).toContain("const rowAction = workingNode === node.id ? workingAction : ''")
    expect(SOURCE).toContain("rowAction === 'checkPublicNode' ? text('检测中…', 'Checking…') : text('检测', 'Check')")
    expect(SOURCE).toContain("rowAction === 'setCurrentPublicNode'")
    expect(SOURCE).toContain("rowAction === 'removePublicNode' ? text('删除中…', 'Removing…') : text('删除', 'Remove')")
  })

  it('translates structured plugin update cards and command() transport errors into English', async () => {
    const headerSrc = readFileSync(new URL('../src/client/components/PanelHeader.tsx', import.meta.url), 'utf8')
    expect(headerSrc).not.toContain('DETAIL_EN')
    expect(headerSrc).not.toContain('localizedDetail')

    const base = {
      installed: '0.9.0',
      latest: '0.9.1',
      checkedAt: 1,
      progress: null,
      confirm: false,
      busy: false,
    } as const
    const samples: UpdateSnapshot[] = [
      {
        ...base,
        phase: 'available',
        statusCode: 'available',
        messageText: { zh: '可更新到 0.9.1', en: 'Update available: 0.9.1' },
        detailText: {
          zh: '更新由 DSH 插件管理器安装；完成后可能需要手动重启 DSH。',
          en: 'Installed by DSH Plugin Manager; you may need to restart DSH afterward.',
        },
      },
      {
        ...base,
        phase: 'unsupported',
        statusCode: 'manual',
        messageText: { zh: '请通过 DSH 插件管理器手动更新', en: 'Update manually through DSH Plugin Manager' },
        detailText: {
          zh: '插件管理器里没有 @winlin926/dsh-carry，可能不是通过插件源安装的。',
          en: '@winlin926/dsh-carry is not registered in Plugin Manager; it may not have been installed from a registry.',
        },
      },
      {
        ...base,
        phase: 'error',
        statusCode: 'uncertain',
        messageText: { zh: '更新结果不确定', en: 'Update status uncertain' },
        detailText: {
          zh: 'timeout 请打开 DSH 插件管理器确认已安装版本；确认前不要重复更新。',
          en: 'timeout Open DSH Plugin Manager to check the installed version before retrying.',
        },
      },
      {
        ...base,
        phase: 'error',
        statusCode: 'check-failed',
        messageText: { zh: '检查更新失败', en: 'Update check failed' },
        detailText: {
          zh: '读取版本列表时网络出错。 offline',
          en: 'Network error while fetching available versions. offline',
        },
      },
    ]
    for (const sample of samples) {
      const card = updateCard(sample, en)
      expect(card.status).not.toMatch(/[\u4e00-\u9fff]/)
      expect(card.detail).not.toMatch(/[\u4e00-\u9fff]/)
    }

    const abortErr = Object.assign(new Error('aborted'), { name: 'TimeoutError' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortErr))
    try {
      await expect(command({ action: 'status' }, en)).rejects.toThrow('Connection to the computer timed out')
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
      await expect(command({ action: 'status' }, en)).rejects.toThrow('Could not reach the computer')
      await expect(command({ action: 'status' }, { resolveText: ({ zh }) => zh })).rejects.toThrow(
        '无法连接到电脑，请检查网络后重试。',
      )
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response('{}', { status: 502, headers: { 'content-type': 'application/json' } })),
      )
      await expect(command({ action: 'status' }, en)).rejects.toThrow('Connection failed (HTTP 502)')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
