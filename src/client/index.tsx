import type { ConnectionFace } from '../remote-runtime.js'
import { RemoteControlPanel, type PanelProps } from './RemoteControlPanel.js'
import { SidebarEntry, watchLocalPairings } from './components/SidebarEntry.js'
import { clientText, isConnectionFace, remoteRuntime, resolveClientLocale, type ClientContext } from './model.js'
import { PhoneIcon } from './nav-icon.js'
import { resolvePluginManager } from './plugin-update.js'
import { CSS } from './style.js'

export * from './model.js'
export { RemoteControlPanel, watchLocalPairings }

export const inject = ['slots', 'connection']

interface SessionCatalog {
  binding?(id: string):
    | {
        ctx: unknown
        session?: {
          getSnapshot?(): { openState?: string; removed?: boolean }
          subscribe?(listener: () => void): () => void
          resync?(): Promise<void>
        }
      }
    | undefined
  list: {
    getSnapshot(): {
      phase: string
      ids?: string[]
      byId: Record<string, { id: string; blank?: boolean; updatedAt?: number; retainedBy?: { mainView?: number } }>
    }
    subscribe?(listener: () => void): () => void
  }
}

interface ConversationInput {
  for(ctx: unknown): {
    state: { getSnapshot(): { draft: string; phase: string; attachmentIds: unknown[]; occurrences: unknown[] } }
  }
  requestDraftInitialization(binding: unknown, options: { prompt: string; whenDraftExists: 'keep' }): string
}

// A virtualized or collapsed sidebar need not contain the saved conversation.
// Ask DSH to open only a session in the current authenticated catalog.
function bindSessionRestore(ctx: ClientContext) {
  const runtime = remoteRuntime()
  if (!runtime || !ctx.get) return
  const sessionDraft = (id: string, restore?: string) => {
    try {
      const sessions = ctx.get?.('sessions') as SessionCatalog | undefined
      const input = (ctx.get?.('conversation') as { input?: ConversationInput } | undefined)?.input
      if (!sessions?.binding || !input?.requestDraftInitialization || !input.for) return undefined
      const list = sessions.list.getSnapshot()
      const row = list.phase === 'ready' && list.byId[id]
      if (!row || row.id !== id || !row.retainedBy?.mainView) return 'blocked'
      const binding = sessions.binding(id)
      if (!binding) return 'blocked'
      const state = input.for(binding.ctx).state
      if (restore !== undefined) {
        const result = input.requestDraftInitialization(binding, { prompt: restore, whenDraftExists: 'keep' })
        if (result === 'blocked') return 'blocked'
        return state.getSnapshot().draft === restore ? 'restored' : 'preserved'
      }
      const { draft, phase, attachmentIds, occurrences } = state.getSnapshot()
      return JSON.stringify({
        draft,
        busy: phase !== 'plain',
        attachments: attachmentIds.length,
        rich: occurrences.length > 0,
      })
    } catch {
      return 'blocked'
    }
  }
  runtime.sessionDraft = sessionDraft
  const restore = (event: Event) => {
    const id = (event as CustomEvent<unknown>).detail
    if (typeof id !== 'string' || !id || id.length > 256) return
    try {
      const sessions = ctx.get?.('sessions') as SessionCatalog | undefined
      const list = sessions?.list.getSnapshot()
      const row = list?.phase === 'ready' && list.byId[id]
      if (!row || row.id !== id) return
      if (!row.retainedBy?.mainView) {
        const workspace = ctx.get?.('uiWorkspace') as { openSession?(id: string): void } | undefined
        if (typeof workspace?.openSession !== 'function') return
        workspace.openSession(id)
      }
      event.preventDefault()
    } catch {
      // Fall back to the visible sidebar row when the workspace service is unavailable.
    }
  }
  window.addEventListener('dsh-rc-restore-session', restore)

  // TRAP #3: when Gen 2 reports a live cursor behind the Gen 1 cached cursor, resync the session cleanly.
  const onCursorRegression = (event: Event) => {
    const key = (event as CustomEvent<{ addressKey?: unknown } | null>).detail?.addressKey
    if (typeof key !== 'string') return
    const id = key.startsWith('session:') ? key.slice(8) : key.startsWith('subagent:') ? key.slice(9) : ''
    if (!id) return
    try {
      const sessions = ctx.get?.('sessions') as SessionCatalog | undefined
      const resync = sessions?.binding?.(id)?.session?.resync
      if (typeof resync !== 'function') return
      event.preventDefault()
      void resync.call(sessions!.binding!(id)!.session).catch(() => {})
    } catch {
      /* Fall back to boot-level reload when resync is unavailable. */
    }
  }
  window.addEventListener('dsh-rc-cursor-regression', onCursorRegression)

  // TRAP #6: if a cached non-blank session was deleted on Desktop while offline and Gen 2 fails
  // to open it, smoothly fall back to the newest live session if one exists.
  let fallbackDone = false
  let stopWatch: (() => void) | undefined
  const checkDeletedFallback = () => {
    if (fallbackDone || runtime.getSnapshot().phase !== 'connected') return
    const page = window as Window & { __DSH_RC_OFFLINE_HYDRATED__?: boolean }
    if (page.__DSH_RC_OFFLINE_HYDRATED__ !== true) return
    try {
      const sessions = ctx.get?.('sessions') as SessionCatalog | undefined
      const workspace = ctx.get?.('uiWorkspace') as { openSession?(id: string): void } | undefined
      if (!sessions?.list || !sessions.binding || typeof workspace?.openSession !== 'function') return
      const inspect = () => {
        if (fallbackDone) return
        const list = sessions.list.getSnapshot()
        if (list.phase !== 'ready') return
        const main = Object.values(list.byId).find((row) => row.retainedBy?.mainView)
        if (!main) return
        const snap = sessions.binding?.(main.id)?.session?.getSnapshot?.()
        if (!snap) return
        const liveIds = Array.isArray(list.ids) ? list.ids : Object.keys(list.byId)
        if (snap.openState !== 'error' || (!snap.removed && liveIds.includes(main.id))) return
        const archived = new Set(
          (
            ctx.get?.('workspaces') as
              | { list?: { getSnapshot?(): { archivedSessionIds?: readonly string[] } } }
              | undefined
          )?.list?.getSnapshot?.().archivedSessionIds ?? [],
        )
        const candidates = liveIds
          .filter((id) => id !== main.id)
          .map((id) => list.byId[id])
          .filter((row): row is NonNullable<typeof row> => Boolean(row))
        const preferred = candidates
          .filter((row) => !row.blank && !archived.has(row.id))
          .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
        const target = preferred[0]?.id ?? candidates[0]?.id
        fallbackDone = true
        stopWatch?.()
        if (target) workspace.openSession?.(target)
      }
      if (!stopWatch) {
        const list = sessions.list.getSnapshot()
        const main = Object.values(list.byId).find((row) => row.retainedBy?.mainView)
        const offList = sessions.list.subscribe?.(inspect)
        const offMain = main ? sessions.binding(main.id)?.session?.subscribe?.(inspect) : undefined
        const timer = setTimeout(() => {
          fallbackDone = true
          stopWatch?.()
        }, 15_000)
        stopWatch = () => {
          clearTimeout(timer)
          offList?.()
          offMain?.()
          stopWatch = undefined
        }
      }
      inspect()
    } catch {
      /* Optional client UI services may not be mounted in minimal profiles. */
    }
  }
  const offRuntime =
    typeof runtime.subscribe === 'function' && typeof runtime.getSnapshot === 'function'
      ? runtime.subscribe(checkDeletedFallback)
      : undefined
  if (offRuntime) checkDeletedFallback()

  return () => {
    if (runtime.sessionDraft === sessionDraft) delete runtime.sessionDraft
    window.removeEventListener('dsh-rc-restore-session', restore)
    window.removeEventListener('dsh-rc-cursor-regression', onCursorRegression)
    offRuntime?.()
    stopWatch?.()
  }
}

export function apply(ctx: ClientContext): void {
  // The manager can be mounted after the panel. Read its live service on demand.
  const manager = () => resolvePluginManager(ctx.get?.('remote:pluginManager'))
  manager.subscribe = (notify: () => void) =>
    ctx.on?.('internal/service', (name) => {
      if (name === 'remote:pluginManager') notify()
    })
  const panelProps = (): PanelProps => ({ manager, locale: resolveClientLocale(ctx) })

  ctx.effect(() => {
    const runtime = remoteRuntime()
    if (!runtime) return
    let face: ConnectionFace | undefined
    try {
      if (isConnectionFace(ctx.connection)) face = ctx.connection
    } catch {
      /* Use the optional service lookup below. */
    }
    if (!face) {
      try {
        const resolved = ctx.get?.('connection')
        if (isConnectionFace(resolved)) face = resolved
      } catch {
        return
      }
    }
    if (!face) return
    const unbind = runtime.bindConnection(face)
    if (globalThis.navigator?.onLine !== false || typeof window.addEventListener !== 'function') return unbind
    // TRAP #1 (Airplane Mode): ConnectionController pauses before Gen 1 when offline.
    // Nudge reconnect() ONCE when cached offline data is ready so Gen 1 hydrates the chat.
    let offlineNudged = false
    const maybeBootOffline = () => {
      if (offlineNudged || navigator.onLine !== false) return
      if ((window as Window & { __DSH_RC_OFFLINE_READY__?: boolean }).__DSH_RC_OFFLINE_READY__ !== true) return
      if (face.state.getSnapshot() !== 'disconnected') return
      offlineNudged = true
      face.reconnect()
    }
    const offState = face.state.subscribe(maybeBootOffline)
    window.addEventListener('dsh-rc-offline-ready', maybeBootOffline)
    maybeBootOffline()
    return () => {
      offState()
      window.removeEventListener('dsh-rc-offline-ready', maybeBootOffline)
      unbind()
    }
  }, 'remote-control connection')

  ctx.effect(() => bindSessionRestore(ctx), 'remote-control session restore')

  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.dshRemoteControl = 'true'
    style.textContent = CSS
    document.head.append(style)
    return () => style.remove()
  }, 'remote-control styles')

  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: 'copylee-remote-control',
        order: 65,
        label: () => clientText(resolveClientLocale(ctx), '远程控制', 'Remote Control'),
      },
      () => <RemoteControlPanel {...panelProps()} />,
    ),
  )

  // Addressed by section id: the shell skips ids it has no section for.
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register(
      { name: 'settings.section.icon', id: 'copylee-remote-control' },
      (props: { size?: number; active?: boolean }) => <PhoneIcon {...props} />,
    ),
  )

  ctx.slots.inject('sidebar.footer.action', () =>
    ctx.slots.register({ name: 'sidebar.footer.action', id: 'copylee-remote-control', order: 65 }, () => (
      <SidebarEntry {...panelProps()} />
    )),
  )
}
