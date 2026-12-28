import { Context, Service } from '@deepseek-ai/cordis'
import { InventoryCache, inventoryFile, type MetadataSource } from './inventory-cache.js'

type Resolution = { linkedRoots: readonly { name: string }[] }
interface Packages extends MetadataSource {
  readonly resolution: Resolution
  refresh(): Promise<void>
  replace(next: Resolution): void
}

// DSH still builds each inventory from live Loader entries and agent presets.
// Only display metadata belongs to the installed package generation.
class InventoryPackages extends Service {
  private generation: Resolution

  constructor(
    ctx: Context,
    private readonly source: Packages,
    private readonly cache: InventoryCache,
  ) {
    super(ctx, 'pluginPackages')
    this.generation = source.resolution
    ctx.effect(() => () => cache.flush())
    ctx.events.on('plugin-manager/changed', ({ reason }) => {
      // A same-version reinstall can keep the existing resolution.
      if (reason !== 'plugin') cache.recheck()
    })
    ctx.events.on('hmr/reload', () => cache.recheck())
  }

  get resolution() {
    return this.source.resolution
  }
  packageOf(specifier: string, base: string) {
    return this.source.packageOf(specifier, base)
  }
  refresh() {
    return this.source.refresh()
  }
  replace(next: Resolution) {
    this.source.replace(next)
  }

  metaOf(specifier: string, base: string) {
    if (this.ctx.invocation?.service !== 'pluginInventory') return this.source.metaOf(specifier, base)
    const current = this.source.resolution
    if (current !== this.generation) {
      this.generation = current
      this.cache.recheck()
    }
    // Linked development packages can change on disk outside DSH's package lifecycle.
    if (current.linkedRoots.some(({ name }) => specifier === name || specifier.startsWith(`${name}/`)))
      return this.source.metaOf(specifier, base)
    return this.cache.metaOf(specifier, base)
  }
}

export function installInventoryCache(ctx: Context, storage: string) {
  ctx.inject(['pluginPackages'], (host) => {
    if (host[Context.isolate].pluginPackages !== host[Context.root][Context.isolate].pluginPackages) return
    const source: Packages = host.get('pluginPackages')
    if (!source.resolution?.linkedRoots || typeof source.metaOf !== 'function') return
    const label = Symbol('Carry inventory')
    const scoped = host.isolate('pluginPackages', label)
    const anchor = host.get('profileContext')?.installAnchor
    new InventoryPackages(scoped, source, new InventoryCache(source, inventoryFile(storage, anchor)))
    scoped.inject(['typertGateway', 'pluginPackages'], (owner) => bindInventory(owner, label))
  })
}

// Cordis resolves this.ctx.get() at the caller. Bind only the active Typert
// gateway, after the isolated service is ready, and leave custom scopes alone.
function bindInventory(owner: Context, label: symbol) {
  const bindings = owner.fiber.committed?.typertGateway?.ctx[Context.isolate]
  const root = owner[Context.root][Context.isolate]
  if (!bindings || bindings === root) return
  const bind = () => {
    if (!Object.hasOwn(bindings, 'pluginPackages') && bindings.pluginPackages === root.pluginPackages)
      bindings.pluginPackages = label
  }
  // Loader rebuilds the entry's map in place on a profile reload.
  owner.events.on('loader/patch-context', (entry, next) => {
    if (entry.ctx[Context.isolate] === bindings) bind()
    return next()
  })
  bind()
  return () => {
    if (bindings.pluginPackages === label) delete bindings.pluginPackages
  }
}
