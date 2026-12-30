import { expect, inject, it, vi } from 'vitest'
import { BOOT_PATH, bootScript, bootVersion, createBootCache, injectBoot, type BootContext } from '../src/boot.js'
import { localFilePath } from '../src/local-file.js'
import type { ConnectionFace, RemoteRuntime } from '../src/remote-runtime.js'

const page =
  '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>DeepSeek Harness</title></head><body><div id="root"></div></body></html>'

it('reuses boot bytes by context and invalidates every variant when the linked bundle changes', () => {
  let bundle = inject('bootBundle')
  const read = vi.fn(() => bundle)
  const prepare = createBootCache(read)
  const lan = { entry: 'lan', version: '1.5.0', fingerprint: 'pc' } as const
  const remote = { ...lan, entry: 'public', direct: { signal: '/rc/direct/signal', preference: 'lan' } } as const
  const first = prepare(lan)
  const second = prepare(remote)
  expect(first.body.toString()).toBe(bootScript(lan))
  expect(second.body.toString()).toBe(bootScript(remote))
  expect(first.etag).not.toBe(second.etag)
  expect(prepare({ ...lan })).toBe(first)
  expect(prepare(remote).gzipped()).toBe(second.gzipped())
  expect(prepare({ ...remote, direct: { ...remote.direct, preference: 'public' } }).etag).not.toBe(second.etag)
  const firstShell = first.shell(page)
  expect(first.shell(page).gzipped()).toBe(firstShell.gzipped())
  expect(second.shell(page).etag).not.toBe(firstShell.etag)
  read.mockClear()
  bundle += '\n/* rebuilt */'
  expect(prepare(lan, first.version)).toBe(first)
  expect(read).not.toHaveBeenCalled()
  const rebuilt = prepare(lan, second.version)
  expect(rebuilt.etag).not.toBe(first.etag)
  expect(prepare(remote, second.version).etag).not.toBe(second.etag)
  expect(rebuilt.body.toString()).toContain('/* rebuilt */')
  expect(rebuilt.shell(page).etag).not.toBe(firstShell.etag)
  bundle += '\n/* next build */'
  expect(prepare(lan).version).not.toBe(rebuilt.version)
})

it('loads the same-origin boot script only after the viewport meta', () => {
  const html = injectBoot(page)
  const viewport = html.indexOf('name="viewport"')
  const script = html.indexOf(`<script src="${BOOT_PATH}">`)
  const title = html.indexOf('<title>')
  expect(viewport).toBeGreaterThan(0)
  expect(script).toBeGreaterThan(viewport)
  expect(title).toBeGreaterThan(script)
  expect(html).not.toContain(`<script>${bootScript()}`)
  expect(injectBoot('<head><title>x</title></head>')).toMatch(
    /^<head><meta name="viewport" content="width=device-width, initial-scale=1"><script src="\/rc\/boot\.js"><\/script>/,
  )
  const version = bootVersion('console.log("boot")')
  expect(version).toMatch(/^[A-Za-z0-9_-]{22}$/)
  expect(injectBoot(page, version)).toContain(`<script src="${BOOT_PATH}?v=${version}"></script>`)
  expect(injectBoot(page, 'bad version!')).toContain(`<script src="${BOOT_PATH}"></script>`)
})

it('installs the transport ahead of Host head injections without changing their order', () => {
  const html = injectBoot(
    '<head><script>queue()</script><link rel="preload" as="script" href="plugins/batch"><script src="plugins/bootstrap"></script><meta name="viewport" content="width=device-width,interactive-widget=resizes-content"><script type="module" src="app.js"></script></head>',
  )
  expect(html).toMatch(
    /^<head><meta name="viewport" content="width=device-width,interactive-widget=resizes-content"><script src="\/rc\/boot\.js"><\/script><script>queue\(\)<\/script>/,
  )
  expect(html.match(/name="viewport"/g)).toHaveLength(1)
  expect(html.indexOf('queue()')).toBeLessThan(html.indexOf('plugins/batch'))
  expect(html.indexOf('plugins/batch')).toBeLessThan(html.indexOf('plugins/bootstrap'))
  expect(html.indexOf('plugins/bootstrap')).toBeLessThan(html.indexOf('app.js'))
})

it('leaves the Host mobile layout alone and only refuses the browser translate offer', () => {
  const script = bootScript()
  expect(script.startsWith(inject('bootBundle'))).toBe(true)
  expect(script).toContain('__DSH_REMOTE_CONTROL__')
  expect(script).toContain('translate')
  // DSH Host owns the viewport, the theme colour, the document language and the keyboard policy.
  expect(script).not.toContain('interactive-widget')
  expect(script).not.toContain('dsh-rc-mobile')
  expect(script).toContain('__DSH_TRANSPORT__')
  expect(script).not.toContain('ownsHost: true')
})

it('converts local file links to computer paths without losing Unix roots', () => {
  expect(localFilePath('file:///C:/Users/example/Documents/a%20b.html')).toBe('C:/Users/example/Documents/a b.html')
  expect(localFilePath('file:///home/user/workspace/index.html')).toBe('/home/user/workspace/index.html')
  expect(localFilePath('file://server/share/index.html')).toBeUndefined()
  expect(localFilePath('file:///C:/workspace/../secret.html')).toBe('C:/secret.html')
  expect(localFilePath('file:///C:/bad%ZZ.html')).toBeUndefined()
  expect(localFilePath('https://example.com/index.html')).toBeUndefined()
})
/** The Host serves the boot script as text, so its browser behaviour is only observable through a stand-in. */
class StandInSocket {
  static all: StandInSocket[] = []
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  private readonly listeners = new Map<string, Array<(event: Event) => void>>()
  constructor(
    readonly url: unknown,
    readonly protocols?: unknown,
  ) {
    StandInSocket.all.push(this)
  }
  addEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }
  fire(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener(new Event(type))
  }
  close(): void {
    this.onclose?.()
  }
}
class StandInElement {
  innerHTML = ''
  id = ''
  type = ''
  src = ''
  href = ''
  async = false
  disabled = false
  focused = false
  className = ''
  style: Record<string, any> = {}
  attributes: Record<string, string> = {}
  dataset = new Proxy<Record<string, string>>(
    {},
    {
      set: (_target, key, value) => {
        this.attributes['data-' + String(key).replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())] = value
        return true
      },
    },
  )
  parentElement: StandInElement | null = null
  children: StandInElement[] = []
  onclick?: () => void
  private text = ''
  private listeners = new Map<string, Array<(event?: any) => void>>()
  constructor(readonly tagName: string) {}
  get firstElementChild(): StandInElement | null {
    return this.children[0] ?? null
  }
  get childElementCount(): number {
    return this.children.length
  }
  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('')
  }
  set textContent(value: string) {
    this.text = value
    this.replaceChildren()
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value
  }
  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null
  }
  hasAttribute(name: string): boolean {
    return name in this.attributes
  }
  removeAttribute(name: string): void {
    delete this.attributes[name]
  }
  append(...nodes: StandInElement[]): void {
    for (const node of nodes) {
      node.remove()
      node.parentElement = this
      this.children.push(node)
    }
  }
  replaceChildren(...nodes: StandInElement[]): void {
    for (const child of this.children) child.parentElement = null
    this.children = []
    this.append(...nodes)
  }
  remove(): void {
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((child) => child !== this)
      this.parentElement = null
    }
  }
  focus(): void {
    this.focused = true
    this.ownerDocument?.setActiveElement(this)
  }
  ownerDocument?: { setActiveElement(el: StandInElement): void }
  contains(target: unknown): boolean {
    if (target === this) return true
    return this.children.some((child) => child.contains(target))
  }
  show(): void {
    this.setAttribute('open', '')
  }
  showModal(): void {
    this.setAttribute('open', '')
  }
  addEventListener(type: string, listener: (event?: any) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }
  removeEventListener(type: string, listener: (event?: any) => void): void {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((item) => item !== listener),
    )
  }
  fire(type: string, event?: any): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
  matches(selector: string): boolean {
    for (const part of selector.split(',').map((s) => s.trim())) {
      if (!part) continue
      if (part.startsWith('.')) {
        const cls = part.slice(1)
        if (this.className.split(/\s+/).includes(cls)) return true
        continue
      }
      const tagMatch = part.match(/^([a-zA-Z0-9_-]+)/)
      const tag = tagMatch?.[1]
      if (tag && this.tagName.toLowerCase() !== tag.toLowerCase()) continue
      const attrMatches = [...part.matchAll(/\[([^\]=*]+)(\*?=)?(?:["']([^"']*)["'])?\]/g)]
      if (!tag && attrMatches.length === 0) continue
      const ok = attrMatches.every(([, attr, op, val]) => {
        if (!attr) return false
        const actual = attr === 'class' ? this.className : this.attributes[attr]
        if (val === undefined) return attr in this.attributes
        if (actual === undefined) return false
        return op === '*=' ? actual.includes(val) : actual === val
      })
      if (ok) return true
    }
    return false
  }
  closest(selector: string): StandInElement | null {
    let cur: StandInElement | null = this
    while (cur) {
      if (cur.matches(selector)) return cur
      cur = cur.parentElement
    }
    return null
  }
  querySelectorAll(selector: string): StandInElement[] {
    const out: StandInElement[] = []
    for (const branch of selector.split(',').map((s) => s.trim())) {
      const direct = branch.startsWith(':scope > ')
      const clean = direct ? branch.slice(':scope > '.length).trim() : branch
      if (!direct && clean.includes(' ')) {
        const parts = clean.split(/\s+/)
        let nodes: StandInElement[] = [this]
        for (const p of parts) nodes = nodes.flatMap((n) => n.querySelectorAll(p))
        for (const n of nodes) if (!out.includes(n)) out.push(n)
        continue
      }
      const walk = (node: StandInElement) => {
        for (const child of node.children) {
          if (child.matches(clean) && !out.includes(child)) out.push(child)
          if (!direct) walk(child)
        }
      }
      walk(this)
    }
    return out
  }
  querySelector(selector: string): StandInElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }
}
/** One boot graph as the Host composes it: a revision, ordered rows and the initial combos carrying them. */
const bootGraph = (rev: string, ids: string[], batches?: Array<{ phase: string; url: string; entries: string[] }>) => ({
  rev,
  entries: ids.map((id) => ({ id, url: '/plugins/??' + id + '/client.js&rev=' + rev, rev })),
  batches: (
    batches ?? [
      { phase: 'bootstrap', url: '/plugins/??' + ids.join('/client.js,') + '/client.js&rev=' + rev, entries: ids },
    ]
  ).map((batch) => ({ ...batch, rev })),
})
/** The Host's HTML facade: a pending queue before create(), the live sink the module system installs. */
function hostFacade() {
  const registrations: Array<{ id: string; chunk?: string }> = []
  const facade: Record<string, any> = {
    mode: 'queue',
    pendingQueue: [] as Array<{ id: string; chunk?: string }>,
    load(registration: { id: string; chunk?: string }) {
      facade.pendingQueue.push(registration)
    },
    create(options: unknown) {
      facade.mode = 'live'
      facade.load = (registration: { id: string; chunk?: string }) => {
        registrations.push(registration)
      }
      for (const registration of facade.pendingQueue.splice(0)) facade.load(registration)
      return { options, live: registrations }
    },
  }
  return { facade, registrations }
}
function bootPage(
  crypto: Record<string, unknown> = { getRandomValues: (array: Uint8Array) => array },
  transport: Record<string, unknown> = {},
  session: {
    context?: BootContext
    search?: string
    href?: string
    boot?: unknown
    loader?: unknown
    store?: unknown
    deferPaint?: boolean
    reducedMotion?: boolean
    link?: object
    language?: string
    navigator?: Record<string, unknown>
    native?: Record<string, unknown>
    onWindowEvent?: (event: Event) => void
  } = {},
) {
  StandInSocket.all = []
  const requests: Array<{ url: string; body?: string; method?: string; signal?: AbortSignal | null }> = []
  const waiting: Array<{ body?: string; resolve: (response: Response) => void; reject: (error: Error) => void }> = []
  const clock = { now: 0 }
  const frames: Array<() => void> = []
  const timers: Array<{ delay: number; due: number; run: () => void; cancelled: boolean }> = []
  const listeners = new Map<string, Array<(event: unknown) => void>>()
  const fire = (type: string, event: unknown) => {
    for (const listener of listeners.get(type) ?? []) listener(event)
  }
  const replacements: string[] = []
  const historyReplacements: string[] = []
  const NativeEventSource = class {
    constructor(
      readonly url: string,
      readonly init?: EventSourceInit,
    ) {}
  }
  const window: Record<string, any> = {
    fetch: (input: unknown, init?: { body?: string; method?: string; signal?: AbortSignal | null }) => {
      requests.push({ url: String(input), body: init?.body, method: init?.method, signal: init?.signal })
      return new Promise<Response>((resolve, reject) => waiting.push({ body: init?.body, resolve, reject }))
    },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener])
    },
    removeEventListener: (type: string, listener: (event: unknown) => void) => {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((item) => item !== listener),
      )
    },
    dispatchEvent: (event: Event) => {
      fire(event.type, event)
      session.onWindowEvent?.(event)
      return true
    },
    Worker: class {},
    WebSocket: StandInSocket,
    EventSource: NativeEventSource,
    __DSH_TRANSPORT__: transport,
    __DSH_BOOT__: session.boot,
    __ModuleLoader__: session.loader,
    localStorage: session.store,
    dshCarryNative: session.native,
    ...(session.link ? { __DSH_TEST_DIRECT__: session.link } : {}),
    matchMedia: (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' && !!session.reducedMotion,
    }),
    requestAnimationFrame: (run: () => void) => {
      if (session.deferPaint) frames.push(run)
      else run()
    },
    history: {
      replaceState: (_state: unknown, _title: string, url: string) => {
        historyReplacements.push(url)
      },
    },
  }
  const elements: StandInElement[] = []
  const document = {
    documentElement: null as unknown as StandInElement,
    head: null as unknown as StandInElement,
    body: null as unknown as StandInElement,
    activeElement: null as StandInElement | null,
    readyState: 'loading',
    hidden: false,
    addEventListener: window.addEventListener,
    removeEventListener: window.removeEventListener,
    querySelector: (selector: string) => root.querySelector(selector),
    querySelectorAll: (selector: string) => {
      const parts = selector.split(',').map((part) => part.trim())
      const found: StandInElement[] = []
      const walk = (node: StandInElement) => {
        for (const child of node.children) {
          const attribute = parts
            .map((part) => part.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/))
            .find((match) => {
              if (!match) return false
              return child.getAttribute(match[1]!) === (match[2] ?? '')
            })
          if (attribute || parts.includes(child.tagName.toLowerCase())) found.push(child)
          walk(child)
        }
      }
      walk(document.documentElement)
      return found
    },
    getElementById: (id: string) => elements.find((node) => node.id === id && node.parentElement) ?? null,
    createElement: (tag: string): StandInElement => {
      const node = new StandInElement(tag.toUpperCase())
      node.ownerDocument = {
        setActiveElement(el: StandInElement) {
          document.activeElement = el
        },
      }
      elements.push(node)
      return node
    },
  }
  const createElement = document.createElement
  document.documentElement = createElement('html')
  document.head = createElement('head')
  document.body = createElement('body')
  const root = createElement('div')
  root.id = 'root'
  const network = new EventTarget()
  document.documentElement.append(document.head, document.body)
  document.body.append(root)
  let mutation: (() => void) | undefined
  const MutationObserver = class {
    constructor(listener: () => void) {
      mutation = listener
    }
    observe() {}
    disconnect() {
      mutation = undefined
    }
  }
  let reloads = 0
  const location = {
    href: session.href ?? 'https://rc.example/app?token=page-secret#credential',
    search: session.search ?? '?token=page-secret',
    origin: 'https://rc.example',
    host: 'rc.example',
    protocol: 'https:',
    assign: vi.fn(),
    reload: () => {
      reloads++
    },
    replace: (href: string) => {
      replacements.push(href)
    },
  }
  const browser = {
    userAgent: 'test browser',
    connection: network,
    language: session.language,
    onLine: true,
    ...(session.navigator ?? {}),
  }
  const script = bootScript(session.context)
  new Function(
    'window',
    'document',
    'location',
    'crypto',
    'setTimeout',
    'clearTimeout',
    'MutationObserver',
    'navigator',
    'innerWidth',
    'innerHeight',
    'devicePixelRatio',
    'performance',
    script,
  )(
    window,
    document,
    location,
    crypto,
    (run: () => void, delay: number) => {
      timers.push({ delay, due: clock.now + delay, run, cancelled: false })
      return timers.length
    },
    (id: number) => {
      if (timers[id - 1]) timers[id - 1]!.cancelled = true
    },
    MutationObserver,
    browser,
    390,
    844,
    1,
    { now: () => clock.now },
  )
  /** Run every timer that is due, in order, including the ones a run schedules. */
  const advance = (ms: number): void => {
    clock.now += ms
    for (;;) {
      const due = timers
        .filter((timer) => !timer.cancelled && timer.due <= clock.now)
        .sort((left, right) => left.due - right.due)[0]
      if (!due) return
      due.cancelled = true
      due.run()
    }
  }
  const mountBoot = () => {
    const boot = createElement('div')
    boot.dataset.dshBoot = ''
    const card = createElement('div'),
      spinner = createElement('div'),
      hint = createElement('p')
    spinner.dataset.dshBootSpinner = ''
    hint.textContent = 'Loading plugins…'
    card.append(spinner, hint)
    boot.append(card)
    root.replaceChildren(boot)
    mutation?.()
    return { boot, spinner, card }
  }
  const stored = session.store as
    | { getItem?: (key: string) => string | null; setItem?: (key: string, value: string) => void }
    | undefined
  return {
    window,
    NativeEventSource,
    requests,
    timers,
    sockets: StandInSocket.all,
    document,
    browser,
    location,
    network,
    root,
    createElement,
    mountBoot,
    advance,
    clock,
    mutate: () => {
      mutation?.()
    },
    frame: () =>
      frames.splice(0).forEach((run) => {
        run()
      }),
    reloads: () => reloads,
    replacements,
    historyReplacements,
    store: stored,
    fire,
    rejectRequest: () => waiting.shift()?.reject(new TypeError('Network unavailable')),
    report: () => {
      advance(8000)
      return JSON.parse(requests.filter((request) => request.url === '/rc/boot-report').at(-1)!.body!)
    },
    pong: (mux?: 'lost' | 'alive') =>
      waiting.shift()?.resolve(new Response(null, { status: 204, headers: mux ? { 'x-dsh-mux': mux } : {} })),
    answer: () =>
      waiting.shift()?.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })),
    heartbeatAnswer: (pendingAttention: object) => {
      const index = waiting.findIndex((request) => request.body?.includes('pushHeartbeat'))
      if (index < 0) throw new Error('No outstanding heartbeat')
      waiting.splice(index, 1)[0]!.resolve(Response.json({ pendingAttention }))
    },
    answerWith: (status: number, body: string) =>
      waiting.shift()?.resolve(new Response(body, { status, headers: { 'content-type': 'application/json' } })),
    elements,
  }
}
/** The startup scene lives beside #root, so it survives the renderer replacement. */
const screenOf = (f: ReturnType<typeof bootPage>): StandInElement | undefined =>
  f.document.body.children.find((node) => node.id === 'dsh-rc-boot-screen')
const byClass = (node: StandInElement | undefined, name: string): StandInElement | undefined => {
  if (!node) return undefined
  for (const child of node.children) {
    if (child.className === name) return child
    const found = byClass(child, name)
    if (found) return found
  }
  return undefined
}
const lines = (f: ReturnType<typeof bootPage>) => {
  const screen = screenOf(f)
  return {
    screen,
    stage: byClass(screen, 'stage')?.textContent,
    count: byClass(screen, 'count')?.textContent,
    detail: byClass(screen, 'detail')?.textContent,
  }
}
const storage = (map: Map<string, string>) => ({
  getItem: (key: string) => map.get(key) ?? null,
  setItem: (key: string, value: string) => {
    map.set(key, value)
  },
})

it('shows the full-screen startup scene outside the root and leaves pointer input unblocked', () => {
  const f = bootPage()
  expect(f.document.body.children).toContain(screenOf(f))
  expect(lines(f).stage).toBe('正在检查插件变化…')
  expect(lines(f).detail).toBe('正在读取插件清单…')
  expect(screenOf(f)!.id).toBe('dsh-rc-boot-screen')
  const style = f.document.head.children.find((node) => node.id === 'dsh-rc-boot-style')!.textContent
  expect(style).toContain('position:fixed;inset:0')
  expect(style).toContain('background:Canvas;color:CanvasText')
  expect(style).toContain('color:CanvasText')
  expect(style).toContain('color-scheme:light dark')
  expect(style).toContain('pointer-events:none')
  // The logo is inlined: a blocked, slow or unpaired /favicon.svg must not blank the boot screen.
  expect(style).not.toContain('/favicon.svg')
  const whale = byClass(screenOf(f), 'whale')!
  expect(whale.innerHTML).toMatch(
    /<svg viewBox="0 0 50 50" fill="currentColor" aria-hidden="true"[^>]*><path d="M48\.8354 10\.0479[^"]+Z"\/><\/svg>/,
  )
  f.mountBoot()
  expect(lines(f).screen!.parentElement).toBe(f.document.body)
  expect(f.root.children).toHaveLength(1)
  expect(byClass(screenOf(f), 'track')!.attributes['data-pending']).toBe('true')
  expect(byClass(screenOf(f), 'fill')!.style.width).toBe('')
})

it('switches boot-only themes, restores the device preference, and removes controls at app mount', () => {
  const store = storage(new Map())
  const f = bootPage(undefined, {}, { store })
  const screen = screenOf(f)!
  const [system, light, dark] = byClass(screen, 'theme')!.children
  expect(system!.attributes['aria-pressed']).toBe('true')
  dark!.onclick!()
  expect(dark!.attributes['aria-pressed']).toBe('true')
  expect(screen.attributes['data-theme']).toBe('dark')
  const restored = bootPage(undefined, {}, { store })
  expect(screenOf(restored)!.attributes['data-theme']).toBe('dark')
  light!.onclick!()
  expect(screen.attributes['data-theme']).toBe('light')
  system!.onclick!()
  expect(screen.attributes['data-theme']).toBe('system')
  f.mountBoot()
  f.root.replaceChildren(f.createElement('main'))
  f.mutate()
  expect(byClass(screen, 'theme')).toBeUndefined()
})

it('states the stage without a count when the Host published no graph, and keeps the reload with its own error area', () => {
  const f = bootPage()
  f.advance(3000)
  expect(lines(f).stage).toBe('无法核对插件变化')
  expect(lines(f).count).toBe('')
  const { spinner, card } = f.mountBoot()
  spinner.remove()
  card.textContent = 'Failed to load plugins'
  f.mutate()
  expect(screenOf(f)).toBeUndefined()
  const status = f.root.querySelector('[data-dsh-rc-boot-status]')!
  expect(status.attributes.role).toBe('alert')
  expect(status.textContent).toContain('启动失败')
  expect(status.children.find((child) => child.tagName === 'BUTTON')).toBeTruthy()
  expect(f.report()).toMatchObject({
    phase: 'failed',
    result: 'failed',
    errors: expect.arrayContaining(['official-startup-failure']),
  })
})

it('counts the parser batch the HTML facade queued before the graph row arrived', async () => {
  const { facade } = hostFacade()
  const graph = bootGraph('r1', ['@deepseek-ai/dsh-client-modules', 'one', 'two'])
  // The facade only exists once its inline script has run, so the first observation finds nothing.
  const f = bootPage(undefined, {}, { store: storage(new Map()) })
  f.mutate()
  f.window.__ModuleLoader__ = facade
  facade.pendingQueue.push({ id: '@deepseek-ai/dsh-client-modules/client' }, { id: 'one/client' })
  f.mutate()
  expect(lines(f).count).toBe('')
  f.window.__DSH_BOOT__ = graph
  f.mutate()
  const { boot } = f.mountBoot()
  expect(boot.textContent).toContain('Loading plugins')
  facade.create({ boot: graph })
  expect(lines(f).stage).toBe('首次核对完成')
  const loading = f.window.__DSH_TRANSPORT__.loadBundle('/plugins/??one/client.js&rev=r1')
  f.advance(80)
  expect(lines(f).count).toBe('2 / 3 个模块')
  expect(byClass(screenOf(f), 'fill')!.style.width).toBe((2 / 3) * 100 + '%')
  createElementScript(f).fire('load')
  await loading
})

it('counts every entry of one combo once and never a package-local chunk', async () => {
  const { facade } = hostFacade()
  const graph = bootGraph(
    'r1',
    ['one', 'two'],
    [{ phase: 'application', url: '/plugins/??one/client.js,two/client.js&rev=r1', entries: ['one', 'two'] }],
  )
  const f = bootPage(undefined, {}, { boot: graph, loader: facade })
  f.mountBoot()
  facade.create({ boot: graph })
  const loading = f.window.__DSH_TRANSPORT__.loadBundle('/plugins/??one/client.js,two/client.js&rev=r1')
  f.advance(400)
  expect(lines(f).count).toBe('0 / 2 个模块')
  expect(lines(f).detail).toBe('正在准备：one')
  facade.load({ id: 'one/client' })
  facade.load({ id: 'one/chunk-abc.js', chunk: 'chunk-abc.js' })
  facade.load({ id: 'one/client' })
  f.advance(80)
  expect(lines(f).count).toBe('1 / 2 个模块')
  expect(lines(f).detail).toBe('正在准备：two')
  createElementScript(f).fire('load')
  await loading
  f.advance(80)
  expect(lines(f).detail).toBe('刚完成：one')
  facade.load({ id: 'two/client' })
  f.advance(80)
  expect(lines(f).count).toBe('2 / 2 个模块')
  expect(lines(f).detail).toBe('刚完成：two')
  f.root.replaceChildren(f.createElement('main'))
  f.mutate()
  expect(f.window.__DSH_TRANSPORT__.loadBundle).toBeUndefined()
})
function createElementScript(f: ReturnType<typeof bootPage>): StandInElement {
  return f.document.head.children.at(-1)!
}

it('keeps counting when a partially executed batch falls back to one package', async () => {
  const { facade } = hostFacade()
  const graph = bootGraph(
    'r1',
    ['one', 'two'],
    [{ phase: 'application', url: '/plugins/??one/client.js,two/client.js&rev=r1', entries: ['one', 'two'] }],
  )
  const f = bootPage(undefined, {}, { boot: graph, loader: facade })
  f.mountBoot()
  facade.create({ boot: graph })
  const batch = f.window.__DSH_TRANSPORT__.loadBundle('/plugins/??one/client.js,two/client.js&rev=r1')
  facade.load({ id: 'one/client' })
  createElementScript(f).fire('load')
  await batch
  const fallback = f.window.__DSH_TRANSPORT__.loadBundle('/plugins/??two/client.js&rev=r1')
  facade.load({ id: 'two/client' })
  f.advance(80)
  expect(lines(f).count).toBe('2 / 2 个模块')
  createElementScript(f).fire('load')
  await fallback
})

it('uses a readable label for known DSH modules instead of their package identifiers', async () => {
  const { facade } = hostFacade()
  const graph = bootGraph('r1', ['@deepseek-ai/dsh-client-ui-theme'])
  const f = bootPage(undefined, {}, { boot: graph, loader: facade })
  f.mountBoot()
  facade.create({ boot: graph })
  const loading = f.window.__DSH_TRANSPORT__.loadBundle('/plugins/??@deepseek-ai/dsh-client-ui-theme/client.js&rev=r1')
  f.advance(320)
  expect(lines(f).detail).toBe('正在准备：界面主题')
  facade.load({ id: '@deepseek-ai/dsh-client-ui-theme/client' })
  f.advance(80)
  expect(lines(f).count).toBe('1 / 1 个模块')
  expect(lines(f).detail).toBe('刚完成：界面主题')
  createElementScript(f).fire('load')
  await loading
})

it('compares the manifest revision and stores a baseline only after the Host took the page over', () => {
  const first = new Map<string, string>()
  const fresh = bootPage(undefined, {}, { boot: bootGraph('r1', ['one']), store: storage(first) })
  fresh.mountBoot()
  expect(lines(fresh).stage).toBe('首次核对完成')
  expect(first.size).toBe(0)
  fresh.root.replaceChildren(fresh.createElement('main'))
  fresh.mutate()
  expect(first.get('dsh-rc-boot-graph')).toBe('r1')

  const same = bootPage(
    undefined,
    {},
    { boot: bootGraph('r1', ['one']), store: storage(new Map([['dsh-rc-boot-graph', 'r1']])) },
  )
  expect(lines(same).stage).toBe('插件清单未变化')
  const changed = bootPage(
    undefined,
    {},
    { boot: bootGraph('r2', ['one']), store: storage(new Map([['dsh-rc-boot-graph', 'r1']])) },
  )
  expect(lines(changed).stage).toBe('插件清单有变化')
  const denied = bootPage(
    undefined,
    {},
    {
      boot: bootGraph('r1', ['one']),
      store: {
        getItem() {
          throw new Error('denied')
        },
        setItem() {
          throw new Error('denied')
        },
      },
    },
  )
  expect(lines(denied).stage).toBe('已读取本次插件清单')
})

it.each([
  ['returning', 'r2', false],
  ['updated plugins', 'r1', false],
  ['reduced motion', null, true],
] as const)('removes the startup screen as soon as the workspace mounts: %s', (_name, previous, reducedMotion) => {
  const values = new Map(previous ? [['dsh-rc-boot-graph', previous]] : [])
  const f = bootPage(
    undefined,
    {},
    { boot: bootGraph('r2', ['one']), store: storage(values), reducedMotion, deferPaint: true },
  )
  f.mountBoot()
  expect(screenOf(f)).toBeDefined()
  f.root.replaceChildren(f.createElement('main'))
  f.mutate()
  expect(screenOf(f)).toBeUndefined()
  f.frame()
  f.frame()
  f.advance(3000)
  expect(screenOf(f)).toBeUndefined()
  expect(values.get('dsh-rc-boot-graph')).toBe('r2')
  expect(f.report()).toMatchObject({ result: 'ready', mounted: true })
})

it('keeps the first-visit completion when storage is blocked and the Host error on a failed revisit', () => {
  const boot = bootGraph('new', ['one'])
  const denied = bootPage(
    undefined,
    {},
    {
      boot,
      store: {
        getItem() {
          throw new Error('denied')
        },
      },
    },
  )
  denied.mountBoot()
  denied.root.replaceChildren(denied.createElement('main'))
  denied.mutate()
  denied.advance(320)
  expect(lines(denied).stage).toBe('✓ 启动完成')
  const values = new Map([['dsh-rc-boot-graph', 'old']])
  const revisit = bootPage(undefined, {}, { boot, reducedMotion: true, store: storage(values) })
  const { card } = revisit.mountBoot()
  card.textContent = 'Failed to load plugins'
  revisit.mutate()
  expect(revisit.root.querySelector('[data-dsh-rc-boot-status]')?.textContent).toContain('重新加载')
  expect(revisit.report()).toMatchObject({ phase: 'failed' })
  expect(values.get('dsh-rc-boot-graph')).toBe('old')
})

it('names the graph size and no denominator when the loader interface does not match', () => {
  const graph = bootGraph('r1', ['one', 'two'])
  const f = bootPage(
    undefined,
    {},
    {
      boot: graph,
      loader: {
        mode: 'live',
        load() {},
        create() {
          throw new Error('late')
        },
      },
    },
  )
  f.mountBoot()
  f.advance(80)
  expect(lines(f).count).toBe('共 2 个模块')
  f.advance(400)
  expect(lines(f).count).toBe('共 2 个模块')
})

it('keeps the verdict for 320ms, then shows only the completion for 120ms before a 100ms fade', () => {
  const map = new Map<string, string>()
  const f = bootPage(undefined, {}, { boot: bootGraph('r1', ['one']), store: storage(map) })
  f.mountBoot()
  f.advance(100)
  f.root.replaceChildren(f.createElement('main'))
  f.mutate()
  f.advance(219)
  expect(lines(f).stage).toBe('首次核对完成')
  f.advance(1)
  expect(lines(f).stage).toBe('✓ 启动完成')
  expect(lines(f).screen!.attributes['data-ready']).toBe('true')
  expect(byClass(lines(f).screen, 'track')!.style.display).toBe('none')
  expect(lines(f).detail).toBe('工作区已就绪')
  expect(lines(f).count).toBe('')
  f.advance(119)
  expect(lines(f).screen!.attributes['data-fade']).toBeUndefined()
  f.advance(1)
  expect(lines(f).screen!.attributes['data-fade']).toBe('true')
  f.advance(99)
  expect(screenOf(f)).toBeDefined()
  f.advance(1)
  expect(screenOf(f)).toBeUndefined()
  expect(map.get('dsh-rc-boot-graph')).toBe('r1')
})

it('holds a late plugin-check verdict for 320ms from when it first appears', () => {
  const f = bootPage(undefined, {}, { store: storage(new Map()), deferPaint: true })
  f.advance(500)
  f.window.__DSH_BOOT__ = bootGraph('r1', ['one'])
  f.mutate()
  expect(lines(f).stage).toBe('首次核对完成')
  const { boot } = f.mountBoot()
  f.root.replaceChildren(f.createElement('main'))
  f.mutate()
  f.advance(1000)
  expect(lines(f).stage).toBe('首次核对完成')
  f.frame()
  f.frame()
  f.advance(319)
  expect(lines(f).stage).toBe('首次核对完成')
  f.advance(1)
  expect(lines(f).stage).toBe('✓ 启动完成')
  expect(boot.textContent).toContain('Loading plugins')
})

it('uses a stationary indeterminate marker and no transitions for reduced motion', () => {
  const script = bootScript()
  expect(script).toContain('@media(prefers-reduced-motion:reduce)')
  expect(script).toContain('animation:dsh-rc-sweep 1.6s ease-in-out infinite')
  expect(script).toContain('transition:width 180ms ease-out')
  expect(script).toContain('pointer-events:none')
  expect(script).toContain('aria-live')
  expect(script).toContain('background:Canvas;color:CanvasText')
  expect(script).toContain('data-ready=true')
  expect(script).not.toContain('dsh-rc-pulse')
})

it('reports ready only after the official boot DOM is replaced by the application', () => {
  const unknown = bootPage()
  unknown.root.append(unknown.createElement('div'))
  unknown.mutate()
  expect(unknown.report()).toMatchObject({ result: 'unknown', mounted: false })
  const f = bootPage()
  f.mountBoot()
  expect(f.report()).toMatchObject({ result: 'pending', mounted: false })
  f.root.replaceChildren()
  f.mutate()
  expect(f.report()).toMatchObject({ result: 'pending', mounted: false })
  f.root.replaceChildren(f.createElement('main'))
  f.mutate()
  expect(f.report()).toMatchObject({ phase: 'ready', result: 'ready', mounted: true })
  expect(f.window.__DSH_TRANSPORT__.fetch).toBeUndefined()
  expect(f.elements.some((element) => element.id === 'dsh-rc-boot-errors')).toBe(false)
})

it('observes native script transport while leaving retry and fallback to the Host', async () => {
  const f = bootPage(),
    { boot } = f.mountBoot()
  const load = f.window.__DSH_TRANSPORT__.loadBundle as (url: string) => Promise<void>
  const first = load('/plugins/??one/client.js,two/client.js&rev=batch').catch((error) => error)
  const script = f.document.head.children.at(-1)!
  expect(script.async).toBe(true)
  f.advance(80)
  expect(lines(f).stage).toBe('正在加载模块')
  script.fire('error')
  expect(await first).toBeInstanceOf(Error)
  expect(f.document.head.children.filter((node) => node.tagName === 'SCRIPT')).toHaveLength(0)
  expect(f.elements.filter((element) => element.tagName === 'SCRIPT')).toHaveLength(1)
  expect(boot.textContent).not.toContain('启动失败')
  const fallback = load('/plugins/??one/client.js&rev=one')
  createElementScript(f).fire('load')
  await fallback
  f.advance(80)
  expect(lines(f).stage).toBe('正在初始化插件')
  expect(f.requests).toHaveLength(0)
  expect(f.report()).toMatchObject({
    result: 'pending',
    mounted: false,
    completedResources: 1,
    resources: [{ result: 'error' }, { result: 'loaded' }],
  })
})

it('delegates an existing transport and preserves its rejection without adding scripts', async () => {
  const failure = new Error('transport failed'),
    calls: string[] = []
  const transport = {
    loadBundle(this: unknown, url: string): Promise<void> {
      expect(this).toBe(transport)
      calls.push(url)
      return Promise.reject(failure)
    },
  }
  const f = bootPage(undefined, transport)
  const pending = f.window.__DSH_TRANSPORT__.loadBundle('/plugins/one.js?rev=x')
  expect(calls).toEqual(['/plugins/one.js?rev=x'])
  await expect(pending).rejects.toBe(failure)
  expect(f.document.head.children.filter((node) => node.tagName === 'SCRIPT')).toHaveLength(0)
})

it('never replays a write after the selected line loses its response', async () => {
  const link = {
    ready: true,
    line: 'upstream',
    fetch: vi.fn().mockRejectedValue(new Error('lost direct response')),
    preferDirectForWrite: vi.fn(async () => false),
    invalidateUpstream: vi.fn(),
  }
  const f = bootPage(
    undefined,
    {},
    { context: { direct: { signal: '/rc/direct/signal', preference: 'public' } }, link },
  )
  const write = () => f.window.__DSH_FILE_UPLOAD__.fetch('/api/write', { method: 'POST', body: 'once' })
  const first = write()
  await settle()
  f.rejectRequest()
  await expect(first).rejects.toThrow('Network unavailable')
  expect(link.invalidateUpstream).toHaveBeenCalledTimes(1)
  expect(link.fetch).not.toHaveBeenCalled()
  const second = write()
  await settle()
  f.answerWith(503, '{}')
  expect((await second).status).toBe(503)
  expect(link.fetch).not.toHaveBeenCalled()
  link.preferDirectForWrite.mockResolvedValue(true)
  await expect(write()).rejects.toThrow('lost direct response')
  expect(link.fetch).toHaveBeenCalledTimes(1)
  expect(f.requests.map((row) => row.method)).toEqual(['POST', 'POST'])
})

it('returns routed fetch responses untouched without stream wrapping or write popups, while still revoking on local 403 unpaired', async () => {
  const streamed = (fail: boolean) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('partial'))
        },
        pull(controller) {
          if (fail) controller.error(new Error('channel lost'))
          else controller.close()
        },
      }),
      { status: 200 },
    )
  const rawResponse = streamed(true)
  const link = {
    ready: true,
    line: 'direct',
    preferDirectForWrite: vi.fn(async () => true),
    fetch: vi.fn(async () => rawResponse),
    invalidateUpstream: vi.fn(),
  }
  const f = bootPage(undefined, {}, { context: { direct: { signal: '/rc/direct/signal', preference: 'lan' } }, link })
  const host = connectionFor(f)
  host.ready()
  expect(host.runtime.getSnapshot().phase).toBe('connected')

  const write = await f.window.fetch('/api/write', { method: 'POST', body: 'b' })
  expect(write).toBe(rawResponse)
  await expect(write.text()).rejects.toThrow('channel lost')
  expect(connectionStatus(f)).toBeUndefined()

  // Cross-origin 403 unpaired must never revoke local session.
  const cross = f.window.fetch('https://other.example/api/write', { method: 'POST', body: 'x' })
  f.answerWith(403, JSON.stringify({ code: 'unpaired' }))
  expect((await cross).status).toBe(403)
  expect(dialog(f.elements)).toBeUndefined()

  // Same-origin 403 unpaired revokes immediately and opens the fatal modal.
  link.fetch.mockResolvedValueOnce(
    new Response(JSON.stringify({ code: 'unpaired' }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    }),
  )
  const revoked = await f.window.fetch('/api/session/prompt', { method: 'POST', body: '{}' })
  expect(revoked.status).toBe(403)
  expect(dialog(f.elements)).toBeDefined()
})

it('invalidates the entry sample on network changes and when the phone returns to the foreground', () => {
  const link = {
    start: vi.fn(async () => {}),
    pauseProbes: vi.fn(),
    invalidateUpstream: vi.fn(),
    resetIceBackoff: vi.fn(),
    checkLines: vi.fn(),
  }
  const f = bootPage(
    undefined,
    {},
    { context: { direct: { signal: '/rc/direct/signal', preference: 'public' } }, link },
  )
  expect(link.start).toHaveBeenCalledOnce()
  f.document.hidden = true
  f.fire('visibilitychange', new Event('visibilitychange'))
  expect(link.pauseProbes).toHaveBeenCalledOnce()
  expect(link.invalidateUpstream).not.toHaveBeenCalled()
  f.fire('offline', new Event('offline'))
  expect(link.checkLines).not.toHaveBeenCalled()
  f.document.hidden = false
  f.fire('visibilitychange', new Event('visibilitychange'))
  f.network.dispatchEvent(new Event('change'))
  f.fire('online', new Event('online'))
  f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
  expect(link.invalidateUpstream).toHaveBeenCalledTimes(5)
  expect(link.resetIceBackoff).toHaveBeenCalledTimes(3)
  expect(link.checkLines).toHaveBeenCalledTimes(4)
})

function clickHtmlFile(f: ReturnType<typeof bootPage>): void {
  const href = 'file:///workspace/preview.html'
  const link = { href, getAttribute: () => href }
  f.fire('click', { target: { closest: () => link }, preventDefault() {}, stopImmediatePropagation() {} })
}

it.each(['public', 'direct'] as const)('keeps chat when the browser blocks a %s HTML preview', async (route) => {
  const direct = { line: 'direct', fetch: vi.fn() }
  const f = bootPage(
    undefined,
    {},
    route === 'direct'
      ? { context: { direct: { signal: '/rc/direct/signal', preference: 'public' } }, link: direct }
      : {},
  )
  Object.assign(f.browser, { serviceWorker: { controller: {} } })
  f.window.open = vi.fn(() => null)
  clickHtmlFile(f)
  await settle()
  expect(f.window.open).toHaveBeenCalledExactlyOnceWith('about:blank', '_blank')
  expect(f.location.assign).not.toHaveBeenCalled()
  expect(f.replacements).toEqual([])
  expect(direct.fetch).not.toHaveBeenCalled()
  expect(f.document.getElementById('dsh-rc-notice')?.textContent).toContain('预览窗口被浏览器拦截')
})

it('displays download progress and a missing-file result in the direct HTML preview tab', async () => {
  const response = Promise.withResolvers<Response>()
  const link = { line: 'direct', fetch: vi.fn(() => response.promise) }
  const f = bootPage(
    undefined,
    {},
    { context: { direct: { signal: '/rc/direct/signal', preference: 'public' } }, link },
  )
  Object.assign(f.browser, { serviceWorker: { controller: {} } })
  const body = f.createElement('body')
  const preview = { document: { body, createElement: f.createElement }, location: { replace: vi.fn() } }
  f.window.open = vi.fn(() => preview)
  clickHtmlFile(f)
  expect(body.children[0]?.textContent).toBe('正在下载预览…')
  expect(link.fetch).toHaveBeenCalledExactlyOnceWith('/rc/workspace-file?p=%2Fworkspace%2Fpreview.html&preview=1')
  response.resolve(new Response(null, { status: 404 }))
  await settle()
  expect(body.children[0]?.textContent).toContain('文件不存在')
  expect(preview.location.replace).not.toHaveBeenCalled()
  expect(f.location.assign).not.toHaveBeenCalled()
})

function connectionFor(f: ReturnType<typeof bootPage>) {
  let state: ReturnType<ConnectionFace['state']['getSnapshot']> = 'connecting'
  let generation: object | undefined
  const stateListeners = new Set<() => void>(),
    generationListeners = new Set<() => void>()
  const subscribe = (listeners: Set<() => void>) => (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  const runtime = f.window.__DSH_RC_CONNECTION__ as RemoteRuntime
  const reconnect = vi.fn()
  runtime.bindConnection({
    state: { getSnapshot: () => state, subscribe: subscribe(stateListeners) },
    generation: { getSnapshot: () => generation, subscribe: subscribe(generationListeners) },
    reconnect,
  })
  const setState = (next: typeof state) => {
    state = next
    for (const listener of stateListeners) listener()
  }
  const setGeneration = (next: typeof generation) => {
    generation = next
    for (const listener of generationListeners) listener()
  }
  const openMux = () => {
    const socket = new f.window.WebSocket('wss://rc.example/api/remote.mux') as StandInSocket
    socket.fire('open')
    return socket
  }
  const ready = () => {
    setState('connected')
    setGeneration({})
  }
  const lost = () => {
    setGeneration(undefined)
    setState('connecting')
  }
  return { runtime, reconnect, openMux, ready, lost, setState, setGeneration }
}

it('keeps native upload progress and resumes LAN on foreground without replacing a fresh handshake', async () => {
  let type = 'cellular'
  const f = bootPage(undefined, {}, { context: { entry: 'lan' }, native: nativeBridge({ getNetworkType: () => type }) })
  expect(f.window.__DSH_FILE_UPLOAD__).toBeUndefined()
  const host = connectionFor(f)
  const first = host.openMux()
  host.ready()
  host.lost()
  first.fire('close')
  f.answer()
  await settle()
  const pingCount = () => f.requests.filter((request) => request.url === '/rc/ping').length
  f.fire('online', new Event('online'))
  f.advance(300)
  expect(pingCount()).toBe(0)
  f.document.hidden = true
  type = 'wifi'
  f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
  f.advance(300)
  expect(pingCount()).toBe(0)
  f.document.hidden = false
  f.fire('visibilitychange', new Event('visibilitychange'))
  f.advance(200)
  expect(pingCount()).toBe(1)
  const next = new f.window.WebSocket('/api/remote.mux') as StandInSocket
  f.pong()
  await settle()
  expect(host.reconnect).not.toHaveBeenCalled()
  next.fire('open')
  host.ready()
  expect(host.runtime.getSnapshot().phase).toBe('connected')
})

it.each(['stalled', 'replaced', 'hidden', 'offline', 'open'])(
  'bounds the LAN handshake wait when %s',
  async (state) => {
    const f = bootPage(undefined, {}, { context: { entry: 'lan' } })
    const host = connectionFor(f)
    const socket = host.openMux()
    host.ready()
    host.lost()
    socket.fire('close')
    f.answer()
    await settle()
    const pending = new f.window.WebSocket('/api/remote.mux') as StandInSocket
    f.fire('online', new Event('online'))
    f.advance(220)
    f.pong()
    await settle()
    f.advance(1200)
    expect(host.reconnect).not.toHaveBeenCalled()
    if (state === 'replaced') new f.window.WebSocket('/api/remote.mux')
    if (state === 'hidden') f.document.hidden = true
    if (state === 'offline') f.fire('offline', new Event('offline'))
    if (state === 'open') pending.fire('open')
    f.advance(1000)
    expect(host.reconnect).toHaveBeenCalledTimes(state === 'stalled' ? 1 : 0)
    expect(f.reloads()).toBe(0)
  },
)

it('reports LAN recovery while waiting for a stalled open socket and only nudges it once', async () => {
  let type = 'cellular'
  const f = bootPage(undefined, {}, { context: { entry: 'lan' }, native: nativeBridge({ getNetworkType: () => type }) })
  const host = connectionFor(f)
  host.openMux()
  host.ready()
  host.lost()
  f.advance(2000)
  const label = () => connectionStatus(f)?.children.find((child) => child.tagName === 'BUTTON')?.textContent
  expect(label()).toContain('等待局域网')
  type = 'wifi'
  f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
  f.advance(100)
  f.pong()
  await settle()
  expect(label()).toContain('恢复会话')
  f.advance(3100)
  expect(host.reconnect).toHaveBeenCalledOnce()
  f.advance(9000)
  expect(host.reconnect).toHaveBeenCalledOnce()
  expect(f.reloads()).toBe(0)
})

it('wakes a disconnected LAN carrier once after a successful network probe', async () => {
  const f = bootPage(undefined, {}, { context: { entry: 'lan' } })
  const host = connectionFor(f)
  const socket = host.openMux()
  host.ready()
  host.lost()
  socket.fire('close')
  f.answer()
  await settle()
  f.fire('online', new Event('online'))
  f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
  f.advance(200)
  expect(f.requests.filter((r) => r.url === '/rc/ping')).toHaveLength(1)
  expect(host.reconnect).not.toHaveBeenCalled()
  f.pong()
  await settle()
  expect(host.reconnect).toHaveBeenCalledOnce()
  new f.window.WebSocket('/api/remote.mux')
  f.advance(6000)
  expect(host.reconnect).toHaveBeenCalledOnce()
  expect(f.reloads()).toBe(0)
})

it('keeps the current page and the reconnect indicator until the Host handshake succeeds', async () => {
  const f = bootPage(undefined, {}, { context: { entry: 'public', version: '0.7.1' } })
  const host = connectionFor(f)
  const connection = host.openMux()
  host.ready()
  expect(host.runtime.getSnapshot()).toMatchObject({
    phase: 'connected',
    entry: 'public',
    route: 'public',
    version: '0.7.1',
  })
  host.lost()
  connection.fire('close')
  f.rejectRequest()
  await settle()
  expect(connectionStatus(f)).toBeUndefined()
  f.advance(1800)
  const banner = connectionStatus(f)!
  expect(f.document.documentElement.hasAttribute('data-carry-connecting')).toBe(true)
  expect(announcement(f)).toBe('正在重新连接电脑…')
  const retry = banner.children.find((child) => child.tagName === 'BUTTON')!
  expect(retry.textContent).toBe('连接中…')
  expect(retry.attributes['aria-label']).toBe('连接中…，点击重试')
  retry.onclick!()
  expect(retry.textContent).toBe('重连中…')
  expect(host.reconnect).toHaveBeenCalledOnce()
  expect(f.reloads()).toBe(0)
  new f.window.WebSocket('wss://other.example/api/remote.mux').fire('open')
  new f.window.WebSocket('/rc/sse?path=%2Fapi%2Fevents').fire('open')
  host.openMux()
  host.setState('connected')
  expect(host.runtime.getSnapshot().route).toBeUndefined()
  expect(connectionStatus(f)).toBe(banner)
  host.setGeneration({})
  expect(connectionStatus(f)).toBeUndefined()
  expect(f.document.documentElement.hasAttribute('data-carry-connecting')).toBe(false)
  expect(host.runtime.getSnapshot()).toMatchObject({ phase: 'connected', route: 'public' })
})

it('manually retries a lost connection with an old generation and reports offline without reloading', () => {
  const f = bootPage(undefined, {}, { context: { entry: 'public' } })
  const host = connectionFor(f)
  const previousMux = host.openMux()
  host.ready()
  previousMux.fire('close')
  host.setState('connecting')
  expect(host.runtime.getSnapshot().phase).toBe('reconnecting')
  new f.window.WebSocket('/api/remote.mux')
  f.advance(1800)
  const button = connectionStatus(f)!.children.find((child) => child.tagName === 'BUTTON')!
  f.browser.onLine = false
  button.onclick!()
  expect(announcement(f)).toContain('手机当前离线')
  expect(host.reconnect).not.toHaveBeenCalled()
  f.browser.onLine = true
  button.onclick!()
  expect(announcement(f)).toBe('已请求重新连接电脑…')
  expect(host.reconnect).toHaveBeenCalledOnce()
  expect(f.reloads()).toBe(0)
})

it('reloads on manual retry when the Host connection is not bound', () => {
  const f = bootPage(undefined, {}, { context: { entry: 'public' } })
  f.fire('dsh-rc-offline', new Event('dsh-rc-offline'))
  f.advance(1800)
  connectionStatus(f)!.children.find((child) => child.tagName === 'BUTTON')!.onclick!()
  expect(f.reloads()).toBe(1)
  expect(announcement(f)).toBe('正在重新加载页面…')
})

it('suppresses reconnect and restored banners when the session recovers silently within 1800ms', () => {
  const f = bootPage(undefined, {}, { context: { entry: 'public', version: '0.7.1' } })
  const host = connectionFor(f)
  const first = host.openMux()
  host.ready()
  host.lost()
  first.fire('close')
  f.advance(1799)
  expect(connectionStatus(f)).toBeUndefined()
  host.openMux()
  host.ready()
  expect(connectionStatus(f)).toBeUndefined()
  // Even after the original 1800ms deadline passes, no stale banner appears.
  f.advance(500)
  expect(connectionStatus(f)).toBeUndefined()
})

it('shows the reconnect banner after 1800ms and quietly clears it on recovery', () => {
  const f = bootPage(undefined, {}, { context: { entry: 'public', version: '0.7.1' } })
  const host = connectionFor(f)
  const first = host.openMux()
  host.ready()
  host.lost()
  first.fire('close')
  f.advance(1799)
  expect(connectionStatus(f)).toBeUndefined()
  f.advance(1)
  expect(announcement(f)).toBe('正在重新连接电脑…')
  host.openMux()
  host.ready()
  expect(connectionStatus(f)).toBeUndefined()
  f.advance(6000)
  expect(connectionStatus(f)).toBeUndefined()
})

it('wakes a lost Host once in the foreground and leaves open and pending sockets alone', () => {
  const f = bootPage(undefined, {}, { language: 'en-US' })
  const host = connectionFor(f)
  const visible = () => {
    f.document.hidden = false
    f.fire('visibilitychange', {})
    f.fire('pageshow', { persisted: true })
    f.advance(0)
  }
  const hidden = () => {
    f.document.hidden = true
    f.fire('visibilitychange', {})
  }
  visible()
  const live = host.openMux()
  host.ready()
  hidden()
  visible()
  expect(host.reconnect).not.toHaveBeenCalled()
  hidden()
  host.lost()
  live.fire('close')
  f.browser.onLine = false
  visible()
  expect(host.reconnect).not.toHaveBeenCalled()
  f.advance(1800)
  expect(connectionStatus(f)?.attributes.lang).toBe('en')
  f.browser.onLine = true
  hidden()
  visible()
  visible()
  expect(host.reconnect).toHaveBeenCalledOnce()
  const pending = new f.window.WebSocket('/api/remote.mux') as StandInSocket
  hidden()
  visible()
  expect(host.reconnect).toHaveBeenCalledOnce()
  pending.fire('close')
  hidden()
  visible()
  expect(host.reconnect).toHaveBeenCalledTimes(2)
})

it('bounds boot reports and removes credentials, arbitrary query parameters and fragments', async () => {
  const f = bootPage(undefined, { loadBundle: async () => {} })
  f.mountBoot()
  for (let index = 0; index < 12; index++)
    await f.window.__DSH_TRANSPORT__.loadBundle(
      `https://user:password@rc.example/plugins/??one/client.js&rev=r${index}&token=resource-secret#key`,
    )
  f.fire('error', {
    message: 'secret in message',
    filename: 'https://rc.example/app.js?token=script-secret#key',
    lineno: 7,
  })
  const report = f.report(),
    serialized = JSON.stringify(report)
  expect(report.resources).toHaveLength(8)
  expect(report.resources[0]).toMatchObject({
    origin: 'https://rc.example',
    path: '/plugins/',
    rev: 'r4',
    result: 'loaded',
  })
  expect(report).toMatchObject({ origin: 'https://rc.example', path: '/app', completedResources: 12 })
  expect(serialized).not.toMatch(
    /page-secret|credential|password|resource-secret|script-secret|secret in message|token=|#key/,
  )
  expect(serialized.length).toBeLessThan(7000)
})

it('defines the randomUUID fallback as a property the Host can replace again', () => {
  const crypto: Record<string, any> = { getRandomValues: (array: Uint8Array) => array.fill(0x12) }
  bootPage(crypto)
  const descriptor = Object.getOwnPropertyDescriptor(crypto, 'randomUUID')!
  expect(descriptor.writable).toBe(true)
  expect(descriptor.configurable).toBe(true)
  expect(descriptor.value()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  // A Host that installs its own fallback replaces ours instead of throwing in strict mode.
  Object.defineProperty(crypto, 'randomUUID', { value: () => 'host-owned' })
  expect(crypto.randomUUID()).toBe('host-owned')
})

it('hands a cross-origin EventSource to the browser instead of throwing on construction', () => {
  const { window, NativeEventSource, sockets } = bootPage()
  const cross = new window.EventSource('https://other.example/events')
  expect(cross).toBeInstanceOf(NativeEventSource)
  expect(cross.url).toBe('https://other.example/events')
  expect(sockets).toHaveLength(0)
  const same = new window.EventSource('/api/sse')
  expect(same).not.toBeInstanceOf(NativeEventSource)
  expect(sockets).toHaveLength(1)
})

it('delivers identical SSE events at every split, including inside CRLF and a surrogate pair', () => {
  const { window, sockets } = bootPage()
  const stream = '\uFEFFid: 7\r\n\r\nevent: tick\rdata:  中🙂\r\ndata\nid: bad\0\n\rdata: end\r\nid\n\n'
  for (let cut = 0; cut <= stream.length; cut++) {
    const source = new window.EventSource('/api/events')
    const seen: string[][] = []
    source.onmessage = (event: MessageEvent) => seen.push([event.type, event.data, event.lastEventId])
    source.addEventListener('tick', source.onmessage)
    const socket = sockets.at(-1)!
    for (const data of [stream.slice(0, cut), '', stream.slice(cut)]) {
      socket.onmessage!({ data: JSON.stringify({ type: 'chunk', data }) })
    }
    expect(seen, `split ${cut}`).toEqual([
      ['tick', ' 中🙂\n', '7'],
      ['message', 'end', ''],
    ])
    source.close()
  }
})

it('resumes SSE on foreground from the last complete event and discards partial or malformed input', () => {
  const f = bootPage()
  const source = new f.window.EventSource('/api/events')
  const seen: string[] = []
  source.onmessage = (event: MessageEvent) => seen.push(event.data)
  const chunk = (data: string) => f.sockets.at(-1)!.onmessage!({ data: JSON.stringify({ type: 'chunk', data }) })
  for (const data of ['{broken-json', 'null']) f.sockets[0]!.onmessage!({ data })
  chunk('id: 1\ndata: first\n\nid: 2\n\nid: 3\ndata: unfinished')
  f.document.hidden = true
  f.sockets[0]!.close()
  expect(f.sockets).toHaveLength(1)
  f.document.hidden = false
  f.fire('visibilitychange', new Event('visibilitychange'))
  expect(f.sockets).toHaveLength(2)
  expect(new URL(String(f.sockets[1]!.url)).searchParams.get('lastEventId')).toBe('2')
  chunk('data: resumed\n\n')
  source.close()
  expect(seen).toEqual(['first', 'resumed'])
})

it('resumes an active event stream once per entry change and ignores late events from the old socket', () => {
  const f = bootPage()
  const source = new f.window.EventSource('/api/events')
  const seen: string[] = []
  source.onerror = vi.fn()
  source.onmessage = (event: MessageEvent) => seen.push(event.data)
  const chunk = (index: number, data: string) =>
    f.sockets[index]!.onmessage!({ data: JSON.stringify({ type: 'chunk', data }) })
  f.sockets[0]!.onmessage!({ data: '{"type":"ready"}' })
  chunk(0, 'id: 7\ndata: first\n\nid: 8\ndata: unfinished')
  f.fire('dsh-rc-entry-changed', new Event('dsh-rc-entry-changed'))
  f.sockets[0]!.onerror!()
  expect(source.onerror).not.toHaveBeenCalled()
  expect(source.readyState).toBe(source.CONNECTING)
  expect(new URL(String(f.sockets[1]!.url)).searchParams.get('lastEventId')).toBe('7')
  chunk(0, '\n\n')
  f.sockets[1]!.onmessage!({ data: '{"type":"ready"}' })
  expect(source.readyState).toBe(source.OPEN)
  chunk(1, 'id: 8\ndata: next\n\n')
  source.close()
  f.fire('dsh-rc-entry-changed', new Event('dsh-rc-entry-changed'))
  expect(f.sockets).toHaveLength(2)
  expect(seen).toEqual(['first', 'next'])
})

it('deduplicates authorization probes after the first session opens', async () => {
  const { window, requests, answer } = bootPage()
  const open = (path: string) => {
    const socket = new window.WebSocket(path)
    socket.fire('open')
    return socket
  }
  open('/rc/sse?path=%2Fapi%2Fsse').fire('close')
  // A socket that never opened says nothing about the authorization.
  new window.WebSocket('/api/remote.mux').fire('close')
  expect(requests).toHaveLength(0)
  open('/api/remote.mux').fire('close')
  open('/api/remote.mux').fire('close')
  expect(requests).toHaveLength(1)
  expect(JSON.parse(requests[0]!.body!)).toEqual({ action: 'status', mobile: true })
  answer()
  await new Promise((resolve) => setImmediate(resolve))
  open('/api/remote.mux').fire('close')
  expect(requests).toHaveLength(2)
})

it('waits for the native network callback when a LAN socket closes first', () => {
  let type = 'wifi'
  const f = bootPage(
    undefined,
    {},
    {
      context: { entry: 'lan' },
      navigator: { userAgent: 'Android DshCarry/1.3' },
      native: nativeBridge({ getNetworkType: () => type }),
    },
  )
  const host = connectionFor(f)
  const first = host.openMux()
  host.ready()
  host.lost()
  first.fire('close')
  f.advance(480)
  const pending = new f.window.WebSocket('/api/remote.mux')
  type = 'cellular'
  f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
  f.advance(12000)
  expect(f.sockets).toHaveLength(1)
  expect(pending.readyState).toBe(0)
  type = 'wifi'
  f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
  f.advance(10)
  expect(f.sockets).toHaveLength(2)
})

it('defers offline auxiliary sockets without delaying the mux or replaying cancelled attempts', async () => {
  let type = 'cellular'
  const f = bootPage(undefined, {}, { context: { entry: 'lan' }, native: nativeBridge({ getNetworkType: () => type }) })
  const host = connectionFor(f)
  const initial = host.openMux()
  host.ready()
  host.lost()
  initial.fire('close')
  const before = f.sockets.length
  const cancelled = new f.window.WebSocket('/api/secondary')
  const closed = vi.fn()
  cancelled.onclose = closed
  cancelled.close()
  await settle()
  expect(closed).toHaveBeenCalledOnce()
  const deferred = new f.window.WebSocket('/api/secondary', 'events')
  deferred.binaryType = 'arraybuffer'
  expect(() => deferred.send('unsafe')).toThrow()
  f.advance(5000)
  expect(f.sockets).toHaveLength(before)
  type = 'wifi'
  f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
  host.openMux()
  expect(f.sockets).toHaveLength(before + 1)
  host.ready()
  f.advance(3000)
  expect(f.sockets).toHaveLength(before + 2)
  expect(f.sockets.at(-1)?.protocols).toBe('events')
  expect(f.sockets.at(-1)).toMatchObject({ binaryType: 'arraybuffer' })
})

it('lets the LAN session reconnect before resuming a secondary event stream', () => {
  const f = bootPage(undefined, {}, { context: { entry: 'lan' } })
  const host = connectionFor(f)
  const first = host.openMux()
  host.ready()
  host.lost()
  first.fire('close')
  const before = f.sockets.length
  const stream = new f.window.EventSource('/api/sse')
  const cancelled = new f.window.EventSource('/api/sse')
  cancelled.close()
  expect(f.sockets).toHaveLength(before)
  host.openMux()
  host.ready()
  expect(f.sockets).toHaveLength(before + 2)
  f.advance(3500)
  expect(f.sockets).toHaveLength(before + 2)
  expect(stream.readyState).toBe(0)
})

it('backs a failing carrier off from 3s to 30s and resets after a live connection', () => {
  const { window, sockets, timers } = bootPage()
  const source = new window.EventSource('/api/sse')
  const delays: number[] = []
  for (let attempt = 0; attempt < 6; attempt++) {
    sockets.at(-1)!.onclose!()
    delays.push(timers.at(-1)!.delay)
    timers.at(-1)!.run()
  }
  expect(delays).toEqual([3000, 6000, 12000, 24000, 30000, 30000])
  // A frame the Host answered is a live connection, so the wait starts over.
  const live = sockets.at(-1)!
  live.onmessage!({ data: JSON.stringify({ type: 'ready' }) })
  expect(source.readyState).toBe(1)
  live.onclose!()
  expect(timers.at(-1)!.delay).toBe(3000)
})

it('lets Android return to the host list and only pauses an explicitly revoked entry', async () => {
  const openHostList = vi.fn()
  const reportAccessRevoked = vi.fn()
  const f = bootPage(undefined, {}, { native: nativeBridge({ openHostList, reportAccessRevoked }) })
  const socket = new f.window.WebSocket('/api/remote.mux')
  socket.fire('open')
  socket.fire('close')
  f.answerWith(403, JSON.stringify({ code: 'unpaired' }))
  await settle()
  const modal = dialog(f.elements)!
  const actions = modal.children.find((child) => child.className === 'dsh-rc-disconnected-actions')!
  const back = actions.children.find((child) => child.textContent === '切换设备或重新扫码')!
  expect(back.className).toBe('dsh-rc-primary')
  expect(actions.children.find((child) => child.textContent === '重新加载')?.className).toBe('dsh-rc-disconnected-btn')
  back.onclick!()
  expect(openHostList).toHaveBeenCalledOnce()
  expect(reportAccessRevoked).not.toHaveBeenCalled()
})

it('asks a revoked device to pair again in a modal with a clear reload/rescan action', async () => {
  const f = bootPage()
  f.fire('dsh-rc-offline', new Event('dsh-rc-offline'))
  const socket = new f.window.WebSocket('/api/remote.mux')
  socket.fire('open')
  socket.fire('close')
  f.answerWith(403, JSON.stringify({ code: 'unpaired' }))
  await settle()
  const modal = dialog(f.elements)!
  expect(modal.tagName).toBe('DIALOG')
  expect(modal.attributes.open).toBe('')
  expect(modal.attributes['aria-labelledby']).toBe('dsh-rc-disconnected-title')
  expect(modal.attributes['aria-describedby']).toBe('dsh-rc-disconnected-text')
  expect(modal.children.find((child) => child.className === 'dsh-rc-disconnected-icon')).toBeDefined()
  expect(modal.children.find((child) => child.tagName === 'H2')?.textContent).toBe('设备授权已失效')
  expect(modal.children.find((child) => child.tagName === 'P')?.textContent).toContain('扫描新的二维码')
  const actions = modal.children.find((child) => child.className === 'dsh-rc-disconnected-actions')!
  const reload = actions.children.find((child) => child.tagName === 'BUTTON')!
  expect(reload.className).toBe('dsh-rc-primary')
  expect(reload.textContent).toBe('重新加载')
  reload.onclick!()
  expect(f.reloads()).toBe(1)
  f.fire('dsh-rc-offline', new Event('dsh-rc-offline'))
  expect(connectionStatus(f)).toBeUndefined()
})

it('detects an expired relay session after the network returns and offers a /hosts link alongside reload', async () => {
  const f = bootPage()
  const socket = new f.window.WebSocket('/api/remote.mux')
  socket.fire('open')
  socket.fire('close')
  f.rejectRequest()
  await settle()
  expect(dialog(f.elements)).toBeUndefined()
  new f.window.WebSocket('/api/remote.mux').fire('close')
  expect(f.requests.filter((request) => request.url.endsWith('/manage'))).toHaveLength(2)
  f.answerWith(401, JSON.stringify({ error: { code: 'AUTH_REQUIRED' } }))
  await settle()
  const modal = dialog(f.elements)!
  expect(modal.children.find((child) => child.tagName === 'H2')?.textContent).toBe('设备授权已失效')
  const actions = modal.children.find((child) => child.className === 'dsh-rc-disconnected-actions')!
  const hostsLink = actions.children.find((child) => child.tagName === 'A')!
  expect(hostsLink.href).toBe('/hosts')
  expect(hostsLink.textContent).toContain('/hosts')
  expect(actions.children.find((child) => child.tagName === 'BUTTON')?.textContent).toBe('重新加载')
})

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setImmediate(resolve))
}
const dialog = (elements: StandInElement[]) => elements.find((node) => node.id === 'dsh-rc-disconnected')
const connectionStatus = (f: ReturnType<typeof bootPage>) =>
  f.document.getElementById('dsh-rc-connection-status') ?? undefined
const connectionPopover = (f: ReturnType<typeof bootPage>) =>
  f.document.getElementById('dsh-rc-connection-popover') ?? undefined
const announcement = (f: ReturnType<typeof bootPage>) =>
  connectionStatus(f)?.children.find((child) => child.attributes.role === 'status')?.textContent

it('consumes the LAN marker without announcing a successful connection', () => {
  const f = bootPage(
    undefined,
    {},
    { search: '?rc=lan', href: 'https://rc.example/?rc=lan', context: { entry: 'lan' } },
  )
  expect(f.historyReplacements).toEqual(['/'])
  const host = connectionFor(f)
  host.openMux()
  expect(announcement(f)).toBeUndefined()
  host.ready()
  expect(connectionStatus(f)).toBeUndefined()
})

it('injects PWA manifest and mobile web app tags after the boot script without duplicating existing tags', () => {
  const html = injectBoot(page)
  expect(html).toContain('<link rel="manifest" href="/rc/manifest.webmanifest" crossorigin="use-credentials">')
  expect(html).toMatch(/<link rel="apple-touch-icon" href="\/apple-touch-icon\.png\?v=[^"]+">/)
  expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes">')
  expect(html).toContain('<meta name="mobile-web-app-capable" content="yes">')
  expect(html).toContain('<meta name="apple-mobile-web-app-status-bar-style" content="default">')
  expect(html.indexOf(`<script src="${BOOT_PATH}"></script>`)).toBeLessThan(html.indexOf('rel="manifest"'))

  const custom =
    '<head><meta name="viewport" content="width=device-width"><link rel="manifest" href="/custom.webmanifest"><link rel="icon" href="./favicon.svg"><link rel="apple-touch-icon" href="./apple-touch-icon.png"></head>'
  const injected = injectBoot(custom)
  expect(injected.match(/rel="manifest"/g)).toHaveLength(1)
  expect(injected).toContain('/custom.webmanifest')
  expect(injected).toContain('<link rel="icon" href="./favicon.svg">')
  expect(injected.match(/rel="apple-touch-icon"/g)).toHaveLength(1)
  expect(injected).toContain('href="./apple-touch-icon.png"')
})

it('notifies the first background task once, with distinct failure and blocked titles', async () => {
  const titles: string[] = []
  vi.stubGlobal(
    'Notification',
    class {
      static permission = 'granted'
      constructor(title: string) {
        titles.push(title)
      }
    },
  )
  try {
    const f = bootPage(undefined, {}, { store: storage(new Map([['dsh-rc-local-notify', '1']])) })
    async function answer(lastTurnEndedAt?: number, lastTurnEndKind?: string) {
      f.heartbeatAnswer({ approvals: 0, questions: 0, lastTurnEndedAt, lastTurnEndKind })
      await new Promise((resolve) => setImmediate(resolve))
    }
    await answer()
    f.document.hidden = true
    f.fire('visibilitychange', {})
    await answer(1)
    expect(titles).toEqual(['DSH 任务已完成'])
    for (const [at, kind] of [
      [1, 'completed'],
      [2, 'error'],
      [3, 'blocked'],
      [2, 'error'],
    ] as const) {
      f.advance(6000)
      await answer(at, kind)
    }
    expect(titles).toEqual(['DSH 任务已完成', 'DSH 任务执行失败', 'DSH 任务被阻断'])
  } finally {
    vi.unstubAllGlobals()
  }
})

it('keeps one heartbeat in flight, ignores superseded responses and seeds historical state silently', async () => {
  const notify = vi.fn()
  vi.stubGlobal('Notification', Object.assign(notify, { permission: 'granted' }))
  try {
    const f = bootPage(undefined, {}, { store: storage(new Map([['dsh-rc-local-notify', '1']])) })
    const beats = () => f.requests.filter((r) => r.body?.includes('pushHeartbeat'))
    f.advance(12_000)
    expect(beats()).toHaveLength(1)
    f.document.hidden = true
    f.fire('visibilitychange', {})
    expect(beats()).toHaveLength(2)
    expect(beats()[0]?.signal?.aborted).toBe(true)
    for (const lastTurnEndedAt of [1, 2]) {
      f.heartbeatAnswer({ approvals: 0, questions: 0, lastTurnEndedAt })
      await new Promise((resolve) => setImmediate(resolve))
    }
    expect(notify).not.toHaveBeenCalled()
    f.advance(6000)
    expect(beats()).toHaveLength(3)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('sends foreground pushHeartbeat through the active direct link instead of the failing entry', async () => {
  const link = {
    ready: true,
    line: 'direct',
    start: vi.fn(async () => {}),
    fetch: vi.fn<typeof fetch>(async () => Response.json({ pendingAttention: { approvals: 0, questions: 0 } })),
    invalidateUpstream: vi.fn(),
    probe: vi.fn(async () => {}),
    preferDirectForWrite: vi.fn(async () => true),
  }
  const f = bootPage(
    undefined,
    {},
    {
      store: storage(new Map([['dsh-rc-push-enabled', '1']])),
      context: { direct: { signal: '/rc/direct/signal', preference: 'lan' } },
      link,
    },
  )
  await new Promise((resolve) => setImmediate(resolve))
  const beats = () => link.fetch.mock.calls.filter(([, init]) => String(init?.body).includes('pushHeartbeat'))
  expect(beats()).toHaveLength(1)
  const init = link.fetch.mock.calls[0]![1] as RequestInit
  expect(link.fetch.mock.calls[0]![0]).toBe('/api/dsh-remote-connect/manage')
  expect(JSON.parse(String(init.body))).toEqual({ action: 'pushHeartbeat', visible: true })
  expect(init.signal).toBeInstanceOf(AbortSignal)
  expect(init.signal?.aborted).toBe(false)
  expect(init.keepalive).toBeUndefined()
  // The original entry never received the heartbeat (it is unreachable), yet the direct line delivered it.
  expect(f.requests.filter((row) => row.body?.includes('pushHeartbeat'))).toHaveLength(0)

  f.advance(30_000)
  await new Promise((resolve) => setImmediate(resolve))
  expect(beats()).toHaveLength(2)
  expect(f.requests.filter((row) => row.body?.includes('pushHeartbeat'))).toHaveLength(0)
})

it('rolls back the saved wake lock and publishes failure when the screen request rejects', async () => {
  const flags = new Map([['dsh-rc-wakelock', '1']])
  const request = vi.fn(async () => {
    throw new Error('blocked by battery saver')
  })
  const events: Event[] = []
  const f = bootPage(
    undefined,
    {},
    {
      store: storage(flags),
      navigator: { wakeLock: { request } },
      onWindowEvent: (event) => events.push(event),
    },
  )
  await new Promise((resolve) => setImmediate(resolve))
  expect(request).toHaveBeenCalledWith('screen')
  expect(flags.get('dsh-rc-wakelock')).toBe('0')
  const failed = events.find((event) => event.type === 'dsh-rc-wakelock-state') as CustomEvent | undefined
  expect(failed?.detail).toEqual({ active: false, error: 'failed' })
  expect((f.window as Record<string, unknown>).__DSH_RC_WAKELOCK_STATE__).toEqual({
    active: false,
    error: 'failed',
  })

  const unsupportedFlags = new Map([['dsh-rc-wakelock', '1']])
  const unsupportedEvents: Event[] = []
  const g = bootPage(
    undefined,
    {},
    {
      store: storage(unsupportedFlags),
      onWindowEvent: (event) => unsupportedEvents.push(event),
    },
  )
  await new Promise((resolve) => setImmediate(resolve))
  expect(unsupportedFlags.get('dsh-rc-wakelock')).toBe('0')
  expect(
    (unsupportedEvents.find((event) => event.type === 'dsh-rc-wakelock-state') as CustomEvent | undefined)?.detail,
  ).toEqual({ active: false, error: 'unsupported' })
  expect((g.window as Record<string, unknown>).__DSH_RC_WAKELOCK_STATE__).toEqual({
    active: false,
    error: 'unsupported',
  })
})

const nativeBridge = (overrides: Record<string, unknown> = {}) => ({
  getBridgeVersion: () => 1,
  getPlatform: () => 'android',
  getAppVersion: () => '1.2.2',
  setKeepScreenOn: () => true,
  ...overrides,
})

it('reports the native bridge device name in boot diagnostics for startup name healing', () => {
  const f = bootPage(
    undefined,
    {},
    {
      native: nativeBridge({
        getDeviceName: () => 'yuansheng',
        reportBootState: () => {},
      }),
    },
  )
  expect(screenOf(f)).toBeUndefined()
  expect(f.report().deviceName).toBe('yuansheng')
})

it('drives the native startup screen without creating any web boot DOM', async () => {
  const reports: Array<Record<string, unknown>> = []
  const reportBootState = vi.fn((payload: string) => {
    reports.push(JSON.parse(payload))
  })
  const { facade } = hostFacade()
  const graph = bootGraph('r1', ['one', 'two'])
  const f = bootPage(
    undefined,
    {},
    { boot: graph, loader: facade, store: storage(new Map()), native: nativeBridge({ reportBootState }) },
  )
  expect(screenOf(f)).toBeUndefined()
  expect(f.document.head.children.some((node) => node.id === 'dsh-rc-boot-style')).toBe(false)
  expect(f.elements.some((node) => node.id === 'dsh-rc-boot-screen' || node.id === 'dsh-rc-boot-live')).toBe(false)
  expect(reports[0]).toEqual({ stage: 'downloading', progress: null, label: '正在下载界面…' })
  f.mountBoot()
  facade.create({ boot: graph })
  const loading = f.window.__DSH_TRANSPORT__.loadBundle('/plugins/??one/client.js&rev=r1')
  f.advance(80)
  expect(reports.at(-1)).toEqual({ stage: 'updating', progress: 0, label: '正在初始化插件…' })
  facade.load({ id: 'one/client' })
  f.advance(80)
  expect(reports.at(-1)).toEqual({ stage: 'updating', progress: 0.5, label: '正在初始化插件…', done: 1, total: 2 })
  createElementScript(f).fire('load')
  await loading
  facade.load({ id: 'two/client' })
  f.advance(80)
  expect(reports.at(-1)).toEqual({ stage: 'opening', progress: 1, label: '正在接管工作区…' })
  f.root.replaceChildren(f.createElement('main'))
  f.mutate()
  expect(reports.at(-1)).toEqual({ stage: 'ready', progress: 1, label: '已就绪' })
  expect(screenOf(f)).toBeUndefined()
})

it('reports native cold-start timing milestones for graph, React, and ready', async () => {
  const timings: Array<Record<string, unknown>> = []
  const { facade } = hostFacade()
  const graph = bootGraph('r1', ['one'])
  const f = bootPage(
    undefined,
    {},
    {
      boot: graph,
      loader: facade,
      store: storage(new Map()),
      native: nativeBridge({
        getNetworkType: () => 'wifi',
        reportBootState: () => {},
        reportLaunchTiming: (payload: string) => {
          timings.push(JSON.parse(payload))
          return true
        },
      }),
    },
  )
  expect(timings.some((item) => item.event === 'boot_start')).toBe(true)
  f.mountBoot()
  facade.create({ boot: graph })
  const loading = f.window.__DSH_TRANSPORT__.loadBundle('/plugins/??one/client.js&rev=r1')
  createElementScript(f).fire('load')
  await loading
  f.root.replaceChildren(f.createElement('main'))
  f.mutate()
  const host = connectionFor(f)
  const mux = host.openMux()
  host.ready()
  host.lost()
  mux.fire('close')
  host.openMux()
  host.ready()
  const names = timings.map((item) => item.event)
  expect(names.filter((name) => String(name).startsWith('ws_'))).toEqual(['ws_connected', 'ws_reconnected'])
  expect(names).toContain('graph_ready')
  expect(names).toContain('react_first_frame')
  expect(names).toContain('ready')
  expect(timings.every((item) => typeof item.pageMs === 'number')).toBe(true)
})

it('buffers native boot state until the bridge is ready and flushes it on ready/focus', () => {
  const reports: Array<Record<string, unknown>> = []
  const reportBootState = vi.fn((payload: string) => {
    reports.push(JSON.parse(payload))
  })
  const f = bootPage(undefined, {}, { navigator: { userAgent: 'Mozilla/5.0 DshCarry/1.3' } })
  expect(screenOf(f)).toBeUndefined()
  expect(f.document.head.children.some((node) => node.id === 'dsh-rc-boot-style')).toBe(false)
  expect(reportBootState).not.toHaveBeenCalled()
  f.window.dshCarryNative = nativeBridge({ reportBootState })
  f.fire('dsh-rc-native-ready', new Event('dsh-rc-native-ready'))
  expect(reports).toEqual([{ stage: 'downloading', progress: null, label: '正在下载界面…' }])

  const focused: Array<Record<string, unknown>> = []
  const g = bootPage(undefined, {}, { navigator: { userAgent: 'Mozilla/5.0 DshCarry/1.3' } })
  g.window.dshCarryNative = nativeBridge({
    reportBootState: (payload: string) => {
      focused.push(JSON.parse(payload))
    },
  })
  g.fire('focus', new Event('focus'))
  expect(focused).toEqual([{ stage: 'downloading', progress: null, label: '正在下载界面…' }])
})

it('reports plugin initialization for a cached revisit and localized failed state', () => {
  const reports: Array<Record<string, unknown>> = []
  const reportBootState = vi.fn((payload: string) => {
    reports.push(JSON.parse(payload))
  })
  const graph = bootGraph('r1', ['one'])
  const cached = bootPage(
    undefined,
    {},
    {
      boot: graph,
      store: storage(new Map([['dsh-rc-boot-graph', 'r1']])),
      native: nativeBridge({ reportBootState }),
    },
  )
  expect(reports.at(-1)).toEqual({ stage: 'updating', progress: 0, label: '正在初始化插件…' })
  expect(screenOf(cached)).toBeUndefined()

  const failed: Array<Record<string, unknown>> = []
  const f = bootPage(
    undefined,
    {},
    {
      navigator: { language: 'en-US' },
      native: nativeBridge({
        reportBootState: (payload: string) => {
          failed.push(JSON.parse(payload))
        },
      }),
    },
  )
  expect(failed.at(-1)).toEqual({ stage: 'downloading', progress: null, label: 'Downloading interface…' })
  const { spinner, card } = f.mountBoot()
  spinner.remove()
  card.textContent = 'Failed to load plugins: missing module'
  f.mutate()
  expect(failed.at(-1)).toEqual({ stage: 'failed', progress: null, label: 'Plugin load failed · missing module' })
  expect(screenOf(f)).toBeUndefined()
  expect(f.root.querySelector('[data-dsh-rc-boot-status]')).toBeNull()
})

it('preserves the HTTP wake preference until a late Android bridge arrives', () => {
  const flags = new Map([['dsh-rc-wakelock', '1']])
  const f = bootPage(undefined, {}, { store: storage(flags), navigator: { userAgent: 'Android DshCarry/1.3' } })
  expect(flags.get('dsh-rc-wakelock')).toBe('1')
  const setKeepScreenOn = vi.fn(() => true)
  f.window.dshCarryNative = nativeBridge({ setKeepScreenOn })
  f.fire('dsh-rc-native-ready', new Event('dsh-rc-native-ready'))
  expect(setKeepScreenOn).toHaveBeenCalledWith(true)
  expect(f.window.__DSH_RC_WAKELOCK_STATE__).toEqual({ active: true })
})

it('delegates keep-screen-on to the native bridge and skips browser wake lock', () => {
  const flags = new Map([['dsh-rc-wakelock', '1']])
  const events: Event[] = []
  const request = vi.fn()
  const setKeepScreenOn = vi.fn((enabled: boolean) => enabled)
  const f = bootPage(
    undefined,
    {},
    {
      store: storage(flags),
      navigator: { wakeLock: { request } },
      native: nativeBridge({ setKeepScreenOn }),
      onWindowEvent: (event) => events.push(event),
    },
  )
  const wakeEvents = () =>
    events.filter((event) => event.type === 'dsh-rc-wakelock-state') as CustomEvent<{ active: boolean }>[]
  expect(setKeepScreenOn).toHaveBeenLastCalledWith(true)
  expect(request).not.toHaveBeenCalled()
  expect(f.window.__DSH_RC_WAKELOCK_STATE__).toEqual({ active: true })
  expect(wakeEvents().at(-1)?.detail).toEqual({ active: true })
  expect(flags.get('dsh-rc-wakelock')).toBe('1')

  events.length = 0
  f.document.hidden = true
  f.fire('visibilitychange', new Event('visibilitychange'))
  expect(setKeepScreenOn).toHaveBeenLastCalledWith(false)
  expect(request).not.toHaveBeenCalled()
  expect(f.window.__DSH_RC_WAKELOCK_STATE__).toEqual({ active: false })
  expect(wakeEvents().at(-1)?.detail).toEqual({ active: false })

  events.length = 0
  f.document.hidden = false
  f.fire('visibilitychange', new Event('visibilitychange'))
  expect(setKeepScreenOn).toHaveBeenLastCalledWith(true)
  expect(request).not.toHaveBeenCalled()
  expect(f.window.__DSH_RC_WAKELOCK_STATE__).toEqual({ active: true })
  expect(wakeEvents().at(-1)?.detail).toEqual({ active: true })
})

it.each(['declines', 'throws'] as const)(
  'falls back to browser wake lock when the native bridge %s keep-screen-on',
  async (mode) => {
    const flags = new Map([['dsh-rc-wakelock', '1']])
    const sentinel = {
      released: false,
      release: vi.fn(async () => {
        sentinel.released = true
      }),
      addEventListener: vi.fn(),
    }
    const request = vi.fn(async () => sentinel)
    const setKeepScreenOn = vi.fn(() => {
      if (mode === 'throws') throw new Error('native bridge failed')
      return false
    })
    const f = bootPage(
      undefined,
      {},
      {
        store: storage(flags),
        navigator: { wakeLock: { request } },
        native: nativeBridge({ getPlatform: () => 'ios', setKeepScreenOn }),
      },
    )
    await new Promise((resolve) => setImmediate(resolve))
    expect(setKeepScreenOn).toHaveBeenCalledWith(true)
    expect(request).toHaveBeenCalledWith('screen')
    expect(f.window.__DSH_RC_WAKELOCK_STATE__).toEqual({ active: true })
    expect(flags.get('dsh-rc-wakelock')).toBe('1')

    f.document.hidden = true
    f.fire('visibilitychange', new Event('visibilitychange'))
    expect(setKeepScreenOn).toHaveBeenLastCalledWith(false)
    expect(sentinel.release).toHaveBeenCalledTimes(1)
    expect(f.window.__DSH_RC_WAKELOCK_STATE__).toEqual({ active: false })
  },
)

const previewUrl = 'https://rc.example/rc/workspace-file?p=%2Fworkspace%2Fpreview.html'

it.each([true, false])('reviews extra files in the chat only after returning, allow=%s', async (allow) => {
  const openPreview = vi.fn(() => true)
  const f = bootPage(undefined, {}, { native: nativeBridge({ openPreview }) })
  const token = 'a'.repeat(43)
  const files = ['extra.txt', 'table.csv']
  clickHtmlFile(f)
  expect(f.document.getElementById('dsh-rc-preview-access')).toBeNull()
  f.fire('focus', new Event('focus'))
  expect(f.requests.at(-1)?.url).toBe('/rc/preview-access?p=%2Fworkspace%2Fpreview.html')
  f.answerWith(200, JSON.stringify({ token, entry: 'preview.html', files }))
  await settle()
  const dialog = f.document.getElementById('dsh-rc-preview-access')!
  expect(dialog.attributes.open).toBe('')
  expect(dialog.children.find((node) => node.tagName === 'UL')?.children.map((node) => node.textContent)).toEqual(files)
  const buttons = dialog.children.filter((node) => node.tagName === 'BUTTON')
  buttons[allow ? 1 : 0]!.onclick!()
  expect(JSON.parse(f.requests.at(-1)!.body!)).toEqual({ allow, files, token })
  f.pong()
  await settle()
  expect(openPreview).toHaveBeenCalledTimes(allow ? 2 : 1)
  expect(f.document.getElementById('dsh-rc-preview-access')).toBeNull()
})

it('hands non-direct HTML previews to the native bridge with the full URL', async () => {
  const openPreview = vi.fn(() => true)
  const f = bootPage(undefined, {}, { native: nativeBridge({ openPreview }) })
  f.window.open = vi.fn(() => null)
  clickHtmlFile(f)
  await settle()
  expect(openPreview).toHaveBeenCalledExactlyOnceWith(previewUrl)
  expect(f.window.open).not.toHaveBeenCalled()
  expect(f.document.getElementById('dsh-rc-notice')).toBeNull()
})

it.each(['returns false', 'throws'] as const)(
  'keeps the browser preview window when native openPreview %s',
  async (mode) => {
    const openPreview = vi.fn(() => {
      if (mode === 'throws') throw new Error('no native viewer')
      return false
    })
    const f = bootPage(undefined, {}, { native: nativeBridge({ openPreview }) })
    const body = f.createElement('body')
    const preview = { document: { body, createElement: f.createElement }, location: { replace: vi.fn() } }
    f.window.open = vi.fn(() => preview)
    clickHtmlFile(f)
    await settle()
    expect(openPreview).toHaveBeenCalledExactlyOnceWith(previewUrl)
    expect(f.window.open).toHaveBeenCalledExactlyOnceWith('about:blank', '_blank')
    expect(preview.location.replace).toHaveBeenCalledExactlyOnceWith(previewUrl)
  },
)

it('keeps direct HTML previews on the direct link even when a native bridge exists', async () => {
  const openPreview = vi.fn(() => true)
  const response = Promise.withResolvers<Response>()
  const link = { line: 'direct', fetch: vi.fn(() => response.promise) }
  const f = bootPage(
    undefined,
    {},
    {
      context: { direct: { signal: '/rc/direct/signal', preference: 'public' } },
      link,
      native: nativeBridge({ openPreview }),
    },
  )
  Object.assign(f.browser, { serviceWorker: { controller: {} } })
  const body = f.createElement('body')
  const preview = { document: { body, createElement: f.createElement }, location: { replace: vi.fn() } }
  f.window.open = vi.fn(() => preview)
  clickHtmlFile(f)
  expect(openPreview).not.toHaveBeenCalled()
  expect(f.window.open).toHaveBeenCalledExactlyOnceWith('about:blank', '_blank')
  expect(link.fetch).toHaveBeenCalledExactlyOnceWith('/rc/workspace-file?p=%2Fworkspace%2Fpreview.html&preview=1')
  response.resolve(new Response(null, { status: 404 }))
  await settle()
  expect(body.children[0]?.textContent).toContain('文件不存在')
})

it('installs the remote directory picker bridge and locks host backend advertisement to native', () => {
  const f = bootPage(undefined, {})
  expect(typeof f.window.__DSH_DIRECTORY_PICKER__?.pick).toBe('function')
  expect(f.window.__DSH_DIRECTORY_PICKER_BACKEND__).toEqual({ kind: 'native' })
  // Host index injection attempting to switch the remote page to browse keeps Carry's picker active.
  f.window.__DSH_DIRECTORY_PICKER_BACKEND__ = { kind: 'browse' }
  expect(f.window.__DSH_DIRECTORY_PICKER_BACKEND__).toEqual({ kind: 'native' })
})

it('shares one fresh LAN sample with Android and discards old-network replies', async () => {
  const reportEntryLatency = vi.fn()
  const f = bootPage(undefined, {}, { context: { entry: 'lan' }, native: nativeBridge({ reportEntryLatency }) })
  const api = f.window.__DSH_RC_CONNECTION__
  api.ensureEntryLatency()
  api.ensureEntryLatency()
  const joined = api.measureRoute('entry')
  expect(f.requests.map((req) => req.url)).toEqual(['/rc/ping'])
  f.advance(35)
  f.pong()
  expect(await joined).toBe(35)
  expect(api.getSnapshot().upstreamLatencyMs).toBe(35)
  expect(reportEntryLatency).toHaveBeenCalledExactlyOnceWith(35, 0)
  api.ensureEntryLatency()
  expect(f.requests).toHaveLength(1)
  f.clock.now += 10_001
  api.ensureEntryLatency()
  expect(f.requests).toHaveLength(2)
  f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
  expect(f.requests.at(-1)?.signal?.aborted).toBe(true)
  expect(api.getSnapshot().upstreamLatencyMs).toBeUndefined()
  f.pong()
  await settle()
  expect(reportEntryLatency).toHaveBeenCalledOnce()
  api.ensureEntryLatency()
  expect(f.requests).toHaveLength(3)
  f.pong()
  await settle()
  expect(reportEntryLatency).toHaveBeenCalledTimes(2)
  // A failed explicit measurement within the 10s cache window still clears stale latency.
  const failed = api.measureRoute('entry')
  expect(f.requests).toHaveLength(4)
  f.rejectRequest()
  expect(await failed).toBeUndefined()
  expect(api.getSnapshot().upstreamLatencyMs).toBeUndefined()
  // A manual reprobe on a non-direct entry aborts an in-flight stuck ping and starts fresh.
  const first = api.reprobe()
  const stuck = f.requests.at(-1)!
  const second = api.reprobe()
  expect(stuck.signal?.aborted).toBe(true)
  expect(f.requests).toHaveLength(6)
  f.rejectRequest()
  f.advance(22)
  f.pong()
  expect(await second).toBe(22)
  await first
})

it('confirms a wake-spike /rc/ping once on the warm link and falls back if the follow-up fails', async () => {
  const reportEntryLatency = vi.fn()
  const f = bootPage(undefined, {}, { context: { entry: 'lan' }, native: nativeBridge({ reportEntryLatency }) })
  const api = f.window.__DSH_RC_CONNECTION__

  const spiked = api.measureRoute('entry')
  expect(f.requests.map((req) => req.url)).toEqual(['/rc/ping'])
  f.advance(175)
  f.pong()
  await settle()
  // Wake-spike in 50..1000ms triggers one immediate follow-up on the warm link.
  expect(f.requests.map((req) => req.url)).toEqual(['/rc/ping', '/rc/ping'])
  f.advance(24)
  f.pong()
  expect(await spiked).toBe(24)
  expect(api.getSnapshot().upstreamLatencyMs).toBe(24)
  expect(reportEntryLatency).toHaveBeenLastCalledWith(24, 0)

  // If the optional warm follow-up fails without an abort, keep the valid first sample.
  const fallback = api.measureRoute('entry')
  f.advance(140)
  f.pong()
  await settle()
  expect(f.requests).toHaveLength(4)
  f.rejectRequest()
  expect(await fallback).toBe(140)
  expect(api.getSnapshot().upstreamLatencyMs).toBe(140)
})

it('shares an in-flight HTTP line check with the Android panel across network changes', async () => {
  const reportEntryLatency = vi.fn()
  const f = bootPage(
    undefined,
    {},
    {
      context: { entry: 'public', direct: { signal: '/rc/direct/signal', preference: 'lan' } },
      native: nativeBridge({ reportEntryLatency, getNetworkType: () => 'wifi' }),
    },
  )
  const api = f.window.__DSH_RC_CONNECTION__
  const check = () => {
    f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
    api.ensureEntryLatency()
  }
  check()
  check()
  expect(f.requests.map((req) => req.url)).toEqual(['/rc/direct/signal', '/rc/direct/signal'])
  f.pong()
  await settle()
  expect(reportEntryLatency).not.toHaveBeenCalled()
  f.pong()
  await settle()
  expect(reportEntryLatency).toHaveBeenCalledExactlyOnceWith(api.getSnapshot().upstreamLatencyMs, 0)
  api.ensureEntryLatency()
  expect(f.requests).toHaveLength(2)
})

it('measures the public entry and WebRTC independently without fallback or moving the session', async () => {
  const link = { ready: true, line: 'direct', fetch: vi.fn(async () => new Response(null, { status: 204 })) }
  const f = bootPage(
    undefined,
    {},
    {
      context: { entry: 'public', direct: { signal: '/rc/direct/signal', preference: 'lan' } },
      link,
    },
  )
  const { measureRoute } = f.window.__DSH_RC_CONNECTION__
  const entry = measureRoute('entry')
  const direct = measureRoute('direct')
  expect(f.requests.map((req) => req.url)).toEqual(['/rc/ping'])
  expect(link.fetch).toHaveBeenCalledOnce()
  expect(await direct).toBeGreaterThan(0)
  f.advance(1085)
  f.pong()
  expect(await entry).toBe(1085)
  link.fetch.mockRejectedValueOnce(new Error('closed'))
  expect(await measureRoute('direct')).toBeUndefined()
  expect(f.requests).toHaveLength(1)
  expect(f.reloads()).toBe(0)
})

it('reconnects only a confirmed lost mux, ignoring idle chats, old gateways and stale probes', async () => {
  const f = bootPage(undefined, {}, { context: { entry: 'lan' } })
  const host = connectionFor(f)
  const mux = host.openMux()
  host.ready()
  expect(host.runtime.getSnapshot().phase).toBe('connected')

  const change = () => {
    f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
    f.advance(50)
    expect(f.requests.at(-1)?.url).toBe('/rc/ping')
  }
  for (const status of [undefined, 'alive'] as const) {
    change()
    f.pong(status)
    await settle()
    f.advance(3000)
  }
  change()
  mux.fire('message')
  f.pong('lost')
  await settle()
  change()
  host.openMux()
  host.ready()
  f.pong('lost')
  await settle()
  expect(host.reconnect).not.toHaveBeenCalled()
  change()
  f.pong('lost')
  await settle()
  expect(host.reconnect).toHaveBeenCalledOnce()
  expect(f.reloads()).toBe(0)
})

it('keeps public reprobe alive past 2.5s up to 10s and replaces a stuck public mux via wakeCarrier', async () => {
  const f = bootPage(undefined, {}, { context: { entry: 'public' } })
  const host = connectionFor(f)
  const stuck = host.openMux()
  host.ready()
  host.lost()
  expect(host.runtime.getSnapshot().phase).toBe('reconnecting')

  // Trigger public reprobe and verify /rc/ping is NOT aborted at 2.5s (aligned to 10s timeout).
  const probing = f.window.__DSH_RC_CONNECTION__.reprobe()
  f.advance(2500)
  const pingReq = f.requests.find((r) => r.url === '/rc/ping')!
  expect(pingReq.signal?.aborted).toBe(false)
  f.advance(500)
  expect(pingReq.signal?.aborted).toBe(false)
  f.pong()
  await probing

  // Public wakeCarrier now replaces the stuck open mux after 2900ms instead of skipping non-LAN entries.
  f.advance(2899)
  expect(host.reconnect).not.toHaveBeenCalled()
  f.advance(1)
  expect(host.reconnect).toHaveBeenCalledOnce()
  void stuck
})

it('refreshes Waiting for LAN banner on Wi-Fi return and skips doomed LAN probeAuthorization on plain cellular', async () => {
  let stateJson = '{"physical":"cellular","vpn":false}'
  const f = bootPage(
    undefined,
    {},
    {
      context: { entry: 'lan' },
      native: nativeBridge({ getNetworkState: () => stateJson }),
    },
  )
  const host = connectionFor(f)
  const mux = host.openMux()
  host.ready()
  host.lost()
  mux.fire('close')
  await settle()

  // On LAN + plain cellular, probeAuthorization must NOT issue a doomed /manage POST.
  expect(f.requests.filter((r) => r.url.endsWith('/manage'))).toHaveLength(0)

  f.advance(2000)
  const label = () => connectionStatus(f)?.children.find((child) => child.tagName === 'BUTTON')?.textContent
  expect(label()).toContain('等待局域网')

  // Returning to Wi-Fi refreshes the banner immediately on dsh-rc-network-changed without waiting for dsh-rc-lan-reachable.
  stateJson = '{"physical":"wifi","vpn":false}'
  f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
  expect(label()).not.toContain('等待局域网')
  expect(label()).toContain('连接中')

  // Cellular + VPN (e.g. WireGuard/Tailscale) is allowed to probe authorization on LAN.
  stateJson = '{"physical":"cellular","vpn":true}'
  const vpnMux = host.openMux()
  vpnMux.fire('close')
  expect(f.requests.filter((r) => r.url.endsWith('/manage'))).toHaveLength(1)
})
it('handles SW shell revocation and silent shell updates without interrupting drafts or a live session', () => {
  let swListener: ((event: any) => void) | undefined
  const f = bootPage(
    undefined,
    {},
    {
      navigator: {
        serviceWorker: {
          addEventListener: (_type: string, listener: (event: any) => void) => {
            swListener = listener
          },
        },
      },
    },
  )
  const emit = (type: string) => swListener?.({ data: { type } })
  expect(swListener).toBeTypeOf('function')
  expect(f.reloads()).toBe(0)
  emit('dsh-shell-revoked')
  expect(f.reloads()).toBe(1)
  emit('dsh-shell-updated')
  expect(f.reloads()).toBe(2)

  const draft = f.createElement('textarea')
  ;(draft as any).value = 'unfinished message'
  f.document.body.append(draft)
  emit('dsh-check-access')
  expect(f.requests.at(-1)?.url).toBe('/api/dsh-remote-connect/manage')
  emit('dsh-shell-updated')
  expect(f.reloads()).toBe(2)
  emit('dsh-shell-revoked')
  expect(f.reloads()).toBe(3)

  draft.remove()
  const host = connectionFor(f)
  host.ready()
  emit('dsh-shell-updated')
  expect(f.reloads()).toBe(3)
  host.lost()
  emit('dsh-shell-updated')
  expect(f.reloads()).toBe(3)
})

it('anchors in-place status over the header nav without truncating short titles, hides nav via data-carry-connecting, and falls back cleanly on blank Hero pages', () => {
  const f = bootPage(
    undefined,
    {},
    {
      context: { entry: 'public' },
      navigator: { userAgent: 'Android DshCarry/1.5' },
    },
  )
  f.window.innerWidth = 390
  const seat = f.createElement('div')
  seat.setAttribute('data-composer-seat', '')
  const header = f.createElement('header')
  header.setAttribute('data-window-drag', '')
  let headerWidth = 390
  ;(header as any).getBoundingClientRect = () => ({
    left: 0,
    right: headerWidth,
    top: 0,
    bottom: 48,
    width: headerWidth,
    height: 48,
  })
  const opener = f.createElement('button')
  opener.setAttribute('data-sidebar-opener', '')
  ;(opener as any).getBoundingClientRect = () => ({ left: 10, right: 42, top: 8, bottom: 40, width: 32, height: 32 })
  const nav = f.createElement('nav')
  // Short title "Hi" is only 16px wide, yet max-width must extend up to the trailing utilities minus 8px.
  ;(nav as any).getBoundingClientRect = () => ({ left: 46, right: 62, top: 14, bottom: 34, width: 16, height: 20 })
  const utilities = f.createElement('div')
  utilities.className = 'wSkVaW_headerUtilities'
  ;(utilities as any).getBoundingClientRect = () => ({
    left: headerWidth - 178,
    right: headerWidth - 46,
    top: 8,
    bottom: 40,
    width: 132,
    height: 32,
  })
  const corner = f.createElement('div')
  corner.setAttribute('data-conversation-header-corner', '')
  ;(corner as any).getBoundingClientRect = () => ({
    left: headerWidth - 42,
    right: headerWidth - 10,
    top: 8,
    bottom: 40,
    width: 32,
    height: 32,
  })
  header.append(nav, utilities, corner)
  f.root.append(opener, header, seat)

  const cssVars = new Map<string, string>()
  const origCreate = f.document.createElement
  f.document.createElement = (tag: string) => {
    const el = origCreate(tag)
    el.style.setProperty = (k: string, v: string) => cssVars.set(k, v)
    el.style.removeProperty = (k: string) => cssVars.delete(k)
    return el
  }

  const host = connectionFor(f)
  host.openMux()
  host.ready()
  host.lost()
  f.advance(1800)

  const bar = connectionStatus(f)!
  expect(bar.parentElement).toBe(f.document.body)
  expect(seat.children).toHaveLength(0)
  expect(bar.attributes['data-dsh-rc-nonblocking']).toBe('')
  expect(f.document.documentElement.hasAttribute('data-carry-connecting')).toBe(true)
  expect(cssVars.get('--carry-nav-left')).toBe('46px')
  expect(cssVars.get('--carry-nav-top')).toBe('9px')
  // utilities.left (212) - 8 - nav.left (46) = 158px
  expect(cssVars.get('--carry-nav-max-width')).toBe('158px')

  // Resize re-measures max-width cleanly; removing nav falls back to opener.right + 10.
  headerWidth = 320
  f.window.innerWidth = 320
  f.fire('resize', new Event('resize'))
  expect(cssVars.get('--carry-nav-max-width')).toBe('88px')

  nav.remove()
  f.fire('resize', new Event('resize'))
  expect(cssVars.get('--carry-nav-left')).toBe('52px')
  expect(cssVars.get('--carry-nav-top')).toBe('9px')
  expect(cssVars.get('--carry-nav-max-width')).toBe('82px')

  // Recovery clears data-carry-connecting immediately and cleans up resize tracking.
  new f.window.WebSocket('wss://rc.example/api/remote.mux')
  f.advance(0)
  f.sockets.at(-1)!.fire('open')
  host.ready()
  expect(connectionStatus(f)).toBeUndefined()
  expect(f.document.documentElement.hasAttribute('data-carry-connecting')).toBe(false)
  cssVars.clear()
  f.fire('resize', new Event('resize'))
  expect(cssVars.size).toBe(0)
})

it('extends reconnect silence once up to 2800ms during a network switch and never extends indefinitely', () => {
  const f = bootPage(undefined, {}, { context: { entry: 'public' } })
  const host = connectionFor(f)
  host.openMux()
  host.ready()
  host.lost()
  f.advance(800)
  f.fire('dsh-rc-entry-changed', new Event('dsh-rc-entry-changed'))
  f.advance(1000)
  // Still silent at the 1800ms mark while the switch settles.
  expect(connectionStatus(f)).toBeUndefined()
  expect(f.document.documentElement.hasAttribute('data-carry-connecting')).toBe(false)
  // Recovering before 2800ms completes completely silently.
  host.openMux()
  host.ready()
  f.advance(2000)
  expect(connectionStatus(f)).toBeUndefined()

  // On a sustained failure, repeated switch events cannot defer the indicator past the 2800ms cap.
  host.lost()
  f.advance(600)
  f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
  f.advance(1500)
  expect(connectionStatus(f)).toBeUndefined()
  f.fire('dsh-rc-network-changed', new Event('dsh-rc-network-changed'))
  f.advance(699)
  expect(connectionStatus(f)).toBeUndefined()
  f.advance(1)
  expect(connectionStatus(f)).toBeDefined()
  expect(f.document.documentElement.hasAttribute('data-carry-connecting')).toBe(true)
})

it('never auto-opens the connection popover, toggles it on tap for LAN-waiting and offline, and dismisses via backdrop, Escape, actions, connected, or revoked', async () => {
  let stateJson = '{"physical":"cellular","vpn":false}'
  const requestPublicEntry = vi.fn(() => true)
  const f = bootPage(
    undefined,
    {},
    {
      context: { entry: 'lan' },
      native: nativeBridge({ getNetworkState: () => stateJson, requestPublicEntry }),
    },
  )
  const host = connectionFor(f)
  host.openMux()
  host.ready()
  host.lost()
  f.advance(1800)

  // Waiting for LAN with public alternate available: zero auto-popup, shows concise label + caret.
  const statusBtn = connectionStatus(f)!.children.find((child) => child.tagName === 'BUTTON')!
  expect(statusBtn.textContent).toBe('等待局域网')
  expect(statusBtn.attributes['data-state']).toBe('waiting')
  expect(statusBtn.attributes['aria-haspopup']).toBe('dialog')
  expect(statusBtn.attributes['aria-expanded']).toBe('false')
  expect(connectionPopover(f)).toBeUndefined()

  // Tap opens unified anchored popover with Switch to public + Retry LAN.
  statusBtn.onclick!()
  const pop1 = connectionPopover(f)!
  expect(pop1).toBeDefined()
  expect(pop1.attributes.role).toBe('dialog')
  expect(statusBtn.attributes['aria-expanded']).toBe('true')
  expect(pop1.textContent).toContain('局域网暂不可达')
  expect(pop1.textContent).toContain('改用公网继续')
  expect(pop1.textContent).toContain('重试局域网')

  // Escape dismisses popover cleanly.
  f.fire('keydown', { key: 'Escape', preventDefault: vi.fn() })
  expect(connectionPopover(f)).toBeUndefined()
  expect(statusBtn.attributes['aria-expanded']).toBe('false')

  // Backdrop click dismisses popover cleanly.
  statusBtn.onclick!()
  expect(connectionPopover(f)).toBeDefined()
  f.document.getElementById('dsh-rc-connection-popover-backdrop')!.onclick!()
  expect(connectionPopover(f)).toBeUndefined()

  // Primary action calls bridge.requestPublicEntry and closes popover.
  statusBtn.onclick!()
  const switchBtn = connectionPopover(f)!
    .querySelectorAll('button')
    .find((b) => b.textContent === '改用公网继续')!
  switchBtn.onclick!()
  expect(requestPublicEntry).toHaveBeenCalledOnce()
  expect(connectionPopover(f)).toBeUndefined()

  // Secondary action calls runtime.retry() and closes popover.
  statusBtn.onclick!()
  const retryLanBtn = connectionPopover(f)!
    .querySelectorAll('button')
    .find((b) => b.textContent === '重试局域网')!
  retryLanBtn.onclick!()
  expect(host.reconnect).toHaveBeenCalledOnce()
  expect(connectionPopover(f)).toBeUndefined()

  // Offline state shows muted Offline status and opens offline popover on tap.
  f.browser.onLine = false
  f.fire('offline', new Event('offline'))
  expect(statusBtn.textContent).toBe('未连接')
  expect(statusBtn.attributes['data-state']).toBe('offline')
  expect(statusBtn.attributes['data-tone']).toBe('muted')
  expect(connectionPopover(f)).toBeUndefined()
  statusBtn.onclick!()
  const offPop = connectionPopover(f)!
  expect(offPop.textContent).toContain('手机未接入网络')
  expect(offPop.textContent).toContain('立即重试')

  // Connecting clears both popover and status silently.
  f.browser.onLine = true
  stateJson = '{"physical":"wifi","vpn":false}'
  host.openMux()
  host.ready()
  expect(connectionPopover(f)).toBeUndefined()
  expect(connectionStatus(f)).toBeUndefined()
})

it('uses concise English labels on offline/retry taps, respects split-pane header bounds, and skips popover when no alternate route exists', () => {
  const f = bootPage(undefined, {}, { context: { entry: 'public' }, language: 'en-US' })
  f.window.innerWidth = 1024
  const header = f.createElement('header')
  header.setAttribute('data-window-drag', '')
  ;(header as any).getBoundingClientRect = () => ({ left: 0, right: 320, top: 0, bottom: 48, width: 320, height: 48 })
  const corner = f.createElement('div')
  corner.setAttribute('data-conversation-header-corner', '')
  ;(corner as any).getBoundingClientRect = () => ({ left: 280, right: 308, top: 11, bottom: 39, width: 28, height: 28 })
  header.append(corner)
  f.root.append(header)

  const cssVars = new Map<string, string>()
  const origCreate = f.document.createElement
  f.document.createElement = (tag: string) => {
    const el = origCreate(tag)
    el.style.setProperty = (k: string, v: string) => cssVars.set(k, v)
    el.style.removeProperty = (k: string) => cssVars.delete(k)
    return el
  }

  const host = connectionFor(f)
  host.openMux()
  host.ready()
  host.lost()
  f.advance(1800)

  const bar = connectionStatus(f)!
  expect(cssVars.get('--carry-nav-left')).toBe('52px')
  expect(cssVars.get('--carry-nav-top')).toBe('9px')
  // corner.left (280) - 8 - left (52) = 220px
  expect(cssVars.get('--carry-nav-max-width')).toBe('220px')

  const retryBtn = bar.children.find((child) => child.tagName === 'BUTTON')!
  expect(retryBtn.textContent).toBe('Connecting…')
  expect(retryBtn.attributes['aria-haspopup']).toBeUndefined()

  f.browser.onLine = false
  retryBtn.onclick!()
  expect(retryBtn.textContent).toBe('Offline')
  expect(retryBtn.attributes['data-state']).toBe('offline')
  expect(retryBtn.attributes['data-tone']).toBe('muted')
  expect(announcement(f)).toBe('Your phone is offline. Reconnect to the network and retry.')
  expect(connectionPopover(f)).toBeUndefined()

  // Tapping again while offline opens the offline popover.
  retryBtn.onclick!()
  expect(connectionPopover(f)?.textContent).toContain('Phone is offline')
  f.fire('keydown', { key: 'Escape', preventDefault: vi.fn() })
  expect(connectionPopover(f)).toBeUndefined()

  // Back online, tapping retries immediately without opening a popover.
  f.browser.onLine = true
  retryBtn.onclick!()
  expect(connectionPopover(f)).toBeUndefined()
  expect(retryBtn.textContent).toBe('Retrying…')
  expect(retryBtn.attributes['data-state']).toBe('retrying')
  expect(announcement(f)).toBe('Reconnect requested…')
})

it('returns keyboard focus to the status button on Escape, disables popover while reloading, and uses real DSH theme tokens', () => {
  const script = bootScript()
  expect(script).toContain('--dsw-alias-bg-module-platform')
  expect(script).not.toContain('--dsw-alias-bg-subtle')
  expect(script).toMatch(/html\[data-ds-theme-source=\\?"?light\\?"?\]/)
  expect(script).toMatch(/html\[data-ds-theme-source=\\?"?dark\\?"?\]/)

  const requestPublicEntry = vi.fn(() => true)
  const f = bootPage(
    undefined,
    {},
    {
      context: { entry: 'lan' },
      native: nativeBridge({ requestPublicEntry }),
    },
  )
  // Unbound host connection: retry triggers reload.
  f.fire('dsh-rc-offline', new Event('dsh-rc-offline'))
  f.advance(1800)

  const statusBtn = connectionStatus(f)!.children.find((child) => child.tagName === 'BUTTON')!
  expect(statusBtn.attributes['aria-haspopup']).toBe('dialog')

  // Focus a button inside the popover and press Escape -> focus returns to statusBtn.
  statusBtn.onclick!()
  const pop = connectionPopover(f)!
  const switchBtn = pop.querySelectorAll('button')[0]!
  switchBtn.focus()
  expect(f.document.activeElement).toBe(switchBtn)
  f.fire('keydown', { key: 'Escape', preventDefault: vi.fn() })
  expect(connectionPopover(f)).toBeUndefined()
  expect(f.document.activeElement).toBe(statusBtn)
  expect(statusBtn.focused).toBe(true)

  // Triggering reload disables popover caret/attributes and ignores further taps.
  statusBtn.onclick!()
  const retryLanBtn = connectionPopover(f)!
    .querySelectorAll('button')
    .find((b) => b.textContent === '重试局域网')!
  retryLanBtn.onclick!()
  expect(f.reloads()).toBe(1)
  expect(statusBtn.attributes['data-state']).toBe('reloading')
  expect(statusBtn.attributes['aria-haspopup']).toBeUndefined()
  expect(statusBtn.attributes['aria-expanded']).toBeUndefined()
  expect(statusBtn.querySelector('.carry-caret')).toBeNull()
  statusBtn.onclick!()
  expect(connectionPopover(f)).toBeUndefined()
})

it('wipes offline IndexedDB cache when ?rc_clear_cache=1 loads even with an active SW controller', () => {
  const deleted: string[] = []
  vi.stubGlobal('indexedDB', {
    deleteDatabase: (name: string) => {
      deleted.push(name)
      const req: { onsuccess: (() => void) | null } = { onsuccess: null }
      queueMicrotask(() => req.onsuccess?.())
      return req
    },
  })
  try {
    bootPage(
      undefined,
      {},
      {
        search: '?rc_clear_cache=1',
        navigator: { serviceWorker: { controller: {}, addEventListener: () => {} } },
      },
    )
    expect(deleted).toEqual(['dsh-rc-offline-v1'])
  } finally {
    vi.unstubAllGlobals()
  }
})
