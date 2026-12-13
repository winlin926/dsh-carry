export const RESERVED_PREFIX = '/_carry_'
export const OVERLAY_PATH = '/_carry_/overlay.js'
const OVERLAY_ATTR = 'data-carry-preview'
const VIEWPORT = 'width=device-width, initial-scale=1, viewport-fit=cover'
const TAG = '<script src="' + OVERLAY_PATH + '" ' + OVERLAY_ATTR + '="1"></script>'

/**
 * Add the annotation script to a dev-server HTML document, as early as possible.
 *
 * It goes into the head, not the end of the body, because the script has to patch fetch and console
 * before the page's own scripts run; it mounts its UI later, on DOMContentLoaded.
 * `viewport-fit=cover` is added when the page has no viewport tag at all: without it iOS reports every
 * safe-area inset as zero, which is exactly the number this tool exists to report.
 */
export function injectOverlay(html: string): string {
  if (html.includes(OVERLAY_ATTR)) return html
  let out = html
  const head = /<head(?:\s[^>]*)?>/i.exec(out)
  if (!head) return out
  const insertAt = head.index + head[0].length
  let injection = TAG
  if (!/<meta[^>]+name=["']viewport["']/i.test(out)) {
    injection = '<meta name="viewport" content="' + VIEWPORT + '">' + injection
  }
  return out.slice(0, insertAt) + injection + out.slice(insertAt)
}
