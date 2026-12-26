import { hostDom } from '../src/shared/host-dom.ts'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bridgeScript } from './build-bridge.mjs'
import { chromium } from 'playwright'
import { chromiumArgs, readConnection, waitForPairingQr } from './qa-panel.mjs'

// Real Chromium smoke for the compiled client rendered by an isolated QA Host.
// Run `pnpm build` first; this script never modifies production source or the running GUI.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const qaRoot = join(root, '.qa')
const runDirectory = `mobile-smoke-${Date.now().toString(36)}-${process.pid}`
const runPath = join(qaRoot, runDirectory)
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms))

function latestMtime(directory) {
  let latest = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    if (entry.isDirectory()) latest = Math.max(latest, latestMtime(full))
    else if (/\.(?:tsx?|css)$/u.test(entry.name)) latest = Math.max(latest, statSync(full).mtimeMs)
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

// Only require elements present in a fresh workspace. Menus, transcripts and popups are conditional.
async function checkHostDom(page, version) {
  // The host can show an unbound composer before it mounts the session and its right panel.
  await page
    .waitForFunction(
      ({ mainSession, rightPanel }) => !!document.querySelector(mainSession) && !!document.querySelector(rightPanel),
      hostDom,
      { timeout: 10_000 },
    )
    .catch((error) => {
      if (error.name !== 'TimeoutError') throw error
    })
  const required = [
    'mainSession',
    'main',
    'seatedComposer',
    'seatedInput',
    'attachmentOpener',
    'sidebarToggle',
    'rightPanel',
  ]
  const missing = await page.evaluate(
    ({ selectors, required }) => {
      const missing = []
      for (const [key, selector] of Object.entries(selectors)) {
        try {
          if (!document.querySelector(selector) && required.includes(key)) missing.push(key)
        } catch {
          throw new Error(`Invalid host selector: ${key}`)
        }
      }
      return missing
    },
    { selectors: hostDom, required },
  )
  assert.deepEqual(missing, [], `DSH ${version} missing host elements: ${missing.join(', ')}`)
}

// Exercise the compiled Android adapter against the DSH slots it consumes.
// No real documents, uploads, LAN addresses or user sessions are involved.
async function checkComposer(browser) {
  const page = await browser.newPage({
    viewport: { width: 320, height: 680 },
    locale: 'zh-CN',
    hasTouch: true,
    isMobile: true,
    userAgent: 'Android DshCarry/1.3',
    colorScheme: 'dark',
  })
  try {
    page.setDefaultTimeout(4000)
    await page.route('**/*', (route) => route.fulfill({ status: 204 }))
    await page.route('http://carry.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <div data-composer-seat><div data-composer-card>
        <button aria-haspopup="listbox" onclick="this.dataset.open='yes'">+</button><input type=file hidden multiple>
      </div></div><div data-chat-flow></div>`,
      }),
    )
    await page.goto('http://carry.test/')
    await page.addScriptTag({ path: join(root, 'lib/boot.js') })
    await page.evaluate(() => {
      window.__dshBootBundle.runRemoteBoot({ entry: 'lan' })
      document.querySelector('[data-chat-flow]').innerHTML =
        '<div data-clock="end"><button aria-label="复制"></button><button aria-label="朗读"></button><button aria-label="新分支"></button></div>'
    })
    const plus = page.getByText('+', { exact: true })
    for (const action of ['相册', '拍照', '文件', '指令']) {
      await plus.tap()
      const sheet = page.getByRole('dialog')
      assert.ok(
        await sheet.evaluate((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= innerWidth),
      )
      const choice = sheet.getByText(action, { exact: true })
      if (action === '指令') {
        await choice.tap()
        assert.equal(await plus.getAttribute('data-open'), 'yes')
      } else {
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), choice.tap()])
        await chooser.setFiles([])
        assert.equal(await page.locator('input').getAttribute('capture'), null)
        assert.ok(await page.locator('input').evaluate((e) => e.multiple))
      }
      await sheet.waitFor({ state: 'hidden' })
    }
    const speak = page.locator('[aria-label="朗读"]')
    const more = page.getByRole('button', { name: '更多操作' })
    assert.ok(await page.getByRole('button', { name: '复制' }).isVisible())
    assert.ok(await speak.isVisible())
    assert.ok(await more.isHidden())
    await page.locator('[data-clock]').evaluate((e) => {
      e.style.width = '90px'
    })
    await more.waitFor({ state: 'visible' })
    assert.ok(await speak.isHidden())
    await more.tap()
    assert.ok(await speak.isVisible())
    await speak.evaluate((e) => e.setAttribute('data-action-ongoing', ''))
    assert.ok(await more.isHidden())
    assert.ok(await speak.isVisible())
  } finally {
    await page.close()
  }
}

async function checkDirectoryPicker(browser) {
  const tree = {
    'C:\\Users\\admin': ['.cache', 'Desktop', 'Projects'],
    'C:\\Users\\admin\\Projects': ['dsh-carry'],
    'D:\\': ['Work', '$RECYCLE.BIN'],
    'D:\\Work': [],
  }
  const listingFor = (path) => {
    const target = path || 'C:\\Users\\admin'
    const children = tree[target]
    if (!children) return null
    const root = target.slice(0, 3)
    const rest = target.slice(3).split('\\').filter(Boolean)
    const crumbs = [{ name: root.slice(0, 2), path: root, hidden: false }]
    let acc = root
    for (const seg of rest) {
      acc = acc.endsWith('\\') ? `${acc}${seg}` : `${acc}\\${seg}`
      crumbs.push({ name: seg, path: acc, hidden: false })
    }
    const parentPath = target.length <= 3 ? null : (crumbs.at(-2)?.path ?? null)
    return {
      path: target,
      parentPath,
      home: 'C:\\Users\\admin',
      separator: '\\',
      crumbs,
      quickLinks: [
        { kind: 'home', path: 'C:\\Users\\admin' },
        { kind: 'desktop', path: 'C:\\Users\\admin\\Desktop' },
      ],
      drives: [
        { label: 'C:', path: 'C:\\' },
        { label: 'D:', path: 'D:\\' },
      ],
      entries: children.map((name) => ({
        name,
        path: target.endsWith('\\') ? `${target}${name}` : `${target}\\${name}`,
        hidden: name.startsWith('.') || name.startsWith('$'),
      })),
      truncated: false,
    }
  }

  for (const [width, height, colorScheme] of [
    [390, 844, 'light'],
    [320, 680, 'dark'],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      locale: 'zh-CN',
      hasTouch: true,
      isMobile: true,
      userAgent: 'Android DshCarry/1.3',
      colorScheme,
    })
    try {
      page.setDefaultTimeout(5000)
      await page.route('**/*', (route) => route.fulfill({ status: 204 }))
      await page.route('http://carry.test/', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<meta name="viewport" content="width=device-width,initial-scale=1"><main>ok</main>',
        }),
      )
      await page.route('http://carry.test/api/dsh-remote-connect/manage', async (route) => {
        const body = route.request().postDataJSON()
        if (body?.action === 'listHostDirectories') {
          const data = listingFor(body.path)
          if (!data) {
            await route.fulfill({
              status: 404,
              contentType: 'application/json',
              body: JSON.stringify({ error: '找不到该路径', code: 'DIRECTORY_NOT_FOUND' }),
            })
            return
          }
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) })
          return
        }
        if (body?.action === 'createHostDirectory') {
          const parent = body.path
          const name = String(body.name ?? '').trim()
          const next = parent.endsWith('\\') ? `${parent}${name}` : `${parent}\\${name}`
          tree[parent] = [...(tree[parent] ?? []), name]
          tree[next] = []
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ path: next, name }),
          })
          return
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
      })

      await page.goto('http://carry.test/')
      await page.addScriptTag({ path: join(root, 'lib/boot.js') })
      const backendKind = await page.evaluate(() => {
        window.__dshBootBundle.runRemoteBoot({ entry: 'lan' })
        window.__DSH_DIRECTORY_PICKER_BACKEND__ = { kind: 'browse' }
        return window.__DSH_DIRECTORY_PICKER_BACKEND__?.kind
      })
      assert.equal(backendKind, 'native')

      await page.evaluate(() => {
        window.__pickedPromise = window.__DSH_DIRECTORY_PICKER__.pick()
      })
      const dialog = page.locator('#dsh-rc-dir-picker')
      await dialog.waitFor({ state: 'visible' })
      await dialog.getByRole('button', { name: 'Projects', exact: true }).waitFor({ state: 'visible' })
      await page.waitForTimeout(260)

      // Layout integrity: no horizontal overflow and touch buttons meet 44px minimum.
      const layout = await dialog.evaluate((el) => {
        const card = el.querySelector('.dsh-rc-dp-card')
        const select = el.querySelector('[data-action="select"]')
        const cancel = el.querySelector('[data-action="cancel"]')
        const close = el.querySelector('[data-action="close"]')
        return {
          overflow: card.scrollWidth - card.clientWidth,
          right: card.getBoundingClientRect().right,
          innerWidth: window.innerWidth,
          selectH: select.getBoundingClientRect().height,
          cancelH: cancel.getBoundingClientRect().height,
          closeW: close.getBoundingClientRect().width,
          closeH: close.getBoundingClientRect().height,
        }
      })
      assert.ok(layout.overflow <= 1 && layout.right <= layout.innerWidth + 1, `picker overflow at ${width}px`)
      assert.ok(layout.selectH >= 44 && layout.cancelH >= 44 && layout.closeW >= 44 && layout.closeH >= 44)

      // Hidden entries are hidden by default and revealed on toggle.
      assert.equal(await dialog.getByRole('button', { name: '.cache', exact: true }).count(), 0)
      await dialog.locator('[data-action="toggle-hidden"]').click()
      await dialog.getByRole('button', { name: '.cache', exact: true }).waitFor({ state: 'visible' })

      // Escape exits path editor first without dismissing the whole dialog.
      await dialog.locator('[data-action="edit-path"]').click()
      const pathInput = dialog.locator('.dsh-rc-dp-path-input')
      await pathInput.waitFor({ state: 'visible' })
      await page.keyboard.press('Escape')
      await pathInput.waitFor({ state: 'hidden' })
      assert.ok(await dialog.isVisible())

      // Switch drive, enter Work, create a new folder inline, and confirm selection.
      await dialog.locator('[data-drive="D:"]').click()
      await dialog.getByRole('button', { name: 'Work', exact: true }).click()
      await dialog.locator('[data-action="new-folder"]').click()
      const createInput = dialog.locator('.dsh-rc-dp-create-input')
      const folderName = `smoke-${width}`
      await createInput.fill(folderName)
      await createInput.press('Enter')
      await page.waitForFunction(
        (expected) => document.querySelector('.dsh-rc-dp-target-path')?.textContent === expected,
        `D:\\Work\\${folderName}`,
      )
      await dialog.locator('[data-action="select"]').click()
      await dialog.waitFor({ state: 'hidden' })
      const picked = await page.evaluate(() => window.__pickedPromise)
      assert.equal(picked, `D:\\Work\\${folderName}`)
    } finally {
      await page.close()
    }
  }
}

// Run the APK's content script against rendered elements. No desktop boot script
// is present, matching an older host that knows nothing about Android Back.
async function checkSessionBack(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  try {
    await page.route('http://carry.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `
          <div hidden><div data-conversation-tabs><button role="tab" aria-selected="false">Hidden</button></div></div>
          <div data-conversation-tabs><button role="tab" aria-selected="false">Chat</button>
            <button role="tab" aria-selected="false">Trace</button></div>
          <div data-sidebar-drawer data-sidebar-collapsed>
            <div data-sidebar-mask></div><div data-shortcut-modal="sidebar" role="dialog">
              <button id="plugins">Plugins</button>
              <div role="treeitem" data-row-key="session:other">Other</div>
              <div role="treeitem" data-row-key="session:current" aria-selected="true">Current</div>
            </div>
          </div>
          <aside><button aria-label="Close details">Close</button><div id="trajectory-detail-panel">Details</div></aside>
          <button data-dsh-bottom-toggle data-active="true" aria-pressed="true">Workbench</button>
          <div data-dsh-bottom-panel><button id="close-tab">Close file</button></div>
          <button data-schedule-reminder-entry aria-expanded="false">Tasks</button>
          <div role="menu">More</div>`,
      }),
    )
    await page.goto('http://carry.test/')
    await page.evaluate(() => {
      window.wrappedJSObject = window
      window.exportFunction = (fn, target, { defineAs }) => {
        target[defineAs] = fn
      }
      window.results = []
      window.browser = {
        runtime: {
          connectNative: () => ({
            onMessage: { addListener: (fn) => (window.deliver = fn) },
            onDisconnect: { addListener() {} },
            postMessage: (event) => window.results.push(event),
          }),
        },
      }
    })
    await page.addScriptTag({ content: bridgeScript() })
    const steps = await page.evaluate(() => {
      const actions = []
      const chat = document.querySelector('body > [data-conversation-tabs] button')
      const trace = chat.nextElementSibling
      chat.onclick = () => {
        chat.setAttribute('aria-selected', 'true')
        trace.setAttribute('aria-selected', 'false')
        actions.push('chat')
      }
      document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        document.querySelector('[role="menu"]').remove()
        actions.push('menu')
      })
      document.querySelector('aside button').onclick = () => {
        document.querySelector('aside').remove()
        actions.push('details')
      }
      window.deliver({ type: 'init', expectedOrigin: location.origin })
      const back = (id) => window.deliver({ type: 'backPress', id })
      const dock = document.querySelector('[data-dsh-bottom-toggle]')
      dock.onclick = () => {
        dock.removeAttribute('data-active')
        dock.setAttribute('aria-pressed', 'false')
        actions.push('fold')
      }
      document.querySelector('#close-tab').onclick = () => actions.push('closed-file')
      const reminder = document.querySelector('[data-schedule-reminder-entry]')
      reminder.onclick = () => {
        reminder.setAttribute('aria-expanded', 'false')
        actions.push('reminder')
      }
      trace.setAttribute('aria-selected', 'true')
      back('1')
      back('dock')
      // The panel stays mounted during its exit animation. Do not toggle it open again.
      reminder.setAttribute('aria-expanded', 'true')
      back('reminder')
      back('2')
      back('3')
      // A view picked from More (Context or Team) leaves no visible tab selected.
      chat.setAttribute('aria-selected', 'false')
      back('4')
      back('5')
      document.querySelector('#plugins').onclick = () => {
        document.querySelector('[role="treeitem"][aria-selected]').removeAttribute('aria-selected')
        document.body.insertAdjacentHTML(
          'beforeend',
          '<section data-global-panel><button data-detail-back>Back</button></section>',
        )
        const button = document.querySelector('[data-detail-back]')
        button.onclick = () => {
          button.remove()
          actions.push('list')
        }
      }
      for (const row of document.querySelectorAll('[role="treeitem"]')) {
        row.onclick = () => actions.push(row.getAttribute('data-row-key'))
      }
      document.querySelector('#plugins').click()
      back('6')
      back('7')
      return { actions, results: window.results }
    })
    assert.deepEqual(steps.actions, ['menu', 'fold', 'reminder', 'details', 'chat', 'chat', 'list', 'session:current'])
    assert.deepEqual(
      steps.results,
      ['1', 'dock', 'reminder', '2', '3', '4', '5', '6', '7'].map((id) => ({
        type: 'backResult',
        id,
        consumed: id !== '5',
      })),
    )

    // Back folds the most recently expanded visible row. It must not invoke any
    // adjacent message action, cancel running work, or discard a queued edit.
    const folded = await page.evaluate(() => {
      document.body.innerHTML = `
        <div data-chat-flow>
          <div data-clock="start"><button class="carry-more" aria-expanded="false">User</button></div>
          <div data-clock="end"><button class="carry-more" aria-expanded="false">Assistant</button></div>
          <div data-clock="end"><button class="carry-more" aria-expanded="true">Busy</button><i data-action-ongoing></i></div>
          <div data-clock="end" style="position:fixed;top:-300px"><button class="carry-more" aria-expanded="true">Offscreen</button></div>
        </div>
        <div data-queue-dock><button disabled aria-expanded="true" aria-controls="pending">Editing</button></div>
        <section data-testid="todo-panel"><button aria-expanded="true">Tasks</button></section>`
      const order = []
      for (const el of document.querySelectorAll('button')) {
        el.onclick = () => {
          const open = el.getAttribute('aria-expanded') === 'true'
          if (open) order.push(el.textContent)
          el.setAttribute('aria-expanded', String(!open))
        }
      }
      const [user, assistant] = document.querySelectorAll('.carry-more')
      assistant.click()
      user.click()
      window.results = []
      for (let i = 0; i < 4; i++) window.deliver({ type: 'backPress', id: 'row-' + i })
      return { order, consumed: window.results.map((event) => event.consumed) }
    })
    assert.deepEqual(folded, { order: ['Tasks', 'User', 'Assistant'], consumed: [true, true, true, false] })
  } finally {
    await page.close()
  }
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
    // The device actions use inline-flex and must disappear during a rename.
    const actionsProbe = document.createElement('div')
    actionsProbe.className = 'dsrc-device-right'
    actionsProbe.hidden = true
    dialog.append(actionsProbe)
    const actionsHidden = getComputedStyle(actionsProbe).display === 'none'
    actionsProbe.remove()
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
      actionsHidden,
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
        buttons: qr ? [...qr.querySelectorAll('button')].filter((el) => el.getClientRects().length).length : -1,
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

function validate(metrics, width) {
  const { dialog, body, qr, actions, copy, refresh, close } = metrics
  assert.ok(metrics.actionsHidden, 'hidden device actions are still visible')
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
  assert.equal(qr.buttons, 0, 'ready QR frame must not be covered by visible buttons')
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
      connection = readConnection(runPath)
      break
    }
    if (launcher.exitCode !== null) throw new Error(`launch-qa exited before readiness (code ${launcher.exitCode})`)
    await delay(250)
  }
  if (!connection) throw new Error('isolated QA Host did not become ready within 75s')
  hostPid = connection.pid

  browser = await chromium.launch({ headless: true, args: chromiumArgs() })
  await checkComposer(browser)
  await checkDirectoryPicker(browser)
  await checkSessionBack(browser)
  const context = await browser.newContext({
    locale: 'zh-CN',
    colorScheme: 'light',
    viewport: { width: 1280, height: 900 },
  })
  const page = await context.newPage()
  // Onboarding can make #root inert after the entry is visible. Wait for its
  // action to become enabled and handle it even if it arrives during a click.
  const intro = page
    .locator('dialog[open]:not(.dsrc-dialog), [role="presentation"] [role="dialog"]')
    .getByRole('button', { name: /^(继续|Continue|知道了|Got it|关闭|Close)$/u })
    .and(page.locator('button:enabled'))
    .last()
  // A late notice can sit behind the native <dialog>. Activate only the
  // isolated host notice by DOM, retaining real hit testing for Carry.
  await page.addLocatorHandler(intro, (button) => button.evaluate((el) => el.click()), { noWaitAfter: true, times: 8 })
  await page.goto(connection.url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
  await page.waitForSelector('button.dsrc-entry', { state: 'visible', timeout: 30_000 })
  await intro.waitFor({ state: 'visible', timeout: 3500 }).catch(() => {})
  await page.locator('button.dsrc-entry').click()
  await page.waitForSelector('.dsrc-dialog[open] .dsrc-host', { state: 'visible', timeout: 30_000 })
  const powerOff = page.locator('.dsrc-dialog[open] .dsrc-host[data-state="off"] .dsrc-power').first()
  if (await powerOff.count()) await powerOff.click()
  await waitForPairingQr(page)
  await checkHostDom(page, connection.hostVersion)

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
}
if (failure) {
  console.error(failure.stack || failure)
  if (logs) console.error(`--- launch-qa log ---\n${logs.slice(-4000)}`)
  process.exitCode = 1
}
