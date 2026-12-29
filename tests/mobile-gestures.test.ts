import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissTopWebLayer, installMobileGestures } from '../src/boot/mobile-gestures.js'

class FakeElement extends EventTarget {
  readonly style: Record<string, string> = {}
  readonly attrs = new Map<string, string>()
  children: FakeElement[] = []
  parentElement: FakeElement | null = null
  id = ''
  textContent = ''
  hidden = false
  disabled = false
  scrollWidth = 0
  clientWidth = 0
  scrollLeft = 0
  private width = 280

  constructor(
    readonly tagName: string,
    opts?: { attrs?: Record<string, string>; width?: number },
  ) {
    super()
    if (opts?.width !== undefined) this.width = opts.width
    for (const [k, v] of Object.entries(opts?.attrs ?? {})) this.attrs.set(k, v)
  }

  get nextElementSibling(): FakeElement | null {
    if (!this.parentElement) return null
    const idx = this.parentElement.children.indexOf(this)
    return idx >= 0 ? (this.parentElement.children[idx + 1] ?? null) : null
  }

  append(...nodes: FakeElement[]): void {
    for (const n of nodes) {
      n.parentElement = this
      this.children.push(n)
    }
  }

  remove(): void {
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this)
      this.parentElement = null
    }
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value)
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name)
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name)
  }

  click(): void {
    this.dispatchEvent(new Event('click', { bubbles: true }))
  }

  getBoundingClientRect() {
    return { width: this.width, height: 700, top: 0, left: 0, right: this.width, bottom: 700 }
  }

  matches(selector: string): boolean {
    for (const part of selector.split(',').map((s) => s.trim())) {
      if (part === 'input' || part === 'textarea' || part === 'select') {
        if (this.tagName.toLowerCase() === part) return true
      } else if (part.startsWith('.')) {
        const cls = part.replace(/\[.*\]/, '').slice(1)
        const hasClass = (this.attrs.get('class') ?? '').split(/\s+/).includes(cls)
        const needsOpen = part.includes('[open]')
        if (hasClass && (!needsOpen || this.hasAttribute('open'))) return true
      } else if (part.includes('[')) {
        const notChecks = [...part.matchAll(/:not\(\[([^\]]+)\]\)/g)]
        const base = part.replace(/:not\([^)]*\)/g, '')
        const tag = base.slice(0, base.indexOf('['))
        if (tag && this.tagName.toLowerCase() !== tag.toLowerCase()) continue
        const attrChecks = [...base.matchAll(/\[([^\]=*]+)(\*?=)?(?:['"]?([^'"\]]+)['"]?(?:\s+[iI])?)?\]/g)]
        const okAttrs = attrChecks.every(([, k, op, v]) => {
          const actual = this.getAttribute(k!)
          if (v === undefined) return actual !== null
          if (actual === null) return false
          return op === '*=' ? actual.toLowerCase().includes(v.toLowerCase()) : actual === v
        })
        const okNots = notChecks.every(([, k]) => !this.hasAttribute(k!))
        if (attrChecks.length > 0 && okAttrs && okNots) return true
      }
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

  querySelectorAll(selector: string): FakeElement[] {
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

  querySelector(selector: string): FakeElement | null {
    // Support simple descendant chains like "[data-rightbar-col] [data-sidebar-right-session]:not([hidden])"
    if (selector.includes(' ') && !selector.includes(',')) {
      const parts = selector.trim().split(/\s+/)
      let roots: FakeElement[] = [this]
      for (const p of parts) {
        roots = roots.flatMap((r) => r.querySelectorAll(p))
      }
      return roots[0] ?? null
    }
    return this.querySelectorAll(selector)[0] ?? null
  }
}

class FakeDocument extends EventTarget {
  readonly documentElement = new FakeElement('html')
  readonly head = new FakeElement('head')
  readonly body = new FakeElement('body')
  activeElement: FakeElement | null = null

  constructor() {
    super()
    this.documentElement.append(this.head, this.body)
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(tag)
  }

  getElementById(id: string): FakeElement | null {
    const walk = (n: FakeElement): FakeElement | null => {
      if (n.id === id) return n
      for (const c of n.children) {
        const hit = walk(c)
        if (hit) return hit
      }
      return null
    }
    return walk(this.documentElement)
  }

  querySelector(selector: string): FakeElement | null {
    return this.documentElement.querySelector(selector)
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.documentElement.querySelectorAll(selector)
  }
}

function makeTouchEvent(
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  x: number,
  y: number,
  target: EventTarget,
  timeStamp: number,
): Event {
  const event = new Event(type, { cancelable: true }) as Event & {
    touches: Array<{ clientX: number; clientY: number; identifier: number }>
  }
  event.touches = type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX: x, clientY: y, identifier: 1 }]
  Object.defineProperty(event, 'target', { value: target, configurable: true })
  Object.defineProperty(event, 'timeStamp', { value: timeStamp, configurable: true })
  return event
}

function mountShell(doc: FakeDocument, options?: { leftOpen?: boolean; rightOpen?: boolean }) {
  const frame = new FakeElement('div', {
    attrs: options?.leftOpen
      ? { 'data-sidebar-drawer': 'true' }
      : { 'data-sidebar-drawer': 'true', 'data-sidebar-collapsed': 'true' },
  })
  const mask = new FakeElement('div', { attrs: { 'data-sidebar-mask': 'true' } })
  const sidebarCol = new FakeElement('div', { width: 280 })
  // Match real DSH mobile drawer attributes (role="dialog", data-shortcut-modal="sidebar", aria-modal when open).
  const sidebarRoot = new FakeElement('div', {
    attrs: options?.leftOpen
      ? { role: 'dialog', 'aria-modal': 'true', 'data-shortcut-modal': 'sidebar' }
      : { role: 'dialog', 'data-shortcut-modal': 'sidebar' },
  })
  const leftToggle = new FakeElement('button', { attrs: { 'data-sidebar-toggle': 'true' } })
  sidebarRoot.append(leftToggle)
  sidebarCol.append(sidebarRoot)

  const centerCol = new FakeElement('div')
  const chatBody = new FakeElement('div')
  const leftOpener = new FakeElement('button', { attrs: { 'data-sidebar-opener': 'true' } })
  const rightExpand = new FakeElement('button', { attrs: { 'data-sidebar-right-expand': 'true' } })
  centerCol.append(chatBody, leftOpener, rightExpand)

  const rightbarCol = new FakeElement('div', { attrs: { 'data-rightbar-col': 'true' } })
  const rightSession = new FakeElement('div', { attrs: { 'data-sidebar-right-session': 's1' } })
  const rightPanel = new FakeElement('div', {
    width: 300,
    attrs: options?.rightOpen
      ? { 'data-sidebar-right-panel': 'push', 'data-sidebar-right-open': 'true' }
      : { 'data-sidebar-right-panel': 'push' },
  })
  const rightDock = new FakeElement('div', { attrs: { 'data-dockkit-host': 'dock' } })
  const rightToggle = new FakeElement('button', { attrs: { 'data-sidebar-right-toggle': 'true' } })
  rightDock.append(rightToggle)
  rightPanel.append(rightDock)
  rightSession.append(rightPanel)
  rightbarCol.append(rightSession)

  frame.append(mask, sidebarCol, centerCol, rightbarCol)
  doc.body.append(frame)
  return {
    frame,
    mask,
    sidebarCol,
    sidebarRoot,
    centerCol,
    chatBody,
    leftOpener,
    rightExpand,
    rightSession,
    rightPanel,
    rightDock,
    rightToggle,
  }
}

describe('mobile-gestures', () => {
  const originalGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    Element: globalThis.Element,
    HTMLElement: globalThis.HTMLElement,
    KeyboardEvent: globalThis.KeyboardEvent,
  }
  let fakeDoc: FakeDocument
  let fakeWin: EventTarget & { dshCarryNative?: unknown }
  let teardown: (() => void) | null = null

  beforeEach(() => {
    fakeDoc = new FakeDocument()
    fakeWin = Object.assign(new EventTarget(), {
      innerWidth: 390,
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', overflowX: 'visible' }),
      getSelection: () => ({ isCollapsed: true, toString: () => '' }),
    })
    class FakeKeyboardEvent extends Event {
      readonly key: string | undefined
      constructor(type: string, init?: KeyboardEventInit) {
        super(type, init)
        this.key = init?.key
      }
    }
    Object.assign(globalThis, {
      window: fakeWin,
      document: fakeDoc,
      Element: FakeElement,
      HTMLElement: FakeElement,
      KeyboardEvent: FakeKeyboardEvent,
    })
  })

  afterEach(() => {
    teardown?.()
    teardown = null
    Object.assign(globalThis, originalGlobals)
    vi.restoreAllMocks()
  })

  it('tracks left sidebar 1:1 on right swipe and commits on threshold', () => {
    const { sidebarCol, mask, centerCol, chatBody, leftOpener } = mountShell(fakeDoc)
    const onOpen = vi.fn()
    leftOpener.addEventListener('click', onOpen)

    teardown = installMobileGestures()

    fakeDoc.dispatchEvent(makeTouchEvent('touchstart', 80, 300, chatBody, 100))
    fakeDoc.dispatchEvent(makeTouchEvent('touchmove', 110, 302, chatBody, 120))
    expect(fakeDoc.documentElement.hasAttribute('data-dsh-rc-dragging')).toBe(true)
    expect(sidebarCol.style.visibility).toBe('visible')
    // Keep heavy conversation column frozen to avoid GPU re-blurring on GeckoView.
    expect(centerCol.style.transform).toBeUndefined()

    fakeDoc.dispatchEvent(makeTouchEvent('touchmove', 230, 304, chatBody, 180))
    expect(Number(mask.style.opacity)).toBeGreaterThan(0.35)

    fakeDoc.dispatchEvent(makeTouchEvent('touchend', 230, 304, chatBody, 200))
    expect(fakeDoc.documentElement.hasAttribute('data-dsh-rc-dragging')).toBe(false)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('includes the initial displacement when a quick swipe only has one move', () => {
    const { chatBody, leftOpener } = mountShell(fakeDoc)
    const opened = vi.fn()
    leftOpener.addEventListener('click', opened)
    teardown = installMobileGestures()
    fakeDoc.dispatchEvent(makeTouchEvent('touchstart', 80, 300, chatBody, 100))
    fakeDoc.dispatchEvent(makeTouchEvent('touchmove', 260, 300, chatBody, 150))
    fakeDoc.dispatchEvent(makeTouchEvent('touchend', 260, 300, chatBody, 160))
    expect(opened).toHaveBeenCalledOnce()
  })

  it('leaves outer 20px edge untouched for Android system back gesture', () => {
    const { chatBody, leftOpener } = mountShell(fakeDoc)
    const onOpen = vi.fn()
    leftOpener.addEventListener('click', onOpen)
    teardown = installMobileGestures()

    fakeDoc.dispatchEvent(makeTouchEvent('touchstart', 10, 300, chatBody, 100))
    fakeDoc.dispatchEvent(makeTouchEvent('touchmove', 180, 300, chatBody, 160))
    fakeDoc.dispatchEvent(makeTouchEvent('touchend', 180, 300, chatBody, 180))

    expect(onOpen).not.toHaveBeenCalled()
  })

  it('tracks right sidebar on left swipe and closes it on right swipe', () => {
    const { chatBody, rightExpand, rightPanel, rightDock, rightToggle } = mountShell(fakeDoc)
    const onOpen = vi.fn(() => rightPanel.setAttribute('data-sidebar-right-open', 'true'))
    const onClose = vi.fn(() => rightPanel.removeAttribute('data-sidebar-right-open'))
    rightExpand.addEventListener('click', onOpen)
    rightToggle.addEventListener('click', onClose)
    teardown = installMobileGestures()

    fakeDoc.dispatchEvent(makeTouchEvent('touchstart', 300, 300, chatBody, 100))
    fakeDoc.dispatchEvent(makeTouchEvent('touchmove', 270, 301, chatBody, 120))
    fakeDoc.dispatchEvent(makeTouchEvent('touchmove', 130, 302, chatBody, 170))
    expect(rightDock.style.visibility).toBe('visible')
    fakeDoc.dispatchEvent(makeTouchEvent('touchend', 130, 302, chatBody, 190))
    expect(onOpen).toHaveBeenCalledTimes(1)

    fakeDoc.dispatchEvent(makeTouchEvent('touchstart', 120, 300, rightDock, 300))
    fakeDoc.dispatchEvent(makeTouchEvent('touchmove', 150, 301, rightDock, 320))
    fakeDoc.dispatchEvent(makeTouchEvent('touchmove', 290, 302, rightDock, 370))
    fakeDoc.dispatchEvent(makeTouchEvent('touchend', 290, 302, rightDock, 390))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('dismisses open layers in strict priority order on native back press', () => {
    const { frame, mask, rightPanel, rightToggle } = mountShell(fakeDoc, { leftOpen: true, rightOpen: true })
    const remoteDialog = new FakeElement('dialog', { attrs: { class: 'dsrc-dialog', open: '' } })
    const remoteClose = new FakeElement('button', { attrs: { class: 'dsrc-close' } })
    remoteClose.addEventListener('click', () => remoteDialog.removeAttribute('open'))
    remoteDialog.append(remoteClose)
    fakeDoc.body.append(remoteDialog)

    mask.addEventListener('click', () => frame.setAttribute('data-sidebar-collapsed', 'true'))
    rightToggle.addEventListener('click', () => rightPanel.removeAttribute('data-sidebar-right-open'))

    const replyBack = vi.fn()
    fakeWin.dshCarryNative = {
      getBridgeVersion: () => 1,
      getPlatform: () => 'android',
      getAppVersion: () => '1.3.0',
      setKeepScreenOn: () => true,
      replyBack,
    }
    teardown = installMobileGestures()

    // 1. Remote dialog closes first
    const detail1 = { id: 'back-1', handled: false }
    fakeWin.dispatchEvent(new CustomEvent('dsh-rc-native-back', { detail: detail1 }))
    expect(detail1.handled).toBe(true)
    expect(replyBack).toHaveBeenLastCalledWith('back-1', true)
    expect(remoteDialog.hasAttribute('open')).toBe(false)

    // 2. Left drawer closes second
    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(true)
    expect(frame.hasAttribute('data-sidebar-collapsed')).toBe(true)

    // 3. Right drawer closes third
    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(true)
    expect(rightPanel.hasAttribute('data-sidebar-right-open')).toBe(false)

    // 4. Clean chat view returns false so Android can handle host-list / exit
    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(false)
  })

  it('allows swiping left to close the DSH left drawer even with dialog/aria-modal attrs', () => {
    const { frame, mask, sidebarRoot, rightPanel } = mountShell(fakeDoc, { leftOpen: true, rightOpen: false })
    const onClose = vi.fn(() => {
      frame.setAttribute('data-sidebar-collapsed', 'true')
      sidebarRoot.removeAttribute('aria-modal')
    })
    mask.addEventListener('click', onClose)
    teardown = installMobileGestures()

    fakeDoc.dispatchEvent(makeTouchEvent('touchstart', 240, 320, sidebarRoot, 100))
    fakeDoc.dispatchEvent(makeTouchEvent('touchmove', 200, 322, sidebarRoot, 120))
    expect(fakeDoc.documentElement.hasAttribute('data-dsh-rc-dragging')).toBe(true)
    fakeDoc.dispatchEvent(makeTouchEvent('touchmove', 80, 324, sidebarRoot, 170))
    fakeDoc.dispatchEvent(makeTouchEvent('touchend', 80, 324, sidebarRoot, 190))

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(frame.hasAttribute('data-sidebar-collapsed')).toBe(true)
    expect(rightPanel.hasAttribute('data-sidebar-right-open')).toBe(false)
  })

  it('still blocks drawer close swipe when a menu popup is open inside the drawer', () => {
    const { mask, sidebarRoot } = mountShell(fakeDoc, { leftOpen: true })
    const menu = new FakeElement('div', { attrs: { role: 'menu' } })
    sidebarRoot.append(menu)
    const onClose = vi.fn()
    mask.addEventListener('click', onClose)
    teardown = installMobileGestures()

    fakeDoc.dispatchEvent(makeTouchEvent('touchstart', 240, 320, sidebarRoot, 100))
    fakeDoc.dispatchEvent(makeTouchEvent('touchmove', 80, 320, sidebarRoot, 160))
    fakeDoc.dispatchEvent(makeTouchEvent('touchend', 80, 320, sidebarRoot, 180))

    expect(onClose).not.toHaveBeenCalled()
    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(true)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes the left drawer via mask instead of modal Escape and skips hidden rightbar on global panels', () => {
    const { frame, mask, rightSession, rightPanel, rightToggle } = mountShell(fakeDoc, {
      leftOpen: true,
      rightOpen: true,
    })
    const onLeftClose = vi.fn(() => frame.setAttribute('data-sidebar-collapsed', 'true'))
    const onRightClose = vi.fn(() => rightPanel.removeAttribute('data-sidebar-right-open'))
    mask.addEventListener('click', onLeftClose)
    rightToggle.addEventListener('click', onRightClose)

    // Simulate active global panel: DSH hides every session rightbar container.
    rightSession.setAttribute('hidden', '')
    const globalPanel = new FakeElement('div', { attrs: { 'data-global-panel': 'true' } })
    const panelBackBtn = new FakeElement('button', { attrs: { 'aria-label': '返回' } })
    const onPanelBack = vi.fn(() => globalPanel.removeAttribute('data-global-panel'))
    panelBackBtn.addEventListener('click', onPanelBack)
    globalPanel.append(panelBackBtn)
    fakeDoc.body.append(globalPanel)

    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(true)
    expect(onLeftClose).toHaveBeenCalledTimes(1)

    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(true)
    expect(onPanelBack).toHaveBeenCalledTimes(1)
    expect(onRightClose).not.toHaveBeenCalled()
    expect(rightPanel.hasAttribute('data-sidebar-right-open')).toBe(true)
  })

  it('dismisses a nested confirm dialog before its parent remote control dialog and respects busy cancel', () => {
    mountShell(fakeDoc)
    const remoteDialog = new FakeElement('dialog', { attrs: { class: 'dsrc-dialog', open: '' } })
    const closeRemote = new FakeElement('button', { attrs: { class: 'dsrc-close' } })
    closeRemote.addEventListener('click', () => remoteDialog.removeAttribute('open'))
    const confirmDialog = new FakeElement('dialog', { attrs: { class: 'dsrc-confirm-dialog', open: '' } })
    const actions = new FakeElement('div', { attrs: { class: 'dsrc-confirm-actions' } })
    const cancelBtn = new FakeElement('button', { attrs: { class: 'dsrc-button' } })
    cancelBtn.disabled = true
    const onCancel = vi.fn(() => confirmDialog.removeAttribute('open'))
    cancelBtn.addEventListener('click', onCancel)
    actions.append(cancelBtn)
    confirmDialog.append(actions)
    remoteDialog.append(closeRemote, confirmDialog)
    fakeDoc.body.append(remoteDialog)

    // Busy confirm dialog consumes back without dismissing either dialog.
    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(true)
    expect(onCancel).not.toHaveBeenCalled()
    expect(confirmDialog.hasAttribute('open')).toBe(true)
    expect(remoteDialog.hasAttribute('open')).toBe(true)

    // Idle confirm dialog dismisses on first back, leaving parent remote sheet open.
    cancelBtn.disabled = false
    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(true)
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(confirmDialog.hasAttribute('open')).toBe(false)
    expect(remoteDialog.hasAttribute('open')).toBe(true)

    // Second back closes the parent remote sheet.
    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(true)
    expect(remoteDialog.hasAttribute('open')).toBe(false)
  })

  it('does not click a modal close button when Escape was consumed by an inline sub-editor', () => {
    mountShell(fakeDoc)
    const modal = new FakeElement('div', { attrs: { role: 'dialog', 'aria-modal': 'true' } })
    const closeBtn = new FakeElement('button', { attrs: { 'aria-label': '关闭' } })
    const onClose = vi.fn(() => {
      modal.hidden = true
    })
    closeBtn.addEventListener('click', onClose)
    modal.append(closeBtn)
    fakeDoc.body.append(modal)

    let editing = true
    modal.addEventListener('keydown', (event) => {
      if ((event as KeyboardEvent).key === 'Escape' && editing) {
        event.preventDefault()
        editing = false
      }
    })

    // First back closes inline editor only (preventDefault consumed Escape).
    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(true)
    expect(editing).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
    expect(modal.hidden).toBe(false)

    // Second back closes the modal via its close button.
    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(true)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(modal.hidden).toBe(true)
  })

  it('dismisses an open connection popover on Back before closing drawers and blocks drawer swipe while open', () => {
    const { frame, mask, sidebarRoot } = mountShell(fakeDoc, { leftOpen: true })
    const onLeftClose = vi.fn(() => frame.setAttribute('data-sidebar-collapsed', 'true'))
    mask.addEventListener('click', onLeftClose)

    const backdrop = new FakeElement('div')
    backdrop.id = 'dsh-rc-connection-popover-backdrop'
    const popover = new FakeElement('div', { attrs: { role: 'dialog' } })
    popover.id = 'dsh-rc-connection-popover'
    const closePopover = vi.fn(() => {
      popover.remove()
      backdrop.remove()
    })
    backdrop.addEventListener('click', closePopover)
    popover.addEventListener('keydown', (event) => {
      if ((event as KeyboardEvent).key === 'Escape') {
        event.preventDefault()
        closePopover()
      }
    })
    fakeDoc.body.append(backdrop, popover)

    // Swipe is blocked while the popover dialog is open.
    teardown = installMobileGestures()
    fakeDoc.dispatchEvent(makeTouchEvent('touchstart', 240, 320, sidebarRoot, 100))
    fakeDoc.dispatchEvent(makeTouchEvent('touchmove', 80, 320, sidebarRoot, 160))
    fakeDoc.dispatchEvent(makeTouchEvent('touchend', 80, 320, sidebarRoot, 180))
    expect(onLeftClose).not.toHaveBeenCalled()

    // First Back closes the connection popover, leaving the left drawer intact.
    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(true)
    expect(closePopover).toHaveBeenCalledTimes(1)
    expect(fakeDoc.getElementById('dsh-rc-connection-popover')).toBeNull()
    expect(onLeftClose).not.toHaveBeenCalled()

    // Second Back closes the left drawer.
    expect(dismissTopWebLayer(fakeDoc as unknown as Document)).toBe(true)
    expect(onLeftClose).toHaveBeenCalledTimes(1)
  })
})
