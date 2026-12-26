import { getNativeBridge } from '../shared/native-bridge.js'

const STYLE_ID = 'dsh-rc-drawer-gestures'
const DRAGGING_ATTR = 'data-dsh-rc-dragging'
const EDGE_GUARD_PX = 20
const AXIS_LOCK_PX = 8
const AXIS_RATIO = 1.25
const COMMIT_PROGRESS = 0.35
const COMMIT_VELOCITY = 0.35
const SETTLE_MS = 260
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'

const MOBILE_UX_CSS = `
[data-sidebar-drawer] [data-sidebar-opener],
[data-sidebar-drawer] [data-sidebar-right-expand] {
  position: relative;
  transition: transform 120ms ${EASE}, opacity 120ms ease;
}
[data-sidebar-drawer] [data-sidebar-opener]::before,
[data-sidebar-drawer] [data-sidebar-right-expand]::before {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: max(44px, calc(100% + 16px));
  height: max(44px, calc(100% + 16px));
  transform: translate(-50%, -50%);
}
[data-sidebar-drawer] [data-sidebar-opener]:active,
[data-sidebar-drawer] [data-sidebar-right-expand]:active {
  transform: scale(0.92);
  opacity: 0.78;
}
[data-sidebar-drawer] [data-sidebar-mask] + div {
  contain: layout style paint;
  backface-visibility: hidden;
  will-change: transform;
}
[data-sidebar-drawer]:not([data-sidebar-instant]) [data-sidebar-mask] + div {
  box-shadow: 10px 0 28px -8px rgba(0, 0, 0, 0.14);
  transition: transform ${SETTLE_MS}ms ${EASE} !important;
}
[data-sidebar-drawer][data-sidebar-collapsed]:not([data-sidebar-instant]) [data-sidebar-mask] + div {
  box-shadow: none;
  transition:
    transform ${SETTLE_MS}ms ${EASE},
    visibility 0s linear ${SETTLE_MS}ms !important;
}
[data-sidebar-drawer] [data-sidebar-mask] {
  touch-action: none;
  will-change: opacity;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  transition: opacity ${SETTLE_MS}ms ${EASE} !important;
}
[data-sidebar-drawer] [data-sidebar-right-panel] [data-dockkit-host='dock'],
[data-sidebar-drawer] [data-sidebar-right-panel] [data-dockkit-empty],
[data-sidebar-drawer] [data-sidebar-right-panel] [data-dockkit-divider] {
  contain: layout style paint;
  backface-visibility: hidden;
  will-change: transform;
  transition:
    transform ${SETTLE_MS}ms ${EASE},
    visibility 0s linear ${SETTLE_MS}ms !important;
}
[data-sidebar-drawer] [data-sidebar-right-panel][data-sidebar-right-open] [data-dockkit-host='dock'],
[data-sidebar-drawer] [data-sidebar-right-panel][data-sidebar-right-open] [data-dockkit-empty],
[data-sidebar-drawer] [data-sidebar-right-panel][data-sidebar-right-open] [data-dockkit-divider] {
  box-shadow: -10px 0 28px -8px rgba(0, 0, 0, 0.14);
  transition: transform ${SETTLE_MS}ms ${EASE} !important;
}
html[${DRAGGING_ATTR}] [data-sidebar-drawer] [data-sidebar-mask],
html[${DRAGGING_ATTR}] [data-sidebar-drawer] [data-sidebar-mask] + div,
html[${DRAGGING_ATTR}] [data-sidebar-drawer] [data-sidebar-right-panel] [data-dockkit-host='dock'],
html[${DRAGGING_ATTR}] [data-sidebar-drawer] [data-sidebar-right-panel] [data-dockkit-empty],
html[${DRAGGING_ATTR}] [data-sidebar-drawer] [data-sidebar-right-panel] [data-dockkit-divider] {
  transition: none !important;
}
html[${DRAGGING_ATTR}] [data-sidebar-drawer] [data-sidebar-mask] + div {
  box-shadow: 10px 0 28px -8px rgba(0, 0, 0, 0.14);
}
html[${DRAGGING_ATTR}] [data-sidebar-drawer] [data-sidebar-right-panel] [data-dockkit-host='dock'],
html[${DRAGGING_ATTR}] [data-sidebar-drawer] [data-sidebar-right-panel] [data-dockkit-empty],
html[${DRAGGING_ATTR}] [data-sidebar-drawer] [data-sidebar-right-panel] [data-dockkit-divider] {
  box-shadow: -10px 0 28px -8px rgba(0, 0, 0, 0.14);
}
@media (prefers-reduced-motion: reduce) {
  [data-sidebar-drawer] [data-sidebar-mask],
  [data-sidebar-drawer] [data-sidebar-mask] + div,
  [data-sidebar-drawer] [data-sidebar-right-panel] [data-dockkit-host='dock'],
  [data-sidebar-drawer] [data-sidebar-right-panel] [data-dockkit-empty],
  [data-sidebar-drawer] [data-sidebar-right-panel] [data-dockkit-divider] {
    transition: none !important;
  }
}
`

type GestureMode = 'open-left' | 'close-left' | 'open-right' | 'close-right'

interface ActiveDrag {
  mode: GestureMode
  startX: number
  startY: number
  lastX: number
  lastTime: number
  velocity: number
  width: number
  progress: number
  sidebarCol: HTMLElement | null
  mask: HTMLElement | null
  rightLayers: HTMLElement[]
  rightPanel: HTMLElement | null
}

function isVisibleElement(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false
  const style = window.getComputedStyle(el)
  return style.display !== 'none' && style.visibility !== 'hidden'
}

function getDrawerFrame(doc: Document): HTMLElement | null {
  return doc.querySelector<HTMLElement>('[data-sidebar-drawer]')
}

function getLeftParts(frame: HTMLElement): {
  open: boolean
  mask: HTMLElement | null
  sidebarCol: HTMLElement | null
} {
  const mask = frame.querySelector<HTMLElement>('[data-sidebar-mask]')
  const sidebarCol = mask?.nextElementSibling instanceof HTMLElement ? mask.nextElementSibling : null
  return {
    open: !frame.hasAttribute('data-sidebar-collapsed'),
    mask,
    sidebarCol,
  }
}

function getRightParts(doc: Document): {
  open: boolean
  panel: HTMLElement | null
  layers: HTMLElement[]
  expandBtn: HTMLButtonElement | null
  toggleBtn: HTMLButtonElement | null
} {
  const visibleSession = doc.querySelector<HTMLElement>(
    '[data-rightbar-col] [data-sidebar-right-session]:not([hidden])',
  )
  const hasSessionContainers =
    visibleSession !== null || doc.querySelector('[data-rightbar-col] [data-sidebar-right-session]') !== null
  // When a global panel hides every session view, do not fall back to a hidden session's open rightbar.
  const activeSession =
    visibleSession ?? (hasSessionContainers ? null : doc.querySelector<HTMLElement>('[data-rightbar-col]'))
  const panel = activeSession?.querySelector<HTMLElement>('[data-sidebar-right-panel]') ?? null
  const layers = panel
    ? Array.from(
        panel.querySelectorAll<HTMLElement>("[data-dockkit-host='dock'], [data-dockkit-empty], [data-dockkit-divider]"),
      )
    : []
  const expandBtn = doc.querySelector<HTMLButtonElement>('[data-sidebar-right-expand]')
  const toggleBtn = activeSession?.querySelector<HTMLButtonElement>('[data-sidebar-right-toggle]') ?? null
  return {
    open: Boolean(panel?.hasAttribute('data-sidebar-right-open')),
    panel,
    layers,
    expandBtn,
    toggleBtn,
  }
}

function isNonDrawerOverlay(el: Element): boolean {
  // DSH marks its mobile left drawer as role="dialog" / aria-modal="true" with data-shortcut-modal="sidebar".
  return el.getAttribute('data-shortcut-modal') !== 'sidebar'
}

function hasBlockingOverlay(doc: Document): boolean {
  if (doc.querySelector('.dsrc-dialog[open]') || doc.querySelector('#dsh-rc-attachments[open]')) return true
  const modals = doc.querySelectorAll('[role="dialog"], [aria-modal="true"], [role="menu"], [data-menu-popup]')
  for (const el of modals) {
    if (isNonDrawerOverlay(el) && isVisibleElement(el)) return true
  }
  return false
}

function hasActiveTextSelection(): boolean {
  try {
    const sel = window.getSelection?.()
    return Boolean(sel && !sel.isCollapsed && sel.toString().length > 0)
  } catch {
    return false
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]'))
}

function hasHorizontalScrollInDirection(target: EventTarget | null, dx: number): boolean {
  if (!(target instanceof Element) || dx === 0) return false
  let cur: Element | null = target
  while (cur && cur !== document.body && cur !== document.documentElement) {
    if (cur instanceof HTMLElement && cur.scrollWidth > cur.clientWidth + 1) {
      const overflowX = window.getComputedStyle(cur).overflowX
      if (overflowX === 'auto' || overflowX === 'scroll') {
        // A swipe that starts in a wide code block or table belongs to it, even at either edge.
        if (target.closest('pre,table,[role="table"],[role="grid"]') || cur.querySelector('pre,table')) return true
        // Swiping right (dx > 0) scrolls content left (toward scrollLeft = 0); swiping left scrolls right.
        if (dx > 0 && cur.scrollLeft > 1) return true
        if (dx < 0 && cur.scrollLeft + cur.clientWidth < cur.scrollWidth - 1) return true
      }
    }
    cur = cur.parentElement
  }
  return false
}

function dispatchEscape(doc: Document): void {
  const target = doc.activeElement instanceof HTMLElement ? doc.activeElement : (doc.body ?? doc.documentElement)
  target?.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }),
  )
}

/**
 * Dismisses the topmost mobile web UI layer on Android system back press.
 * Priority: remote dialog -> modal/menu -> left drawer -> right drawer -> global panel.
 */
export function dismissTopWebLayer(doc: Document = document): boolean {
  const attachments = doc.querySelector<HTMLDialogElement>('#dsh-rc-attachments[open]')
  if (attachments) {
    attachments.close()
    return true
  }
  // 1. Remote control panel dialog
  const remoteDialog = doc.querySelector<HTMLDialogElement>('.dsrc-dialog[open]')
  if (remoteDialog) {
    const closeBtn = remoteDialog.querySelector<HTMLElement>('.dsrc-close')
    if (closeBtn) closeBtn.click()
    else if (typeof remoteDialog.close === 'function') remoteDialog.close()
    else remoteDialog.removeAttribute('open')
    return true
  }

  // 2. Any open modal dialog, settings overlay, or menu (excluding the left sidebar drawer itself)
  const overlayCandidates = Array.from(
    doc.querySelectorAll('[aria-modal="true"], [role="dialog"], [role="menu"], [data-menu-popup]'),
  )
  for (let i = overlayCandidates.length - 1; i >= 0; i--) {
    const el = overlayCandidates[i]!
    if (!isNonDrawerOverlay(el) || !isVisibleElement(el)) continue
    dispatchEscape(doc)
    if (isVisibleElement(el)) {
      const closeBtn = el.querySelector<HTMLElement>(
        'button[aria-label*="关闭"], button[aria-label*="Close" i], button[data-close]',
      )
      closeBtn?.click()
    }
    return true
  }

  // 3. Open left sidebar drawer
  const frame = getDrawerFrame(doc)
  if (frame && !frame.hasAttribute('data-sidebar-collapsed')) {
    const mask = frame.querySelector<HTMLElement>('[data-sidebar-mask]')
    const toggle = frame.querySelector<HTMLElement>('[data-sidebar-toggle]')
    if (mask) mask.click()
    else toggle?.click()
    return true
  }

  // 4. Open right sidebar
  const right = getRightParts(doc)
  if (right.open) {
    if (right.toggleBtn) right.toggleBtn.click()
    else dispatchEscape(doc)
    return true
  }

  // 5. Non-conversation global panel (plugins, schedules, etc.)
  const globalPanel = doc.querySelector<HTMLElement>('[data-global-panel]')
  if (globalPanel) {
    const closeBtn = globalPanel.querySelector<HTMLElement>(
      'button[aria-label*="关闭"], button[aria-label*="Close" i], button[aria-label*="返回"], button[aria-label*="Back" i]',
    )
    if (closeBtn) {
      closeBtn.click()
      return true
    }
    dispatchEscape(doc)
    return !doc.querySelector('[data-global-panel]')
  }

  return false
}

function ensureMobileUxStyles(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return
  const style = doc.createElement('style')
  style.id = STYLE_ID
  style.textContent = MOBILE_UX_CSS
  ;(doc.head ?? doc.documentElement)?.append(style)
}

function clearDragStyles(drag: ActiveDrag): void {
  if (drag.sidebarCol) {
    drag.sidebarCol.style.transform = ''
    drag.sidebarCol.style.visibility = ''
  }
  if (drag.mask) {
    drag.mask.style.opacity = ''
    drag.mask.style.pointerEvents = ''
  }
  for (const layer of drag.rightLayers) {
    layer.style.transform = ''
    layer.style.visibility = ''
  }
}

function renderDragFrame(drag: ActiveDrag): void {
  const p = Math.max(0, Math.min(1, drag.progress))
  if (drag.mode === 'open-left' || drag.mode === 'close-left') {
    const openRatio = drag.mode === 'open-left' ? p : 1 - p
    const tx = -drag.width * (1 - openRatio)
    if (drag.sidebarCol) {
      drag.sidebarCol.style.visibility = 'visible'
      drag.sidebarCol.style.transform = `translate3d(${tx.toFixed(1)}px, 0, 0)`
    }
    if (drag.mask) {
      drag.mask.style.opacity = openRatio.toFixed(3)
      drag.mask.style.pointerEvents = openRatio > 0.02 ? 'auto' : 'none'
    }
    return
  }

  const openRatio = drag.mode === 'open-right' ? p : 1 - p
  const tx = drag.width * (1 - openRatio)
  for (const layer of drag.rightLayers) {
    layer.style.visibility = 'visible'
    layer.style.transform = `translate3d(${tx.toFixed(1)}px, 0, 0)`
  }
}

export function installMobileGestures(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  ensureMobileUxStyles(document)

  let pendingStart: { x: number; y: number; time: number; target: EventTarget | null; touchId: number } | null = null
  let activeDrag: ActiveDrag | null = null
  let dragRaf: number | null = null
  let pendingClear: { rafId: number; drag: ActiveDrag } | null = null
  let aborted = false

  const flushPendingClear = (): void => {
    if (!pendingClear) return
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(pendingClear.rafId)
    clearDragStyles(pendingClear.drag)
    pendingClear = null
  }

  const cancelDragRaf = (): void => {
    if (dragRaf === null) return
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(dragRaf)
    dragRaf = null
  }

  const resetGesture = (): void => {
    cancelDragRaf()
    flushPendingClear()
    document.documentElement.removeAttribute(DRAGGING_ATTR)
    if (activeDrag) {
      clearDragStyles(activeDrag)
      activeDrag = null
    }
    pendingStart = null
    aborted = false
  }

  const onTouchStart = (event: TouchEvent): void => {
    if (event.touches.length !== 1) {
      resetGesture()
      aborted = true
      return
    }
    const touch = event.touches[0]!
    const vw = window.innerWidth || document.documentElement.clientWidth || 0
    // Leave outer 20px for Android edge-back system navigation.
    if (touch.clientX <= EDGE_GUARD_PX || (vw > 0 && touch.clientX >= vw - EDGE_GUARD_PX)) {
      aborted = true
      return
    }
    if (hasBlockingOverlay(document) || hasActiveTextSelection()) {
      aborted = true
      return
    }
    const frame = getDrawerFrame(document)
    if (!frame) {
      aborted = true
      return
    }
    aborted = false
    pendingStart = {
      x: touch.clientX,
      y: touch.clientY,
      time: event.timeStamp || Date.now(),
      target: event.target,
      touchId: touch.identifier,
    }
  }

  const onTouchMove = (event: TouchEvent): void => {
    if (aborted) return
    if (event.touches.length !== 1) {
      resetGesture()
      aborted = true
      return
    }
    const touch = event.touches[0]!
    const now = event.timeStamp || Date.now()

    if (!activeDrag) {
      if (!pendingStart || touch.identifier !== pendingStart.touchId) return
      const dx = touch.clientX - pendingStart.x
      const dy = touch.clientY - pendingStart.y
      if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return
      if (Math.abs(dy) >= Math.abs(dx) / AXIS_RATIO) {
        aborted = true
        pendingStart = null
        return
      }
      if (hasActiveTextSelection() || hasHorizontalScrollInDirection(pendingStart.target, dx)) {
        aborted = true
        pendingStart = null
        return
      }

      const frame = getDrawerFrame(document)
      if (!frame) {
        aborted = true
        pendingStart = null
        return
      }
      const left = getLeftParts(frame)
      const right = getRightParts(document)

      let mode: GestureMode | null = null
      if (left.open) {
        if (dx < 0) mode = 'close-left'
      } else if (right.open) {
        if (dx > 0) mode = 'close-right'
      } else {
        if (isEditableTarget(pendingStart.target)) {
          aborted = true
          pendingStart = null
          return
        }
        if (dx > 0 && left.sidebarCol) {
          mode = 'open-left'
        } else if (dx < 0 && right.expandBtn && !right.expandBtn.disabled && right.layers.length > 0) {
          mode = 'open-right'
        }
      }

      if (!mode) {
        aborted = true
        pendingStart = null
        return
      }

      const vw = window.innerWidth || 360
      const measuredWidth =
        mode === 'open-left' || mode === 'close-left'
          ? left.sidebarCol?.getBoundingClientRect().width || Math.min(280, vw - 48)
          : right.panel?.getBoundingClientRect().width || Math.min(340, vw)

      flushPendingClear()
      document.documentElement.setAttribute(DRAGGING_ATTR, 'true')
      activeDrag = {
        mode,
        startX: pendingStart.x,
        startY: pendingStart.y,
        lastX: pendingStart.x,
        lastTime: pendingStart.time,
        velocity: 0,
        width: Math.max(160, measuredWidth),
        progress: 0,
        sidebarCol: left.sidebarCol,
        mask: left.mask,
        rightLayers: right.layers,
        rightPanel: right.panel,
      }
      // Pre-warm visibility and initial transform synchronously on axis lock to avoid a cold frame-1 hitch.
      renderDragFrame(activeDrag)
      pendingStart = null
    }

    if (event.cancelable) event.preventDefault()

    const dt = Math.max(1, now - activeDrag.lastTime)
    const instantV = (touch.clientX - activeDrag.lastX) / dt
    activeDrag.velocity = activeDrag.velocity * 0.65 + instantV * 0.35
    activeDrag.lastX = touch.clientX
    activeDrag.lastTime = now

    const rawDelta = touch.clientX - activeDrag.startX
    const directedDelta = activeDrag.mode === 'open-left' || activeDrag.mode === 'close-right' ? rawDelta : -rawDelta
    activeDrag.progress = Math.max(0, Math.min(1, directedDelta / activeDrag.width))

    if (typeof requestAnimationFrame === 'function') {
      if (dragRaf === null) {
        dragRaf = requestAnimationFrame(() => {
          dragRaf = null
          if (activeDrag) renderDragFrame(activeDrag)
        })
      }
    } else {
      renderDragFrame(activeDrag)
    }
  }

  const onTouchEnd = (): void => {
    const drag = activeDrag
    if (!drag) {
      pendingStart = null
      aborted = false
      return
    }
    cancelDragRaf()
    renderDragFrame(drag)

    const directedVelocity = drag.mode === 'open-left' || drag.mode === 'close-right' ? drag.velocity : -drag.velocity
    const shouldCommit = drag.progress >= COMMIT_PROGRESS || directedVelocity >= COMMIT_VELOCITY

    activeDrag = null
    pendingStart = null
    aborted = false

    // Re-enable CSS transitions while inline transforms still hold the exact release position.
    document.documentElement.removeAttribute(DRAGGING_ATTR)

    if (shouldCommit) {
      const frame = getDrawerFrame(document)
      if (drag.mode === 'open-left') {
        document.querySelector<HTMLElement>('[data-sidebar-opener]')?.click()
      } else if (drag.mode === 'close-left') {
        const mask = frame?.querySelector<HTMLElement>('[data-sidebar-mask]')
        if (mask) mask.click()
        else frame?.querySelector<HTMLElement>('[data-sidebar-toggle]')?.click()
      } else if (drag.mode === 'open-right') {
        document.querySelector<HTMLButtonElement>('[data-sidebar-right-expand]')?.click()
      } else if (drag.mode === 'close-right') {
        const right = getRightParts(document)
        if (right.toggleBtn) right.toggleBtn.click()
        else dispatchEscape(document)
      }
    } else if (drag.mask) {
      drag.mask.style.pointerEvents = ''
    }

    // Clear inline transforms on a following frame so the browser always settles smoothly from release.
    if (typeof requestAnimationFrame === 'function') {
      const rafId = requestAnimationFrame(() => {
        const nextId = requestAnimationFrame(() => {
          if (pendingClear?.drag === drag) pendingClear = null
          clearDragStyles(drag)
        })
        if (pendingClear?.drag === drag) pendingClear.rafId = nextId
      })
      pendingClear = { rafId, drag }
    } else {
      clearDragStyles(drag)
    }
  }

  const onNativeBack = (event: Event): void => {
    const detail = (event as CustomEvent<{ id?: string; handled?: boolean }>).detail
    const requestId = typeof detail?.id === 'string' ? detail.id : ''
    const consumed = dismissTopWebLayer(document)
    if (event.cancelable) event.preventDefault()
    if (detail && typeof detail === 'object') detail.handled = true
    if (requestId) {
      try {
        getNativeBridge()?.replyBack?.(requestId, consumed)
      } catch {
        /* Best-effort reply; Android falls back after timeout. */
      }
    }
  }

  document.addEventListener('touchstart', onTouchStart, { passive: true })
  document.addEventListener('touchmove', onTouchMove, { passive: false })
  document.addEventListener('touchend', onTouchEnd, { passive: true })
  document.addEventListener('touchcancel', resetGesture, { passive: true })
  window.addEventListener('dsh-rc-native-back', onNativeBack)

  return () => {
    resetGesture()
    document.removeEventListener('touchstart', onTouchStart)
    document.removeEventListener('touchmove', onTouchMove)
    document.removeEventListener('touchend', onTouchEnd)
    document.removeEventListener('touchcancel', resetGesture)
    window.removeEventListener('dsh-rc-native-back', onNativeBack)
  }
}
