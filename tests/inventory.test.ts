import { Context, Service } from '@deepseek-ai/cordis'
import { mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { InventoryCache } from '../src/host/inventory-cache.js'
import { installInventoryCache } from '../src/host/inventory.js'
import { tempDir } from './fixtures/resources.js'

async function host() {
  const root = new Context()
  const gateway = { ctx: root.isolate('other') }
  const source = {
    resolution: { linkedRoots: [{ name: 'development' }] },
    metaOf: vi.fn((name: string, base: string) => ({ title: name + base, error: undefined as string | undefined })),
    packageOf: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }
  const removeSource = root.provide('pluginPackages', source)
  gateway.ctx.provide('typertGateway', {})
  const packages = (service = 'pluginInventory') =>
    gateway.ctx.extend({ invocation: { service } }).get('pluginPackages')
  const carry = root.plugin(installInventoryCache, tempDir())
  await carry.await()
  await vi.waitFor(() => expect(packages()).toBeInstanceOf(Service))
  return { root, source, gateway, packages, carry, removeSource }
}

it('reuses display metadata only within its package generation, specifier and resolution base', async () => {
  const { root, source, packages, carry } = await host()
  const read = (base = 'a') => packages().metaOf('installed', base)
  const first = read()
  expect(read()).toBe(first)
  expect(read('b')).not.toBe(first)
  expect(packages('pluginManager').metaOf('installed', 'a')).not.toBe(first)
  expect(root.get('pluginPackages')).toBe(source)
  root.events.emit('plugin-manager/changed', { reason: 'plugin' })
  expect(read()).toBe(first)
  root.events.emit('plugin-manager/changed', { reason: 'install' })
  const reinstalled = read()
  expect(reinstalled).not.toBe(first)
  source.resolution = { linkedRoots: [] }
  const next = read()
  expect(next).not.toBe(reinstalled)
  root.events.emit('hmr/reload', new Map())
  expect(read()).not.toBe(next)
  await carry.dispose()
})

it('releases a replaced package service and caches only the new provider', async () => {
  const { root, source, packages, carry, removeSource } = await host()
  packages().metaOf('installed', 'a')
  await removeSource()
  expect(packages()).toBeUndefined()
  const replacement = { ...source, metaOf: vi.fn(() => ({ title: 'new' })) }
  root.provide('pluginPackages', replacement)
  await vi.waitFor(() => expect(packages()).toBeInstanceOf(Service))
  expect(packages().metaOf('installed', 'a').title).toBe('new')
  packages().metaOf('installed', 'a')
  expect(replacement.metaOf).toHaveBeenCalledTimes(1)
  await carry.dispose()
  expect(packages()).toBe(replacement)
})

it('reads development links live and never keeps a metadata error', async () => {
  const { source, packages, carry } = await host()
  const read = (name: string) => packages().metaOf(name, 'a')
  expect(read('development/ui')).not.toBe(read('development/ui'))
  source.metaOf.mockReturnValueOnce({ title: 'plugin', error: 'missing icon' })
  expect(read('plugin').error).toBeDefined()
  expect(read('plugin').error).toBeUndefined()
  await carry.dispose()
})

it('leaves the root scope untouched when the gateway has no isolated context', async () => {
  const root = new Context()
  const source = { resolution: { linkedRoots: [] }, metaOf: vi.fn() }
  root.provide('pluginPackages', source)
  root.provide('typertGateway', {})
  const carry = root.plugin(installInventoryCache, tempDir())
  await carry.await()
  expect(root.get('pluginPackages')).toBe(source)
  await carry.dispose()
})

it('follows a profile reload, respects custom isolation and restores the host on unload', async () => {
  const { gateway, root, packages, source, carry } = await host()
  const bindings = gateway.ctx[Context.isolate]
  const reload = () => root.events.waterfall('loader/patch-context', gateway, () => {})
  const first = packages().metaOf('installed', 'a')
  delete bindings.pluginPackages
  await reload()
  expect(packages().metaOf('installed', 'a')).toBe(first)
  const other = Symbol('custom')
  bindings.pluginPackages = other
  await reload()
  expect(bindings.pluginPackages).toBe(other)
  delete bindings.pluginPackages
  await reload()
  await carry.dispose()
  expect(packages()).toBe(source)
})

function installed() {
  const root = tempDir()
  const file = join(root, 'inventory.json')
  const packageOf = (name: string) => {
    const dir = join(root, name)
    return { name, dir, manifestPath: join(dir, 'package.json') }
  }
  for (const name of ['a', 'b']) {
    const pkg = packageOf(name)
    mkdirSync(join(pkg.dir, 'locale'), { recursive: true })
    writeFileSync(pkg.manifestPath, JSON.stringify({ name, version: '1', icon: 'logo.svg' }))
    writeFileSync(join(pkg.dir, 'logo.svg'), '<svg/>')
    writeFileSync(join(pkg.dir, 'locale/en.json'), '{}')
  }
  const metaOf = vi.fn((name: string): { title: string; icon?: string; error?: string } => ({
    title: name,
    icon: 'data:image/svg+xml;base64,PHN2Zy8+',
  }))
  const start = (version = '1') =>
    new InventoryCache({ packageOf, metaOf }, { file, version, resource: (path) => join(root, path) })
  const list = async (cache: InventoryCache, names = ['a', 'b']) => {
    metaOf.mockClear()
    for (const name of names) expect(cache.metaOf(name, 'base')?.title).toBe(name)
    await cache.flush()
    return metaOf.mock.calls.map(([name]) => name)
  }
  return { file, root, start, list, metaOf }
}

it('reuses a restart snapshot without rewriting it and checks changes per plugin', async () => {
  const { file, root, start, list } = installed()
  expect(await list(start())).toEqual(['a', 'b'])
  const saved = statSync(file)
  const cache = start()
  expect(await list(cache)).toEqual([])
  expect(statSync(file).ino).toBe(saved.ino)
  expect(statSync(file).mtimeMs).toBe(saved.mtimeMs)
  writeFileSync(join(root, 'a/locale/zh.json'), '{}')
  cache.recheck()
  expect(await list(cache)).toEqual(['a'])
  writeFileSync(join(root, 'b/logo.svg'), '<svg width="9"/>')
  expect(await list(start())).toEqual(['b'])
  unlinkSync(join(root, 'a/locale/zh.json'))
  expect(await list(start())).toEqual(['a'])
  expect(await list(start(), ['b'])).toEqual([])
  expect(JSON.parse(readFileSync(file, 'utf8')).rows).toHaveLength(1)
  expect(await list(start())).toEqual(['a'])
})

it('rebuilds an incompatible or damaged snapshot and avoids persisting a metadata diagnostic', async () => {
  const { file, start, list, metaOf } = installed()
  await list(start())
  expect(await list(start('2'))).toEqual(['a', 'b'])
  writeFileSync(file, '{')
  const cache = start()
  metaOf.mockReturnValueOnce({ title: 'a', error: 'broken' })
  expect(await list(cache)).toEqual(['a', 'b'])
  expect(await list(start())).toEqual(['a'])
})

it('tracks a redirected icon after a same-version reinstall and retains late preset entries', async () => {
  const { root, start, list } = installed()
  const cache = start()
  await list(cache)
  writeFileSync(join(root, 'a/new.svg'), '<svg/>')
  writeFileSync(join(root, 'a/package.json'), JSON.stringify({ name: 'a', version: '1', icon: 'new.svg' }))
  cache.recheck()
  expect(await list(cache, ['a'])).toEqual(['a'])
  expect(await list(cache, ['b'])).toEqual([])
  writeFileSync(join(root, 'a/logo.svg'), '<svg width="4"/>')
  expect(await list(start())).toEqual([])
  writeFileSync(join(root, 'a/new.svg'), '<svg width="6"/>')
  expect(await list(start())).toEqual(['a'])
})
