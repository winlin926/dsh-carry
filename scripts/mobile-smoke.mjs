import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Real Chromium smoke for the compiled client rendered by an isolated QA Host.
// Run `pnpm build` first; this script never modifies production source or the running GUI.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const qaRoot = join(root, '.qa')
const runDirectory = `mobile-smoke-${Date.now().toString(36)}-${process.pid}`
const runPath = join(qaRoot, runDirectory)
const profileDir = mkdtempSync(join(tmpdir(), 'dsh-mobile-smoke-'))
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms))

function latestMtime(directory) {
  let latest = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    if (entry.isDirectory()) latest = Math.max(latest, latestMtime(full))
    else if (/\.(?:ts|tsx)$/u.test(entry.name)) latest = Math.max(latest, statSync(full).mtimeMs)
  }
  return latest
}

function assertFreshBuild() {
  for (const file of ['lib/client.js', 'lib/index.js', 'lib/boot.js']) {
    if (!existsSync(join(root, file))) throw new Error(`Missing ${file}; run pnpm build before pnpm qa:mobile`)
  }
  if (statSync(join(root, 'lib/client.js')).mtimeMs < latestMtime(join(root, 'src/client')))
    throw new Error('lib/client.js is older than src/client; run pnpm build before pnpm qa:mobile')
}

async function freePort() {
  return await new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close((error) => (error ? reject(error) : resolvePort(port)))
    })
  })
}

function overlaps(a, b, tolerance = 0.75) {
  return (
    a.x < b.right - tolerance && b.x < a.right - tolerance && a.y < b.bottom - tolerance && b.y < a.bottom - tolerance
  )
}

function inside(inner, outer, tolerance = 0.75) {
  return (
    inner.x >= outer.x - tolerance &&
    inner.right <= outer.right + tolerance &&
    inner.y >= outer.y - tolerance &&
    inner.bottom <= outer.bottom + tolerance
  )
}

function assertButton(label, button, minSize, pattern) {
  assert.ok(button?.rect, `${label} is missing`)
  assert.match(button.text, pattern, `${label} copy mismatch: ${JSON.stringify(button.text)}`)
  assert.ok(
    button.rect.width >= minSize && button.rect.height >= minSize,
    `${label} is smaller than ${minSize}px: ${JSON.stringify(button.rect)}`,
  )
}

async function measure(page) {
  return await page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null
      const box = el.getBoundingClientRect()
      return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom }
    }
    const styleOf = (el) => {
      if (!el) return null
      const style = getComputedStyle(el)
      return {
        display: style.display,
        visibility: style.visibility,
        fontSize: style.fontSize,
        minHeight: style.minHeight,
      }
    }
    const dialog = document.querySelector('.dsrc-dialog[open]')
    const body = dialog?.querySelector('.dsrc-desktop-body')
    const qr = dialog?.querySelector('.dsrc-qr-code')
    const image = qr?.querySelector('img')
    const actions = dialog?.querySelector('.dsrc-qr-actions')
    const close = dialog?.querySelector('.dsrc-close')
    const power = dialog?.querySelector('.dsrc-power')
    const button = (selector) => {
      const el = dialog?.querySelector(selector)
      return el
        ? { text: el.textContent.trim(), aria: el.getAttribute('aria-label'), rect: rect(el), style: styleOf(el) }
        : null
    }
    return {
      viewport: { width: innerWidth, height: innerHeight },
      document: {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        bodyScrollWidth: document.body.scrollWidth,
      },
      dialog: {
        rect: rect(dialog),
        scrollWidth: dialog?.scrollWidth,
        clientWidth: dialog?.clientWidth,
        scrollHeight: dialog?.scrollHeight,
        clientHeight: dialog?.clientHeight,
      },
      body: { rect: rect(body), scrollWidth: body?.scrollWidth, clientWidth: body?.clientWidth },
      qr: {
        rect: rect(qr),
        buttons: qr?.querySelectorAll('button').length ?? -1,
        image: {
          rect: rect(image),
          complete: image?.complete === true,
          naturalWidth: image?.naturalWidth ?? 0,
          naturalHeight: image?.naturalHeight ?? 0,
        },
      },
      actions: {
        rect: rect(actions),
        buttons: [...(actions?.querySelectorAll('button') ?? [])].map((el) => ({
          className: el.className,
          text: el.textContent.trim(),
          aria: el.getAttribute('aria-label'),
          rect: rect(el),
          style: styleOf(el),
        })),
      },
      copy: button('.dsrc-copy-link'),
      refresh: button('.dsrc-qr-tool-refresh'),
      close: { ...button('.dsrc-close'), aria: close?.getAttribute('aria-label') ?? null },
      tabs: [...(dialog?.querySelectorAll('.dsrc-tab') ?? [])].map((el) => ({
        text: el.textContent.trim(),
        rect: rect(el),
        style: styleOf(el),
      })),
      power: power ? { text: power.textContent.trim(), rect: rect(power), style: styleOf(power) } : null,
    }
  })
}

async function dismissIntroNotices(page) {
  for (let step = 0; step < 8; step++) {
    const clicked = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('button')].filter((button) =>
        /^(继续|Continue|知道了|Got it)$/u.test((button.textContent || '').trim()),
      )
      const target = buttons.findLast((button) => button.getClientRects().length > 0)
      if (!target) return false
      target.click()
      return true
    })
    if (!clicked) break
    await page.waitForTimeout(350)
  }
}

function validate(metrics, width) {
  const { dialog, body, qr, actions, copy, refresh, close } = metrics
  assert.equal(metrics.viewport.width, width, 'viewport width changed')
  assert.ok(
    metrics.document.scrollWidth <= metrics.document.clientWidth + 1,
    `${width}px document overflows horizontally`,
  )
  assert.ok(dialog.rect, 'panel dialog missing')
  assert.ok(dialog.rect.x >= -0.75 && dialog.rect.right <= width + 0.75, `${width}px dialog escapes viewport`)
  assert.ok(dialog.scrollWidth <= dialog.clientWidth + 1, `${width}px dialog overflows horizontally`)
  assert.ok(body.rect && body.scrollWidth <= body.clientWidth + 1, `${width}px panel body overflows horizontally`)
  assert.ok(qr.rect && inside(qr.rect, dialog.rect), 'QR frame is missing or outside the dialog')
  assert.ok(
    qr.rect.width >= 160 && Math.abs(qr.rect.width - qr.rect.height) <= 1,
    `QR frame is not a usable square: ${JSON.stringify(qr.rect)}`,
  )
  assert.equal(qr.buttons, 0, 'ready QR frame must not contain buttons')
  assert.ok(qr.image.complete && qr.image.naturalWidth > 0, 'QR image did not load')
  assert.ok(inside(qr.image.rect, qr.rect), 'QR image escapes its frame')
  assert.ok(actions.rect && inside(actions.rect, dialog.rect), 'QR toolbar is missing or outside the dialog')
  assert.equal(actions.buttons.length, 2, `expected copy and refresh actions, got ${actions.buttons.length}`)
  assertButton('copy link button', copy, 44, /^(复制配对链接|Copy pairing link)$/)
  assertButton('refresh QR button', refresh, 44, /^(刷新二维码|Refresh QR)$/)
  assert.match(refresh.aria ?? '', /刷新二维码|Refresh QR/i, 'refresh button accessible name mismatch')
  assert.ok(actions.rect.y >= qr.rect.bottom - 0.75, 'QR toolbar overlaps the QR frame')
  for (const [label, button] of [
    ['copy', copy],
    ['refresh', refresh],
  ]) {
    assert.ok(button.rect.y >= qr.rect.bottom - 0.75, `${label} button overlaps the QR frame`)
    assert.ok(!overlaps(button.rect, qr.rect), `${label} button intersects the QR frame`)
    assert.ok(inside(button.rect, dialog.rect), `${label} button escapes the dialog`)
  }
  assert.ok(!overlaps(copy.rect, refresh.rect), 'copy and refresh buttons overlap')
  assert.ok(
    close.rect && close.rect.width >= 44 && close.rect.height >= 44,
    `close button is smaller than 44px: ${JSON.stringify(close.rect)}`,
  )
  assert.match(
    close.aria ?? '',
    /关闭远程控制面板|Close remote control panel/i,
    'close button accessible name mismatch',
  )
  assert.ok(close.rect.x >= dialog.rect.x && close.rect.right <= dialog.rect.right, 'close button escapes dialog')
  assert.ok(metrics.tabs.length >= 2, 'panel tabs missing')
  for (const tab of metrics.tabs) {
    assert.ok(tab.text.length > 0, 'empty tab label')
    assert.ok(tab.rect.height >= 44, `tab touch target is smaller than 44px: ${JSON.stringify(tab)}`)
  }
  const warnings = []
  if (metrics.power && metrics.power.rect.height < 44)
    warnings.push(`power button height ${metrics.power.rect.height}px is below 44px`)
  return {
    width,
    documentWidth: `${metrics.document.scrollWidth}/${metrics.document.clientWidth}`,
    dialog: metrics.dialog.rect,
    qr: metrics.qr.rect,
    qrButtons: metrics.qr.buttons,
    copy: { text: copy.text, rect: copy.rect },
    refresh: { text: refresh.text, rect: refresh.rect },
    actionsGapPx: Number((actions.rect.y - qr.rect.bottom).toFixed(2)),
    buttonGapPx: Number(Math.max(refresh.rect.y - copy.rect.bottom, refresh.rect.x - copy.rect.right, 0).toFixed(2)),
    close: close.rect,
    tabs: metrics.tabs.map((tab) => ({ text: tab.text, height: tab.rect.height })),
    power: metrics.power ? { text: metrics.power.text, rect: metrics.power.rect } : null,
    warnings,
  }
}

assertFreshBuild()
const port = await freePort()
let launcher
let hostPid
let browser
let logs = ''
let launcherExit = Promise.resolve()
let failure = null
try {
  launcher = spawn(
    process.execPath,
    [join(root, 'scripts/launch-qa.mjs'), '--run-directory', runDirectory, '--gateway-port', String(port)],
    { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  launcher.stdout.on('data', (chunk) => (logs += String(chunk)))
  launcher.stderr.on('data', (chunk) => (logs += String(chunk)))
  launcherExit = new Promise((resolveExit) => launcher.once('exit', (code, signal) => resolveExit({ code, signal })))
  const connectionFile = join(runPath, 'connection.json')
  const deadline = Date.now() + 75_000
  let connection
  while (Date.now() < deadline) {
    if (existsSync(connectionFile)) {
      connection = JSON.parse(readFileSync(connectionFile, 'utf8'))
      break
    }
    if (launcher.exitCode !== null) throw new Error(`launch-qa exited before readiness (code ${launcher.exitCode})`)
    await delay(250)
  }
  if (!connection) throw new Error('isolated QA Host did not become ready within 75s')
  hostPid = connection.pid

  browser = await chromium.launch({ headless: true, args: ['--proxy-server=direct://', '--proxy-bypass-list=*'] })
  const context = await browser.newContext({
    locale: 'zh-CN',
    colorScheme: 'light',
    viewport: { width: 1280, height: 900 },
  })
  const page = await context.newPage()
  await page.goto(connection.url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
  await page.waitForSelector('button.dsrc-entry', { state: 'visible', timeout: 30_000 })
  await dismissIntroNotices(page)
  await page.locator('button.dsrc-entry').click()
  await page.waitForSelector('.dsrc-dialog[open] .dsrc-host', { state: 'visible', timeout: 10_000 })
  await dismissIntroNotices(page)
  const powerOff = page.locator('.dsrc-dialog[open] .dsrc-host[data-state="off"] .dsrc-power').first()
  if (await powerOff.count()) await powerOff.click()
  await page.waitForSelector('.dsrc-dialog[open] .dsrc-qr-code img', { state: 'visible', timeout: 20_000 })
  await page.waitForFunction(
    () => {
      const image = document.querySelector('.dsrc-dialog[open] .dsrc-qr-code img')
      return image?.complete === true && image.naturalWidth > 0
    },
    undefined,
    { timeout: 10_000 },
  )

  const reports = []
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    await page.waitForTimeout(150)
    reports.push(validate(await measure(page), width))
  }
  console.log(JSON.stringify({ ok: true, runDirectory, port, widths: reports }, null, 2))
} catch (error) {
  failure = error
} finally {
  await browser?.close().catch(() => {})
  if (hostPid) {
    try {
      process.kill(hostPid)
    } catch {}
  }
  if (launcher) {
    const result = await Promise.race([launcherExit, delay(hostPid ? 10_000 : 2_000).then(() => null)])
    if (!result && launcher.exitCode === null) {
      try {
        launcher.kill()
      } catch {}
      await Promise.race([launcherExit, delay(3_000)])
    }
  }
  if (existsSync(runPath) && resolve(runPath) === join(root, '.qa', runDirectory)) {
    rmSync(runPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
if (failure) {
  console.error(failure.stack || failure)
  if (logs) console.error(`--- launch-qa log ---\n${logs.slice(-4000)}`)
  process.exitCode = 1
}
