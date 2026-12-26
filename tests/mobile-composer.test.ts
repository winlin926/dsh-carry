import { afterEach, describe, expect, it, vi } from 'vitest'
import { installMobileComposer } from '../src/boot/mobile-composer.js'

class FakeClassList {
  private readonly tokens = new Set<string>()
  setFromString(value: string) {
    this.tokens.clear()
    for (const part of value.trim().split(/\s+/)) {
      if (part) this.tokens.add(part)
    }
  }
  contains(token: string) {
    return this.tokens.has(token)
  }
}

class FakeElement {
  tagName: string
  namespaceURI: string | null = null
  parentElement: FakeElement | null = null
  children: FakeElement[] = []
  attributes = new Map<string, string>()
  classList = new FakeClassList()
  onclick: ((event: unknown) => void) | null = null
  textContent = ''
  type = ''
  hidden = false
  clientWidth = 40
  scrollWidth = 40
  disabled = false
  accept = ''
  multiple = false
  autofocus = false
  id = ''
  querySelectorAllCalls: string[] = []
  querySelectorCalls: string[] = []
  private _className = ''
  private ownerDoc: FakeDocument

  constructor(doc: FakeDocument, tagName: string) {
    this.ownerDoc = doc
    this.tagName = tagName.toUpperCase()
  }

  get className() {
    return this._className
  }

  set className(value: string) {
    this._className = value
    this.attributes.set('class', value)
    this.classList.setFromString(value)
  }

  get childElementCount() {
    return this.children.length
  }

  get isConnected(): boolean {
    let cur: FakeElement | null = this
    while (cur) {
      if (cur === this.ownerDoc.documentElement) return true
      cur = cur.parentElement
    }
    return false
  }

  get nextElementSibling(): FakeElement | null {
    if (!this.parentElement) return null
    const idx = this.parentElement.children.indexOf(this)
    return idx >= 0 ? (this.parentElement.children[idx + 1] ?? null) : null
  }

  setAttribute(name: string, value: string) {
    if (name === 'class') {
      this.className = value
      return
    }
    if (name === 'id') this.id = value
    this.attributes.set(name, String(value))
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }

  hasAttribute(name: string) {
    return this.attributes.has(name)
  }

  removeAttribute(name: string) {
    this.attributes.delete(name)
  }

  toggleAttribute(name: string, force?: boolean) {
    const next = force === undefined ? !this.attributes.has(name) : force
    if (next) this.attributes.set(name, '')
    else this.attributes.delete(name)
    return next
  }

  append(...nodes: Array<FakeElement | string>) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        this.textContent += node
      } else {
        if (node.parentElement) node.parentElement.removeChild(node)
        node.parentElement = this
        this.children.push(node)
      }
    }
  }

  removeChild(node: FakeElement) {
    const idx = this.children.indexOf(node)
    if (idx >= 0) {
      this.children.splice(idx, 1)
      node.parentElement = null
    }
  }

  after(...nodes: Array<FakeElement | string>) {
    if (!this.parentElement) return
    const idx = this.parentElement.children.indexOf(this)
    if (idx < 0) return
    let insertAt = idx + 1
    for (const node of nodes) {
      if (typeof node === 'string') continue
      if (node.parentElement) node.parentElement.removeChild(node)
      node.parentElement = this.parentElement
      this.parentElement.children.splice(insertAt++, 0, node)
    }
  }

  contains(other: FakeElement | null): boolean {
    let cur = other
    while (cur) {
      if (cur === this) return true
      cur = cur.parentElement
    }
    return false
  }

  matches(selector: string): boolean {
    return selector
      .split(',')
      .map((s) => s.trim())
      .some((part) => this.matchesSingle(part))
  }

  private matchesSingle(part: string): boolean {
    if (part.startsWith(':scope > ')) {
      return this.matchesChain(part.slice(':scope > '.length))
    }
    return this.matchesChain(part)
  }

  private matchesChain(chain: string): boolean {
    if (chain === 'main') return this.tagName === 'MAIN'
    if (chain.startsWith('.')) return this.classList.contains(chain.slice(1))
    if (chain === 'button:first-of-type') {
      if (this.tagName !== 'BUTTON' || !this.parentElement) return false
      return this.parentElement.children.find((child) => child.tagName === 'BUTTON') === this
    }
    const attrPattern = /^([a-z0-9-]+)?(\[[^\]]+\])(:first-of-type)?$/i
    if (chain === '[data-clock="start"],[data-clock="end"]') {
      const clock = this.getAttribute('data-clock')
      return clock === 'start' || clock === 'end'
    }
    if (chain === '[data-chat-flow-kind=user],[data-turn-tail]') {
      return this.getAttribute('data-chat-flow-kind') === 'user' || this.hasAttribute('data-turn-tail')
    }
    if (chain === 'button,a,input,textarea,img,pre,[contenteditable]') {
      return (
        ['BUTTON', 'A', 'INPUT', 'TEXTAREA', 'IMG', 'PRE'].includes(this.tagName) ||
        this.hasAttribute('contenteditable')
      )
    }
    const simpleTag = chain.match(/^([a-z]+)$/i)
    if (simpleTag) return this.tagName === simpleTag[1]!.toUpperCase()
    const bracket = chain.match(/^\[([a-z0-9-]+)(?:=(?:"([^"]*)"|([^\]]*)))?\]$/i)
    if (bracket) {
      const attr = bracket[1]!
      const expected = bracket[2] ?? bracket[3]
      if (expected === undefined) return this.hasAttribute(attr)
      return this.getAttribute(attr) === expected
    }
    const tagAttr = chain.match(attrPattern)
    if (tagAttr) {
      const tag = tagAttr[1]
      const attrPart = tagAttr[2]!
      if (tag && this.tagName !== tag.toUpperCase()) return false
      if (!this.matchesChain(attrPart)) return false
      if (tagAttr[3] === ':first-of-type' && this.parentElement) {
        return this.parentElement.children.find((c) => c.tagName === this.tagName) === this
      }
      return true
    }
    return false
  }

  closest(selector: string): FakeElement | null {
    let cur: FakeElement | null = this
    while (cur) {
      if (cur.matches(selector)) return cur
      cur = cur.parentElement
    }
    return null
  }

  querySelector(selector: string): FakeElement | null {
    this.querySelectorCalls.push(selector)
    if (selector === ':scope > button:first-of-type') {
      return this.children.find((c) => c.tagName === 'BUTTON') ?? null
    }
    return this.findDescendants(selector)[0] ?? null
  }

  querySelectorAll(selector: string): FakeElement[] {
    this.querySelectorAllCalls.push(selector)
    return this.findDescendants(selector)
  }

  private findDescendants(selector: string): FakeElement[] {
    const out: FakeElement[] = []
    const walk = (node: FakeElement) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child)
        walk(child)
      }
    }
    walk(this)
    return out
  }

  click() {
    this.onclick?.({ target: this })
  }
}

class FakeDocument {
  documentElement: FakeElement
  head: FakeElement
  body: FakeElement
  activeElement: FakeElement | null = null
  private listeners = new Map<string, Array<(event: unknown) => void>>()

  constructor() {
    this.documentElement = new FakeElement(this, 'html')
    this.head = new FakeElement(this, 'head')
    this.body = new FakeElement(this, 'body')
    this.documentElement.append(this.head, this.body)
  }

  createElement(tag: string) {
    return new FakeElement(this, tag)
  }

  createElementNS(ns: string | null, tag: string) {
    const el = new FakeElement(this, tag)
    el.namespaceURI = ns
    return el
  }

  querySelector(selector: string) {
    return this.documentElement.querySelector(selector)
  }

  querySelectorAll(selector: string) {
    return this.documentElement.querySelectorAll(selector)
  }

  addEventListener(type: string, listener: (event: unknown) => void) {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }

  dispatchEvent(type: string, event: Record<string, unknown>) {
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
}

function setupEnvironment() {
  const doc = new FakeDocument()
  const observers: Array<{ callback: (changes: Array<{ addedNodes: FakeElement[] }>) => void }> = []
  const rafQueue: Array<() => void> = []

  class FakeMutationObserver {
    constructor(callback: (changes: Array<{ addedNodes: FakeElement[] }>) => void) {
      observers.push({ callback })
    }
    observe() {}
    disconnect() {}
  }

  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    Element: globalThis.Element,
    HTMLElement: globalThis.HTMLElement,
    HTMLInputElement: globalThis.HTMLInputElement,
    HTMLDialogElement: globalThis.HTMLDialogElement,
    MutationObserver: globalThis.MutationObserver,
    requestAnimationFrame: globalThis.requestAnimationFrame,
  }

  ;(globalThis as Record<string, unknown>).document = doc
  ;(globalThis as Record<string, unknown>).Element = FakeElement
  ;(globalThis as Record<string, unknown>).HTMLElement = FakeElement
  ;(globalThis as Record<string, unknown>).HTMLInputElement = class extends FakeElement {}
  ;(globalThis as Record<string, unknown>).HTMLDialogElement = class extends FakeElement {}
  ;(globalThis as Record<string, unknown>).MutationObserver = FakeMutationObserver
  ;(globalThis as Record<string, unknown>).requestAnimationFrame = (cb: () => void) => {
    rafQueue.push(cb)
    return rafQueue.length
  }
  ;(globalThis as Record<string, unknown>).window = {
    matchMedia: (q: string) => ({ matches: q === '(pointer:coarse)' }),
    getSelection: () => ({ isCollapsed: true }),
  }
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Android DshCarry/1.3' })

  const emitAdded = (...nodes: FakeElement[]) => {
    for (const obs of observers) obs.callback([{ addedNodes: nodes }])
  }
  const flushRaf = () => {
    const callbacks = rafQueue.splice(0)
    for (const cb of callbacks) cb()
  }

  const restore = () => {
    vi.unstubAllGlobals()
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete (globalThis as Record<string, unknown>)[key]
      else (globalThis as Record<string, unknown>)[key] = value
    }
  }

  return { doc, emitAdded, flushRaf, rafQueue, restore }
}

function makeRow(doc: FakeDocument, clock: 'start' | 'end' = 'end') {
  const row = doc.createElement('div')
  row.setAttribute('data-clock', clock)
  const copy = doc.createElement('button')
  copy.setAttribute('aria-label', '复制')
  const speak = doc.createElement('button')
  speak.setAttribute('aria-label', '朗读')
  const branch = doc.createElement('button')
  branch.setAttribute('aria-label', 'Branch')
  row.clientWidth = 104
  row.append(copy, speak, branch)
  return row
}

describe('mobile-composer performance & attribute sync', () => {
  const cleanups: Array<() => void> = []
  afterEach(() => {
    for (const fn of cleanups.splice(0).reverse()) fn()
  })

  it('uses direct data-carry-actions / data-carry-collapsed CSS selectors without nested :has()', () => {
    const env = setupEnvironment()
    cleanups.push(env.restore)
    installMobileComposer((zh) => zh)
    const style = env.doc.head.children.find((el) => el.tagName === 'STYLE')!
    expect(style.textContent).toContain('[data-chat-flow] [data-clock][data-carry-actions]')
    expect(style.textContent).toContain(
      '[data-chat-flow] [data-clock][data-carry-collapsed]:not(:has([data-action-ongoing]))',
    )
    expect(style.textContent).not.toContain(':has(> .carry-more')
  })

  it('flushes leading-edge via microtask immediately and batches bursts during 1-frame rAF cooldown', async () => {
    const env = setupEnvironment()
    cleanups.push(env.restore)
    const flow = env.doc.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    env.doc.body.append(flow)

    installMobileComposer((zh) => zh)

    // Leading-edge burst: enhanced in microtask without waiting for rAF.
    const row1 = makeRow(env.doc)
    flow.append(row1)
    env.emitAdded(row1)
    expect(row1.querySelector('.carry-more')).toBeNull()
    await Promise.resolve()
    expect(row1.querySelector('.carry-more')).not.toBeNull()
    expect(row1.hasAttribute('data-carry-actions')).toBe(true)
    expect(row1.hasAttribute('data-carry-collapsed')).toBe(true)
    expect(env.rafQueue).toHaveLength(1)

    // Multiple MutationObserver bursts inside the 1-frame cooldown do not enhance immediately or queue extra rAFs.
    const wrapA = env.doc.createElement('div')
    const row2 = makeRow(env.doc)
    wrapA.append(row2)
    const wrapB = env.doc.createElement('div')
    const row3 = makeRow(env.doc)
    wrapB.append(row3)
    flow.append(wrapA, wrapB)
    const spyA = vi.spyOn(wrapA, 'querySelectorAll')
    const spyB = vi.spyOn(wrapB, 'querySelectorAll')
    env.emitAdded(wrapA)
    env.emitAdded(wrapB)
    await Promise.resolve()
    expect(row2.querySelector('.carry-more')).toBeNull()
    expect(row3.querySelector('.carry-more')).toBeNull()
    expect(spyA).not.toHaveBeenCalled()
    expect(spyB).not.toHaveBeenCalled()
    expect(env.rafQueue).toHaveLength(1)

    // Next animation frame flushes the accumulated batch once.
    env.flushRaf()
    expect(spyA).toHaveBeenCalledTimes(1)
    expect(spyB).toHaveBeenCalledTimes(1)
    expect(row2.querySelector('.carry-more')).not.toBeNull()
    expect(row3.querySelector('.carry-more')).not.toBeNull()
  })

  it('scans newly mounted [data-chat-flow] containers even while a prior activeFlow stays connected', async () => {
    const env = setupEnvironment()
    cleanups.push(env.restore)
    const oldFlow = env.doc.createElement('div')
    oldFlow.setAttribute('data-chat-flow', '')
    env.doc.body.append(oldFlow)
    installMobileComposer((zh) => zh)

    // 1. Direct new [data-chat-flow] element.
    const newFlow = env.doc.createElement('div')
    newFlow.setAttribute('data-chat-flow', '')
    const rowA = makeRow(env.doc)
    newFlow.append(rowA)
    env.doc.body.append(newFlow)
    env.emitAdded(newFlow)
    await Promise.resolve()
    expect(rowA.querySelector('.carry-more')).not.toBeNull()
    env.flushRaf()

    // 2. Newly mounted [data-conversation-content] wrapping another [data-chat-flow].
    const content = env.doc.createElement('div')
    content.setAttribute('data-conversation-content', '')
    const thirdFlow = env.doc.createElement('div')
    thirdFlow.setAttribute('data-chat-flow', '')
    const rowB = makeRow(env.doc)
    thirdFlow.append(rowB)
    content.append(thirdFlow)
    env.doc.body.append(content)
    env.emitAdded(content)
    await Promise.resolve()
    expect(rowB.querySelector('.carry-more')).not.toBeNull()
    env.flushRaf()

    // 3. Wrapper <div class="pane"> containing a new [data-chat-flow] inserted inside an existing [data-conversation-content]
    // while prior activeFlow remains connected outside it.
    const pane = env.doc.createElement('div')
    pane.className = 'pane'
    const fourthFlow = env.doc.createElement('div')
    fourthFlow.setAttribute('data-chat-flow', '')
    fourthFlow.id = 'flow2'
    const rowC = makeRow(env.doc, 'end')
    fourthFlow.append(rowC)
    pane.append(fourthFlow)
    expect(oldFlow.isConnected).toBe(true)
    expect(thirdFlow.isConnected).toBe(true)
    expect(pane.contains(thirdFlow)).toBe(false)
    content.append(pane)
    env.emitAdded(pane)
    await Promise.resolve()
    expect(rowC.querySelector('.carry-more')).not.toBeNull()
    expect(rowC.hasAttribute('data-carry-actions')).toBe(true)
    expect(rowC.hasAttribute('data-carry-collapsed')).toBe(true)
  })

  it('leaves browser controls visible when they fit and skips unrecognized rows', () => {
    const env = setupEnvironment()
    cleanups.push(env.restore)
    vi.stubGlobal('navigator', { userAgent: 'Mobile Safari' })
    const flow = env.doc.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    env.doc.body.append(flow)
    const row = makeRow(env.doc)
    row.clientWidth = 350
    const other = makeRow(env.doc)
    other.children[0]!.removeAttribute('aria-label')
    flow.append(row, other)
    installMobileComposer((zh) => zh)
    expect(row.hasAttribute('data-carry-collapsed')).toBe(false)
    expect(row.querySelector('.carry-more')?.hidden).toBe(true)
    expect(other.querySelector('.carry-more')).toBeNull()
  })

  it('wraps user rows inside the transcript width and keeps every plugin action clickable', () => {
    const env = setupEnvironment()
    cleanups.push(env.restore)
    const flow = env.doc.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    env.doc.body.append(flow)
    // Shrink-wrapped user row: its own width is smaller than the sum of its controls.
    const row = makeRow(env.doc, 'start')
    const clicked: string[] = []
    for (const label of ['朗读', '导出']) {
      const plugin = env.doc.createElement('button')
      plugin.setAttribute('aria-label', label)
      plugin.onclick = () => clicked.push(label)
      row.append(plugin)
    }
    const assistant = makeRow(env.doc, 'end')
    flow.append(row, assistant)
    installMobileComposer((zh) => zh)

    expect(row.hasAttribute('data-carry-actions')).toBe(true)
    expect(row.hasAttribute('data-carry-collapsed')).toBe(false)
    expect(row.querySelector('.carry-more')).toBeNull()
    for (const plugin of row.children.slice(-2)) {
      expect(plugin.hidden).toBe(false)
      plugin.click()
    }
    expect(clicked).toEqual(['朗读', '导出'])
    // Default assistant rows keep folding the same way.
    expect(assistant.querySelector('.carry-more')?.hidden).toBe(false)
    expect(assistant.hasAttribute('data-carry-collapsed')).toBe(true)
    const style = env.doc.head.children.find((el) => el.tagName === 'STYLE')!.textContent
    expect(style).toContain(
      '[data-chat-flow] [data-clock="start"][data-carry-actions] { max-width:100%; justify-content:flex-end }',
    )
    expect(style).toContain(
      '[data-chat-flow] [data-clock="start"][data-carry-actions] > :not(.carry-more) { max-width:100% }',
    )
    // Assistant rows keep their original row rule untouched.
    expect(style).toContain(
      '[data-chat-flow] [data-clock][data-carry-actions] { gap:4px; flex-wrap:wrap; height:auto; min-height:40px; opacity:1 }',
    )
  })

  it('syncs data-carry-collapsed on tap and keeps native long press selection', async () => {
    const env = setupEnvironment()
    cleanups.push(env.restore)
    const flow = env.doc.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    const turn = env.doc.createElement('div')
    turn.setAttribute('data-turn-tail', '')
    const textBody = env.doc.createElement('p')
    const row = makeRow(env.doc, 'end')
    turn.append(textBody, row)
    flow.append(turn)
    env.doc.body.append(flow)

    installMobileComposer((zh) => zh)
    const more = row.querySelector('.carry-more')!
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(row.hasAttribute('data-carry-actions')).toBe(true)
    expect(row.hasAttribute('data-carry-collapsed')).toBe(true)

    // Click toggles expanded -> removes data-carry-collapsed.
    more.click()
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(row.hasAttribute('data-carry-collapsed')).toBe(false)

    // Click again collapses -> restores data-carry-collapsed.
    more.click()
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(row.hasAttribute('data-carry-collapsed')).toBe(true)

    // Long press must not intercept browser text selection.
    const preventDefault = vi.fn()
    env.doc.dispatchEvent('contextmenu', { target: textBody, preventDefault })
    expect(preventDefault).not.toHaveBeenCalled()
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(row.hasAttribute('data-carry-collapsed')).toBe(true)
  })

  it('skips mutations outside [data-chat-flow] without calling querySelectorAll', async () => {
    const env = setupEnvironment()
    cleanups.push(env.restore)
    const flow = env.doc.createElement('div')
    flow.setAttribute('data-chat-flow', '')
    env.doc.body.append(flow)

    installMobileComposer((zh) => zh)

    const sidebar = env.doc.createElement('aside')
    const item = env.doc.createElement('div')
    const span = env.doc.createElement('span')
    item.append(span)
    sidebar.append(item)
    env.doc.body.append(sidebar)

    const header = env.doc.createElement('header')
    const title = env.doc.createElement('div')
    header.append(title)
    env.doc.body.append(header)

    const sidebarAll = vi.spyOn(sidebar, 'querySelectorAll')
    const headerAll = vi.spyOn(header, 'querySelectorAll')
    const flowAll = vi.spyOn(flow, 'querySelectorAll')

    env.emitAdded(sidebar, header)
    await Promise.resolve()
    env.flushRaf()

    expect(sidebarAll).not.toHaveBeenCalled()
    expect(headerAll).not.toHaveBeenCalled()
    expect(flowAll).not.toHaveBeenCalled()
  })
})
