import appUpgrade from './browser/app-upgrade.ts?carry-inline'
import type { PublicNodeKind } from './public-node.js'
import { pairingCopy, pairingScript } from './pages/pairing-script.js'
// The relay serves this same stylesheet from web/. The plugin embeds it at build time.
import PAGE_CSS from '../remote-server/web/pairing.css?carry-inline'
import { APPLE_TOUCH_ICON_URL, PWA_MANIFEST_PATH } from './remote/pwa.js'
import { ANDROID_APP_RELEASES_URL } from './shared/manage-contract.js'

/** The phone paints its own chrome from these, so it matches the page on both themes. */
const themeColor =
  '<meta name="theme-color" content="#FFFFFF" media="(prefers-color-scheme:light)"><meta name="theme-color" content="#151517" media="(prefers-color-scheme:dark)">'
export type PageLanguage = 'zh' | 'en'

const head = (title: string, language: PageLanguage, page: 'pair' | 'denied' | 'revoked' | 'unavailable' | 'upgrade') =>
  `<!doctype html><html lang="${language === 'en' ? 'en' : 'zh-CN'}" data-dsh-carry-page="${page}"><head>
    <meta charset="utf-8">
    <link rel="icon" href="data:,">
    <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark">${themeColor}<link rel="manifest" href="${PWA_MANIFEST_PATH}" crossorigin="use-credentials"><link rel="apple-touch-icon" href="${APPLE_TOUCH_ICON_URL}"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="default"><meta name="referrer" content="no-referrer">
    <title>${title}</title>
    <style>${PAGE_CSS}</style>
  </head>`

/** What a public pairing page shows before anything is sent: the node the browser is talking to. */
export interface PairingNode {
  name: string
  kind: PublicNodeKind
  fingerprint: string
  fingerprintGroups: string
  /** Protocol 2 public key: the page derives the target fingerprint locally instead of trusting the label. */
  publicKey?: string | null
  protocol: number
}

const escapeHTML = (value: string): string =>
  value.replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]!)

export function pairingPage(node?: PairingNode, language: PageLanguage = 'zh'): string {
  const copy = pairingCopy[language]
  const identity = node
    ? `<details id="identity" hidden>
      <summary data-copy="fingerprint">${copy.fingerprint}</summary>
      <p class="computer"><bdi>${escapeHTML(node.name)}</bdi><span data-copy="${node.kind}">${copy[node.kind]}</span></p>
      ${node.protocol === 1 ? `<p class="legacy" data-copy="legacy">${copy.legacy}</p>` : ''}
      <code class="fingerprint" dir="ltr" id="target-fingerprint">${escapeHTML(node.fingerprintGroups)}</code>
    </details>`
    : ''
  return (
    head(copy.title, language, 'pair') +
    `<body><main>
      <header><button id="language" type="button" lang="${language === 'en' ? 'zh-CN' : 'en'}">${language === 'en' ? '中文' : 'English'}</button></header>
      <section aria-live="polite">
        <h1 id="state" class="working">${copy.checking}</h1>
        <p id="detail"></p>${identity}
      </section>
      ${node ? `<button id="confirm" disabled hidden type="button" data-copy="confirm">${copy.confirm}</button>` : ''}
      <button id="enter" type="button" data-copy="retry" hidden>${copy.retry}</button>
    </main><script>${pairingScript(language, node?.fingerprint ?? null, node?.publicKey ?? null)}</script></body></html>`
  )
}

// Older Android versions also use the document title to identify a landing page.
export function deniedPage(reason: 'unpaired' | 'revoked' | 'lan', language: PageLanguage): string {
  const en = language === 'en'
  const revoked = reason === 'revoked'
  const title = revoked
    ? en
      ? 'Device access revoked'
      : '设备授权已撤销'
    : en
      ? 'Device not authorized'
      : '设备尚未授权'
  const heading = {
    revoked: en ? 'Access Revoked' : '授权已撤销',
    unpaired: en ? 'Pair Again' : '需要重新配对',
    lan: en ? 'No Local Network Access' : '未获局域网授权',
  }[reason]
  const next = en ? 'Scan a new code on the same computer.' : '请扫描原电脑上的新二维码。'
  return (
    head(title, language, revoked ? 'revoked' : 'denied') +
    `<body><main><section><h1>${heading}</h1><p>${next}</p></section></main></body></html>`
  )
}

export function unavailablePage(language: PageLanguage): string {
  const en = language === 'en'
  return (
    head(en ? 'Your computer is not responding' : '电脑暂时没有响应', language, 'unavailable') +
    `<body><main><section><h1>${en ? 'Computer Not Responding' : '电脑未响应'}</h1>
      <p>${en ? 'Check DeepSeek Harness on your computer.' : '请检查电脑上的 DeepSeek Harness。'}</p></section>
      <button type="button" onclick="location.reload()">${en ? 'Retry' : '重试'}</button>
    </main></body></html>`
  )
}

export function appUpgradeRequiredPage(
  installedVersion: string,
  minVersion: string,
  language: PageLanguage = 'zh',
): string {
  const en = language === 'en'
  const title = en ? 'App update required' : '需要更新 App'
  return (
    head(title, language, 'upgrade') +
    `<body><main>
      <header><button id="hosts" type="button" hidden>${en ? 'Switch device' : '切换设备'}</button></header>
      <section><h1>${title}</h1>
        <p class="versions"><span>${en ? 'Installed' : '当前'} v${escapeHTML(installedVersion)}</span>
        <strong>${en ? 'Minimum' : '最低'} v${escapeHTML(minVersion)}</strong></p>
      </section>
      <button id="update" type="button">${en ? 'Update now' : '立即更新'}</button>
    </main><script>(${appUpgrade})(${JSON.stringify(ANDROID_APP_RELEASES_URL)})</script></body></html>`
  )
}
