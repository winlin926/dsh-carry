export type Graph = {
  rev: string
  entries: Array<{ id: string; url: string }>
  batches: Array<{ url: string; entries: string[] }>
}

export const readGraph = (wire: unknown): Graph | null => {
  if (!wire || typeof wire !== 'object' || Array.isArray(wire)) return null
  const value = wire as { rev?: unknown; entries?: unknown; batches?: unknown }
  if (typeof value.rev !== 'string' || !value.rev || !Array.isArray(value.entries)) return null
  const entries: Graph['entries'] = []
  const seen = new Set<string>()
  for (const row of value.entries as Array<{ id?: unknown; url?: unknown }>) {
    if (!row || typeof row.id !== 'string' || !row.id || typeof row.url !== 'string' || !row.url || seen.has(row.id))
      return null
    seen.add(row.id)
    entries.push({ id: row.id, url: row.url })
  }
  const batches: Graph['batches'] = []
  for (const batch of Array.isArray(value.batches) ? value.batches : []) {
    if (
      typeof batch?.url === 'string' &&
      Array.isArray(batch.entries) &&
      batch.entries.every((id: unknown) => typeof id === 'string')
    )
      batches.push(batch)
  }
  return { rev: value.rev, entries, batches }
}

interface LoaderFacade {
  mode?: unknown
  pendingQueue?: unknown[]
  create?: (...options: unknown[]) => unknown
  load?: (registration: unknown, ...args: unknown[]) => unknown
}

// Count the parser queue before the host drains it, then watch its live sink. Instrumentation is optional.
export function createLoaderObserver(
  adopt: (graph: Graph | null) => void,
  count: (id: string) => void,
  mode: (value: 'absent' | 'watching') => void,
) {
  let attached = false
  let release: (() => void) | undefined
  const disconnect = () => {
    release?.()
    release = undefined
  }
  const observe = (entry: unknown) => {
    const value = entry as { id?: unknown; chunk?: unknown }
    if (typeof value?.id === 'string' && value.chunk === undefined) count(value.id)
  }
  const watch = (facade: LoaderFacade | undefined) => {
    if (attached || !facade || typeof facade !== 'object') return
    attached = true
    const create = facade.create
    if (typeof create !== 'function' || facade.mode !== 'queue') {
      mode('absent')
      return
    }
    const wrapper = function (this: LoaderFacade, ...options: unknown[]) {
      disconnect()
      adopt(readGraph((options[0] as { boot?: unknown } | undefined)?.boot))
      const pending = Array.isArray(this.pendingQueue) ? this.pendingQueue.slice() : []
      const system = create.apply(this, options)
      for (const entry of pending) observe(entry)
      const load = this.load
      if (typeof load !== 'function') {
        mode('absent')
        return system
      }
      const tracked = function (this: unknown, registration: unknown, ...args: unknown[]) {
        observe(registration)
        return load.call(this, registration, ...args)
      }
      if (Reflect.set(this, 'load', tracked)) {
        release = () => {
          if (this.load === tracked) Reflect.set(this, 'load', load)
        }
        mode('watching')
      } else mode('absent')
      return system
    }
    if (!Reflect.set(facade, 'create', wrapper)) return mode('absent')
    release = () => {
      if (facade.create === wrapper) Reflect.set(facade, 'create', create)
    }
  }
  return { watch, disconnect }
}
