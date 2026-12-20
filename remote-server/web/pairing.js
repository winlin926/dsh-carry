// biome-ignore lint/suspicious/noRedundantUseStrict: This source is inlined into a classic browser script.
'use strict'

const $ = (id) => document.getElementById(id)
const TICKET = /^[A-Za-z0-9_-]{43}$/
const IDENTITY_KEY = /^[A-Za-z0-9_-]{40,120}$/
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const IDENTITY_STORAGE = 'dsh-pairing-identity'
const DEVICE_NAME_STORAGE = 'dsh-pairing-device-name'
const LANG_STORAGE = 'dsh-rc-language'

const copy = {
  title: ['DSH Remote 配对', 'Pair with DSH Remote'],
  scanTitle: ['等待配对二维码', 'Scan a pairing QR code'],
  scan: [
    '请在电脑的「远程控制 → 外网访问 → 自建服务器」中连接此服务器，等二维码上方显示「外网入口」后扫描配对二维码。',
    'In Remote Control on your computer, open Remote Access → Self-hosted server and connect this server, then scan the pairing QR code once it shows Public.',
  ],
  once: ['二维码在有效期内只能使用一次。', 'The QR code can be used once before it expires.'],
  deviceNameLabel: ['设备名称', 'Device name'],
  deviceNameHint: ['配对后将显示在电脑端「设备」列表中。', 'Shown under Devices on your computer after pairing.'],
  trust: [
    '服务器终止 TLS，运营者可能看到转发的内容。本服务不提供端到端加密。请只使用你信任的服务器。',
    'TLS terminates at the server. The operator may see forwarded content. This service does not provide end-to-end encryption. Use a server you trust.',
  ],
  confirmTitle: ['确认配对', 'Confirm pairing'],
  compare: [
    '请核对指纹与电脑端显示的一致。手机确认后，还须在电脑端点击「允许」。',
    'Compare the fingerprint with the one shown on your computer. After confirming on your phone, click Allow on your computer.',
  ],
  node: ['服务器', 'Server'],
  kind: ['类型', 'Type'],
  fingerprint: ['目标主机指纹', 'Computer fingerprint'],
  expiry: ['有效期', 'Expires at'],
  gateway: ['隧道网关', 'Tunnel gateway'],
  relay: ['自建服务器', 'Self-hosted server'],
  reject: ['拒绝', 'Reject'],
  approve: ['确认是本机', 'This is my computer'],
  retry: ['重试', 'Try again'],
  doneTitle: ['配对完成', 'Paired'],
  browser: ['网页浏览器', 'Web browser'],
  connecting: ['正在连接自建服务器…', 'Connecting to the self-hosted server…'],
  requesting: ['正在向电脑发起配对…', 'Requesting pairing with the computer…'],
  compareStatus: ['指纹一致时，点击「确认是本机」。', 'Confirm only if the fingerprints match.'],
  confirming: ['正在提交手机确认…', 'Sending your confirmation…'],
  rejecting: ['正在提交拒绝…', 'Sending your rejection…'],
  waiting: ['已在手机上确认，请在电脑端点击「允许」。', 'Confirmed on this phone. Click Allow on your computer.'],
  checking: ['正在查询原配对申请…', 'Checking the existing pairing request…'],
  checkFailed: [
    '暂时无法获取结果。请留在此页，网络恢复后点「重试」查询原申请。',
    'The result is unavailable. Stay on this page and tap Try again when your connection returns.',
  ],
  decisionPending: [
    '服务器尚未收到手机的选择，请核对指纹后重新确认或拒绝。',
    'The server has no decision from this phone yet. Compare the fingerprint, then confirm or reject.',
  ],
  opening: ['配对完成，正在打开电脑上的 DSH。', 'Paired. Opening DSH on your computer…'],
  expired: [
    '配对二维码或申请已失效。请在电脑上生成新二维码后扫描。',
    'This QR code or request is no longer valid. Generate a new QR code on your computer and scan it.',
  ],
  rejected: [
    '这次配对已被拒绝。需要连接时，请在电脑上生成新二维码。',
    'This request was rejected. Generate a new QR code on your computer when you want to connect.',
  ],
  invalid: [
    '无法识别这个二维码。请在电脑上生成新二维码后扫描。',
    'This QR code is invalid. Generate a new QR code on your computer and scan it.',
  ],
  nodeUnavailable: [
    '暂时无法连接自建服务器。请检查网络后重试。',
    'The self-hosted server is unreachable. Check your network and try again.',
  ],
  identityUnavailable: [
    '浏览器无法加载设备身份。请用支持 WebCrypto 和网站存储的浏览器重新扫码。',
    'This browser could not load its device identity. Scan again in a browser with WebCrypto and site storage enabled.',
  ],
  x25519Unavailable: [
    '当前浏览器不支持配对所需的 X25519 加密能力。请更新浏览器，或改用系统 Chrome / Safari 打开此配对链接。',
    'This browser does not support X25519 encryption required for pairing. Update your browser or open this link in system Chrome / Safari.',
  ],
  mismatch: [
    '主机指纹和二维码不一致。请在电脑上核对后重新扫码。',
    'The computer fingerprint differs from the QR code. Check it on your computer and scan again.',
  ],
  deviceMismatch: [
    '此浏览器的设备身份与现有授权不一致。请在电脑端「远程控制 → 设备」中核对。',
    'This browser has a different identity from the existing pairing. Check Devices under Remote Control on your computer.',
  ],
  hostOffline: [
    '电脑尚未连上自建服务器。请在电脑上确认已开启连接，再扫码。',
    'The computer is not connected to the self-hosted server yet. Make sure Remote Control is enabled on your computer, then scan again.',
  ],
  claimUnknown: [
    '未收到配对结果。请在电脑上检查待确认申请，拒绝这次旧申请（如有），再刷新二维码并重新扫码。',
    'No pairing result arrived. On your computer, decline this pending request if it appears, then refresh and scan the QR code.',
  ],
  deviceNameEmpty: ['请输入设备名称。', 'Enter a device name.'],
  deviceNameTooLong: ['设备名称不能超过 64 个字符。', 'Device name must be at most 64 characters.'],
  invalidRequest: [
    '设备名称或配对参数无效，请检查后重试。',
    'Invalid device name or pairing parameters. Check them and try again.',
  ],
  sessionMissing: [
    '双方已确认，但浏览器未取得这台电脑的访问权限。请在电脑上生成新二维码后扫描。',
    'Both devices approved pairing, but this browser could not access the computer. Generate a new QR code on your computer and scan it.',
  ],
  proofInvalid: [
    '无法验证此浏览器的配对身份。请刷新页面重试，仍失败时在电脑上重新生成二维码后扫描。',
    'This browser could not prove its pairing identity. Refresh and try again; if it still fails, generate a new QR code on your computer and scan it.',
  ],
}

function readStorage(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Ignore blocked storage.
  }
}

function initialLanguage() {
  const saved = readStorage(LANG_STORAGE)
  if (saved === 'zh' || saved === 'zh-CN') return 'zh-CN'
  if (saved === 'en') return 'en'
  return /^zh(?:-|$)/i.test(navigator?.language || '') ? 'zh-CN' : 'en'
}

let language = initialLanguage()
const t = (key) => copy[key][language === 'zh-CN' ? 0 : 1]
const DEVICE_NAME_MAX_CHARS = 64
const DEVICE_NAME_MAX_BYTES = 256

function utf8ByteLength(value) {
  let bytes = 0
  for (const char of value) {
    const point = char.codePointAt(0)
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4
  }
  return bytes
}

function deviceNameIssue(value) {
  if (!value) return 'deviceNameEmpty'
  if ([...value].length > DEVICE_NAME_MAX_CHARS || utf8ByteLength(value) > DEVICE_NAME_MAX_BYTES)
    return 'deviceNameTooLong'
  return null
}

const INVALID_APP_MODEL =
  /^(?:android|mobile|k|linux|unknown|generic|app|android app|firefox|chrome|safari|webkit|gecko|edge|opera|windows|mac|macintosh|iphone|ipad)(?:\s+[\d.]+)?$/i

function cleanReportedModel(value) {
  return typeof value === 'string' ? value.replace(/[^\p{L}\p{N} ._()+-]/gu, '').trim() : ''
}

function defaultDeviceName() {
  const ua = typeof navigator?.userAgent === 'string' ? navigator.userAgent : ''
  let nativeName = ''
  try {
    const bridge = typeof window !== 'undefined' ? window.dshCarryNative : undefined
    if (typeof bridge?.getDeviceName === 'function') {
      const value = bridge.getDeviceName()
      if (typeof value === 'string') nativeName = value
    }
  } catch {
    // Optional native device name.
  }
  // DshCarry's WebView/GeckoView UA contains Firefox; the app must be named by its real model only.
  if (nativeName.trim() || /\bDshCarry\b/i.test(ua)) {
    const hinted = cleanReportedModel(nativeName)
    const fromUa = cleanReportedModel(ua.match(/Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/i)?.[1] || '')
    const model = hinted || fromUa
    if (model && !INVALID_APP_MODEL.test(model)) return Array.from(model).slice(0, 64).join('')
    return 'Android App'
  }

  const uad = navigator?.userAgentData
  const platform = typeof uad?.platform === 'string' ? uad.platform : ''

  let device = ''
  if (/iPhone/i.test(ua)) device = 'iPhone'
  else if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && (navigator?.maxTouchPoints || 0) > 1)) device = 'iPad'
  else if (/Android/i.test(ua) || /Android/i.test(platform)) {
    const pixel = ua.match(/\b(Pixel\s[0-9A-Za-z]+(?:\s(?:Pro|XL|a))?)/i)
    device = pixel ? pixel[1].trim() : 'Android'
  } else if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) device = 'Mac'
  else if (/Win/i.test(platform) || /Windows/i.test(ua)) device = 'Windows'
  else if (/CrOS/i.test(ua)) device = 'Chromebook'
  else if (/Linux/i.test(platform) || /Linux/i.test(ua)) device = 'Linux'

  let browser = ''
  if (/MicroMessenger/i.test(ua)) browser = 'WeChat'
  else if (/Edg(?:A|iOS)?\//i.test(ua)) browser = 'Edge'
  else if (/Firefox|FxiOS/i.test(ua)) browser = 'Firefox'
  else if (/OPR\//i.test(ua)) browser = 'Opera'
  else if (/CriOS|Chrome/i.test(ua)) browser = 'Chrome'
  else if (/Safari/i.test(ua)) browser = 'Safari'

  if (device && browser) return `${device} · ${browser}`.slice(0, 64)
  if (device) return device.slice(0, 64)
  if (browser) return browser.slice(0, 64)
  return ''
}

function currentDeviceName() {
  const input = $('device-name')
  if (typeof input?.value === 'string') return input.value.trim()
  const saved = (readStorage(DEVICE_NAME_STORAGE) || '').trim()
  if (saved) return saved
  return defaultDeviceName() || t('browser')
}

function initDeviceNameField() {
  const input = $('device-name')
  if (!input) return
  const saved = (readStorage(DEVICE_NAME_STORAGE) || '').trim()
  const detected = defaultDeviceName()
  input.value = saved || detected || t('browser')
  if (typeof input.addEventListener === 'function') {
    input.addEventListener('input', () => {
      const value = input.value.trim()
      if (value) writeStorage(DEVICE_NAME_STORAGE, value)
      const confirmDevice = $('confirm-device')
      if (confirmDevice) confirmDevice.textContent = currentDeviceName()
    })
  }
}

let node
let expiresAt
let statusKey = ''
let statusKind

function setStatus(key, kind) {
  statusKey = key
  statusKind = kind
  const el = $('status')
  const text = key ? t(key) : ''
  if (el.textContent !== text) el.textContent = text
  el.className = 'status' + (kind ? ' ' + kind : '')
}

function renderLanguage() {
  document.documentElement.lang = language
  document.title = t('title')
  for (const element of document.querySelectorAll('[data-text]')) element.textContent = t(element.dataset.text)
  const toggle = $('language')
  toggle.lang = language === 'en' ? 'zh-CN' : 'en'
  toggle.textContent = language === 'en' ? '简体中文' : 'English'
  $('node-name').textContent = $('confirm-name').textContent = node?.name || t('node')
  $('confirm-type').textContent = t(node?.kind === 'gateway' ? 'gateway' : 'relay')
  const confirmDevice = $('confirm-device')
  if (confirmDevice) confirmDevice.textContent = currentDeviceName()
  $('expires').textContent = expiresAt
    ? new Date(expiresAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '—'
  setStatus(statusKey, statusKind)
}

$('language').onclick = () => {
  language = language === 'en' ? 'zh-CN' : 'en'
  writeStorage(LANG_STORAGE, language === 'zh-CN' ? 'zh' : 'en')
  renderLanguage()
}

function setDot(kind) {
  $('dot').className = 'dot' + (kind ? ' ' + kind : '')
}

function b64url(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromB64url(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function ulid() {
  let time = Date.now()
  let out = ''
  for (let i = 9; i >= 0; i -= 1) {
    out = CROCKFORD[time % 32] + out
    time = Math.floor(time / 32)
  }
  const random = crypto.getRandomValues(new Uint8Array(16))
  for (const byte of random) out += CROCKFORD[byte % 32]
  return out
}

async function loadIdentity() {
  const stored = localStorage.getItem(IDENTITY_STORAGE)
  if (stored) {
    try {
      const parsed = JSON.parse(stored)
      if (
        typeof parsed.deviceId === 'string' &&
        typeof parsed.identityKey === 'string' &&
        typeof parsed.privateKey === 'string' &&
        parsed.privateKey.length > 0
      )
        return parsed
    } catch {
      // Regenerate below.
    }
  }
  if (!crypto.subtle) throw new Error('当前浏览器不支持 WebCrypto，无法完成配对。')
  let keys
  try {
    keys = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])
  } catch {
    const failure = new Error('当前浏览器不支持 X25519，无法完成配对。')
    failure.code = 'X25519_UNAVAILABLE'
    throw failure
  }
  const spki = await crypto.subtle.exportKey('spki', keys.publicKey)
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keys.privateKey)
  const identity = {
    deviceId: ulid(),
    identityKey: b64url(new Uint8Array(spki)),
    privateKey: b64url(new Uint8Array(pkcs8)),
  }
  localStorage.setItem(IDENTITY_STORAGE, JSON.stringify(identity))
  return identity
}

function isBase64Url(value) {
  if (typeof value !== 'string' || value.length === 0 || !/^[A-Za-z0-9_-]+$/.test(value)) return false
  try {
    return b64url(fromB64url(value)) === value
  } catch {
    return false
  }
}

async function createPairingProof(identity, ticket) {
  const ownPrivate = await crypto.subtle.importKey(
    'pkcs8',
    fromB64url(identity.privateKey),
    { name: 'X25519' },
    false,
    ['deriveBits'],
  )
  const serverPublic = await crypto.subtle.importKey('spki', fromB64url(node.pairingKey), { name: 'X25519' }, false, [])
  const shared = await crypto.subtle.deriveBits({ name: 'X25519', public: serverPublic }, ownPrivate, 256)
  const hmacKey = await crypto.subtle.importKey('raw', shared, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const transcript = new TextEncoder().encode(
    `DSH-RELAY-PAIR-PROOF\0v=1\0${ticket}\0${identity.deviceId}\0${identity.identityKey}`,
  )
  const signature = await crypto.subtle.sign('HMAC', hmacKey, transcript)
  return b64url(new Uint8Array(signature))
}

function parseTicket() {
  if (!location.hash) return
  const params = new URLSearchParams(location.hash.slice(1))
  const ticket = params.get('ticket') || ''
  const hostIdentityKey = params.get('key') || ''
  if (
    params.get('v') !== '1' ||
    !TICKET.test(ticket) ||
    !IDENTITY_KEY.test(hostIdentityKey) ||
    b64url(fromB64url(hostIdentityKey)) !== hostIdentityKey
  )
    throw new Error(t('invalid'))
  return { ticket, hostIdentityKey }
}

async function fingerprintOf(identityKey) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', fromB64url(identityKey)))
  const fingerprint = Array.from(digest.subarray(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return { id: b64url(digest), fingerprint }
}

async function json(path, options) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)
  try {
    const response = await fetch(path, { ...options, signal: controller.signal })
    const body = await response.json().catch(() => null)
    if (!response.ok) {
      const error = new Error(body?.error?.message || `HTTP ${response.status}`)
      error.code = body?.error?.code
      throw error
    }
    return body
  } finally {
    clearTimeout(timeout)
  }
}

const resultMessages = {
  TICKET_INVALID: 'expired',
  TICKET_EXPIRED: 'expired',
  TICKET_USED: 'expired',
  PAIRING_NOT_FOUND: 'expired',
  PAIRING_EXPIRED: 'expired',
  PAIRING_REJECTED: 'rejected',
  PAIRING_TOKEN_INVALID: 'expired',
  PAIRING_TOKEN_REQUIRED: 'expired',
  HOST_OFFLINE: 'hostOffline',
  DEVICE_IDENTITY_MISMATCH: 'deviceMismatch',
  INVALID_IDENTITY_KEY: 'identityUnavailable',
  PAIRING_PROOF_INVALID: 'proofInvalid',
  INVALID_REQUEST: 'invalidRequest',
}

function resultMessage(error) {
  return Object.hasOwn(resultMessages, error?.code) ? resultMessages[error.code] : undefined
}

function showFailure(key) {
  $('confirm').hidden = true
  $('idle').hidden = false
  setStatus(key, 'bad')
}

function watchClaim(claim, target) {
  const path = '/v1/pairings/' + encodeURIComponent(claim.requestId)
  const headers = { 'x-pairing-token': claim.pairingToken }
  const approve = $('approve'),
    reject = $('reject'),
    retry = $('retry')
  let timer,
    busy = false,
    settled = false,
    queued,
    missedResponse = false

  function controls(canDecide, canRetry = false) {
    approve.disabled = reject.disabled = !canDecide
    retry.hidden = !canRetry
  }

  function stop(key) {
    settled = true
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('online', resume)
    controls(false)
    if (key !== 'opening') {
      showFailure(key)
      return
    }
    $('confirm').hidden = true
    $('done').hidden = false
    setStatus(key, 'ok')
    location.replace('/')
  }

  function schedule() {
    if (!document.hidden) timer = setTimeout(update, 1500)
  }

  function resume() {
    clearTimeout(timer)
    if (document.hidden) queued = undefined
    else void update()
  }

  async function update() {
    if (settled || busy || document.hidden) return
    clearTimeout(timer)
    const decision = queued
    queued = undefined
    busy = true
    let waiting = false
    try {
      const result = await (decision
        ? json(path + '/' + decision, { method: 'POST', headers })
        : json(path, { headers }))
      if (result?.requestId !== claim.requestId) throw new Error('Invalid pairing response')
      if (result.state === 'rejected') {
        stop('rejected')
        return
      }
      if (result.state === 'complete' && result.complete === true) {
        if (missedResponse) {
          // A completed request can only issue its cookie once. An older cookie may target another host.
          if (document.hidden) return
          const { hosts } = await json('/v1/hosts').catch((error) => {
            if (error.code === 'AUTH_REQUIRED') return { hosts: [] }
            throw error
          })
          if (!hosts?.some((h) => h.hostId === target.id)) {
            stop('sessionMissing')
            return
          }
        }
        stop('opening')
        return
      }
      switch (result.state) {
        case 'client_approved':
          queued = undefined
          controls(false)
          setStatus('waiting')
          break
        case 'pending':
        case 'host_approved':
          if (!queued) {
            controls(true)
            setStatus(missedResponse ? 'decisionPending' : 'compareStatus')
          }
          break
        default:
          throw new Error('Invalid pairing state')
      }
      missedResponse = false
      waiting = true
    } catch (error) {
      const terminal = resultMessage(error)
      if (terminal) {
        stop(terminal)
      } else {
        queued = undefined
        missedResponse = true
        controls(false, true)
        setStatus('checkFailed', 'bad')
      }
    } finally {
      busy = false
      if (!settled && queued) void update()
      else if (waiting) schedule()
    }
  }

  function decide(action) {
    if (approve.disabled || settled || document.hidden) return
    controls(false)
    queued = action
    setStatus(action === 'confirm' ? 'confirming' : 'rejecting')
    void update()
  }

  approve.onclick = () => decide('confirm')
  reject.onclick = () => decide('reject')
  retry.onclick = () => {
    if (retry.hidden || busy || settled || document.hidden) return
    controls(false)
    setStatus('checking')
    void update()
  }
  document.addEventListener('visibilitychange', resume)
  window.addEventListener('online', resume)
  controls(true)
  setStatus('compareStatus')
  schedule()
}

async function connect(context) {
  const retry = $('retry')
  retry.hidden = true
  retry.onclick = null
  setStatus('connecting')
  try {
    node = await json('/v1/config')
    if (!node || typeof node.name !== 'string' || !isBase64Url(node.pairingKey))
      throw new Error('Invalid self-hosted server configuration')
    setDot('ok')
    renderLanguage()
  } catch {
    setDot('bad')
    showFailure('nodeUnavailable')
    retry.onclick = () => connect(context)
    retry.hidden = false
    return
  }
  if (!context) {
    setStatus('')
    return
  }

  let identity, target
  try {
    identity = await loadIdentity()
    target = await fingerprintOf(context.hostIdentityKey)
  } catch (error) {
    showFailure(error?.code === 'X25519_UNAVAILABLE' ? 'x25519Unavailable' : 'identityUnavailable')
    return
  }
  const deviceName = currentDeviceName()
  const nameIssue = deviceNameIssue(deviceName)
  if (nameIssue) {
    showFailure(nameIssue)
    retry.hidden = false
    retry.onclick = () => {
      retry.hidden = true
      void connect(context)
    }
    return
  }
  $('idle').hidden = true
  $('confirm').hidden = false
  $('host-fp').textContent = target.fingerprint.toUpperCase().match(/.{4}/g).join('-')
  const confirmDevice = $('confirm-device')
  if (confirmDevice) confirmDevice.textContent = deviceName
  setStatus('requesting')

  let proof
  try {
    proof = await createPairingProof(identity, context.ticket)
  } catch (error) {
    showFailure(error?.name === 'NotSupportedError' ? 'x25519Unavailable' : 'identityUnavailable')
    return
  }

  let claim
  // Once the claim is sent, a reload must not submit the one-use ticket again.
  history.replaceState(null, '', location.pathname + location.search)
  try {
    claim = await json('/v1/pairings/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ticket: context.ticket,
        proof,
        client: { deviceId: identity.deviceId, name: deviceName, platform: 'web', identityKey: identity.identityKey },
      }),
    })
    if (
      typeof claim?.requestId !== 'string' ||
      !claim.requestId ||
      typeof claim.pairingToken !== 'string' ||
      !TICKET.test(claim.pairingToken) ||
      !Number.isSafeInteger(claim.expiresAt) ||
      claim.expiresAt <= 0
    )
      throw new Error('Invalid pairing claim')
  } catch (error) {
    showFailure(resultMessage(error) || 'claimUnknown')
    return
  }
  if (claim.host?.hostId !== target.id || claim.host.fingerprint !== target.fingerprint) {
    showFailure('mismatch')
    return
  }
  expiresAt = claim.expiresAt
  renderLanguage()
  watchClaim(claim, target)
}

async function start() {
  initDeviceNameField()
  renderLanguage()
  let context
  try {
    context = parseTicket()
  } catch {
    history.replaceState(null, '', location.pathname + location.search)
    showFailure('invalid')
    return
  }
  await connect(context)
}

start()
