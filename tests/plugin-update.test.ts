import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  PluginUpdate,
  UPDATE_CACHE_MS,
  UPDATE_RPC_TIMEOUT_MS,
  pickUpdate,
  resolvePluginManager,
  updateCard,
  type PluginManagerFace,
  type UpdateBundle,
  type UpdateVersionList,
} from '../src/client/plugin-update.js'

const NAME = '@winlin926/dsh-carry'
const CLIENT_DIR = new URL('../src/client/', import.meta.url)
function collectClientSource(dir: URL): string {
  const chunks: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const next = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir)
    if (entry.isDirectory()) chunks.push(collectClientSource(next))
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) chunks.push(readFileSync(next, 'utf8'))
  }
  return chunks.join('\n')
}
const SOURCE = collectClientSource(CLIENT_DIR)
const bundle = (overrides: Partial<UpdateBundle> = {}): UpdateBundle => ({
  name: NAME,
  installed: true,
  version: '0.6.0',
  update: 'registry',
  ...overrides,
})
const listed = (versions: Array<Record<string, unknown>>, installed = '0.6.0'): UpdateVersionList =>
  ({
    status: 'listed',
    installed,
    registry: 'https://registry.npmjs.org',
    versions: versions.map((item) => ({ version: '0.9.9', prerelease: false, bundle: true, ...item })) as never,
    omitted: 0,
  }) as UpdateVersionList

interface Calls {
  bundles: number
  versions: number
  updates: Array<{ version: string; registry?: string; requestId: string }>
}
function manager(
  overrides: {
    bundles?: () => Promise<unknown>
    versions?: () => Promise<unknown>
    update?: () => Promise<unknown>
  } = {},
): { face: PluginManagerFace; calls: Calls } {
  const calls: Calls = { bundles: 0, versions: 0, updates: [] }
  const face: PluginManagerFace = {
    async listBundles() {
      calls.bundles++
      return (overrides.bundles ?? (async () => ({ ok: true, value: [bundle()] })))() as never
    },
    async listVersions() {
      calls.versions++
      return (overrides.versions ?? (async () => ({ ok: true, value: listed([{ version: '0.7.0' }]) })))() as never
    },
    async updateBundle(_name, version, options) {
      calls.updates.push({ version, ...options })
      return (
        overrides.update ??
        (async () => ({
          ok: true,
          value: { from: '0.6.0', to: version, result: { changed: true, application: 'applied' } },
        }))
      )() as never
    },
  }
  return { face, calls }
}
function store(face: PluginManagerFace | null, options: { installed?: () => string | null; cacheMs?: number } = {}) {
  let clock = 1_000
  const update = new PluginUpdate({
    packageName: NAME,
    manager: () => face,
    installed: options.installed ?? (() => '0.5.0'),
    now: () => clock,
    cacheMs: options.cacheMs,
    requestId: () => 'request-1',
  })
  return {
    update,
    tick: (ms: number) => {
      clock += ms
    },
  }
}

describe('pickUpdate', () => {
  it('skips prereleases, non-bundles and incompatible versions in the manager order', () => {
    const versions = [
      { version: '0.9.0-rc.1', prerelease: true, bundle: true },
      { version: '0.8.0', prerelease: false, bundle: true, incompatible: { dsh: '>=0.3' } },
      { version: '0.7.5', prerelease: false, bundle: false },
      { version: '0.7.0', prerelease: false, bundle: true },
      { version: '0.6.0', prerelease: false, bundle: true },
    ]
    expect(pickUpdate(versions)?.version).toBe('0.7.0')
  })

  it('reports no candidate when every version is filtered out', () => {
    expect(pickUpdate([{ version: '0.9.0-beta.1', prerelease: true, bundle: true }])).toBeUndefined()
  })
})

describe('check', () => {
  it('offers the newest compatible stable release', async () => {
    const { face } = manager({
      versions: async () => ({ ok: true, value: listed([{ version: '0.7.1' }, { version: '0.7.0' }]) }),
    })
    const { update } = store(face)
    const snapshot = await update.check()
    expect(snapshot.phase).toBe('available')
    expect(snapshot.latest).toBe('0.7.1')
    expect(snapshot.installed).toBe('0.6.0')
    expect(updateCard(snapshot)).toMatchObject({ version: '0.6.0', action: '更新到 0.7.1', tone: 'warn' })
  })

  it('caches a result for ten minutes and re-asks only when asked to', async () => {
    const { face, calls } = manager()
    const { update, tick } = store(face)
    await update.check()
    expect(calls).toMatchObject({ bundles: 1, versions: 1 })
    tick(UPDATE_CACHE_MS - 1)
    await update.check()
    expect(calls).toMatchObject({ bundles: 1, versions: 1 })
    tick(2)
    await update.check()
    expect(calls).toMatchObject({ bundles: 2, versions: 2 })
    await update.check(true)
    expect(calls).toMatchObject({ bundles: 3, versions: 3 })
  })

  it('reports the newest version when none is newer', async () => {
    const { face } = manager({ versions: async () => ({ ok: true, value: listed([]) }) })
    const { update } = store(face)
    const snapshot = await update.check()
    expect(snapshot.phase).toBe('current')
    expect(snapshot.messageText.zh).toBe('已是最新版本')
    expect(updateCard(snapshot)).toMatchObject({ tone: 'ok', action: '检查更新' })
  })

  it('treats a missing plugin manager as a manual update, not an error', async () => {
    const { update } = store(null)
    const snapshot = await update.check()
    expect(snapshot.phase).toBe('unsupported')
    expect(snapshot.messageText.zh).toBe('请通过 DSH 插件管理器手动更新')
    expect(snapshot.detailText.zh).toContain('没有连到 DSH 插件管理器')
    expect(updateCard(snapshot)).toMatchObject({ action: '检查更新', tone: 'neutral' })
  })

  it('explains an installation that cannot be updated automatically', async () => {
    const { face } = manager({ bundles: async () => ({ ok: true, value: [bundle({ update: undefined })] }) })
    const { update } = store(face)
    const snapshot = await update.check()
    expect(snapshot.phase).toBe('unsupported')
    expect(snapshot.messageText.zh).toBe('请通过 DSH 插件管理器手动更新')
    expect(snapshot.detailText.zh).toContain('本地链接或 Git 固定提交')
  })

  it('ignores other bundles and reports a plugin the manager does not list', async () => {
    const other = manager({ bundles: async () => ({ ok: true, value: [bundle({ name: 'someone-else' })] }) })
    expect((await store(other.face).update.check()).phase).toBe('unsupported')

    const both = manager({ bundles: async () => ({ ok: true, value: [bundle({ name: 'someone-else' }), bundle()] }) })
    expect((await store(both.face).update.check()).phase).toBe('available')
  })

  it('maps a refused not-updatable answer to the manual hint', async () => {
    const { face } = manager({
      versions: async () => ({
        ok: true,
        value: { status: 'refused', problem: 'not-updatable', reason: 'link: dependency' },
      }),
    })
    const { update } = store(face)
    const snapshot = await update.check()
    expect(snapshot.phase).toBe('unsupported')
    expect(snapshot.detailText.zh).toBe('link: dependency')
  })

  it('reports network failures and rejected queries as errors the user can retry', async () => {
    const network = manager({
      versions: async () => ({ ok: true, value: { status: 'refused', problem: 'network', reason: 'ENOTFOUND' } }),
    })
    const networkSnapshot = await store(network.face).update.check()
    expect(networkSnapshot.phase).toBe('error')
    expect(networkSnapshot.detailText.zh).toContain('网络')

    const refused = manager({ bundles: async () => ({ ok: false, error: { message: '拒绝访问' } }) })
    const refusedSnapshot = await store(refused.face).update.check()
    expect(refusedSnapshot).toMatchObject({ phase: 'error', detailText: { zh: '拒绝访问' } })
    expect(updateCard(refusedSnapshot)).toMatchObject({ action: '重新检查', tone: 'danger' })

    const broken = manager({
      bundles: async () => {
        throw new Error('连接被重置')
      },
    })
    expect((await store(broken.face).update.check()).detailText.zh).toBe('连接被重置')
  })

  it('turns a missing-runtime stack into one actionable line', async () => {
    const stack =
      "node:internal/modules/cjs/loader:1575\nthrow err;\n^\nError: Cannot find module 'F:\\AIData\\DeepSeek\\resources\\runtime\\primary-runtime\\dependencies\\pnpm\\bin\\pnpm.mjs'\n    at Module._resolveFilename (node:internal/modules/cjs/loader:1571:15)\n{ code: 'MODULE_NOT_FOUND' }"
    const broken = manager({ bundles: async () => ({ ok: false, error: { message: stack } }) })
    const snapshot = await store(broken.face).update.check()
    expect(snapshot).toMatchObject({
      phase: 'error',
      detailText: { zh: 'DSH 安装缺少内置运行时（找不到 pnpm），请重装或修复 DSH 后重试。' },
    })
  })

  it('falls back to the Host version when the manager reports none', async () => {
    const { face } = manager({
      bundles: async () => ({ ok: true, value: [bundle({ version: undefined })] }),
      versions: async () => ({
        ok: true,
        value: {
          status: 'listed',
          registry: 'https://registry.npmjs.org',
          versions: [{ version: '0.7.0', prerelease: false, bundle: true }],
          omitted: 0,
        },
      }),
    })
    const { update } = store(face, { installed: () => '0.5.0' })
    expect((await update.check()).installed).toBe('0.5.0')
  })
})

describe('update', () => {
  it('asks for confirmation before installing, and cancellation returns to the offer', async () => {
    const { face, calls } = manager()
    const { update } = store(face)
    await update.check()
    update.ask()
    expect(update.snapshot().confirm).toBe(true)
    expect(updateCard(update.snapshot())).toMatchObject({ action: '确认更新' })
    update.cancel()
    expect(update.snapshot().confirm).toBe(false)
    expect(calls.updates).toHaveLength(0)
  })

  it('installs the offered version through the manager with a request id', async () => {
    const { face, calls } = manager()
    const { update } = store(face)
    await update.check()
    const snapshot = await update.update()
    expect(calls.updates).toEqual([
      { version: '0.7.0', registry: 'https://registry.npmjs.org', requestId: 'request-1' },
    ])
    expect(snapshot).toMatchObject({ phase: 'installed', installed: '0.7.0', messageText: { zh: '已更新到 0.7.0' } })
    expect(updateCard(snapshot)).toMatchObject({ version: '0.7.0' })
  })

  it('reports a restart requirement instead of promising the running version changed', async () => {
    const { face } = manager({
      update: async () => ({ ok: true, value: { result: { changed: true, application: 'restart-required' } } }),
    })
    const { update } = store(face)
    await update.check()
    const snapshot = await update.update()
    expect(snapshot.messageText.zh).toBe('已更新到 0.7.0，重启 DSH 后生效')
    expect(snapshot.detailText.zh).toContain('手动重启 DSH')
  })

  it('surfaces a failed installation with the manager message', async () => {
    const { face } = manager({
      update: async () => ({
        ok: true,
        value: { result: { changed: false, application: 'failed', error: { message: '权限不足' } } },
      }),
    })
    const { update } = store(face)
    await update.check()
    expect(await update.update()).toMatchObject({
      phase: 'error',
      messageText: { zh: '更新失败' },
      detailText: { zh: '权限不足' },
    })
  })

  it.each([
    [{ code: 'operation-error', diagnostic: 'test diagnostic' }, 'test diagnostic'],
    [{ code: 'unsupported-platform' }, 'unsupported-platform'],
    [{ code: 'operation-error', diagnostic: '  ', message: '旧版错误' }, '旧版错误'],
  ])('shows the manager installation reason from %o', async (error, detail) => {
    const { face } = manager({
      update: async () => ({ ok: true, value: { result: { changed: false, application: 'failed', error } } }),
    })
    const { update } = store(face)
    await update.check()
    expect(await update.update()).toMatchObject({ phase: 'error', detailText: { zh: detail } })
  })

  it('returns to the offer when the user cancels inside the manager', async () => {
    const { face } = manager({
      update: async () => ({ ok: true, value: { result: { changed: false, application: 'cancelled' } } }),
    })
    const { update } = store(face)
    await update.check()
    expect(await update.update()).toMatchObject({ phase: 'available', messageText: { zh: '已取消更新，仍在 0.6.0。' } })
  })

  it('recovers an unknown outcome by asking what is installed instead of installing again', async () => {
    let installed = '0.6.0'
    const { face, calls } = manager({
      bundles: async () => ({ ok: true, value: [bundle({ version: installed })] }),
      update: async () => {
        installed = '0.7.0'
        throw new Error('连接中断')
      },
    })
    const { update } = store(face)
    await update.check()
    const snapshot = await update.update()
    expect(calls.updates).toHaveLength(1)
    expect(snapshot).toMatchObject({
      phase: 'installed',
      statusCode: 'installed-restart',
      installed: '0.7.0',
      messageText: { zh: '已更新到 0.7.0，重启 DSH 后生效' },
    })
    // The new bytes are on disk, but the running Host still executes the old code until it restarts.
    expect(snapshot.detailText.zh).toContain('不需要重复安装')
    expect(snapshot.detailText.zh).toContain('重启 DSH 后生效')
    expect(updateCard(snapshot)).toMatchObject({ version: '0.7.0', tone: 'warn' })
  })

  it('keeps the restart hint when the manager reports ok:false but the target version is installed', async () => {
    let installed = '0.6.0'
    const { face, calls } = manager({
      bundles: async () => ({ ok: true, value: [bundle({ version: installed })] }),
      update: async () => {
        installed = '0.7.0'
        return { ok: false, error: { code: 'operation-error', message: '连接已关闭' } }
      },
    })
    const { update } = store(face)
    await update.check()
    update.ask()
    const snapshot = await update.update()
    expect(calls.updates).toHaveLength(1)
    expect(snapshot).toMatchObject({
      phase: 'installed',
      statusCode: 'installed-restart',
      installed: '0.7.0',
      latest: '0.7.0',
      busy: false,
      messageText: { zh: '已更新到 0.7.0，重启 DSH 后生效' },
    })
    expect(snapshot.detailText.zh).toContain('连接已关闭')
    expect(snapshot.detailText.zh).toContain('重启 DSH 后生效')
    const en = { resolveText: ({ en: text }: { zh: string; en: string }) => text }
    expect(updateCard(snapshot, en)).toMatchObject({
      version: '0.7.0',
      status: 'Updated to 0.7.0 (restart DSH to apply)',
      tone: 'warn',
    })
    expect(updateCard(snapshot, en).detail).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('reports the uncertainty when the installed version did not move', async () => {
    const { face, calls } = manager({
      update: async () => {
        throw new Error('连接中断')
      },
    })
    const { update } = store(face)
    await update.check()
    const snapshot = await update.update()
    expect(calls.updates).toHaveLength(1)
    expect(snapshot).toMatchObject({ phase: 'error', messageText: { zh: '更新结果不确定' } })
    expect(snapshot.detailText.zh).toContain('不要重复更新')
    expect(snapshot.detailText.zh).toContain('重启 DSH 后生效')
  })

  it('does nothing when no update was offered', async () => {
    const { face, calls } = manager({ versions: async () => ({ ok: true, value: listed([]) }) })
    const { update } = store(face)
    await update.check()
    await update.update()
    expect(calls.updates).toHaveLength(0)
  })
})

describe('plugin manager RPC timeouts', () => {
  it('fails a hung bundle query after the deadline and ignores a late answer', async () => {
    vi.useFakeTimers()
    try {
      const hung = Promise.withResolvers<unknown>()
      const { face } = manager({ bundles: () => hung.promise })
      const { update } = store(face)
      const pending = update.check()
      await vi.advanceTimersByTimeAsync(UPDATE_RPC_TIMEOUT_MS)
      const snapshot = await pending
      expect(snapshot).toMatchObject({ phase: 'error', statusCode: 'check-failed', busy: false })
      expect(snapshot.detailText.zh).toBe('插件管理器响应超时，请稍后重试。')
      expect(updateCard(snapshot).action).toBe('重新检查')
      hung.resolve({ ok: true, value: [bundle()] })
      await Promise.resolve()
      expect(update.snapshot()).toBe(snapshot)
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails a hung version lookup after the deadline', async () => {
    vi.useFakeTimers()
    try {
      const hung = Promise.withResolvers<unknown>()
      const { face } = manager({ versions: () => hung.promise })
      const { update } = store(face)
      const pending = update.check()
      await vi.advanceTimersByTimeAsync(UPDATE_RPC_TIMEOUT_MS)
      const snapshot = await pending
      expect(snapshot).toMatchObject({ phase: 'error', statusCode: 'check-failed', busy: false })
      expect(snapshot.detailText.zh).toBe('插件管理器响应超时，请稍后重试。')
      expect(updateCard(snapshot).action).toBe('重新检查')
    } finally {
      vi.useRealTimers()
    }
  })

  it('settles a hung update as uncertain without waiting for a second probe', async () => {
    vi.useFakeTimers()
    try {
      const hung = Promise.withResolvers<unknown>()
      const { face, calls } = manager({ update: () => hung.promise })
      const { update } = store(face)
      await update.check()
      update.ask()
      const pending = update.update()
      await vi.advanceTimersByTimeAsync(UPDATE_RPC_TIMEOUT_MS)
      const snapshot = await pending
      expect(snapshot).toMatchObject({ phase: 'error', statusCode: 'uncertain', busy: false })
      expect(snapshot.detailText.zh).toContain('插件管理器响应超时，请稍后重试。')
      expect(snapshot.detailText.zh).toContain('重启 DSH 后生效')
      expect(updateCard(snapshot).action).toBe('重新检查')
      expect(calls.bundles).toBe(1)
      hung.resolve({
        ok: true,
        value: { from: '0.6.0', to: '0.7.0', result: { changed: true, application: 'applied' } },
      })
      await Promise.resolve()
      expect(update.snapshot()).toBe(snapshot)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('resolvePluginManager', () => {
  it.each([0, 1])('honors %i listBundles parameters on discovery and after an interrupted install', async (arity) => {
    let version = '0.6.0'
    const { face, calls } = manager({
      bundles: async () => ({ ok: true, value: [bundle({ version })] }),
      update: async () => {
        version = '0.7.0'
        throw new Error('connection closed')
      },
    })
    const list = vi.spyOn(face, 'listBundles')
    const get = vi.fn(() => ({ parameters: Array.from({ length: arity }) }))
    const { update } = store(resolvePluginManager({ manager: face, typert: { remotes: { get } } }))
    expect(get).toHaveBeenCalledWith('pluginManager/listBundles')
    expect(await update.check()).toMatchObject({ phase: 'available', installed: '0.6.0' })
    update.ask()
    expect(await update.update()).toMatchObject({ phase: 'installed', installed: '0.7.0' })
    const args = arity ? [{ names: [NAME] }] : []
    expect(list.mock.calls).toEqual([args, args])
    expect(calls.updates).toHaveLength(1)
  })

  it('does not retry a failed bundle query with another signature', async () => {
    const { face, calls } = manager({
      bundles: async () => {
        throw new Error('unavailable')
      },
    })
    const { update } = store(resolvePluginManager({ manager: face }))
    expect(await update.check()).toMatchObject({ phase: 'error', detailText: { zh: 'unavailable' } })
    expect(calls).toEqual({ bundles: 1, versions: 0, updates: [] })
  })

  it('uses the injected manager and tolerates its absence', () => {
    const { face } = manager()
    expect(resolvePluginManager({ manager: face })).toBe(face)
    expect(resolvePluginManager({ manager: null })).toBeNull()
    expect(resolvePluginManager({ manager: { listBundles: () => {} } as unknown as PluginManagerFace })).toBeNull()
    expect(resolvePluginManager({})).toBeNull()
  })

  it('honours the browser QA fixture only when it exposes the full face', () => {
    const { face } = manager()
    const scope = globalThis as { __DSH_RC_UPDATE_FIXTURE__?: unknown }
    scope.__DSH_RC_UPDATE_FIXTURE__ = face
    try {
      expect(resolvePluginManager({ manager: null })).toBe(face)
    } finally {
      delete scope.__DSH_RC_UPDATE_FIXTURE__
    }
    expect(resolvePluginManager({ manager: null })).toBeNull()
  })

  it('rechecks on demand without caching a manual answer', async () => {
    const { face } = manager()
    let source: PluginManagerFace | null = null
    const update = new PluginUpdate({
      packageName: NAME,
      manager: () => source,
      installed: () => '0.6.0',
      requestId: () => 'request-1',
    })
    await update.check()
    expect(update.snapshot().phase).toBe('unsupported')
    source = face
    await update.check(true)
    expect(update.snapshot().phase).toBe('available')
  })

  it('does not lock the cache when the manager is missing or throws, and succeeds once it arrives', async () => {
    const { face } = manager()
    let source: PluginManagerFace | null = null
    let failResolver = true
    const update = new PluginUpdate({
      packageName: NAME,
      manager: () => {
        if (failResolver) throw new Error('service not ready')
        return source
      },
      installed: () => '0.6.0',
      requestId: () => 'request-1',
    })
    const throwing = await update.check()
    expect(throwing).toMatchObject({ phase: 'error', checkedAt: null })
    failResolver = false
    const missing = await update.check()
    expect(missing).toMatchObject({ phase: 'unsupported', checkedAt: null })
    source = face
    const arrived = await update.check()
    expect(arrived.phase).toBe('available')
    expect(arrived.checkedAt).not.toBeNull()
  })

  it('does not cache a transient check failure so the next automatic check retries', async () => {
    const { face } = manager()
    let fail = true
    const flaky: PluginManagerFace = {
      ...face,
      listBundles: async () =>
        fail
          ? ({ ok: false, error: { message: 'temporary network error' } } as never)
          : ({ ok: true, value: [{ name: NAME, installed: true, version: '0.6.0', update: 'registry' }] } as never),
    }
    const update = new PluginUpdate({
      packageName: NAME,
      manager: () => flaky,
      installed: () => '0.6.0',
      requestId: () => 'request-1',
    })
    const failed = await update.check()
    expect(failed).toMatchObject({ phase: 'error', checkedAt: null })
    fail = false
    const retried = await update.check()
    expect(retried.phase).toBe('available')
    expect(retried.checkedAt).not.toBeNull()
  })
})

describe('panel wiring', () => {
  it('resolves the plugin manager by name instead of injecting it', () => {
    expect(SOURCE).toContain("export const inject = ['slots', 'connection']")
    expect(SOURCE).toContain("ctx.get?.('remote:pluginManager') ?? ctx.get?.('remote.pluginManager')")
    expect(SOURCE).toContain('resolvePluginManager({ manager:')
  })

  it('hides the update controls from the phone: only the local panel wires the store', () => {
    expect(SOURCE).toContain('store={state?.local ? update : null}')
  })
})

describe('bilingual update snapshots', () => {
  const en = { resolveText: ({ en }: { zh: string; en: string }) => en }

  it('produces English card copy directly from structured snapshots without CJK leaks', async () => {
    const missingMgr = await store(null, { installed: () => null }).update.check()
    expect(missingMgr.statusCode).toBe('manual')
    const missingCard = updateCard(missingMgr, en)
    expect(missingCard).toMatchObject({ version: 'Unknown', action: 'Check for updates', tone: 'neutral' })
    expect(missingCard.status).not.toMatch(/[\u4e00-\u9fff]/)
    expect(missingCard.detail).not.toMatch(/[\u4e00-\u9fff]/)

    const { face } = manager({
      versions: async () => ({ ok: true, value: listed([{ version: '0.8.0' }]) }),
      update: async () => ({ ok: true, value: { result: { changed: true, application: 'restart-required' } } }),
    })
    const { update } = store(face)
    const avail = await update.check()
    expect(avail.statusCode).toBe('available')
    const availCard = updateCard(avail, en)
    expect(availCard).toMatchObject({ status: 'Update available: 0.8.0', action: 'Update to 0.8.0' })
    expect(availCard.detail).not.toMatch(/[\u4e00-\u9fff]/)

    update.ask()
    expect(update.snapshot().statusCode).toBe('confirm')
    expect(updateCard(update.snapshot(), en)).toMatchObject({
      status: 'Update to 0.8.0?',
      action: 'Confirm update',
    })

    const installed = await update.update()
    expect(installed.statusCode).toBe('installed-restart')
    const installedCard = updateCard(installed, en)
    expect(installedCard.status).toBe('Updated to 0.8.0 (restart DSH to apply)')
    expect(installedCard.detail).not.toMatch(/[\u4e00-\u9fff]/)

    const network = manager({
      versions: async () => ({ ok: true, value: { status: 'refused', problem: 'network', reason: 'offline' } }),
    })
    const netSnap = await store(network.face).update.check()
    expect(netSnap.statusCode).toBe('check-failed')
    const netCard = updateCard(netSnap, en)
    expect(netCard.status).toBe('Update check failed')
    expect(netCard.detail).toBe('Network error while fetching available versions. offline')
    expect(netCard.action).toBe('Retry check')
  })
})
