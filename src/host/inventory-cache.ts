import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { writeFileAtomic } from '../shared/atomic-file.js'

type Metadata = { error?: string; icon?: string; title?: unknown; description?: unknown } | undefined
interface PluginPackage {
  name: string
  dir: string
}

export interface MetadataSource {
  packageOf(specifier: string, base: string): PluginPackage | undefined
  metaOf(specifier: string, base: string): Metadata
}

type Resolver = (specifier: string, base: string) => string
type Storage = { file: string; version: string; resource: Resolver }
type Inputs = { locale?: string; icon?: string }
type Entry = { inputs?: Inputs; stamp?: string; meta: NonNullable<Metadata> | null }

// Only a missing export is stable until package.json changes. An exported
// resource missing on disk may appear later without a manifest change.
function inputsOf(
  root: string,
  name: string,
  specifier: string,
  base: string,
  resource: Resolver,
  meta: Metadata,
): Inputs {
  const locate = (path: string) => {
    try {
      return relative(root, resource(`${specifier}/${path}`, base))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error
    }
  }
  const english = locate('locale/en.json')
  // packageOf caches manifests even across some same-version reinstalls.
  const manifest = meta?.icon && specifier === name && locate('package.json')
  const icon = (manifest ? JSON.parse(readFileSync(join(root, manifest), 'utf8')).icon : undefined) ?? locate('icon')
  if (meta?.icon && !icon) throw new Error('Unresolved icon')
  return { locale: english && dirname(english), icon }
}

function stamp(root: string, inputs: Inputs) {
  const parts: (string | number)[] = [root]
  const record = (path: string) => {
    const stat = statSync(path)
    parts.push(stat.ino, stat.size, stat.mtimeMs)
  }
  const local = (path: string) => {
    const file = resolve(root, path)
    if (isAbsolute(path) || (file !== root && !file.startsWith(root + sep)))
      throw new Error('Non-local metadata resource')
    return file
  }
  record(join(root, 'package.json'))
  if (inputs.locale) {
    const dir = local(inputs.locale)
    for (const name of readdirSync(dir).sort()) {
      if (!name.endsWith('.json')) continue
      parts.push(name)
      record(join(dir, name))
    }
  }
  if (inputs.icon) record(local(inputs.icon))
  return JSON.stringify(parts)
}

export function inventoryFile(storage: string, anchor?: string): Storage | undefined {
  if (!anchor) return
  try {
    // Use the launching DSH's resolver and version, including its profile mappings.
    const boot = createRequire(anchor)('@deepseek-ai/dsh-app-boot')
    if (boot.resolvePluginResource)
      return {
        file: join(storage, 'inventory.json'),
        version: boot.getDshRuntimeVersion(),
        resource: boot.resolvePluginResource,
      }
  } catch {
    // Older and embedded hosts can run without app-boot's resource API.
  }
}

export class InventoryCache {
  private previous = new Map<string, Entry>()
  private active = new Map<string, Entry>()
  private written = ''
  private pending = Promise.resolve()
  private queued = false

  constructor(
    private readonly source: MetadataSource,
    private readonly disk?: Storage,
  ) {
    if (!disk) return
    try {
      this.written = readFileSync(disk.file, 'utf8')
      const data = JSON.parse(this.written)
      if (data.version === disk.version) this.previous = new Map(data.rows)
    } catch {
      // A missing or damaged snapshot is a cold start.
    }
  }

  recheck() {
    if (this.active.size) this.previous = this.active
    this.active = new Map()
  }

  metaOf(specifier: string, base: string): Metadata {
    const key = JSON.stringify([specifier, base])
    const hit = this.active.get(key)
    if (hit) return hit.meta ?? undefined
    let pkg: PluginPackage | undefined
    let root: string | undefined
    if (this.disk) {
      this.scheduleSave(this.disk)
      try {
        pkg = this.source.packageOf(specifier, base)
        root = pkg && realpathSync(pkg.dir)
        const row = this.previous.get(key)
        if (
          root &&
          row?.inputs &&
          typeof row.meta === 'object' &&
          !row.meta?.error &&
          row.stamp === stamp(root, row.inputs)
        ) {
          this.active.set(key, row)
          return row.meta ?? undefined
        }
      } catch {
        // Let the official reader diagnose missing or unreadable files.
      }
    }

    const meta = this.source.metaOf(specifier, base)
    if (meta?.error !== undefined) return meta
    const entry: Entry = { meta: meta ?? null }
    if (root && pkg && this.disk) {
      try {
        entry.inputs = inputsOf(root, pkg.name, specifier, base, this.disk.resource, meta)
        entry.stamp = stamp(root, entry.inputs)
      } catch {
        // Resources without a stable local identity remain in memory only.
      }
    }
    this.active.set(key, entry)
    return meta
  }

  private scheduleSave(disk: Storage) {
    if (this.queued) return
    this.queued = true
    // Batch the synchronous lookups and serialize writes across profile changes.
    this.pending = this.pending
      .then(() => setImmediate())
      .then(async () => {
        this.queued = false
        if (!this.active.size) return
        const rows = [...this.active].filter(([, row]) => row.stamp)
        const data = JSON.stringify({ version: disk.version, rows })
        if (data === this.written) return
        await writeFileAtomic(disk.file, data)
        this.written = data
      })
      .catch(() => {})
  }

  flush() {
    return this.pending
  }
}
