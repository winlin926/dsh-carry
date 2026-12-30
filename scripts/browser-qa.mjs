// biome-ignore-all lint/performance/useDomNodeTextContent: Browser QA assertions inspect rendered visible text.
import assert from 'node:assert/strict'
import { createHash, X509Certificate } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
import { chromiumArgs, readConnection, waitForPairingQr } from './qa-panel.mjs'

const { values } = parseArgs({
  options: { 'run-directory': { type: 'string' }, 'tls-cert': { type: 'string' } },
  strict: false,
  allowPositionals: true,
})
const runDirectory = values['run-directory'] || 'smoke'
if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(runDirectory))
  throw new Error('Run directory must be a simple name within .qa')

const run = join(dirname(fileURLToPath(import.meta.url)), '..', '.qa', runDirectory)
const connection = readConnection(run)

/** Locate the certificate launch-qa passed to the isolated Host, for pinning only this QA endpoint. */
function qaCertificateFile(tls) {
  if (values['tls-cert']) return resolve(values['tls-cert'])
  if (tls.certFile) return tls.certFile
  const patchFile = join(run, 'home', 'profiles', 'web', 'cordis.patch.yml')
  if (!existsSync(patchFile)) return null
  const text = readFileSync(patchFile, 'utf8')
  const match = /certFile["']?\s*:\s*(?:"((?:\\.|[^"\\])*)"|'([^']*)'|([^\s,}\]]+))/.exec(text)
  if (!match) return null
  if (match[1] !== undefined) {
    try {
      return JSON.parse(`"${match[1]}"`)
    } catch {
      return match[1]
    }
  }
  return match[2] ?? match[3]
}

/** Chromium has no portable custom-CA flag: pin the SHA-256 SPKI of the QA leaf certificate instead. */
function qaCertificatePin(tls) {
  const certFile = qaCertificateFile(tls)
  if (!certFile || !existsSync(certFile))
    throw new Error('TLS QA requires the QA certificate: pass --tls-cert <path> or keep the isolated QA profile intact')
  const certificate = new X509Certificate(readFileSync(certFile))
  if (
    !certificate.checkHost(tls.hostname) ||
    Date.now() < Date.parse(certificate.validFrom) ||
    Date.now() >= Date.parse(certificate.validTo)
  )
    throw new Error(`QA certificate ${certFile} is not current for ${tls.hostname}`)
  return createHash('sha256')
    .update(certificate.publicKey.export({ type: 'spki', format: 'der' }))
    .digest('base64')
}

const tlsPin = connection.tls ? qaCertificatePin(connection.tls) : null

const screenshots = [
  'desktop-light',
  'desktop-dark',
  'desktop-nodes',
  'desktop-update',
  'phone-320-light',
  'phone-320-dark',
  'phone-390-light',
  'phone-390-dark',
]
for (const name of screenshots) rmSync(join(run, name + '.png'), { force: true })

const profileDir = mkdtempSync(join(tmpdir(), 'dsh-carry-qa-'))
const results = [],
  cacheRuns = [],
  captures = []
let context,
  phone,
  passed = false

const manageUrl = new URL('/api/dsh-remote-connect/manage', connection.url).href
const manage = async (action, fields = {}) => {
  const response = await context.request.post(manageUrl, {
    data: { action, ...fields },
    headers: { 'content-type': 'application/json' },
    timeout: 30_000,
  })
  assert.equal(response.status(), 200, `management ${action} failed: ${response.status()} ${await response.text()}`)
  return response.json()
}
const waitStatus = async (predicate, label, timeout = 15_000) => {
  const deadline = Date.now() + timeout
  let status
  while (Date.now() < deadline) {
    status = await manage('status')
    if (predicate(status)) return status
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error('status wait timed out: ' + label + ' last=' + JSON.stringify(status))
}
const dismissOnboarding = async (page) => {
  await page.waitForSelector('.dsrc-entry', { state: 'attached', timeout: 30_000 })
  for (let step = 0; step < 4; step++) {
    await page
      .waitForSelector('dialog[open] button, [role="presentation"] [role="dialog"] button', {
        state: 'visible',
        timeout: step === 0 ? 15_000 : 4000,
      })
      .catch(() => {})
    const actions = await page.evaluate(() =>
      [...document.querySelectorAll('dialog[open] button,[role="presentation"] [role="dialog"] button')]
        .filter((button) => button.getBoundingClientRect().width)
        .map((button) => ({
          name: button.getAttribute('aria-label') || button.textContent.trim(),
          text: button.closest('dialog,[role="dialog"]').innerText,
        })),
    )
    const action = actions.find((item) => /^(继续|Continue|关闭|Close)$/.test(item.name))
    if (!action) break
    await page.evaluate(
      (name) =>
        [...document.querySelectorAll('dialog[open] button,[role="presentation"] [role="dialog"] button')]
          .find(
            (button) =>
              (button.getAttribute('aria-label') || button.textContent.trim()) === name &&
              button.getBoundingClientRect().width,
          )
          ?.click(),
      action.name,
    )
    await page
      .waitForFunction(
        (text) =>
          ![...document.querySelectorAll('dialog[open],[role="presentation"] [role="dialog"]')].some(
            (dialog) => dialog.getBoundingClientRect().width && dialog.innerText === text,
          ),
        action.text,
        { timeout: 5000 },
      )
      .catch(() => {})
  }
}

const attachNetwork = async (page) => {
  const session = await context.newCDPSession(page)
  await session.send('Network.enable')
  const events = []
  for (const method of [
    'Network.requestWillBeSent',
    'Network.responseReceived',
    'Network.loadingFinished',
    'Network.loadingFailed',
    'Network.requestServedFromCache',
    'Network.webSocketCreated',
    'Network.webSocketHandshakeResponseReceived',
    'Network.webSocketClosed',
    'Network.webSocketFrameError',
  ])
    session.on(method, (params) => events.push({ method, params }))
  return {
    events,
    take() {
      return events.splice(0)
    },
  }
}
const pluginTraffic = (events) => {
  const requestById = new Map(),
    responseById = new Map(),
    finishedById = new Map(),
    failed = new Set(),
    cached = new Set(),
    webSockets = new Map()
  for (const event of events) {
    if (event.method === 'Network.requestWillBeSent') requestById.set(event.params.requestId, event.params.request.url)
    else if (event.method === 'Network.responseReceived') responseById.set(event.params.requestId, event.params)
    else if (event.method === 'Network.loadingFinished')
      finishedById.set(event.params.requestId, event.params.encodedDataLength)
    else if (event.method === 'Network.loadingFailed') failed.add(event.params.requestId)
    else if (event.method === 'Network.requestServedFromCache') cached.add(event.params.requestId)
    else if (event.method === 'Network.webSocketCreated')
      webSockets.set(event.params.requestId, {
        url: event.params.url,
        handshakeStatus: null,
        closed: false,
        error: null,
      })
    else if (event.method === 'Network.webSocketHandshakeResponseReceived') {
      const socket = webSockets.get(event.params.requestId)
      if (socket) socket.handshakeStatus = event.params.response?.status ?? null
    } else if (event.method === 'Network.webSocketClosed') {
      const socket = webSockets.get(event.params.requestId)
      if (socket) socket.closed = true
    } else if (event.method === 'Network.webSocketFrameError') {
      const socket = webSockets.get(event.params.requestId)
      if (socket) socket.error = event.params.errorMessage ?? 'WebSocket frame error'
    }
  }
  const wss = [...webSockets.values()].filter((socket) => socket.url.startsWith('wss:'))
  const resources = [...requestById]
    .filter(([, url]) => new URL(url).pathname.startsWith('/plugins/'))
    .map(([id, url]) => {
      const response = responseById.get(id)?.response
      return {
        url,
        status: response?.status ?? null,
        cacheControl: response?.headers['cache-control'] || '',
        disk: response?.fromDiskCache === true,
        cached: cached.has(id) || response?.fromPrefetchCache === true,
        bytes: finishedById.get(id) ?? 0,
        complete: finishedById.has(id),
        failed: failed.has(id),
      }
    })
  const largest = resources.reduce((result, row) => (row.bytes > (result?.bytes ?? 0) ? row : result), undefined)
  return {
    observedEvents: events.length,
    requests: resources.length,
    responses: resources.filter((row) => row.status !== null).length,
    completed: resources.filter((row) => row.complete).length,
    failed: resources.filter((row) => row.failed).length,
    networkBytes: resources.reduce((total, row) => total + row.bytes, 0),
    diskHits: resources.filter((row) => row.disk).length,
    cacheHits: resources.filter((row) => row.cached || row.disk).length,
    incomplete: resources.filter((row) => row.status !== null && !row.complete && !row.failed).length,
    statuses: resources.filter((row) => row.status !== 200).map((row) => ({ url: row.url, status: row.status })),
    largest: largest ? { revision: new URL(largest.url).searchParams.get('rev'), bytes: largest.bytes } : null,
    resources: resources.map(({ url, bytes, status, disk, cached, complete, failed }) => ({
      revision: new URL(url).searchParams.get('rev'),
      bytes,
      status,
      disk,
      cached,
      complete,
      failed,
    })),
    websocketUrls: wss.map((socket) => socket.url),
    websocketHandshakes: wss
      .filter((socket) => socket.handshakeStatus !== null)
      .map((socket) => ({ url: socket.url, status: socket.handshakeStatus })),
    websocketFailures: wss
      .filter((socket) => socket.error !== null || (socket.closed && socket.handshakeStatus !== 101))
      .map((socket) => ({ url: socket.url, status: socket.handshakeStatus, error: socket.error })),
    pendingWebSockets: wss.filter(
      (socket) => socket.handshakeStatus === null && !socket.closed && socket.error === null,
    ).length,
  }
}
const drainPluginTraffic = async (tracker, timeout = 10_000, requireWss = false) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const pending = pluginTraffic(tracker.events)
    const wssReady =
      !requireWss ||
      (pending.pendingWebSockets === 0 &&
        (pending.websocketHandshakes.some(({ status }) => status === 101) || pending.websocketFailures.length > 0))
    if (pending.requests > 0 && pending.incomplete === 0 && wssReady) return pluginTraffic(tracker.take())
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  return pluginTraffic(tracker.take())
}
const assertLargestBatchReused = (phase, visit, first) => {
  assert.ok(
    first.largest?.revision && first.largest.bytes > 1024 * 1024,
    'First visit did not fetch a large revisioned plugin batch: ' + JSON.stringify(first.largest),
  )
  const matching = visit.resources.filter((row) => row.revision === first.largest.revision)
  const transferred = matching.reduce((total, row) => total + row.bytes, 0)
  assert.ok(
    transferred < first.largest.bytes / 2,
    `${phase} downloaded the largest plugin batch again (${transferred}/${first.largest.bytes} bytes)`,
  )
}
const awaitApplication = async (page) => {
  await page.waitForFunction(
    () => {
      const root = document.getElementById('root')
      return (
        !!root &&
        !!document.querySelector('button.dsrc-entry') &&
        !root.innerText.includes('Loading plugins') &&
        !root.innerText.includes('正在加载插件') &&
        !root.querySelector('[data-dsh-boot]')
      )
    },
    undefined,
    { timeout: 30_000 },
  )
}
const layout = async (page, name, width = 1280) => {
  await page.bringToFront()
  await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 })
  const settled = () =>
    page.waitForFunction(
      () =>
        [...document.querySelectorAll('.dsrc-dialog[open]')].every((panel) =>
          panel
            .getAnimations({ subtree: true })
            .every(
              (animation) =>
                animation.playState !== 'running' || !Number.isFinite(animation.effect.getComputedTiming().endTime),
            ),
        ),
      undefined,
      { timeout: 5000 },
    )
  for (let attempt = 0; ; attempt++) {
    try {
      await settled()
      break
    } catch (error) {
      if (attempt === 2) throw error
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
  const geometry = await page.evaluate(() => {
    const panel = document.querySelector('.dsrc-dialog[open]'),
      box = panel?.getBoundingClientRect()
    const close = panel?.querySelector('.dsrc-close'),
      style = close && getComputedStyle(close)
    const luminance = (value) => {
      const scale = value.startsWith('color(') ? 1 : 255
      return value
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map((channel) => Number(channel) / scale)
        .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4))
        .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0)
    }
    const foreground = style ? luminance(style.color) : 0
    const background = panel ? luminance(getComputedStyle(panel).backgroundColor) : 0
    const body = panel?.querySelector('.dsrc-desktop-body') ?? panel
    return {
      closeContrast: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05),
      width: innerWidth,
      overflow:
        document.documentElement.scrollWidth > innerWidth + 1 || (body && body.scrollWidth > body.clientWidth + 1),
      inside: !!box && box.x >= -1 && box.right <= innerWidth + 1,
      entries: document.querySelectorAll('.dsrc-entry').length,
    }
  })
  assert.ok(width === 1280 ? geometry.width >= 960 : Math.abs(geometry.width - width) <= 1, name + ': viewport changed')
  assert.equal(geometry.overflow, false, name + ': horizontal overflow')
  assert.equal(geometry.inside, true, name + ': dialog outside viewport')
  assert.equal(geometry.entries, 1, name + ': duplicate entry')
  assert.ok(geometry.closeContrast >= 4.5, name + ': close button contrast')
  await page.screenshot({ path: join(run, name + '.png') })
  captures.push(name + '.png')
  results.push(name)
  console.log('PASS', name)
}
try {
  context = await chromium.launchPersistentContext(profileDir, {
    headless: true,
    locale: 'zh-CN',
    viewport: { width: 1280, height: 900 },
    args: chromiumArgs(tlsPin),
  })
  context.setDefaultTimeout(15_000)
  context.setDefaultNavigationTimeout(30_000)
  const desktop = context.pages()[0] ?? (await context.newPage())

  await desktop.goto(connection.url)
  await dismissOnboarding(desktop)
  await manage('stop')
  await manage('keepAwake', { enabled: false })
  await manage('preferences', { mode: 'lan', publicUrl: '' })
  if ((await manage('status')).devices.length) {
    await manage('revokeAll')
    await waitStatus((status) => status.devices.length === 0, 'devices revoked')
  }
  await desktop.locator('button.dsrc-entry').click()
  await desktop.waitForSelector('.dsrc-dialog[open] .dsrc-host[data-state="off"] .dsrc-power', {
    state: 'visible',
    timeout: 10_000,
  })
  const emptyText = await desktop.locator('.dsrc-dialog[open]').innerText()
  assert.match(emptyText, /尚未配对设备|开启连接后，用手机扫码配对/)
  await desktop.locator('.dsrc-dialog[open] .dsrc-power').click()
  await desktop.waitForSelector('.dsrc-dialog[open] .dsrc-host[data-state="ready"]', {
    state: 'visible',
    timeout: 20_000,
  })
  await waitForPairingQr(desktop)
  const started = await waitStatus((status) => status.enabled && status.links?.length && status.gatewayPort, 'enabled')
  const gatewayOrigin = new URL(started.links[0].url).origin
  const link = started.links[0].url
  const qr = await desktop.evaluate(() => {
    const img = document.querySelector('.dsrc-dialog[open] .dsrc-qr-code img')
    const panel = document.querySelector('.dsrc-dialog[open]')
    return {
      complete: img.complete,
      naturalWidth: img.naturalWidth,
      steps:
        panel.innerText.includes('手机扫码') &&
        panel.innerText.includes('电脑允许') &&
        panel.innerText.includes('浏览器续聊'),
    }
  })
  assert.ok(qr.complete && qr.naturalWidth > 0, 'QR code image did not render')
  assert.equal(qr.steps, true, 'three-step empty-state guide missing')
  if (connection.tls) {
    assert.ok(
      Number.isInteger(started.gatewayPort) && started.gatewayPort === connection.tls.gatewayPort,
      'TLS gateway port changed',
    )
    assert.ok(
      started.links.every(
        (item) => new URL(item.url).hostname === connection.tls.hostname && new URL(item.url).protocol === 'https:',
      ),
      'TLS pairing links must use the trusted DNS name',
    )
    assert.equal(started.lanTls?.origin, gatewayOrigin, 'TLS status must advertise the active LAN HTTPS origin')
    assert.ok(!started.lanTls?.error, 'TLS status reported an error')
  }
  results.push('production management and LAN startup')
  await desktop.emulateMedia({ colorScheme: 'light' })
  await layout(desktop, 'desktop-light')
  await desktop.emulateMedia({ colorScheme: 'dark' })
  await layout(desktop, 'desktop-dark')
  await desktop.emulateMedia({ colorScheme: 'light' })

  phone = await context.newPage()
  await phone.setViewportSize({ width: 390, height: 844 })
  await phone.emulateMedia({ colorScheme: 'light' })
  const phoneTracker = await attachNetwork(phone)
  await phone.goto(link)
  await phone.waitForFunction(() => document.getElementById('state')?.textContent.includes('等待电脑确认'), undefined, {
    timeout: 10_000,
  })
  await desktop.bringToFront()
  const approveButton = desktop.locator('.dsrc-dialog[open] .dsrc-device-row.is-pending .dsrc-pending-btn.is-approve')
  await approveButton.waitFor({ state: 'visible', timeout: 10_000 })
  await approveButton.click()
  await phone.bringToFront()
  await phone.waitForURL((url) => new URL(url).pathname === '/', { timeout: 15_000 })
  const firstReadyStartedAt = Date.now()
  await awaitApplication(phone)
  const firstReadyMs = Date.now() - firstReadyStartedAt
  await dismissOnboarding(phone)
  const firstVisit = await drainPluginTraffic(phoneTracker, 10_000, Boolean(connection.tls))
  assert.ok(
    firstVisit.requests > 0 && firstVisit.networkBytes > 0,
    'First visit did not fetch measurable plugin resources',
  )
  assert.ok(
    firstVisit.incomplete === 0 && firstVisit.failed === 0,
    'First-visit plugin network events were incomplete or failed: ' + JSON.stringify(firstVisit.statuses),
  )
  if (connection.tls) {
    const security = await phone.evaluate(() => ({
      protocol: location.protocol,
      secure: isSecureContext,
      host: location.host,
    }))
    assert.deepEqual(
      security,
      { protocol: 'https:', secure: true, host: `${connection.tls.hostname}:${connection.tls.gatewayPort}` },
      'LAN page must use the validated TLS origin',
    )
    assert.ok(firstVisit.websocketUrls.length > 0, 'No WSS connection was observed')
    assert.ok(
      firstVisit.websocketHandshakes.some(({ status }) => status === 101),
      'No accepted WSS handshake was observed',
    )
    results.push('trusted LAN HTTPS, secure context, and WSS carrier')
  } else {
    const security = await phone.evaluate(() => ({ protocol: location.protocol, secure: isSecureContext }))
    assert.equal(security.secure, security.protocol === 'https:')
  }
  cacheRuns.push({ phase: 'first-visit', readyMs: firstReadyMs, ...firstVisit })
  results.push('QR approval and current Host mobile application ready')
  console.log('PASS pairing and Host application ready')
  const revisitStartedAt = Date.now()
  await phone.reload()
  await awaitApplication(phone)
  const revisitReadyMs = Date.now() - revisitStartedAt
  const sameTabVisit = await drainPluginTraffic(phoneTracker, 10_000, Boolean(connection.tls))
  assertLargestBatchReused('Same-tab revisit', sameTabVisit, firstVisit)
  cacheRuns.push({ phase: 'same-tab-revisit', readyMs: revisitReadyMs, ...sameTabVisit })
  await phone.close()
  phone = await context.newPage()
  await phone.setViewportSize({ width: 390, height: 844 })
  await phone.emulateMedia({ colorScheme: 'light' })
  const reopenTracker = await attachNetwork(phone)
  const reopenStartedAt = Date.now()
  await phone.goto(new URL('/', started.links[0].url).href)
  await awaitApplication(phone)
  const reopenReadyMs = Date.now() - reopenStartedAt
  const reopenedVisit = await drainPluginTraffic(reopenTracker, 10_000, Boolean(connection.tls))
  assertLargestBatchReused('Tab-close reopen', reopenedVisit, firstVisit)
  cacheRuns.push({ phase: 'tab-close-reopen', readyMs: reopenReadyMs, ...reopenedVisit })
  if (connection.tls) {
    assert.ok(cacheRuns.at(-1).websocketUrls.length > 0, 'WSS carrier was not restored after tab re-entry')
    assert.ok(
      cacheRuns.at(-1).websocketHandshakes.some(({ status }) => status === 101),
      'WSS carrier handshake did not succeed after tab re-entry',
    )
  }
  console.log('CACHE', JSON.stringify({ runs: cacheRuns, browserProcessRestart: 'manual' }))
  await dismissOnboarding(phone)

  await desktop.bringToFront()
  const pairedDevice = desktop.locator('.dsrc-dialog[open] .dsrc-device-row:not(.is-pending)')
  await pairedDevice.hover()
  const renameButton = pairedDevice.locator('.dsrc-icon-btn[title="重命名"]')
  await renameButton.waitFor({ state: 'visible', timeout: 10_000 })
  await renameButton.click()
  const renameInput = desktop.locator('.dsrc-rename')
  await renameInput.waitFor({ state: 'visible' })
  assert.ok(
    await pairedDevice.locator('.dsrc-device-right[hidden]').evaluate((el) => getComputedStyle(el).display === 'none'),
    'device actions visible while renaming',
  )
  await renameInput.fill('中文测试设备')
  await renameInput.evaluate((input) => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
  })
  assert.equal(await desktop.locator('.dsrc-rename').count(), 1, 'IME Enter committed the name')
  await renameInput.press('Enter')
  await desktop.waitForFunction(
    () =>
      [...document.querySelectorAll('.dsrc-device-info strong')].some((node) =>
        node.textContent.includes('中文测试设备'),
      ),
    undefined,
    { timeout: 10_000 },
  )
  results.push('composition Enter ignored; ordinary Enter saves')
  await manage('preferences', { publicUrl: 'https://smoke.example.com' })
  await desktop.locator('.dsrc-devices-menu-btn').click()
  await desktop.locator('.dsrc-fp-toggle').click()
  await desktop.waitForSelector('.dsrc-fp-inline code', { state: 'visible' })
  assert.equal(await desktop.locator('.dsrc-fp-inline code').textContent(), started.node.fingerprintGroups)
  await desktop.locator('.dsrc-devices-menu-btn').click()
  await desktop.locator('.dsrc-fp-toggle').click()
  await desktop.waitForSelector('.dsrc-fp-inline code', { state: 'hidden' })
  await desktop.locator('.dsrc-host-name').click()
  await desktop.waitForSelector('.dsrc-host-input:focus', { state: 'visible' })
  await desktop.locator('.dsrc-host-input').press('Escape')
  await desktop.waitForSelector('.dsrc-host-name:focus', { state: 'visible' })
  await desktop.locator('#dsrc-tab-connect').press('ArrowRight')
  await desktop.waitForSelector('#dsrc-tab-public[aria-selected="true"]:focus', { state: 'visible' })
  await desktop.locator('[data-net-method="domain"]').click()
  await desktop.waitForSelector('[data-net-row="domain"] input[type="url"]', { state: 'visible' })
  await desktop.locator('.dsrc-port-chip').click()
  await desktop.waitForSelector('.dsrc-port-input:focus', { state: 'visible' })
  await desktop.locator('.dsrc-port-input').press('Escape')
  await desktop.waitForSelector('.dsrc-port-chip:focus', { state: 'visible' })
  await desktop.locator('#dsrc-tab-connect').click()
  await desktop.waitForSelector('.dsrc-copy-link', { state: 'visible' })
  await desktop.evaluate(() => {
    if (navigator.clipboard)
      Object.defineProperty(navigator.clipboard, 'writeText', {
        configurable: true,
        value: async () => {
          throw new Error('clipboard denied')
        },
      })
    document.execCommand = () => false
  })
  await desktop.locator('.dsrc-copy-link').click()
  await desktop.waitForSelector('.dsrc-copy-fallback', { state: 'visible' })
  assert.equal(await desktop.locator('.dsrc-copy-fallback').inputValue(), link)
  results.push('copy fallback preserves the requested pairing link')
  await desktop.evaluate(() => {
    const transport = window.__DSH_TRANSPORT__ ?? {}
    window.__DSH_TRANSPORT__ = transport
    const original = transport.fetch ?? window.fetch
    const state = {
      held: false,
      released: false,
      resume: null,
      restore: () => {
        transport.fetch = original
      },
    }
    window.__qaPoll = state
    transport.fetch = async (input, init) => {
      const response = await original(input, init)
      if (!state.held && JSON.parse(init?.body || '{}').action === 'status') {
        state.held = true
        await new Promise((resolve) => {
          state.resume = () => {
            state.released = true
            resolve()
          }
        })
      }
      return response
    }
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await desktop.waitForFunction(() => window.__qaPoll.held, undefined, { timeout: 5000 })
  await desktop.locator('.dsrc-switch-label').click()
  await desktop.waitForFunction(
    () =>
      document.querySelector('.dsrc-switch-label input')?.checked &&
      !document.querySelector('.dsrc-switch-label input')?.disabled,
    undefined,
    { timeout: 15_000 },
  )
  await desktop.evaluate(() => {
    window.__qaPoll.resume()
    window.__qaPoll.restore()
  })
  await desktop.waitForFunction(() => window.__qaPoll.released, undefined, { timeout: 5000 })
  assert.equal(await desktop.locator('.dsrc-switch-label input').isChecked(), true)
  await desktop.locator('.dsrc-switch-label').click()
  await waitStatus((status) => status.keepAwake === false, 'keep-awake restored after polling check')
  results.push('late status response cannot overwrite a saved preference')

  const previewPath = '/rc/workspace-file?p=' + encodeURIComponent(connection.preview)
  const opened = await phone.evaluate(async (path) => {
    const response = await fetch(path)
    return { status: response.status, body: await response.text(), url: response.url }
  }, previewPath)
  assert.equal(opened.status, 200)
  assert.ok(opened.body.includes('隔离文件预览通过'))
  const capability = opened.url
  const text = await phone.evaluate(async (path) => {
    const response = await fetch(path)
    return { status: response.status, body: await response.text() }
  }, '/rc/workspace-file?p=' + encodeURIComponent(connection.text))
  assert.equal(text.body, '隔离文本预览通过')
  results.push('sandboxed HTML and streamed text preview')
  await phone.bringToFront()
  const drawerOpener = phone.locator('[data-sidebar-opener]')
  if ((await drawerOpener.count()) && (await drawerOpener.isVisible())) await drawerOpener.click()
  await phone.locator('button.dsrc-entry').waitFor({ state: 'visible', timeout: 5000 })
  await phone.locator('button.dsrc-entry').click()
  await phone.waitForSelector('.dsrc-dialog[open] .dsrc-mobile-center', { state: 'visible', timeout: 10_000 })
  for (const width of [320, 390]) {
    await phone.setViewportSize({ width, height: 844 })
    for (const theme of ['light', 'dark']) {
      await phone.emulateMedia({ colorScheme: theme })
      await layout(phone, `phone-${width}-${theme}`, width)
      const routePicker = phone.locator('.dsrc-mobile-center [data-action="choose-browser-route"]')
      if ((await routePicker.getAttribute('aria-expanded')) === 'false') await routePicker.click()
      const targets = await phone
        .locator('.dsrc-mobile-center [data-line]')
        .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height))
      assert.ok(targets.length === 2 && targets.every((height) => height >= 44), 'route preference touch targets')
    }
  }
  const moreSettings = phone.locator('.dsrc-dialog[open] [data-section="mobile-more"] > summary')
  await moreSettings.click()
  const mobile = await phone.evaluate(() => {
    const dialog = document.querySelector('.dsrc-dialog[open]')
    return {
      hasKeepAwake: !!dialog.querySelector('input[data-action="toggle-keep-awake"]'),
      version: dialog.querySelector('details[open] .dsrc-m-version')?.textContent,
      hasUpdateControls: !!dialog.querySelector('[data-section="host"], button.dsrc-ver-pill, .dsrc-power'),
      shown: dialog.innerText.includes('电脑防休眠'),
    }
  })
  assert.equal(mobile.hasKeepAwake, true, 'phone keep-awake switch missing')
  assert.equal(mobile.shown, true, 'phone keep-awake label missing')
  assert.equal(mobile.version, `v${connection.artifact.version}`, 'phone shows the installed plugin version')
  assert.equal(mobile.hasUpdateControls, false, 'phone remote panel must not render local-only controls')
  results.push('phone panel hides local-only update and power controls')
  await phone.emulateMedia({ colorScheme: 'light' })

  await desktop.bringToFront()
  await desktop.locator('.dsrc-dialog[open] .dsrc-switch-label').click()
  await waitStatus((status) => status.keepAwake === true && status.keepAwakeState?.active === true, 'keep-awake active')
  await desktop.waitForFunction(
    () => document.querySelector('.dsrc-dialog[open] [data-section="keep-awake"]')?.dataset.active === 'true',
    undefined,
    { timeout: 10_000 },
  )
  await phone.waitForFunction(
    () =>
      document.querySelector('.dsrc-dialog[open] input[data-action="toggle-keep-awake"]')?.checked === true &&
      !document.querySelector('.dsrc-dialog[open] input[data-action="toggle-keep-awake"]')?.disabled,
    undefined,
    { timeout: 10_000 },
  )
  assert.equal((await manage('status')).keepAwakeState?.supported, true)
  await phone.bringToFront()
  await dismissOnboarding(phone)
  await phone.locator('.dsrc-dialog[open] label.dsrc-m-row:has(input[data-action="toggle-keep-awake"])').click()
  await waitStatus(
    (status) => status.keepAwake === false && status.keepAwakeState?.active === false,
    'keep-awake released from phone',
  )
  await desktop.waitForFunction(
    () =>
      document.querySelector('.dsrc-dialog[open] [data-section="keep-awake"] input[data-action="toggle-keep-awake"]')
        ?.checked === false,
    undefined,
    { timeout: 10_000 },
  )
  results.push('keep-awake toggles from desktop and phone and stays in sync')

  await desktop.bringToFront()
  await desktop.locator('.dsrc-dialog[open] .dsrc-power').click()
  await desktop.waitForSelector('.dsrc-dialog[open] .dsrc-host[data-state="off"]', {
    state: 'visible',
    timeout: 15_000,
  })
  await waitStatus((status) => status.enabled === false, 'connection closed')
  await phone.waitForFunction(
    () =>
      document.getElementById('dsh-rc-connection-status')?.textContent?.includes('连接中') ||
      document.body.innerText.includes('正在重连'),
    undefined,
    { timeout: 15_000 },
  )
  await desktop.locator('.dsrc-dialog[open] .dsrc-power').click()
  await desktop.waitForSelector('.dsrc-dialog[open] .dsrc-host[data-state="ready"]', {
    state: 'visible',
    timeout: 20_000,
  })
  await waitForPairingQr(desktop)
  const reopened = await waitStatus((status) => status.enabled && status.devices.length === 1, 're-enabled')
  assert.equal(reopened.devices[0].online !== undefined, true)
  await phone.waitForFunction(() => !document.getElementById('dsh-rc-connection-status'), undefined, {
    timeout: 20_000,
  })
  results.push('closing connection shows phone reconnect notice; re-enabling restores QR and keeps saved device')

  await phone.bringToFront()
  const device = (await manage('status')).devices.find((row) => row.name === '中文测试设备')
  assert.ok(device, 'renamed device missing')
  await manage('revoke', { id: device.id })
  await phone.waitForFunction(() => !!document.getElementById('dsh-rc-disconnected'), undefined, { timeout: 10_000 })
  assert.equal(
    await phone.evaluate(async () => {
      const response = await fetch('/api/dsh-remote-connect/manage', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"action":"status"}',
      })
      return response.status
    }),
    403,
  )
  assert.equal(await phone.evaluate(async (path) => (await fetch(path)).status, new URL(capability).pathname), 404)
  results.push('revocation blocks management and preview immediately')
  await manage('stop')
  await manage('preferences', { mode: 'public', publicUrl: 'https://smoke.example.com' })

  await desktop.bringToFront()
  await desktop.locator('#dsrc-tab-public').click()
  await desktop.locator('[data-net-method="relay"]').click()
  const relayDrawer = '[data-net-row="relay"] .dsrc-net-drawer'
  const relayInput = `${relayDrawer} input[type="url"]`
  const addServer = `${relayDrawer} button[type="submit"]`
  await desktop.waitForSelector(relayInput, { state: 'visible', timeout: 20_000 })
  const nodesUi = await desktop.evaluate(() => {
    const row = document.querySelector('[data-net-row="relay"]')
    return {
      heading: row.querySelector('.dsrc-net-row-title span')?.textContent,
      count: row.querySelectorAll('.dsrc-slim-node-wrap').length,
      addLabel: row.querySelector('input[type="url"]')?.getAttribute('aria-label'),
      trust: row.querySelector('.dsrc-drawer-trust')?.textContent,
    }
  })
  assert.equal(nodesUi.heading, '自建服务器', 'server section heading')
  assert.equal(nodesUi.addLabel, '自建服务器地址', 'server address label')
  assert.equal(nodesUi.count, 0, 'isolated run must start without public nodes')
  assert.match(nodesUi.trust, /请只添加你信任的节点/, 'empty server list trust notice')
  await desktop.locator(relayInput).fill('http://127.0.0.1:1')
  await desktop.locator(addServer).click()
  await desktop.waitForSelector(`${relayDrawer} .dsrc-error`, { state: 'visible', timeout: 5000 })
  assert.equal(
    await desktop.locator('[data-net-row="relay"] .dsrc-error').first().textContent(),
    '自建服务器必须使用 https:// 地址。',
  )
  await desktop.locator(relayInput).fill('https://127.0.0.1:1')
  await desktop.locator(addServer).click()
  await desktop.waitForFunction(
    () =>
      /无法连接自建服务器|探测超时/.test(
        document.querySelector('[data-net-row="relay"] .dsrc-error')?.textContent ?? '',
      ),
    undefined,
    { timeout: 30_000 },
  )
  assert.equal(
    await desktop.locator('[data-net-row="relay"] .dsrc-slim-node-wrap').count(),
    0,
    'failed detection must not save a node',
  )
  await desktop.bringToFront()
  await desktop.locator(relayDrawer).scrollIntoViewIfNeeded()
  await layout(desktop, 'desktop-nodes')
  results.push('public node section rejects non-https and unreachable nodes without saving')

  await desktop.evaluate(() => {
    const transport = window.__DSH_TRANSPORT__ ?? {}
    window.__DSH_TRANSPORT__ = transport
    const original = transport.fetch ?? window.fetch.bind(window)
    const now = Date.now()
    const v2Node = {
      id: 'qa-public-node-v2',
      url: 'https://node-a.example.com',
      kind: 'service',
      name: '合成节点甲',
      version: '0.6.0',
      protocol: 2,
      capabilities: ['pairing', 'cache', 'official-ui'],
      node: {
        id: 'H_lyxbdXZlbAV90iARzG7fkrZnsuyxzJkzSvszJvqjw',
        fingerprint: '1ff972c5b7576656c057dd22011cc6ed',
        publicKey: 'MCowBQYDK2VwAyEAhB5bvZ68TbxSswTirxsF5fKC56S3yN_xSFV5gQzlYzM',
      },
      hostId: null,
      fingerprint: null,
      addedAt: now - 60_000,
      lastCheckAt: now,
      lastCheckOk: true,
      lastCheckError: null,
      pending: false,
      identityChange: null,
    }
    const v1Node = {
      id: 'qa-public-node-v1',
      url: 'https://node-b.example.com',
      kind: 'service',
      name: '合成节点乙',
      version: '0.5.0',
      protocol: 1,
      capabilities: ['pairing'],
      node: null,
      hostId: 'A'.repeat(43),
      fingerprint: '0'.repeat(32),
      addedAt: now - 120_000,
      lastCheckAt: now,
      lastCheckOk: true,
      pending: false,
    }
    window.__qaPublicNodes = {
      injected: false,
      restore: () => {
        transport.fetch = original
      },
    }
    transport.fetch = async (input, init = {}) => {
      const response = await original(input, init)
      let payload
      try {
        payload = JSON.parse(init.body || '{}')
      } catch {
        return response
      }
      if (payload.action !== 'status') return response
      const data = await response.clone().json()
      const panel = data?.publicNodes ?? data?.data?.publicNodes
      if (!panel || !Array.isArray(panel.list)) return response
      panel.list = [...panel.list.filter((node) => !String(node.id).startsWith('qa-public-node-')), v2Node, v1Node]
      panel.current = null
      panel.pendingReview = false
      window.__qaPublicNodes.injected = true
      return new Response(JSON.stringify(data), {
        status: response.status,
        statusText: response.statusText,
        headers: { 'content-type': 'application/json' },
      })
    }
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await desktop
    .waitForFunction(() => window.__qaPublicNodes?.injected, undefined, { timeout: 10_000 })
    .catch(async () => {
      const panel = await desktop.evaluate(
        () => document.querySelector('.dsrc-dialog[open]')?.innerText?.slice(0, 600) ?? '',
      )
      throw new Error(
        'status response does not expose publicNodes.list for synthetic node assertion: ' + JSON.stringify(panel),
      )
    })
  await desktop.waitForFunction(
    () => document.querySelectorAll('[data-net-row="relay"] .dsrc-slim-node-wrap').length >= 2,
    undefined,
    { timeout: 10_000 },
  )
  {
    const nodesV2 = await desktop.evaluate(() => ({
      rows: [...document.querySelectorAll('[data-net-row="relay"] .dsrc-slim-node-wrap')].map((node) => node.innerText),
      panel: document.querySelector('.dsrc-dialog[open]')?.innerText ?? '',
      section: document.querySelector('[data-net-row="relay"] .dsrc-net-drawer')?.innerText ?? '',
    }))
    const v2Row = nodesV2.rows.find((row) => row.includes('合成节点甲'))
    const v1Row = nodesV2.rows.find((row) => row.includes('合成节点乙'))
    assert.ok(v2Row, 'v2 node row missing: ' + JSON.stringify(nodesV2.section))
    assert.ok(v1Row, 'v1 node row missing: ' + JSON.stringify(nodesV2.section))
    assert.ok(
      v2Row.includes('1FF9-72C5-B757-6656-C057-DD22-011C-C6ED'),
      `v2 fingerprint groups missing: ${JSON.stringify(v2Row)}`,
    )
    assert.ok(/v2/.test(v2Row), `v2 protocol tag missing: ${JSON.stringify(v2Row)}`)
    assert.ok(v1Row.includes('旧版 v1（单主机）'), `v1 protocol tag missing: ${JSON.stringify(v1Row)}`)
    const panelText = nodesV2.panel.replace(/\s+/g, ' ')
    for (const sentence of [
      '通过 HTTPS 连接该节点。',
      '节点或隧道运营者可能看到转发给本机的请求与内容',
      '本插件不提供端到端加密。',
      '请只添加你信任的节点。',
    ])
      assert.ok(
        panelText.includes(sentence),
        `trust copy missing 「${sentence}」: ` + JSON.stringify(panelText.slice(0, 600)),
      )
    await desktop.evaluate(() => {
      window.__qaPublicNodes.restore()
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await desktop
      .waitForFunction(
        () => document.querySelectorAll('[data-net-row="relay"] .dsrc-slim-node-wrap').length === 0,
        undefined,
        { timeout: 10_000 },
      )
      .catch(() => {})
    results.push('public node panel shows v2 fingerprint groups, trust copy and v1/v2 protocol labels')
  }
  await desktop.locator('#dsrc-tab-connect').click()
  const versionButton = '.dsrc-desktop-head .dsrc-ver-pill'
  await desktop.waitForSelector(`${versionButton}[data-phase="unsupported"]:enabled`, {
    state: 'visible',
    timeout: 15_000,
  })
  assert.match(await desktop.locator(versionButton).getAttribute('title'), /检查更新|本地链接或 Git 固定提交|不可更新/)
  await desktop.evaluate(() => {
    window.__qaUpdateCalls = []
    window.__DSH_RC_UPDATE_FIXTURE__ = {
      async listBundles() {
        return {
          ok: true,
          value: [{ name: '@winlin926/dsh-carry', installed: true, version: '0.6.2', update: 'registry' }],
        }
      },
      async listVersions() {
        return {
          ok: true,
          value: {
            status: 'listed',
            installed: '0.6.2',
            registry: 'https://registry.npmjs.org',
            versions: [{ version: '0.9.9', prerelease: false, bundle: true }],
          },
        }
      },
      async updateBundle(name, version) {
        window.__qaUpdateCalls.push({ name, version })
        return {
          ok: true,
          value: { from: '0.6.2', to: version, result: { changed: true, application: 'restart-required' } },
        }
      },
    }
  })
  await desktop.locator(versionButton).click()
  const available = `${versionButton}[data-phase="available"]`
  await desktop.waitForSelector(available, { state: 'visible', timeout: 10_000 })
  assert.equal((await desktop.locator('.dsrc-ver-pill').textContent()).trim(), '更新 v0.9.9')
  await desktop.locator(available).click()
  const confirmation = '.dsrc-confirm-dialog[open]'
  await desktop.waitForSelector(confirmation, { state: 'visible', timeout: 5000 })
  assert.match(await desktop.locator('.dsrc-confirm-title').textContent(), /确认更新到 0[.]9[.]9/)
  assert.deepEqual(
    (await desktop.locator('.dsrc-confirm-actions button').allTextContents()).map((text) => text.trim()),
    ['取消', '确认更新'],
  )
  await desktop.keyboard.press('Escape')
  await desktop.waitForSelector(confirmation, { state: 'hidden', timeout: 5000 })
  await desktop.waitForSelector(`${available}:focus`, { state: 'visible', timeout: 5000 })
  assert.equal(await desktop.evaluate(() => window.__qaUpdateCalls.length), 0, 'cancel must not install anything')
  await desktop.locator(available).click()
  await desktop.waitForSelector(confirmation, { state: 'visible' })
  await desktop.locator(`${confirmation} button.dsrc-primary`).click()
  await desktop.waitForSelector(`${versionButton}[data-phase="installed-restart"]`, {
    state: 'visible',
    timeout: 10_000,
  })
  const updateCalls = await desktop.evaluate(() => window.__qaUpdateCalls)
  assert.deepEqual(updateCalls, [{ name: '@winlin926/dsh-carry', version: '0.9.9' }], 'confirm installs exactly once')
  assert.match(
    await desktop.locator(versionButton).getAttribute('title'),
    /已更新到 0[.]9[.]9，重启 DSH 后生效/,
    'restart hint includes installed version',
  )
  await desktop.evaluate(() => {
    delete window.__DSH_RC_UPDATE_FIXTURE__
  })
  await desktop.locator('[data-section="host"]').scrollIntoViewIfNeeded()
  await layout(desktop, 'desktop-update')
  results.push('plugin version pill: manual install hint, confirm/cancel, restart hint')
  passed = true
  console.log(
    JSON.stringify({ passed, results, cacheRuns, browserProcessRestart: 'manual', screenshots: captures }, null, 2),
  )
} catch (error) {
  console.error('QA FAILED:', error?.stack || error)
  process.exitCode = 1
} finally {
  await manage('keepAwake', { enabled: false }).catch(() => {})
  await manage('preferences', { mode: 'lan', publicUrl: '' }).catch(() => {})
  await manage('stop').catch(() => {})
  await context?.close().catch(() => {})
  rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
