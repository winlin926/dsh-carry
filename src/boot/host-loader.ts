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
  observe: (entry: unknown) => void,
  mode: (value: 'absent' | 'watching') => void,
) {
  let wrapped = false
  return (facade: LoaderFacade | undefined) => {
    if (wrapped || !facade || typeof facade !== 'object') return
    wrapped = true
    const create = facade.create
    if (typeof create !== 'function' || facade.mode !== 'queue') {
      mode('absent')
      return
    }
    const wrapper = function (this: LoaderFacade, ...options: unknown[]) {
      adopt(readGraph((options[0] as { boot?: unknown } | undefined)?.boot))
      const pending = Array.isArray(this.pendingQueue) ? this.pendingQueue.slice() : []
      const system = create.apply(this, options)
      for (const entry of pending) observe(entry)
      const load = this.load
      const attached =
        typeof load === 'function' &&
        Reflect.set(this, 'load', function (this: unknown, registration: unknown, ...args: unknown[]) {
          observe(registration)
          return load.call(this, registration, ...args)
        })
      mode(attached ? 'watching' : 'absent')
      return system
    }
    if (!Reflect.set(facade, 'create', wrapper)) mode('absent')
  }
}
