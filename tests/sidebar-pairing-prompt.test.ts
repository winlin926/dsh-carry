import * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PairingPrompt, type Waiting } from '../src/client/components/SidebarEntry.js'
import type { ClientLocale } from '../src/client/model.js'

const h = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effects: new Map<number, { deps?: readonly unknown[]; cleanup?: () => void }>(),
  pending: [] as Array<{ slot: number; effect: () => unknown; deps?: readonly unknown[] }>,
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof React>()
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      const slot = h.cursor++
      if (!(slot in h.slots)) h.slots[slot] = typeof initial === 'function' ? (initial as () => T)() : initial
      const set = (next: T | ((prev: T) => T)) => {
        h.slots[slot] = typeof next === 'function' ? (next as (prev: T) => T)(h.slots[slot] as T) : next
      }
      return [h.slots[slot] as T, set] as const
    },
    useRef<T>(initial: T) {
      const slot = h.cursor++
      if (!(slot in h.slots)) h.slots[slot] = { current: initial }
      return h.slots[slot] as { current: T }
    },
    useEffect(effect: () => unknown, deps?: readonly unknown[]) {
      const slot = h.cursor++
      h.pending.push({ slot, effect, deps })
    },
    useCallback<T>(callback: T) {
      return callback
    },
    useSyncExternalStore<T>(_subscribe: unknown, getSnapshot: () => T) {
      return getSnapshot()
    },
  }
})

const zhLocale: ClientLocale = {
  resolveText: ({ zh }) => zh,
  getSnapshot: () => ({ revision: 1 }),
  subscribe: () => () => {},
}
const enLocale: ClientLocale = {
  resolveText: ({ en }) => en,
  getSnapshot: () => ({ revision: 1 }),
  subscribe: () => () => {},
}

function depsChanged(previous: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
  if (!previous || !next || previous.length !== next.length) return true
  return next.some((value, index) => !Object.is(value, previous[index]))
}

function flushEffects(): void {
  const queued = h.pending
  h.pending = []
  for (const item of queued) {
    const previous = h.effects.get(item.slot)
    if (previous && !depsChanged(previous.deps, item.deps)) continue
    previous?.cleanup?.()
    const cleanup = item.effect()
    h.effects.set(item.slot, {
      deps: item.deps,
      cleanup: typeof cleanup === 'function' ? (cleanup as () => void) : undefined,
    })
  }
}

afterEach(() => {
  h.slots.length = 0
  h.effects.clear()
  h.pending = []
  h.cursor = 0
  vi.unstubAllGlobals()
})

function makeWaiting(requests: Waiting['requests'], servicePairings: Waiting['servicePairings'] = []): Waiting {
  return {
    enabled: true,
    node: { name: 'DSH', fingerprint: 'a'.repeat(32), fingerprintGroups: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-0000-1111' },
    requests,
    servicePairings,
  }
}

function request(id: string, name: string): Waiting['requests'][number] {
  return { id, name, via: 'lan', nodeConfirmed: true, expiresAt: Date.now() + 300_000 }
}

type Element = React.ReactElement<Record<string, any>>

function find(node: React.ReactNode, predicate: (element: Element) => boolean): Element[] {
  const found: Element[] = []
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement<Record<string, any>>(child)) continue
    if (predicate(child)) found.push(child)
    if (child.props.children) found.push(...find(child.props.children as React.ReactNode, predicate))
  }
  return found
}

function textOf(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children)
  return ''
}

interface Dom {
  dialog: {
    open: boolean
    showModalCalls: number
    showModal: () => void
    close: () => void
  }
  title: { focus: ReturnType<typeof vi.fn> }
}

function makeDom(): Dom {
  return {
    dialog: {
      open: false,
      showModalCalls: 0,
      showModal() {
        this.open = true
        this.showModalCalls += 1
      },
      close() {
        this.open = false
      },
    },
    title: { focus: vi.fn() },
  }
}

function render(waiting: Waiting, locale: ClientLocale, dom: Dom) {
  h.cursor = 0
  h.pending = []
  const tree = PairingPrompt({ waiting, onDone: () => {}, locale }) as Element
  const dialog = find(tree, (element) => element.type === 'dialog')[0]!
  const title = find(tree, (element) => element.type === 'h2')[0]!
  // React attaches refs during commit, before effects run.
  ;(dialog.props.ref as { current: unknown }).current = dom.dialog
  if (title) (title.props.ref as { current: unknown }).current = dom.title
  flushEffects()
  const buttons = find(tree, (element) => element.type === 'button')
  return { tree, dialog, buttons }
}

describe('PairingPrompt focus and temporary dismissal', () => {
  it('shows the host fingerprint for a self-hosted request before approval', () => {
    const waiting = makeWaiting([], [{ requestId: 'service-1', deviceName: 'Phone', expiresAt: Date.now() + 30000 }])
    const view = render(waiting, enLocale, makeDom())
    expect(textOf(view.tree)).toContain(waiting.node.fingerprintGroups)
  })

  it('focuses the title instead of Allow, then lets Escape dismiss the same request without reopening', () => {
    const dom = makeDom()
    const waiting = makeWaiting([request('req-1', 'Phone 1')])
    let view = render(waiting, zhLocale, dom)
    expect(dom.dialog.open).toBe(true)
    expect(dom.dialog.showModalCalls).toBe(1)
    expect(dom.title.focus).toHaveBeenCalledTimes(1)
    expect(view.buttons.every((button) => button.props.ref === undefined)).toBe(true)
    const allow = view.buttons.find((button) => textOf(button) === '允许连接')!
    expect(allow.props.autoFocus).toBeUndefined()
    expect(allow.props.disabled).toBe(false)

    const event = { preventDefault: vi.fn() }
    ;(view.dialog.props.onCancel as (event: unknown) => void)(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    view = render(waiting, zhLocale, dom)
    expect(dom.dialog.open).toBe(false)
    expect(dom.dialog.showModalCalls).toBe(1)

    // The next poll returns the same pending request: it must stay dismissed.
    view = render(makeWaiting([request('req-1', 'Phone 1')]), zhLocale, dom)
    expect(dom.dialog.open).toBe(false)
    expect(dom.dialog.showModalCalls).toBe(1)

    // A different request still opens the prompt and focuses its title.
    view = render(makeWaiting([request('req-2', 'Phone 2')]), zhLocale, dom)
    expect(dom.dialog.open).toBe(true)
    expect(dom.dialog.showModalCalls).toBe(2)
    expect(dom.title.focus).toHaveBeenCalledTimes(2)
    expect(textOf(view.tree)).toContain('Phone 2')
  })

  it('offers a bilingual Later button that dismisses only the current request', () => {
    const dom = makeDom()
    const waiting = makeWaiting([request('req-1', 'Phone 1')])
    let view = render(waiting, enLocale, dom)
    const later = view.buttons.find((button) => textOf(button) === 'Later')
    expect(later).toBeDefined()
    expect(view.buttons.find((button) => textOf(button) === 'Allow connection')).toBeDefined()
    ;(later!.props.onClick as () => void)()
    view = render(waiting, enLocale, dom)
    expect(dom.dialog.open).toBe(false)
    expect(dom.dialog.showModalCalls).toBe(1)

    view = render(makeWaiting([request('req-1', 'Phone 1')]), enLocale, dom)
    expect(dom.dialog.open).toBe(false)

    view = render(makeWaiting([request('req-2', 'Phone 2')]), enLocale, dom)
    expect(dom.dialog.open).toBe(true)
    expect(dom.dialog.showModalCalls).toBe(2)
    expect(textOf(view.tree)).toContain('Phone 2')
  })

  it('cleans ignored keys after the request disappears and can show a later request with the same shape', () => {
    const dom = makeDom()
    let view = render(makeWaiting([request('req-1', 'Phone 1')]), zhLocale, dom)
    ;(view.buttons.find((button) => textOf(button) === '稍后处理')!.props.onClick as () => void)()
    view = render(makeWaiting([request('req-1', 'Phone 1')]), zhLocale, dom)
    expect(dom.dialog.open).toBe(false)
    // Request disappears from the waiting list: the ignored key is pruned.
    view = render(makeWaiting([]), zhLocale, dom)
    expect(dom.dialog.open).toBe(false)
    expect(h.slots.some((slot) => slot instanceof Set && slot.size === 0)).toBe(true)
    // A later request is shown normally.
    view = render(makeWaiting([request('req-3', 'Phone 3')]), zhLocale, dom)
    expect(dom.dialog.open).toBe(true)
    expect(dom.dialog.showModalCalls).toBe(2)
    expect(textOf(view.tree)).toContain('Phone 3')
  })

  it('refocuses the title when moving to the next queued request and blocks Escape while working', async () => {
    const dom = makeDom()
    const waiting = makeWaiting([request('req-1', 'Phone 1'), request('req-2', 'Phone 2')])
    let rejectSecond!: (error: Error) => void
    const secondFetch = new Promise<Response>((_resolve, reject) => {
      rejectSecond = reject
    })
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('first request failed'))
      .mockImplementationOnce(() => secondFetch)
    vi.stubGlobal('fetch', fetchMock)
    let view = render(waiting, zhLocale, dom)
    expect(dom.dialog.open).toBe(true)
    expect(dom.dialog.showModalCalls).toBe(1)
    expect(dom.title.focus).toHaveBeenCalledTimes(1)
    const button = (label: string) => view.buttons.find((item) => textOf(item) === label)!

    // Fail the first request so the prompt holds a residual error.
    ;(button('允许连接').props.onClick as () => void)()
    await vi.waitFor(() => {
      view = render(waiting, zhLocale, dom)
      expect(textOf(view.tree)).toContain('first request failed')
    })

    // Dismissing the first queued request moves to the second without closing the dialog.
    ;(button('稍后处理').props.onClick as () => void)()
    view = render(waiting, zhLocale, dom)
    expect(dom.dialog.open).toBe(true)
    expect(dom.dialog.showModalCalls).toBe(1)
    expect(dom.title.focus).toHaveBeenCalledTimes(2)
    view = render(waiting, zhLocale, dom)
    expect(textOf(view.tree)).toContain('Phone 2')
    expect(textOf(view.tree)).not.toContain('first request failed')

    // While the second request is in flight, Escape must not close the prompt.
    ;(button('允许连接').props.onClick as () => void)()
    view = render(waiting, zhLocale, dom)
    expect(button('允许连接').props.disabled).toBe(true)
    const event = { preventDefault: vi.fn() }
    ;(view.dialog.props.onCancel as (event: unknown) => void)(event)
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    view = render(waiting, zhLocale, dom)
    expect(dom.dialog.open).toBe(true)
    expect(dom.title.focus).toHaveBeenCalledTimes(2)

    rejectSecond(new Error('second request failed'))
    await new Promise((resolve) => setImmediate(resolve))
    view = render(waiting, zhLocale, dom)
    expect(textOf(view.tree)).toContain('second request failed')
  })
})
