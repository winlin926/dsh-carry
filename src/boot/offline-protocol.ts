/** Protocol folding and invariant checks for offline cache hydration. */

const MAX_CACHED_SESSIONS = 4
const MAX_SESSION_RECORDS = 120

export interface SessionHistoryRecordLike {
  readonly type: 'event'
  readonly event: { readonly seq: number; readonly [key: string]: unknown }
}

export interface WorkspaceBaselineLike {
  readonly items: readonly {
    readonly workspaceId: string
    readonly updatedAt?: string
    readonly [key: string]: unknown
  }[]
  readonly environments: readonly {
    readonly environmentId: string
    readonly updatedAt?: string
    readonly [key: string]: unknown
  }[]
  readonly archivedSessionIds: readonly string[]
  readonly pinnedSessionIds: readonly string[]
}

export interface SessionListValueLike {
  readonly items: readonly ({
    readonly sessionId: string
    readonly running?: boolean
    updatedAt?: number
  } & Record<string, unknown>)[]
  readonly [key: string]: unknown
}

export interface SessionControlBaselineLike {
  readonly projections: Record<string, { readonly asOfSeq: number; readonly values: Record<string, unknown> }>
}

export interface OfflineSessionSnapshot {
  readonly addressKey: string
  readonly cursor: number
  readonly header: Record<string, unknown>
  readonly records: readonly SessionHistoryRecordLike[]
  readonly hasMore: boolean
  readonly projections: { readonly asOfSeq: number; readonly values: Record<string, unknown> }
  readonly touchedAt: number
}

export interface OfflineCacheState {
  version: 1
  fingerprint?: string
  hostHome: string
  ready: { host: { home: string } }
  workspaceBaseline: WorkspaceBaselineLike | null
  sessionList: SessionListValueLike | null
  sessionControl: SessionControlBaselineLike | null
  sessionSnapshots: Record<string, OfflineSessionSnapshot>
  modelCatalog: unknown | null
  updatedAt: number
}

export function extractAddressKey(payload: unknown): string | null {
  const args = (payload as { args?: Record<string, unknown> } | null)?.args
  const addr = ((args?.request as { address?: unknown } | undefined)?.address ?? args?.address) as
    | { kind?: string; sessionId?: string; childSessionId?: string }
    | undefined
  if (addr?.kind === 'session' && typeof addr.sessionId === 'string' && addr.sessionId)
    return `session:${addr.sessionId}`
  if (addr?.kind === 'subagent' && typeof addr.childSessionId === 'string' && addr.childSessionId) {
    return `subagent:${addr.childSessionId}`
  }
  return null
}

export function normalizeSessionList(value: SessionListValueLike): SessionListValueLike {
  return {
    ...value,
    items: Array.isArray(value.items) ? value.items.map((item) => ({ ...item, running: false })) : [],
  }
}

function isStaleUpdate(existing?: { updatedAt?: string }, next?: { updatedAt?: string }): boolean {
  return Boolean(existing?.updatedAt && next?.updatedAt && Date.parse(next.updatedAt) < Date.parse(existing.updatedAt))
}

export function foldWorkspaceFrame(
  current: WorkspaceBaselineLike | null,
  frame: Record<string, unknown>,
): WorkspaceBaselineLike | null {
  const type = frame.type
  if (type === 'baseline' || type === 'replace') {
    const val = frame.value as Partial<WorkspaceBaselineLike> | undefined
    if (!val || !Array.isArray(val.items) || !Array.isArray(val.environments)) return current
    return {
      items: [...val.items],
      environments: [...val.environments],
      archivedSessionIds: Array.isArray(val.archivedSessionIds) ? [...val.archivedSessionIds] : [],
      pinnedSessionIds: Array.isArray(val.pinnedSessionIds) ? [...val.pinnedSessionIds] : [],
    }
  }
  if (!current) return null
  if (type === 'upsert') {
    const ws = frame.workspace as WorkspaceBaselineLike['items'][number] | undefined
    if (!ws || typeof ws.workspaceId !== 'string') return current
    const idx = current.items.findIndex((item) => item.workspaceId === ws.workspaceId)
    if (isStaleUpdate(current.items[idx], ws)) return current
    const items = idx < 0 ? [ws, ...current.items] : current.items.map((item, i) => (i === idx ? ws : item))
    return { ...current, items }
  }
  if (type === 'remove' && typeof frame.workspaceId === 'string') {
    return { ...current, items: current.items.filter((item) => item.workspaceId !== frame.workspaceId) }
  }
  if (type === 'order' && Array.isArray(frame.workspaceIds)) {
    const rank = new Map((frame.workspaceIds as string[]).map((id, i) => [id, i]))
    const items = [...current.items].sort(
      (a, b) =>
        (rank.get(a.workspaceId) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.workspaceId) ?? Number.MAX_SAFE_INTEGER),
    )
    return { ...current, items }
  }
  if (type === 'archived' && Array.isArray(frame.archivedSessionIds)) {
    return { ...current, archivedSessionIds: [...(frame.archivedSessionIds as string[])] }
  }
  if (type === 'pinned' && Array.isArray(frame.pinnedSessionIds)) {
    return { ...current, pinnedSessionIds: [...(frame.pinnedSessionIds as string[])] }
  }
  if (type === 'environment') {
    const env = frame.environment as WorkspaceBaselineLike['environments'][number] | undefined
    if (!env || typeof env.environmentId !== 'string') return current
    const idx = current.environments.findIndex((e) => e.environmentId === env.environmentId)
    if (isStaleUpdate(current.environments[idx], env)) return current
    const environments =
      idx < 0 ? [...current.environments, env] : current.environments.map((e, i) => (i === idx ? env : e))
    return { ...current, environments }
  }
  if (type === 'environmentRemoved' && typeof frame.environmentId === 'string') {
    return { ...current, environments: current.environments.filter((e) => e.environmentId !== frame.environmentId) }
  }
  return current
}

export function foldSessionControlFrame(
  current: SessionControlBaselineLike | null,
  frame: Record<string, unknown>,
): SessionControlBaselineLike | null {
  if (frame.type === 'baseline') {
    const raw = (frame.value as { projections?: SessionControlBaselineLike['projections'] })?.projections
    if (!raw || typeof raw !== 'object') return current
    const projections: SessionControlBaselineLike['projections'] = Object.create(null)
    for (const [id, entry] of Object.entries(raw)) {
      if (entry && typeof entry.asOfSeq === 'number' && entry.values && typeof entry.values === 'object') {
        projections[id] = { asOfSeq: entry.asOfSeq, values: { ...entry.values } }
      }
    }
    return { projections }
  }
  if (frame.type === 'projection' && typeof frame.sessionId === 'string' && typeof frame.seq === 'number') {
    const changes = frame.changes as readonly { key: string; val: unknown }[] | undefined
    if (!Array.isArray(changes)) return current
    // The cache owns the baseline. Replace just this entry, keeping the other sessions in place.
    const projections: SessionControlBaselineLike['projections'] = current?.projections ?? Object.create(null)
    const prev = Object.hasOwn(projections, frame.sessionId) ? projections[frame.sessionId] : undefined
    if (prev && frame.seq <= prev.asOfSeq && changes.length === 0) return current
    const values = { ...(prev?.values ?? {}) }
    for (const change of changes) {
      if (change && typeof change.key === 'string') values[change.key] = change.val
    }
    // IndexedDB restores plain objects even for a null-prototype baseline.
    Object.defineProperty(projections, frame.sessionId, {
      value: { asOfSeq: Math.max(prev?.asOfSeq ?? frame.seq, frame.seq), values },
      enumerable: true,
      configurable: true,
      writable: true,
    })
    return { projections }
  }
  return current
}

export function foldSessionSnapshot(
  addressKey: string,
  frame: Record<string, unknown>,
  now = Date.now(),
): OfflineSessionSnapshot | null {
  const rawRecords = frame.records as readonly SessionHistoryRecordLike[] | undefined
  const cursor = frame.cursor
  if (
    !Array.isArray(rawRecords) ||
    typeof cursor !== 'number' ||
    !frame.header ||
    typeof frame.header !== 'object' ||
    !frame.projections ||
    typeof frame.projections !== 'object'
  ) {
    return null
  }
  for (let i = 0; i < rawRecords.length; i++) {
    const rec = rawRecords[i]
    if (rec?.type !== 'event' || typeof rec.event?.seq !== 'number') return null
    if (i > 0 && rec.event.seq !== rawRecords[i - 1]!.event.seq + 1) return null
  }
  const tailSeq = rawRecords.length > 0 ? rawRecords[rawRecords.length - 1]!.event.seq : -1
  if (tailSeq !== cursor) return null
  const trimmed = rawRecords.length > MAX_SESSION_RECORDS
  const records = trimmed ? rawRecords.slice(-MAX_SESSION_RECORDS) : rawRecords.slice()
  return {
    addressKey,
    cursor: records.length > 0 ? records[records.length - 1]!.event.seq : -1,
    header: frame.header as Record<string, unknown>,
    records,
    hasMore: trimmed ? true : Boolean(frame.hasMore),
    projections: frame.projections as OfflineSessionSnapshot['projections'],
    touchedAt: now,
  }
}

export function foldSessionEvent(
  snap: OfflineSessionSnapshot,
  frame: Record<string, unknown>,
  now = Date.now(),
): OfflineSessionSnapshot | null {
  const ev = frame.event as { seq?: unknown } | undefined
  if (frame.type !== 'event' || typeof ev?.seq !== 'number' || ev.seq !== snap.cursor + 1) return null
  const trimmed = snap.records.length >= MAX_SESSION_RECORDS
  const records = snap.records.slice(1 - MAX_SESSION_RECORDS)
  records.push(frame as unknown as SessionHistoryRecordLike)
  return {
    ...snap,
    cursor: ev.seq,
    records,
    hasMore: trimmed ? true : snap.hasMore,
    touchedAt: now,
  }
}

export function isHydratableState(state: OfflineCacheState | null | undefined): state is OfflineCacheState {
  return Boolean(
    state &&
      state.version === 1 &&
      typeof state.hostHome === 'string' &&
      state.hostHome.length > 0 &&
      state.ready?.host?.home === state.hostHome &&
      state.workspaceBaseline &&
      state.sessionList,
  )
}

export function trimSessionLru(snapshots: Record<string, OfflineSessionSnapshot>): void {
  const keys = Object.keys(snapshots)
  while (keys.length > MAX_CACHED_SESSIONS) {
    let oldest = keys[0]!
    for (let i = 1; i < keys.length; i++) {
      if (snapshots[keys[i]!]!.touchedAt < snapshots[oldest]!.touchedAt) oldest = keys[i]!
    }
    delete snapshots[oldest]
    keys.splice(keys.indexOf(oldest), 1)
  }
}

// Activity only changes timestamps. Replacing the list on add, remove or reload retires its index.
const sessionIndex = new WeakMap<SessionListValueLike, Map<string, SessionListValueLike['items'][number]>>()

/** Apply live `$events` `api-session/{added,removed,activity}` notifications to cached state. */
export function applySessionListEvent(state: OfflineCacheState, event: string, args: readonly unknown[]): boolean {
  if (!state.sessionList) return false
  const [arg0, arg1] = args
  if (event === 'api-session/removed' && typeof arg0 === 'string') {
    state.sessionList = {
      ...state.sessionList,
      items: state.sessionList.items.filter((item) => item.sessionId !== arg0),
    }
    delete state.sessionSnapshots[`session:${arg0}`]
    if (state.sessionControl?.projections) delete state.sessionControl.projections[arg0]
    return true
  }
  if (event === 'api-session/added' && arg0 && typeof arg0 === 'object') {
    const added = { ...(arg0 as SessionListValueLike['items'][number]), running: false }
    if (typeof added.sessionId !== 'string') return false
    state.sessionList = {
      ...state.sessionList,
      items: [added, ...state.sessionList.items.filter((item) => item.sessionId !== added.sessionId)],
    }
    return true
  }
  if (event === 'api-session/activity' && typeof arg0 === 'string' && typeof arg1 === 'number') {
    let index = sessionIndex.get(state.sessionList)
    if (!index) {
      index = new Map()
      for (const item of state.sessionList.items) index.set(item.sessionId, item)
      sessionIndex.set(state.sessionList, index)
    }
    const item = index.get(arg0)
    if (!item || arg1 <= (item.updatedAt ?? 0)) return false
    item.updatedAt = arg1
    return true
  }
  return false
}
