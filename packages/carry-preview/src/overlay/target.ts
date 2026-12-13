import type { RectInfo, TargetInfo } from '../types.js'

const ID_PATTERN = /^[A-Za-z][\w-]*$/
const MAX_SELECTOR = 200

function nthOfType(element: Element): string {
  const tag = element.tagName.toLowerCase()
  const parent = element.parentElement
  if (!parent) return tag
  const siblings = Array.from(parent.children).filter((child) => child.tagName === element.tagName)
  if (siblings.length <= 1) return tag
  return tag + ':nth-of-type(' + (siblings.indexOf(element) + 1) + ')'
}

/** A CSS path a coding agent can paste straight into a file search. */
export function selectorFor(element: Element): string {
  if (element.id && ID_PATTERN.test(element.id)) return '#' + element.id
  const testId = element.getAttribute('data-testid')
  if (testId) return '[data-testid="' + testId + '"]'
  const parts: string[] = []
  let current: Element | null = element
  for (let depth = 0; current && depth < 5; depth++) {
    if (current.id && ID_PATTERN.test(current.id)) {
      parts.unshift('#' + current.id)
      break
    }
    parts.unshift(nthOfType(current))
    const parent: Element | null = current.parentElement
    if (!parent || parent.tagName === 'BODY' || parent.tagName === 'HTML') break
    current = parent
  }
  const selector = parts.join(' > ')
  return selector.length > MAX_SELECTOR ? selector.slice(-MAX_SELECTOR) : selector
}

/** Markup with form values removed: a bug report should not carry a typed password. */
export function sanitize(html: string, limit = 400): string {
  return html.replace(/\svalue=("[^"]*"|'[^']*')/gi, ' value=""').replace(/\s+/g, ' ').trim().slice(0, limit)
}

export function rectOf(rect: DOMRect): RectInfo {
  return { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) }
}

export function targetOf(element: Element): TargetInfo {
  const classes = Array.from(element.classList).slice(0, 8)
  const info: TargetInfo = {
    selector: selectorFor(element),
    tag: element.tagName.toLowerCase(),
    classes,
    text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
    outerHTML: sanitize(element.outerHTML),
  }
  if (element.id) info.id = element.id.slice(0, 80)
  return info
}
