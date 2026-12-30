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
  scanTitle: ['扫描配对二维码', 'Scan the Pairing Code'],
  scan: [
    '请在电脑上连接此服务器，再扫描电脑上的二维码。',
    'Connect to this server on your computer, then scan the QR code.',
  ],
  deviceNameLabel: ['设备名称', 'Device name'],
  deviceNameHint: ['显示在电脑的「设备」列表中。', 'Shown under Devices on your computer.'],
  trust: [
    '服务器可见转发内容。此连接不提供端到端加密。',
    'The server can see forwarded content. This connection isn’t end-to-end encrypted.',
  ],
  server: ['服务器', 'Server'],
  legacy: ['旧版连接', 'Legacy connection'],
  fingerprint: ['安全指纹', 'Security fingerprint'],
  expiry: ['有效至', 'Expires at'],
  gateway: ['外网', 'Public'],
  relay: ['自建服务器', 'Self-hosted'],
  reject: ['拒绝', 'Decline'],
  approve: ['确认指纹一致', 'Confirm Match'],
  retry: ['重试', 'Retry'],
  browser: ['网页浏览器', 'Web browser'],
  connecting: ['正在连接服务器', 'Connecting to Server'],
  requesting: ['正在请求配对', 'Requesting Access'],
  compare: ['核对安全指纹', 'Check the Security Fingerprint'],
  confirming: ['正在确认', 'Confirming'],
  rejecting: ['正在拒绝配对', 'Declining Request'],
  waiting: ['请在电脑上确认', 'Approve on Your Computer'],
  authority: ['配对后，此设备与电脑权限相同。', 'This device will have the same permissions as your computer.'],
  checking: ['正在检查配对结果', 'Checking Pairing Status'],
  checkFailed: ['暂时无法获取结果', 'Can’t Check Pairing Status'],
  stay: ['请留在此页，网络恢复后再试。', 'Stay on this page and retry when your network returns.'],
  decisionPending: ['请重新核对安全指纹', 'Check the Fingerprint Again'],
  opening: ['已连接', 'Connected'],
  expired: ['配对请求已失效', 'Pairing Request No Longer Valid'],
  rejected: ['配对已被拒绝', 'Pairing Declined'],
  invalid: ['二维码无效', 'Invalid QR Code'],
  rescan: ['请扫描电脑上的新二维码。', 'Scan a new QR code on your computer.'],
  nodeUnavailable: ['无法连接服务器', 'Can’t Connect to Server'],
  identityUnavailable: ['无法识别此设备', 'Can’t Identify This Device'],
  storage: ['请允许浏览器存储网站数据后重新扫码。', 'Allow this browser to store site data and scan again.'],
  browserUnsupported: ['浏览器不支持配对', 'Pairing Not Supported'],
  update: ['请更新浏览器或使用系统浏览器重新扫码。', 'Update your browser or scan again with the system browser.'],
  mismatch: ['安全指纹不一致', 'Fingerprint Mismatch'],
  deviceMismatch: ['设备与授权记录不符', 'Device Doesn’t Match'],
  review: ['请在电脑的「设备」列表中核对。', 'Check Devices on your computer.'],
  hostOffline: ['电脑未连接服务器', 'Computer Offline'],
  connect: ['请在电脑上开启连接后重新扫码。', 'Enable the connection on your computer and scan again.'],
  claimUnknown: ['未收到配对结果', 'No Pairing Result'],
  checkRequests: [
    '请在电脑上拒绝待处理的旧申请，再刷新二维码并重新扫码。',
    'Decline any pending request on your computer, then refresh the code and scan again.',
  ],
  deviceNameEmpty: ['请输入设备名称。', 'Enter a device name.'],
  deviceNameTooLong: ['设备名称不能超过 64 个字符。', 'Device name must be at most 64 characters.'],
  invalidRequest: ['配对请求无效', 'Invalid Pairing Request'],
  sessionMissing: ['浏览器未获得授权', 'Browser Not Authorized'],
  proofInvalid: ['无法验证此设备', 'Can’t Verify This Device'],
}

const hints = {
  scanTitle: 'scan',
  waiting: 'authority',
  checkFailed: 'stay',
  expired: 'rescan',
  rejected: 'rescan',
  invalid: 'rescan',
  identityUnavailable: 'storage',
  browserUnsupported: 'update',
  mismatch: 'rescan',
  deviceMismatch: 'review',
  hostOffline: 'connect',
  claimUnknown: 'checkRequests',
  invalidRequest: 'rescan',
  sessionMissing: 'rescan',
  proofInvalid: 'rescan',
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

const deviceNameField = $('device-name')

function initDeviceNameField() {
  deviceNameField.value = readStorage(DEVICE_NAME_STORAGE)?.trim() || defaultDeviceName() || t('browser')
  deviceNameField.oninput = () => {
    const value = deviceNameField.value.trim()
    if (value) writeStorage(DEVICE_NAME_STORAGE, value)
  }
}

let node
let expiresAt
let statusKey = 'connecting'

function renderStatus() {
  const deciding = statusKey === 'compare' || statusKey === 'decisionPending'
  const waiting = statusKey === 'waiting'
  const editing = statusKey === 'scanTitle' || statusKey === 'deviceNameEmpty' || statusKey === 'deviceNameTooLong'
  const busy = waiting || ['connecting', 'requesting', 'confirming', 'rejecting', 'checking'].includes(statusKey)
  const status = $('status')
  status.textContent = t(statusKey)
  status.className = deciding ? 'compare' : busy ? 'working' : statusKey === 'opening' ? 'connected' : ''
  $('detail').textContent = hints[statusKey] ? t(hints[statusKey]) : ''
  $('idle').hidden = !editing
  $('retry').hidden = !['nodeUnavailable', 'deviceNameEmpty', 'deviceNameTooLong', 'checkFailed'].includes(statusKey)
  $('trust').hidden = !deciding && statusKey !== 'scanTitle'
  $('confirm').hidden = !deciding && !waiting
  if (deciding) $('confirm').open = true
  $('actions').hidden = !deciding
  $('approve').disabled = $('reject').disabled = !deciding
}

function setStatus(key) {
  if (key === statusKey) return
  statusKey = key
  $('confirm').open = false
  renderStatus()
}

function renderLanguage() {
  document.documentElement.lang = language
  document.title = t('title')
  for (const element of document.querySelectorAll('[data-text]')) element.textContent = t(element.dataset.text)
  const toggle = $('language')
  toggle.lang = language === 'en' ? 'zh-CN' : 'en'
  toggle.textContent = language === 'en' ? '中文' : 'English'
  $('node-name').textContent = node?.name || ''
  $('confirm-type').textContent = t(node?.kind === 'gateway' ? 'gateway' : 'relay')
  $('legacy').hidden = node?.protocol !== 1
  $('expires').textContent = expiresAt
    ? new Date(expiresAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '—'
  renderStatus()
}

$('language').onclick = () => {
  language = language === 'en' ? 'zh-CN' : 'en'
  writeStorage(LANG_STORAGE, language === 'zh-CN' ? 'zh' : 'en')
  renderLanguage()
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

function watchClaim(claim, target) {
  const path = `/v1/pairings/${encodeURIComponent(claim.requestId)}`
  const headers = { 'x-pairing-token': claim.pairingToken }
  const approve = $('approve'),
    reject = $('reject'),
    retry = $('retry')
  let timer,
    busy = false,
    settled = false,
    queued,
    missedResponse = false

  function stop(key) {
    settled = true
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('online', resume)
    setStatus(key)
    if (key === 'opening') location.replace('/')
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
        ? json(`${path}/${decision}`, { method: 'POST', headers })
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
          setStatus('waiting')
          break
        case 'pending':
        case 'host_approved':
          if (!queued) {
            setStatus(missedResponse ? 'decisionPending' : 'compare')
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
        setStatus('checkFailed')
      }
    } finally {
      busy = false
      if (!settled && queued) void update()
      else if (waiting) schedule()
    }
  }

  function decide(action) {
    if (approve.disabled || settled || document.hidden) return
    queued = action
    setStatus(action === 'confirm' ? 'confirming' : 'rejecting')
    void update()
  }

  approve.onclick = () => decide('confirm')
  reject.onclick = () => decide('reject')
  retry.onclick = () => {
    if (retry.hidden || busy || settled || document.hidden) return
    setStatus('checking')
    void update()
  }
  document.addEventListener('visibilitychange', resume)
  window.addEventListener('online', resume)
  setStatus('compare')
  schedule()
}

async function connect(context) {
  const retry = $('retry')
  retry.onclick = null
  setStatus('connecting')
  try {
    node = await json('/v1/config')
    if (!node || typeof node.name !== 'string' || !isBase64Url(node.pairingKey))
      throw new Error('Invalid self-hosted server configuration')
    renderLanguage()
  } catch {
    setStatus('nodeUnavailable')
    retry.onclick = () => connect(context)
    return
  }
  if (!context) {
    setStatus('scanTitle')
    return
  }
  if (!crypto.subtle) return setStatus('browserUnsupported')

  let identity, target
  try {
    identity = await loadIdentity()
    target = await fingerprintOf(context.hostIdentityKey)
  } catch (error) {
    setStatus(error?.code === 'X25519_UNAVAILABLE' ? 'browserUnsupported' : 'identityUnavailable')
    return
  }
  const deviceName = deviceNameField.value.trim()
  const nameIssue = deviceNameIssue(deviceName)
  if (nameIssue) {
    setStatus(nameIssue)
    retry.onclick = () => connect(context)
    return
  }
  setStatus('requesting')

  let proof
  try {
    proof = await createPairingProof(identity, context.ticket)
  } catch (error) {
    setStatus(error?.name === 'NotSupportedError' ? 'browserUnsupported' : 'identityUnavailable')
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
    setStatus(resultMessage(error) || 'claimUnknown')
    return
  }
  if (claim.host?.hostId !== target.id || claim.host.fingerprint !== target.fingerprint) {
    setStatus('mismatch')
    return
  }
  $('confirm-device').textContent = deviceName
  $('confirm-name').textContent = claim.host.name
  $('host-fp').textContent = target.fingerprint
    .toUpperCase()
    .match(/.{4}/g)
    .join('-')
    .replace(/^(.{19})-/, '$1\n')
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
    setStatus('invalid')
    return
  }
  await connect(context)
}

start()
