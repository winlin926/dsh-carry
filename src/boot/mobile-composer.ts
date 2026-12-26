import type { SayFn } from './types.js'

const css = `
@media (pointer:coarse) {
  [data-composer-card] [data-composer-input] { font-size:max(16px,1rem,var(--dsh-content-font-size,16px)); line-height:1.55 }
  [data-composer-card] button[aria-haspopup=listbox]:has(+input[type=file]),
  [data-composer-card] button[aria-busy] { min-width:40px; min-height:40px }
  [data-chat-flow-kind="user"], [data-chat-group-part="response"], [data-chat-flow-kind="assistant-step"] {
    --dsh-content-font-size:var(--carry-chat-size,1rem);
  }
  [data-chat-flow] { --carry-chat-size:max(16px,1rem,var(--dsh-content-font-size,16px)) }
  [data-composer-card] button:has(>img) ~ button[aria-label]:last-child::after {
    content:""; position:absolute; inset:-7px; border-radius:50%;
  }
  [data-chat-flow] [data-clock][data-carry-actions] { gap:4px; flex-wrap:wrap; height:auto; min-height:40px; opacity:1 }
  [data-chat-flow] [data-clock][data-carry-actions] > button { flex:none; min-width:40px; min-height:40px }
  [data-chat-flow] [data-clock] > .carry-more[hidden],
  [data-chat-flow] [data-clock]:has([data-action-ongoing]) > .carry-more { display:none }
  [data-chat-flow] [data-clock] > .carry-more {
    display:inline-grid; place-items:center; width:40px; height:40px; padding:0;
    border:none; border-radius:14px; background:none; color:var(--dsw-alias-label-secondary,currentColor);
  }
  [data-clock] > .carry-more svg { width:22px; height:22px; stroke:currentColor; stroke-width:3; stroke-linecap:round }
  [data-clock] > .carry-more:active { background:color-mix(in srgb,currentColor 9%,transparent) }
  [data-chat-flow] [data-clock][data-carry-collapsed]:not(:has([data-action-ongoing]))
    > button[aria-label]:not(.carry-more, button:first-of-type) { display:none !important }
}
@media not all and (pointer:coarse) { [data-chat-flow] .carry-more { display:none } }
#dsh-rc-attachments {
  box-sizing:border-box; width:min(100%,480px); max-width:100%; margin:auto auto 0; border:0; padding:0 12px calc(18px + env(safe-area-inset-bottom));
  border-radius:24px 24px 0 0; color:var(--dsw-alias-label-primary,CanvasText);
  background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base,Canvas)); font:inherit;
}
#dsh-rc-attachments:focus { outline:none }
#dsh-rc-attachments::backdrop { background:rgb(10 20 35 / 26%) }
#dsh-rc-attachments header { display:flex; align-items:center; justify-content:space-between; padding:6px 0 4px 10px; font-size:16px; font-weight:600 }
#dsh-rc-attachments button { appearance:none; border:0; background:none; color:inherit; min-height:48px; min-width:48px; font:inherit; cursor:pointer; display:grid; place-items:center; gap:9px; padding:6px 0 }
#dsh-rc-attachments section { display:grid; grid-auto-flow:column; grid-auto-columns:1fr; font-size:14px }
#dsh-rc-attachments svg { width:25px; height:25px; fill:none; stroke:currentColor; stroke-linejoin:round; stroke-linecap:round; stroke-width:1.65 }
#dsh-rc-attachments section svg { padding:15px; box-sizing:content-box; background:color-mix(in srgb,currentColor 6%,transparent); border-radius:18px }
#dsh-rc-attachments button:active svg { background:color-mix(in srgb,currentColor 13%,transparent) }
#dsh-rc-attachments button:focus-visible { outline:2px solid #4d80f0; border-radius:12px }
`

function pickerButton(label: string, path: string, action: () => void, iconOnly = false) {
  const button = document.createElement('button')
  button.type = 'button'
  button.setAttribute('aria-label', label)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const shape = document.createElementNS(svg.namespaceURI, 'path')
  shape.setAttribute('d', path)
  svg.append(shape)
  button.append(svg)
  if (!iconOnly) button.append(label)
  button.onclick = action
  return button
}

// Keep DSH's own buttons, focus, permission checks and in-progress actions intact.
function installMessageActions(say: SayFn) {
  const selector = '[data-clock="start"],[data-clock="end"]'
  const scopeSelector = '[data-conversation-content], [data-phase], main'
  const setExpanded = (more: Element, expanded: boolean) => {
    more.setAttribute('aria-expanded', String(expanded))
    more.parentElement?.toggleAttribute('data-carry-collapsed', !expanded)
  }
  // Measure DSH's own controls with their current font size, timestamp and plugin actions.
  // Replacing a single button with More never saves space.
  const fitActions = (row: Element) => {
    const more = row.querySelector<HTMLButtonElement>('.carry-more')
    if (!more) return
    const expanded = !more.hidden && more.getAttribute('aria-expanded') === 'true'
    more.hidden = true
    row.removeAttribute('data-carry-collapsed')
    if (row.children.length < 4 || !row.clientWidth) return
    const controls = Array.from(row.children).filter(
      (child) => child !== more && (child.clientWidth > 0 || (child as HTMLElement).offsetWidth > 0),
    )
    if (controls.filter((child) => child.matches('button[aria-label]')).length < 3) return
    const needed = controls.reduce(
      (width, child) => width + Math.max(child.scrollWidth, child.clientWidth, (child as HTMLElement).offsetWidth || 0),
      0,
    )
    if (needed + (controls.length - 1) * 4 <= row.clientWidth && row.scrollWidth <= row.clientWidth) return
    more.hidden = false
    setExpanded(more, expanded || (row.contains(document.activeElement) && document.activeElement !== more))
  }
  const widths = new WeakMap<Element, number>()
  const resize =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver((entries) => {
          for (const { target, contentRect } of entries) {
            if (widths.get(target) === contentRect.width) continue
            widths.set(target, contentRect.width)
            fitActions(target)
          }
        })
      : null
  const enhance = (row: Element) => {
    if (!row.closest('[data-chat-flow]')) return
    const existing = row.querySelector('.carry-more')
    const copy = row.querySelector(':scope > button:first-of-type')
    if (
      !copy?.matches('[aria-label]') ||
      !/^(?:复制|已复制|copy\b|copied\b)/i.test(copy.getAttribute('aria-label') ?? '')
    ) {
      if (existing) {
        resize?.unobserve(row)
        row.removeAttribute('data-carry-collapsed')
        row.removeAttribute('data-carry-actions')
        existing.remove()
      }
      return
    }
    if (existing) return fitActions(row)
    const more = pickerButton(
      say('更多操作', 'More actions'),
      'M5 12h.01M12 12h.01M19 12h.01',
      () => {
        setExpanded(more, more.getAttribute('aria-expanded') !== 'true')
      },
      true,
    )
    more.className = 'carry-more'
    row.setAttribute('data-carry-actions', '')
    copy.after(more)
    more.hidden = true
    more.setAttribute('aria-expanded', 'false')
    resize?.observe(row)
    if (!resize) fitActions(row)
  }
  const pending = new Set<Element>()
  let flushScheduled = false
  let inCooldown = false
  let activeFlow: Element | null = document.querySelector('[data-chat-flow]')
  const scheduleFrame =
    typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn: () => void) => setTimeout(fn, 16)
  const endCooldown = () => {
    inCooldown = false
    if (flushScheduled) flush()
  }
  const flush = () => {
    flushScheduled = false
    const batch = [...pending]
    pending.clear()
    for (const node of batch) {
      if (!node.isConnected) continue
      if (node.matches(selector)) {
        enhance(node)
        continue
      }
      if (!node.childElementCount) continue
      if (node.matches('[data-chat-flow]')) {
        activeFlow = node
        node.querySelectorAll(selector).forEach(enhance)
        continue
      }
      const closestFlow = node.closest('[data-chat-flow]')
      if (closestFlow) {
        activeFlow = closestFlow
        node.querySelectorAll(selector).forEach(enhance)
        continue
      }
      if (!activeFlow?.isConnected) activeFlow = document.querySelector('[data-chat-flow]')
      if (
        (activeFlow && node.contains(activeFlow)) ||
        node.matches(scopeSelector) ||
        node.closest(scopeSelector) ||
        !activeFlow
      ) {
        for (const flow of node.querySelectorAll('[data-chat-flow]')) {
          activeFlow = flow
          flow.querySelectorAll(selector).forEach(enhance)
        }
      }
    }
  }
  const scheduleFlush = () => {
    if (flushScheduled) return
    flushScheduled = true
    if (inCooldown) return
    inCooldown = true
    queueMicrotask(flush)
    scheduleFrame(endCooldown)
  }
  // Ignore streamed text mutations and only walk newly mounted subtrees inside chat flow.
  const observer = new MutationObserver((changes) => {
    let added = false
    for (const change of changes) {
      if (change.target instanceof Element && change.target.matches(selector) && change.removedNodes?.length) {
        pending.add(change.target)
        added = true
      }
      for (const node of change.addedNodes) {
        if (!(node instanceof Element) || node.classList.contains('carry-more')) continue
        pending.add(node.closest(selector) ?? node)
        added = true
      }
    }
    if (added) scheduleFlush()
  })
  observer.observe(document.documentElement, { childList: true, subtree: true })
  document.querySelectorAll(selector).forEach(enhance)
}

export function installMobileComposer(say: SayFn) {
  if (!window.matchMedia?.('(pointer:coarse)').matches) return
  const style = document.createElement('style')
  style.textContent = css
  ;(document.head ?? document.documentElement).append(style)
  if (typeof MutationObserver === 'function') installMessageActions(say)
  // Browsers and installed PWAs keep their own file picker and selection gestures.
  if (
    !/\bDshCarry\//.test(navigator.userAgent ?? '') ||
    typeof HTMLDialogElement === 'undefined' ||
    typeof HTMLDialogElement.prototype.showModal !== 'function'
  )
    return
  document.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return
      const opener = event.target.closest<HTMLButtonElement>('[data-composer-card] button[aria-haspopup="listbox"]')
      const input = opener?.nextElementSibling
      // Leave unknown DSH layouts, read-only sessions and open command menus untouched.
      if (
        !opener ||
        opener.disabled ||
        opener.getAttribute('aria-expanded') === 'true' ||
        !(input instanceof HTMLInputElement) ||
        input.type !== 'file' ||
        input.disabled ||
        !input.hidden
      )
        return
      if (input.hasAttribute('capture') || (input.accept && input.accept.trim() !== 'image/*')) return
      event.preventDefault()
      event.stopPropagation()
      const sheet = document.createElement('dialog')
      sheet.id = 'dsh-rc-attachments'
      const title = say('添加到对话', 'Add to chat')
      sheet.setAttribute('aria-label', title)
      sheet.autofocus = true
      const header = document.createElement('header')
      header.append(
        title,
        pickerButton(say('关闭', 'Close'), 'M6 6l12 12M6 18 18 6', () => sheet.close(), true),
      )
      const actions = document.createElement('section')
      const pick = (camera: boolean) => {
        sheet.close()
        if (!input.isConnected || input.disabled) return
        const accept = input.getAttribute('accept')
        const multiple = input.multiple
        try {
          input.accept = 'image/*'
          if (camera) {
            input.multiple = false
            input.setAttribute('capture', 'environment')
          }
          input.click()
        } finally {
          if (accept === null) input.removeAttribute('accept')
          else input.accept = accept
          input.multiple = multiple
          if (camera) input.removeAttribute('capture')
        }
      }
      actions.append(
        pickerButton(
          say('相册', 'Photos'),
          'M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3ZM3 17l5-5 4 4 4-6 5 6M8 8a1 1 0 1 0 .1 0',
          () => pick(false),
        ),
        pickerButton(
          say('拍照', 'Camera'),
          'M4 7h3l2-3h6l2 3h3q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
          () => pick(true),
        ),
      )
      if (!input.accept)
        actions.append(
          pickerButton(say('文件', 'Files'), 'M2 7q0-2 2-2h5l2 3h9q2 0 2 2v8q0 2-2 2H4q-2 0-2-2ZM2 11h20', () => {
            sheet.close()
            if (input.isConnected && !input.disabled) input.click()
          }),
        )
      actions.append(
        pickerButton(say('指令', 'Commands'), 'M4 6l6 6-6 6M13 18h7', () => {
          sheet.close()
          if (opener.isConnected) opener.click()
        }),
      )
      sheet.append(header, actions)
      sheet.onclose = () => sheet.remove()
      sheet.onclick = (e) => {
        if (e.target === sheet && e.clientY < sheet.getBoundingClientRect().top) sheet.close()
      }
      document.body.append(sheet)
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      sheet.showModal()
    },
    true,
  )
}
