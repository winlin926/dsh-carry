import { installCollectors, type Collector } from './collect.js'
import { STYLE } from './style.js'
import { rectOf, targetOf } from './target.js'

const HOST_ID = 'carry-preview-root'
const FEEDBACK_PATH = '/_carry_/feedback'
const SVG =
  '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
  'stroke-linecap="round"><path d="M4 9V6a2 2 0 0 1 2-2h3M20 9V6a2 2 0 0 0-2-2h-3M4 15v3a2 2 0 0 0 2 2h3' +
  'M20 15v3a2 2 0 0 1-2 2h-3"/><circle cx="12" cy="12" r="2.6"/></svg>'
const MARKUP = [
  '<button class="ball" type="button" aria-label="批注这个页面">' + SVG + '</button>',
  '<div class="hint" hidden>点一下出问题的地方</div>',
  '<div class="rect" hidden></div>',
  '<section class="sheet" hidden>',
  '<div class="top"><code class="selector"></code>',
  '<button class="close" type="button" aria-label="关闭">×</button></div>',
  '<p class="meta"></p>',
  '<textarea class="note" rows="3" placeholder="哪里不对？例如：按钮被底部小黑条挡住，点了没反应"></textarea>',
  '<div class="actions"><button class="cancel" type="button">取消</button>',
  '<button class="send" type="button">发送给 AI</button></div>',
  '</section>',
  '<div class="toast" hidden></div>',
].join('')

interface SafeArea {
  t: number
  r: number
  b: number
  l: number
}

function mount(collector: Collector): void {
  if (window.top !== window.self) return
  if (document.getElementById(HOST_ID)) return
  const container = document.body
  if (!container) return

  const host = document.createElement('div')
  host.id = HOST_ID
  host.setAttribute('data-carry-preview', '1')
  host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483647'
  container.appendChild(host)

  const root = host.attachShadow({ mode: 'open' })
  root.innerHTML = '<style>' + STYLE + '</style>' + MARKUP

  const ball = root.querySelector('.ball') as HTMLButtonElement
  const hint = root.querySelector('.hint') as HTMLElement
  const rectBox = root.querySelector('.rect') as HTMLElement
  const sheet = root.querySelector('.sheet') as HTMLElement
  const selectorText = root.querySelector('.selector') as HTMLElement
  const metaText = root.querySelector('.meta') as HTMLElement
  const note = root.querySelector('.note') as HTMLTextAreaElement
  const sendButton = root.querySelector('.send') as HTMLButtonElement
  const toastBox = root.querySelector('.toast') as HTMLElement

  let annotating = false
  let picked: Element | null = null
  let toastTimer = 0
  let pressing: { pointerId: number; x: number; y: number } | undefined
  let suppressClickUntil = 0

  function setAnnotating(next: boolean): void {
    annotating = next
    ball.classList.toggle('armed', next)
    hint.hidden = !next
    if (!next) rectBox.hidden = true
  }

  function toast(message: string): void {
    toastBox.textContent = message
    toastBox.hidden = false
    window.clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => {
      toastBox.hidden = true
    }, 2600)
  }

  function closeSheet(): void {
    sheet.hidden = true
    rectBox.hidden = true
    note.value = ''
    picked = null
  }

  function readSafeArea(): SafeArea {
    const probe = document.createElement('div')
    probe.style.cssText =
      'position:fixed;left:-9999px;top:-9999px;width:0;height:0;visibility:hidden;' +
      'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
    root.appendChild(probe)
    const style = window.getComputedStyle(probe)
    const px = (value: string): number => Math.round(Number.parseFloat(value) || 0)
    const area = {
      t: px(style.paddingTop),
      r: px(style.paddingRight),
      b: px(style.paddingBottom),
      l: px(style.paddingLeft),
    }
    probe.remove()
    return area
  }

  function viewportFit(): boolean {
    const meta = document.querySelector('meta[name="viewport"]')
    return !!meta && /viewport-fit\s*=\s*cover/i.test(meta.getAttribute('content') ?? '')
  }

  /** Visual viewport shrinks when the soft keyboard opens; the layout viewport does not. */
  function visualViewport(): { visual?: { w: number; h: number; offsetTop: number; scale: number } } {
    const view = window.visualViewport
    if (!view) return {}
    return {
      visual: {
        w: Math.round(view.width),
        h: Math.round(view.height),
        offsetTop: Math.round(view.offsetTop),
        scale: view.scale,
      },
    }
  }

  function openSheet(element: Element): void {
    const target = targetOf(element)
    selectorText.textContent = target.selector
    const errors = collector.console().length
    const failed = collector.network().length
    metaText.textContent =
      target.tag +
      (errors ? ' · ' + errors + ' 条报错' : '') +
      (failed ? ' · ' + failed + ' 个失败请求' : '')
    sheet.hidden = false
    note.focus()
  }

  async function send(): Promise<void> {
    if (!picked) return
    sendButton.disabled = true
    const body = {
      url: window.location.href,
      note: note.value.trim(),
      target: targetOf(picked),
      rect: rectOf(picked.getBoundingClientRect()),
      viewport: {
        w: window.innerWidth,
        h: window.innerHeight,
        dpr: window.devicePixelRatio || 1,
        safeArea: readSafeArea(),
        viewportFit: viewportFit(),
        ...visualViewport(),
      },
      console: collector.console(),
      network: collector.network(),
      ua: navigator.userAgent,
    }
    try {
      const response = await fetch(FEEDBACK_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      closeSheet()
      toast('已发到电脑，让 AI 读取批注即可')
    } catch (error) {
      toast('发送失败：' + (error instanceof Error ? error.message : String(error)))
    } finally {
      sendButton.disabled = false
    }
  }

  ball.addEventListener('click', () => {
    if (!sheet.hidden) closeSheet()
    setAnnotating(!annotating)
  })
  ;(root.querySelector('.close') as HTMLButtonElement).addEventListener('click', closeSheet)
  ;(root.querySelector('.cancel') as HTMLButtonElement).addEventListener('click', closeSheet)
  sendButton.addEventListener('click', () => void send())

  function isOwnUi(target: EventTarget | null): boolean {
    return target === host || (!!target && host.contains(target as Node))
  }

  function pickElement(event: PointerEvent): void {
    const element = document.elementFromPoint(event.clientX, event.clientY)
    if (!element || element === host || host.contains(element)) return
    event.preventDefault()
    event.stopPropagation()
    // The tap that picked the element must not also reach a link or a submit button underneath.
    suppressClickUntil = Date.now() + 400
    setAnnotating(false)
    picked = element
    const rect = element.getBoundingClientRect()
    rectBox.style.cssText =
      'left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + rect.width + 'px;height:' + rect.height + 'px'
    rectBox.hidden = false
    openSheet(element)
  }

  // Scrolling stays untouched: a press only records where it started.
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!annotating || isOwnUi(event.target)) return
      pressing = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
    },
    true,
  )

  document.addEventListener('pointercancel', () => {
    pressing = undefined
  }, true)

  document.addEventListener(
    'pointerup',
    (event) => {
      const start = pressing
      pressing = undefined
      if (!annotating || !start || start.pointerId !== event.pointerId) return
      // A drag is a scroll, not a pick.
      if (Math.abs(event.clientX - start.x) + Math.abs(event.clientY - start.y) >= 8) return
      if (isOwnUi(event.target)) return
      pickElement(event)
    },
    true,
  )

  document.addEventListener(
    'click',
    (event) => {
      if (isOwnUi(event.target)) return
      if (!annotating && Date.now() > suppressClickUntil) return
      event.preventDefault()
      event.stopPropagation()
    },
    true,
  )
}

// Patch console and fetch before the page's own scripts run; only the UI waits for the body.
const collector = installCollectors(window)
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mount(collector))
else mount(collector)
