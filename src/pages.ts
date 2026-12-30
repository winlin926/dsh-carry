import type { PublicNodeKind } from './public-node.js'
import { pairingScript } from './pages/pairing-script.js'
import PAGE_CSS from './pages/style.css?carry-inline'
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

const zh = {
  title: '连接 DeepSeek Harness',
  eyebrow: 'DSH · 远程',
  heading: '连接你的电脑',
  lan: '请让手机和电脑保持在同一局域网，再在电脑上确认这次配对。',
  public: '核对下方指纹与电脑面板上的一致后，先在手机点「确认是本机」，再到电脑上点「允许」。',
  authority: '授权后，这台设备与本机拥有相同的操作权限。你可以随时在远程控制面板撤销设备。',
  name: '节点名称',
  kind: '类型',
  gateway: '隧道网关',
  service: '自建服务器',
  fingerprint: '目标主机指纹',
  protocol: '协议版本',
  confirm: '确认是本机',
  checking: '正在检查连接…',
  sending: '正在发送配对请求…',
  pending: '等待电脑确认，请查看本机远程控制面板。',
  approved: '已连接，正在打开远程界面…',
  retry: '重新检查连接',
  network: '暂时无法连接。网络恢复后，请留在此页点「重新检查连接」。',
  busy: '配对请求过多，请稍后再试。',
  qrInvalid: '二维码已失效。请在电脑上打开远程控制面板，扫描新的二维码。',
  expired: '配对请求已过期或失效，请在电脑上打开远程控制面板并重新扫码。',
  rejected: '电脑已拒绝本次配对。如需继续，请与电脑上的操作者确认后重新扫码。',
  unknown: '未收到配对结果。请在电脑上检查待确认申请，拒绝这次旧申请（如有），再刷新二维码并重新扫码。',
  mismatch: '二维码中的主机指纹与这台电脑不一致，请重新扫码。',
  verifyHttps: '校验主机指纹需要 HTTPS。请在电脑上配置 HTTPS 后重新扫码。',
  verifyUnavailable: '当前浏览器无法校验主机指纹，请使用最新版浏览器重新扫码。',
}
const pairingCopy: Record<PageLanguage, typeof zh> = {
  zh,
  en: {
    title: 'Connect to DeepSeek Harness',
    eyebrow: 'DSH · Remote',
    heading: 'Connect to your computer',
    lan: 'Keep your phone and computer on the same local network, then approve the pairing on your computer.',
    public:
      'Match the fingerprint below to the one on your computer. Confirm on your phone, then approve on your computer.',
    authority:
      'A paired device has the same permissions as your computer. You can revoke access in Remote Control at any time.',
    name: 'Node name',
    kind: 'Type',
    gateway: 'Tunnel gateway',
    service: 'Self-hosted server',
    fingerprint: 'Host fingerprint',
    protocol: 'Protocol version',
    confirm: 'This is my computer',
    checking: 'Checking connection…',
    sending: 'Sending pairing request…',
    pending: 'Waiting for approval. Open Remote Control on your computer.',
    approved: 'Connected. Opening DeepSeek Harness…',
    retry: 'Check connection again',
    network: 'Could not connect. Stay on this page and tap Check connection again when your network returns.',
    busy: 'Too many pairing requests. Try again in a moment.',
    qrInvalid: 'This QR code is no longer valid. Open Remote Control on your computer and scan a new QR code.',
    expired: 'This pairing request is no longer valid. Open Remote Control on your computer and scan a new QR code.',
    rejected: 'The computer declined this pairing. Ask the person at the computer before you scan again.',
    unknown:
      'No pairing result arrived. On your computer, decline this pending request if it appears, then refresh and scan the QR code.',
    mismatch: 'The QR code fingerprint does not match this computer. Scan a new QR code.',
    verifyHttps: 'Fingerprint verification requires HTTPS. Set up HTTPS on your computer and scan again.',
    verifyUnavailable:
      'This browser could not verify the host fingerprint. Update your browser and scan the QR code again.',
  },
}
const nodeRow = (key: keyof typeof zh, label: string, value: string, mono = false): string =>
  `<dt data-copy="${key}" style="color:var(--rc-faint);font-size:12px;margin:0 0 2px">${label}</dt><dd style="margin:0 0 12px;color:var(--rc-ink);font-size:14px;line-height:1.6;word-break:break-word${mono ? ';font-family:ui-monospace,SFMono-Regular,Menlo,monospace' : ''}">${value}</dd>`

export function pairingPage(node?: PairingNode, language: PageLanguage = 'zh'): string {
  const copy = pairingCopy[language]
  const identity = node
    ? `<p data-copy="public">${copy.public}</p><dl style="margin:0 0 16px;padding:14px 16px;border:1px solid var(--rc-line);border-radius:10px;background:var(--rc-fill)">
    ${nodeRow('name', copy.name, escapeHTML(node.name))}
    ${nodeRow('kind', copy.kind, `<span data-copy="${node.kind}">${copy[node.kind]}</span>`)}
    ${nodeRow('fingerprint', copy.fingerprint, `<span id="target-fingerprint">${escapeHTML(node.fingerprintGroups)}</span>`, true)}
    ${nodeRow('protocol', copy.protocol, `v${node.protocol}`)}</dl><p id="error" role="alert"></p><button id="confirm" disabled type="button" data-copy="confirm">${copy.confirm}</button>`
    : `<p data-copy="lan">${copy.lan}</p>`
  return (
    head(copy.title, language, 'pair') +
    `<body><main class="card"><span class="eyebrow" data-copy="eyebrow">${copy.eyebrow}</span>
    <button id="language" class="language" type="button" lang="${language === 'en' ? 'zh-CN' : 'en'}">${language === 'en' ? '中文' : 'English'}</button>
    <h1 data-copy="heading">${copy.heading}</h1>${identity}
    <div id="progress" ${node ? 'hidden' : ''}><div class="status" role="status"><span class="dot" aria-hidden="true"></span><span id="state">${copy.checking}</span></div>
    <small data-copy="authority">${copy.authority}</small><button id="enter" type="button" hidden>${copy.retry}</button></div></main><script>${pairingScript(pairingCopy, language, node?.fingerprint ?? null, node?.publicKey ?? null)}</script></body></html>`
  )
}

export function deniedPage(reason?: string, language: PageLanguage = 'zh', revoked = false): string {
  const en = language === 'en'
  const title = en ? 'Connect again' : '需要重新连接'
  const next = en
    ? 'Open Remote Control on the same computer to scan a new QR code and approve pairing.'
    : '请在电脑上打开远程控制面板，扫描同一台电脑的新二维码并确认配对。'
  const message = reason
    ? escapeHTML(reason)
    : en
      ? 'This device is not paired, or its authorization expired or was revoked.'
      : '这台设备尚未配对，授权已过期，或已被撤销。'
  const note = en
    ? 'Paired devices can keep using their fixed public address after a restart.'
    : '自定义域名不会随重启改变。已配对的设备可以继续使用原地址。'
  return (
    head(
      revoked ? (en ? 'Device access revoked' : '设备授权已撤销') : en ? 'Device not authorized' : '设备尚未授权',
      language,
      revoked ? 'revoked' : 'denied',
    ) +
    `<body><main class="card"><span class="eyebrow">${pairingCopy[language].eyebrow}</span><h1>${title}</h1><p>${message}</p><p>${next}</p><small>${note}</small></main></body></html>`
  )
}

const escapeHTML = (value: string): string =>
  value.replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]!)

/** The gateway is up but the Host behind it did not hand over its page. */
export function unavailablePage(language: PageLanguage): string {
  const en = language === 'en'
  const title = en ? 'Your computer is not responding' : '电脑暂时没有响应'
  const message = en
    ? 'The remote connection is reachable, but DeepSeek Harness did not return a page. Make sure it is running on your computer, then try again.'
    : '远程连接是通的，但电脑上的 DeepSeek Harness 没有返回界面。请确认电脑仍在运行、会话没有退出，然后重试。'
  return (
    head(title, language, 'unavailable') +
    `<body><main class="card"><span class="eyebrow">${pairingCopy[language].eyebrow}</span><h1>${title}</h1><p>${message}</p><button type="button" onclick="location.reload()">${en ? 'Try again' : '重试'}</button></main></body></html>`
  )
}

/** Shown to outdated Android apps across LAN, public gateways, and self-hosted relays until updated. */
export function appUpgradeRequiredPage(
  installedVersion: string,
  minVersion: string,
  language: PageLanguage = 'zh',
): string {
  const en = language === 'en'
  const title = en ? 'App update required' : '需要更新 App'
  const message = en
    ? `This computer requires DSH Carry v${escapeHTML(minVersion)} or newer (installed: v${escapeHTML(installedVersion)}). Update in place to keep your paired devices and settings.`
    : `这台电脑上的插件需要 DSH Carry v${escapeHTML(minVersion)} 或更高版本（当前为 v${escapeHTML(installedVersion)}）。直接升级将保留已有配对和配置。`
  const updateLabel = en ? 'Update now' : '立即更新'
  const switchLabel = en ? 'Switch device' : '切换设备'
  const releases = JSON.stringify(ANDROID_APP_RELEASES_URL)
  return (
    head(title, language, 'upgrade') +
    `<body><main class="card"><span class="eyebrow">${pairingCopy[language].eyebrow}</span><h1>${title}</h1><p>${message}</p><button id="update" type="button">${updateLabel}</button><button id="hosts" class="secondary" type="button" hidden>${switchLabel}</button></main><script>(function(){var r=false,h=document.getElementById('hosts');function sync(){var b=window.dshCarryNative;if(!b)return;if(!r&&typeof b.reportBootState==='function'){r=true;try{b.reportBootState('{"stage":"ready"}')}catch(e){}}if(h&&typeof b.openHostList==='function')h.hidden=false;}document.getElementById('update').onclick=function(){var b=window.dshCarryNative;if(b&&typeof b.openAppUpdate==='function'){try{if(b.openAppUpdate())return;}catch(e){}}window.open(${releases},'_blank','noopener');};if(h)h.onclick=function(){try{window.dshCarryNative&&window.dshCarryNative.openHostList();}catch(e){}};window.addEventListener('dsh-rc-native-ready',sync);sync();})()</script></body></html>`
  )
}
