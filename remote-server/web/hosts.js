const THEME_STORAGE = 'dsh-hosts-theme'
const LANG_STORAGE = 'dsh-rc-language'
const POLL_INTERVAL_MS = 5_000
const REQUEST_TIMEOUT_MS = 10_000

const $ = (id) => document.getElementById(id)

const copy = {
  pageTitle: ['我的电脑 · dsh-carry', 'My Computers · dsh-carry'],
  brandTitle: ['我的电脑', 'My Computers'],
  panelLabel: ['已配对主机列表', 'Paired computers'],
  themeLabel: ['切换浅色或深色主题', 'Toggle light or dark theme'],
  themeTitle: ['切换主题', 'Switch theme'],
  addHost: ['+ 添加电脑', '+ Add computer'],
  manage: ['管理', 'Manage'],
  done: ['完成', 'Done'],
  unpairedCount: ['尚未配对电脑', 'No paired computers'],
  unpairedHeading: ['当前浏览器尚未配对电脑', 'This browser is not paired yet'],
  unpairedBody: [
    '请扫描电脑 DSH 远程控制面板中的二维码，完成配对后即可在这里切换多台电脑。',
    'Scan the QR code in Remote Control on your computer to pair and switch between computers here.',
  ],
  goPair: ['前往配对页', 'Open pairing page'],
  retryLoad: ['重新加载', 'Reload'],
  emptyList: [
    '暂无已配对主机，点右上角「+ 添加电脑」扫码接入。',
    'No paired computers yet. Tap "+ Add computer" to pair by QR code.',
  ],
  current: ['当前', 'Current'],
  online: ['在线', 'Online'],
  offline: ['当前离线', 'Offline'],
  offlineTag: ['离线', 'Offline'],
  continueEnter: ['继续进入 →', 'Continue →'],
  switchEnter: ['切换并进入', 'Switch & open'],
  revoke: ['解除', 'Remove'],
  fingerprintSummary: ['安全指纹', 'Fingerprint'],
  addModalTitle: ['添加另一台电脑', 'Add another computer'],
  addModalBody: [
    '在要接入的电脑上打开 DSH「远程控制 → 外网访问 → 自建服务器」，填入同一个自建服务器地址并点击「连接」，然后用手机扫描那台电脑的二维码即可自动加入列表。',
    'On the computer you want to add, open DSH "Remote Control → Remote Access → Self-hosted server", enter the same server URL, click "Connect", then scan its QR code from this device.',
  ],
  ok: ['好', 'OK'],
  revokeModalTitle: ['解除配对', 'Remove computer'],
  cancel: ['取消', 'Cancel'],
  switchFailed: ['切换失败，请重试', 'Could not switch computer. Try again.'],
  networkSwitchFailed: ['网络异常，切换失败', 'Network error while switching.'],
  revokeFailed: ['解除配对失败', 'Could not remove pairing.'],
  networkRevokeFailed: ['网络异常，解除配对失败', 'Network error while removing pairing.'],
  revokedGeneric: ['已解除配对', 'Pairing removed'],
  loadFailed: ['无法读取已配对主机列表。', 'Could not load paired computers.'],
  networkLoadFailed: [
    '无法连接到自建服务器，请检查网络后重试。',
    'Unable to reach the self-hosted server. Check your network and retry.',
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
    /* ignore storage failure */
  }
}

function initialLanguage() {
  const saved = readStorage(LANG_STORAGE)
  if (saved === 'en') return 'en'
  if (saved === 'zh' || saved === 'zh-CN') return 'zh-CN'
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string' && navigator.language.length > 0) {
    return /^zh(?:-|$)/i.test(navigator.language) ? 'zh-CN' : 'en'
  }
  return 'zh-CN'
}

let language = initialLanguage()
const t = (key) => copy[key][language === 'zh-CN' ? 0 : 1]

let hosts = []
let deviceId = ''
let currentHostId = null
let managing = false
let busy = false
let unpairedState = false
let lastErrorMessage = null
let loadedOnce = false
let pendingRevokeId = null
let toastTimer = null
let pollTimer = null
let lastSignature = ''
let activeModal = null
let modalTrigger = null
let backgroundState = []
const modalKeyHandlers = new WeakSet()
const MODAL_BUTTONS = { addModal: ['btnCloseAdd'], revokeModal: ['btnCancelRevoke', 'btnConfirmRevoke'] }

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatFingerprint(fp) {
  if (!fp || typeof fp !== 'string') return ''
  const upper = fp.toUpperCase()
  const groups = upper.match(/.{1,4}/g)
  return groups ? groups.join('-') : upper
}

function showToast(msg) {
  const el = $('toast')
  el.textContent = msg
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200)
}

function stopPolling() {
  clearTimeout(pollTimer)
  pollTimer = null
}

function schedulePolling() {
  stopPolling()
  if (unpairedState || document.hidden) return
  pollTimer = setTimeout(() => {
    void loadHosts({ silent: true })
  }, POLL_INTERVAL_MS)
}

function applyStaticCopy() {
  document.documentElement.lang = language
  document.title = t('pageTitle')
  const brandTitle = $('brandTitle')
  if (brandTitle) brandTitle.textContent = t('brandTitle')
  const panel = $('hostPanel')
  if (panel && typeof panel.setAttribute === 'function') panel.setAttribute('aria-label', t('panelLabel'))
  const btnLang = $('btnLang')
  if (btnLang) {
    btnLang.lang = language === 'en' ? 'zh-CN' : 'en'
    btnLang.textContent = language === 'en' ? '简体中文' : 'English'
  }
  const btnTheme = $('btnTheme')
  if (btnTheme && typeof btnTheme.setAttribute === 'function') {
    btnTheme.setAttribute('aria-label', t('themeLabel'))
    btnTheme.setAttribute('title', t('themeTitle'))
  }
  const btnAdd = $('btnAddHost')
  if (btnAdd) btnAdd.textContent = t('addHost')
  const addTitle = $('addModalTitle')
  if (addTitle) addTitle.textContent = t('addModalTitle')
  const addBody = $('addModalBody')
  if (addBody) addBody.textContent = t('addModalBody')
  const closeAdd = $('btnCloseAdd')
  if (closeAdd) closeAdd.textContent = t('ok')
  const revokeTitle = $('revokeModalTitle')
  if (revokeTitle) revokeTitle.textContent = t('revokeModalTitle')
  const cancelRevoke = $('btnCancelRevoke')
  if (cancelRevoke) cancelRevoke.textContent = t('cancel')
  const confirmRevoke = $('btnConfirmRevoke')
  if (confirmRevoke) confirmRevoke.textContent = t('revoke')
}

function initTheme() {
  const saved = readStorage(THEME_STORAGE)
  if (saved === 'light' || saved === 'dark') {
    document.documentElement.setAttribute('data-theme', saved)
  }
  $('btnTheme').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme')
    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches
    const next = current === 'dark' ? 'light' : current === 'light' ? 'dark' : prefersDark ? 'light' : 'dark'
    document.documentElement.setAttribute('data-theme', next)
    writeStorage(THEME_STORAGE, next)
  })
}

async function apiJson(path, init = {}) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(path, {
      credentials: 'same-origin',
      ...init,
      signal: controller.signal,
      headers: {
        accept: 'application/json',
        ...(init.headers || {}),
      },
    })
    const data = await response.json().catch(() => null)
    return { status: response.status, ok: response.ok, data }
  } finally {
    clearTimeout(timeout)
  }
}

function activeElementKey(element) {
  if (!element || element === document.body) return null
  if (typeof element.id === 'string' && element.id.length > 0) return `#${element.id}`
  if (typeof element.closest !== 'function') return null
  const row = element.closest('[data-row-id]')
  const rowId = row?.getAttribute?.('data-row-id')
  if (!rowId) return null
  if (typeof element.matches === 'function' && element.matches('summary')) return `summary:${rowId}`
  if (typeof element.hasAttribute === 'function' && element.hasAttribute('data-enter')) return `enter:${rowId}`
  if (typeof element.hasAttribute === 'function' && element.hasAttribute('data-revoke')) return `revoke:${rowId}`
  return `row:${rowId}`
}

function resolveActiveElement(key) {
  if (!key) return null
  if (key.startsWith('#')) return document.getElementById(key.slice(1))
  const colon = key.indexOf(':')
  const kind = key.slice(0, colon)
  const rowId = key.slice(colon + 1).replace(/["\\]/g, '\\$&')
  if (typeof document.querySelector !== 'function') return null
  const row = document.querySelector(`#hostList [data-row-id="${rowId}"]`)
  if (!row || typeof row.querySelector !== 'function') return row && kind === 'row' ? row : null
  if (kind === 'summary') return row.querySelector('summary')
  if (kind === 'enter') return row.querySelector('[data-enter]')
  if (kind === 'revoke') return row.querySelector('[data-revoke]')
  return kind === 'row' ? row : null
}

function captureHostListState() {
  const list = $('hostList')
  const active = typeof document !== 'undefined' ? document.activeElement : null
  const inside = active && active !== document.body && (typeof list.contains !== 'function' || list.contains(active))
  const focused = inside ? activeElementKey(active) : null
  const open = []
  if (typeof document.querySelectorAll === 'function') {
    for (const details of document.querySelectorAll('#hostList details[open]')) {
      const row = details.closest?.('[data-row-id]')
      const hostId = row?.getAttribute?.('data-row-id')
      if (hostId) open.push(hostId)
    }
  }
  return { focused, open }
}

function restoreHostListState(state) {
  if (!state) return
  if (typeof document.querySelector === 'function') {
    for (const hostId of state.open) {
      const safe = String(hostId).replace(/["\\]/g, '\\$&')
      const details = document.querySelector(`#hostList [data-row-id="${safe}"] details`)
      if (details && typeof details.setAttribute === 'function') details.setAttribute('open', '')
    }
  }
  const target = resolveActiveElement(state.focused)
  if (target && typeof target.focus === 'function') target.focus()
}

function setBackgroundInert(inert) {
  if (inert) {
    if (backgroundState.length > 0) return
    const elements =
      typeof document.querySelectorAll === 'function' ? Array.from(document.querySelectorAll('.hub-shell, .toast')) : []
    backgroundState = elements.map((element) => ({
      element,
      inert: Boolean(element.inert),
      hadInert: typeof element.hasAttribute === 'function' && element.hasAttribute('inert'),
      ariaHidden: typeof element.getAttribute === 'function' ? element.getAttribute('aria-hidden') : null,
    }))
    for (const entry of backgroundState) {
      entry.element.inert = true
      if (typeof entry.element.setAttribute === 'function') {
        entry.element.setAttribute('inert', '')
        entry.element.setAttribute('aria-hidden', 'true')
      }
    }
    return
  }
  for (const entry of backgroundState) {
    entry.element.inert = entry.inert
    if (typeof entry.element.setAttribute === 'function' && typeof entry.element.removeAttribute === 'function') {
      if (entry.hadInert) entry.element.setAttribute('inert', '')
      else entry.element.removeAttribute('inert')
      if (entry.ariaHidden === null) entry.element.removeAttribute('aria-hidden')
      else entry.element.setAttribute('aria-hidden', entry.ariaHidden)
    }
  }
  backgroundState = []
}

function modalFocusables(modal) {
  if (!modal) return []
  let nodes = []
  if (typeof modal.querySelectorAll === 'function') {
    nodes = Array.from(
      modal.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    )
  }
  if (nodes.length === 0 && modal.id && MODAL_BUTTONS[modal.id]) {
    nodes = MODAL_BUTTONS[modal.id].map((id) => $(id)).filter(Boolean)
  }
  return nodes
}

function bindModalKeys(modal) {
  if (!modal || typeof modal.addEventListener !== 'function' || modalKeyHandlers.has(modal)) return
  modalKeyHandlers.add(modal)
  modal.addEventListener('keydown', (event) => {
    if (activeModal !== modal) return
    if (event.key === 'Escape') {
      event.preventDefault?.()
      event.stopPropagation?.()
      closeModal(modal)
      return
    }
    if (event.key !== 'Tab') return
    const focusables = modalFocusables(modal)
    if (focusables.length === 0) {
      event.preventDefault?.()
      return
    }
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const active = typeof document !== 'undefined' ? document.activeElement : null
    const inside = focusables.includes(active)
    if (event.shiftKey) {
      if (!inside || active === first) {
        event.preventDefault?.()
        last.focus?.()
      }
    } else if (!inside || active === last) {
      event.preventDefault?.()
      first.focus?.()
    }
  })
}

function openModal(modal, trigger) {
  if (!modal) return
  if (activeModal && activeModal !== modal) closeModal(activeModal, false)
  activeModal = modal
  modalTrigger = trigger || (typeof document !== 'undefined' ? document.activeElement : null)
  bindModalKeys(modal)
  modal.classList.add('open')
  setBackgroundInert(true)
  const first = modalFocusables(modal)[0]
  if (first && typeof first.focus === 'function') first.focus()
}

function closeModal(modal, restoreFocus = true) {
  if (!modal) return
  if (modal.id === 'revokeModal') pendingRevokeId = null
  modal.classList.remove('open')
  if (activeModal !== modal) return
  activeModal = null
  setBackgroundInert(false)
  const trigger = modalTrigger
  modalTrigger = null
  if (restoreFocus && trigger && typeof trigger.focus === 'function') trigger.focus()
}

function renderUnpaired() {
  unpairedState = true
  lastErrorMessage = null
  stopPolling()
  $('onlineSummary').hidden = true
  $('btnManage').hidden = true
  $('hostCount').textContent = t('unpairedCount')
  $('hostList').innerHTML = `
    <li class="empty-state">
      <h2>${escapeHtml(t('unpairedHeading'))}</h2>
      <p>${escapeHtml(t('unpairedBody'))}</p>
      <a class="btn btn-primary" href="/pair">${escapeHtml(t('goPair'))}</a>
    </li>
  `
}

function renderError(message) {
  lastErrorMessage = message
  $('onlineSummary').hidden = true
  $('hostList').innerHTML = `
    <li class="empty-state">
      <p>${escapeHtml(message)}</p>
      <button type="button" class="btn" id="btnRetryLoad">${escapeHtml(t('retryLoad'))}</button>
    </li>
  `
  const retry = $('btnRetryLoad')
  if (retry) retry.addEventListener('click', () => void loadHosts())
}

function render() {
  if (unpairedState) {
    renderUnpaired()
    return
  }
  if (!loadedOnce && lastErrorMessage) {
    renderError(lastErrorMessage)
    return
  }
  const listState = captureHostListState()

  const onlineCount = hosts.filter((h) => h.online).length
  $('hostCount').textContent =
    language === 'zh-CN' ? `已配对主机（${hosts.length}）` : `Paired computers (${hosts.length})`

  const summary = $('onlineSummary')
  if (hosts.length > 0) {
    summary.hidden = false
    $('onlineSummaryText').textContent =
      language === 'zh-CN' ? `${onlineCount} / ${hosts.length} 台在线` : `${onlineCount} / ${hosts.length} online`
  } else {
    summary.hidden = true
  }

  const manageBtn = $('btnManage')
  manageBtn.hidden = hosts.length === 0
  manageBtn.textContent = managing ? t('done') : t('manage')
  manageBtn.className = managing ? 'btn-text' : 'btn-text btn-text-muted'

  if (hosts.length === 0) {
    managing = false
    manageBtn.hidden = true
    $('hostList').innerHTML = `<li class="empty-state">${escapeHtml(t('emptyList'))}</li>`
    restoreHostListState(listState)
    return
  }

  $('hostList').innerHTML = hosts
    .map((host) => {
      const isCurrent = Boolean(host.current || (currentHostId && host.hostId === currentHostId))
      const isOnline = Boolean(host.online)
      const clickable = isOnline && !managing && !busy
      const dotState = isOnline ? 'online' : 'offline'
      const currentMark = isCurrent && !managing ? `<span class="current-mark">${escapeHtml(t('current'))}</span>` : ''
      const fp = formatFingerprint(host.fingerprint)
      const busyAttr = busy ? 'disabled' : ''

      let rightControl = `<span class="offline-text">${escapeHtml(t('offlineTag'))}</span>`
      if (managing) {
        rightControl = `<button type="button" class="btn btn-danger-pill" data-revoke="${escapeHtml(host.hostId)}" ${busyAttr}>${escapeHtml(t('revoke'))}</button>`
      } else if (isOnline) {
        const label = isCurrent ? t('continueEnter') : t('switchEnter')
        rightControl = `<button type="button" class="btn ${isCurrent ? 'btn-primary' : ''}" data-enter="${escapeHtml(host.hostId)}" ${busyAttr}>${escapeHtml(label)}</button>`
      }

      const statusLabel = isOnline
        ? `<span class="host-state-online">${escapeHtml(t('online'))}</span>`
        : `<span>${escapeHtml(t('offline'))}</span>`
      const fpDetail = fp
        ? `<details class="host-details"><summary>${escapeHtml(t('fingerprintSummary'))}</summary><span class="host-fp">${escapeHtml(fp)}</span></details>`
        : ''
      const subContent = managing ? `<span class="host-fp">${escapeHtml(fp)}</span>` : `${statusLabel}${fpDetail}`

      return `
        <li class="host-row" data-online="${isOnline}" data-clickable="${clickable}" data-editing="${managing}" data-row-id="${escapeHtml(host.hostId)}">
          <div class="host-main">
            <div class="host-title-row">
              <span class="status-dot" data-state="${dotState}" aria-hidden="true"></span>
              <span class="host-name">${escapeHtml(host.name)}</span>
              ${currentMark}
            </div>
            <div class="host-sub">${subContent}</div>
          </div>
          <div class="host-right">${rightControl}</div>
        </li>
      `
    })
    .join('')
  restoreHostListState(listState)
}

function hostsSignature(list, currentId) {
  return JSON.stringify({
    currentId,
    hosts: list.map((h) => [h.hostId, h.name, Boolean(h.online), Boolean(h.current), h.fingerprint]),
  })
}

async function selectHost(hostId) {
  if (busy) return
  const target = hosts.find((h) => h.hostId === hostId)
  if (!target?.online) return
  busy = true
  render()
  let unpaired = false
  try {
    const res = await apiJson(`/v1/hosts/${encodeURIComponent(hostId)}/select`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    if (res.status === 401) {
      unpaired = true
      renderUnpaired()
      return
    }
    if (!res.ok) {
      showToast(res.data?.error?.message || t('switchFailed'))
      return
    }
    showToast(language === 'zh-CN' ? `正在进入「${target.name}」…` : `Opening "${target.name}"…`)
    let nextUrl = '/'
    try {
      const candidate = new URL(res.data?.redirect || '/', location.origin)
      if (candidate.origin === location.origin) nextUrl = candidate.pathname + candidate.search + candidate.hash
    } catch {
      nextUrl = '/'
    }
    location.assign(nextUrl)
  } catch {
    showToast(t('networkSwitchFailed'))
  } finally {
    busy = false
    if (!unpaired) render()
  }
}

async function revokeHost(hostId) {
  if (busy || !deviceId) return
  const target = hosts.find((h) => h.hostId === hostId)
  busy = true
  render()
  let shouldReload = false
  let unpaired = false
  try {
    const res = await apiJson(`/v1/hosts/${encodeURIComponent(hostId)}/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
    })
    if (res.status === 401) {
      unpaired = true
      renderUnpaired()
      return
    }
    if (!res.ok) {
      showToast(res.data?.error?.message || t('revokeFailed'))
      return
    }
    showToast(
      target ? (language === 'zh-CN' ? `已解除「${target.name}」` : `Removed "${target.name}"`) : t('revokedGeneric'),
    )
    shouldReload = true
  } catch {
    showToast(t('networkRevokeFailed'))
  } finally {
    busy = false
    if (!unpaired && !shouldReload) render()
  }
  if (shouldReload) await loadHosts()
}

async function loadHosts(options = {}) {
  const silent = Boolean(options.silent)
  if (silent && (busy || document.hidden || pendingRevokeId !== null)) {
    schedulePolling()
    return
  }
  try {
    const res = await apiJson('/v1/hosts')
    if (res.status === 401) {
      renderUnpaired()
      return
    }
    if (!res.ok || !res.data || !Array.isArray(res.data.hosts)) {
      if (!silent) renderError(res.data?.error?.message || t('loadFailed'))
      schedulePolling()
      return
    }
    const wasUnpaired = unpairedState
    unpairedState = false
    lastErrorMessage = null
    loadedOnce = true
    const nextHosts = res.data.hosts
    const nextDeviceId = typeof res.data.deviceId === 'string' ? res.data.deviceId : ''
    const nextCurrentHostId = typeof res.data.currentHostId === 'string' ? res.data.currentHostId : null
    const nextSig = hostsSignature(nextHosts, nextCurrentHostId)
    hosts = nextHosts
    deviceId = nextDeviceId
    currentHostId = nextCurrentHostId
    if (!silent || wasUnpaired || nextSig !== lastSignature) {
      lastSignature = nextSig
      render()
    }
    schedulePolling()
  } catch {
    if (!silent) renderError(t('networkLoadFailed'))
    schedulePolling()
  }
}

function bindEvents() {
  $('nodeOrigin').textContent = location.host || location.origin

  const btnLang = $('btnLang')
  if (btnLang) {
    btnLang.addEventListener('click', () => {
      language = language === 'en' ? 'zh-CN' : 'en'
      writeStorage(LANG_STORAGE, language === 'zh-CN' ? 'zh' : 'en')
      applyStaticCopy()
      render()
    })
  }

  $('hostList').addEventListener('click', (event) => {
    const revokeBtn = event.target.closest('[data-revoke]')
    if (revokeBtn) {
      pendingRevokeId = revokeBtn.getAttribute('data-revoke')
      const target = hosts.find((h) => h.hostId === pendingRevokeId)
      if (!target) return
      $('revokeModalText').textContent =
        language === 'zh-CN'
          ? `确定解除与「${target.name}」的配对？解除后仅影响这台电脑，其他已配对电脑不受影响。`
          : `Remove pairing with "${target.name}"? Other paired computers are not affected.`
      openModal($('revokeModal'), revokeBtn)
      return
    }

    if (event.target.closest('details, summary')) return
    if (managing || busy) return

    const enterBtn = event.target.closest('[data-enter]')
    if (enterBtn) {
      void selectHost(enterBtn.getAttribute('data-enter'))
      return
    }

    const row = event.target.closest('[data-clickable="true"]')
    if (row) {
      void selectHost(row.getAttribute('data-row-id'))
    }
  })

  $('btnManage').addEventListener('click', () => {
    managing = !managing
    render()
  })

  $('btnAddHost').addEventListener('click', (event) => {
    openModal($('addModal'), event?.currentTarget || $('btnAddHost'))
  })
  $('btnCloseAdd').addEventListener('click', () => {
    closeModal($('addModal'))
  })
  $('addModal').addEventListener('click', (event) => {
    if (event.target === $('addModal')) closeModal($('addModal'))
  })

  $('btnCancelRevoke').addEventListener('click', () => {
    pendingRevokeId = null
    closeModal($('revokeModal'))
  })
  $('revokeModal').addEventListener('click', (event) => {
    if (event.target === $('revokeModal')) {
      pendingRevokeId = null
      closeModal($('revokeModal'))
    }
  })
  $('btnConfirmRevoke').addEventListener('click', () => {
    const targetId = pendingRevokeId
    pendingRevokeId = null
    closeModal($('revokeModal'))
    if (targetId) void revokeHost(targetId)
  })

  if (typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopPolling()
      } else {
        void loadHosts({ silent: true })
      }
    })
  }
}

initTheme()
applyStaticCopy()
bindEvents()
void loadHosts()
