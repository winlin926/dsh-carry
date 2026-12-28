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
  binding?(id: string): { ctx: unknown } | undefined
  list: {
    getSnapshot(): {
      phase: string
      byId: Record<string, { id: string; retainedBy?: { mainView?: number } }>
    }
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
      // Older hosts can still use the visible sidebar row.
    }
  }
  window.addEventListener('dsh-rc-restore-session', restore)
  return () => {
    if (runtime.sessionDraft === sessionDraft) delete runtime.sessionDraft
    window.removeEventListener('dsh-rc-restore-session', restore)
  }
}

export function apply(ctx: ClientContext): void {
  // The manager can be mounted after the panel. Read its live descriptor along with the service.
  const manager = () => {
    const service = ctx.get?.('remote:pluginManager') ?? ctx.get?.('remote.pluginManager')
    return resolvePluginManager({ manager: service, typert: ctx.get?.('typert') })
  }
  const panelProps = (): PanelProps => ({ manager, locale: resolveClientLocale(ctx) })

  ctx.effect(() => {
    const runtime = remoteRuntime()
    if (!runtime) return
    try {
      if (isConnectionFace(ctx.connection)) return runtime.bindConnection(ctx.connection)
    } catch {
      /* Use the optional service lookup below. */
    }
    let connection: unknown
    try {
      connection = ctx.get?.('connection')
    } catch {
      return
    }
    if (isConnectionFace(connection)) return runtime.bindConnection(connection)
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
