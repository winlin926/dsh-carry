const THEME_STORAGE = 'dsh-hosts-theme'

const $ = (id) => document.getElementById(id)

let hosts = []
let deviceId = ''
let currentHostId = null
let managing = false
let busy = false
let pendingRevokeId = null
let toastTimer = null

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
  return upper.length >= 16
    ? `${upper.slice(0, 4)}-${upper.slice(4, 8)}-${upper.slice(8, 12)}-${upper.slice(12, 16)}`
    : upper
}

function showToast(msg) {
  const el = $('toast')
  el.textContent = msg
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200)
}

function initTheme() {
  const saved = localStorage.getItem(THEME_STORAGE)
  if (saved === 'light' || saved === 'dark') {
    document.documentElement.setAttribute('data-theme', saved)
  }
  $('btnTheme').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme')
    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches
    const next = current === 'dark' ? 'light' : current === 'light' ? 'dark' : prefersDark ? 'light' : 'dark'
    document.documentElement.setAttribute('data-theme', next)
    try {
      localStorage.setItem(THEME_STORAGE, next)
    } catch {
      /* ignore storage failure */
    }
  })
}

async function apiJson(path, init = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: {
      accept: 'application/json',
      ...(init.headers || {}),
    },
  })
  const data = await response.json().catch(() => null)
  return { status: response.status, ok: response.ok, data }
}

function renderUnpaired() {
  $('onlineSummary').hidden = true
  $('btnManage').hidden = true
  $('hostCount').textContent = '尚未配对电脑'
  $('hostList').innerHTML = `
    <li class="empty-state">
      <h2>当前浏览器尚未配对电脑</h2>
      <p>请扫描电脑 DSH 远程控制面板中的二维码，完成配对后即可在这里切换多台电脑。</p>
      <a class="btn btn-primary" href="/pair">前往配对页</a>
    </li>
  `
}

function renderError(message) {
  $('onlineSummary').hidden = true
  $('hostList').innerHTML = `
    <li class="empty-state">
      <p>${escapeHtml(message)}</p>
      <button type="button" class="btn" id="btnRetryLoad">重新加载</button>
    </li>
  `
  const retry = $('btnRetryLoad')
  if (retry) retry.addEventListener('click', () => void loadHosts())
}

function render() {
  const onlineCount = hosts.filter((h) => h.online).length
  $('hostCount').textContent = `已配对主机（${hosts.length}）`

  const summary = $('onlineSummary')
  if (hosts.length > 0) {
    summary.hidden = false
    $('onlineSummaryText').textContent = `${onlineCount} / ${hosts.length} 台在线`
  } else {
    summary.hidden = true
  }

  const manageBtn = $('btnManage')
  manageBtn.hidden = hosts.length === 0
  manageBtn.textContent = managing ? '完成' : '管理'
  manageBtn.className = managing ? 'btn-text' : 'btn-text btn-text-muted'

  if (hosts.length === 0) {
    managing = false
    manageBtn.hidden = true
    $('hostList').innerHTML = '<li class="empty-state">暂无已配对主机，点右上角「+ 添加电脑」扫码接入。</li>'
    return
  }

  $('hostList').innerHTML = hosts
    .map((host) => {
      const isCurrent = Boolean(host.current || (currentHostId && host.hostId === currentHostId))
      const isOnline = Boolean(host.online)
      const clickable = isOnline && !managing && !busy
      const dotState = isOnline ? 'online' : 'offline'
      const currentMark = isCurrent && !managing ? '<span class="current-mark">当前</span>' : ''
      const fp = formatFingerprint(host.fingerprint)

      let rightControl = '<span class="offline-text">离线</span>'
      if (managing) {
        rightControl = `<button type="button" class="btn btn-danger-pill" data-revoke="${escapeHtml(host.hostId)}" ${busy ? 'disabled' : ''}>解除</button>`
      } else if (isOnline) {
        const label = isCurrent ? '继续进入 →' : '切换并进入'
        rightControl = `<button type="button" class="btn ${isCurrent ? 'btn-primary' : ''}" data-enter="${escapeHtml(host.hostId)}" ${busy ? 'disabled' : ''}>${label}</button>`
      }

      const subContent = managing
        ? `<span class="host-fp">${escapeHtml(fp)}</span>`
        : `<span>${isOnline ? '在线' : '当前离线'}</span><span class="host-fp">${escapeHtml(fp)}</span>`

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
}

async function selectHost(hostId) {
  if (busy) return
  const target = hosts.find((h) => h.hostId === hostId)
  if (!target?.online) return
  busy = true
  render()
  try {
    const res = await apiJson(`/v1/hosts/${encodeURIComponent(hostId)}/select`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    if (res.status === 401) {
      renderUnpaired()
      return
    }
    if (!res.ok) {
      showToast(res.data?.error?.message || '切换失败，请重试')
      return
    }
    showToast(`正在进入「${target.name}」…`)
    location.assign(res.data?.redirect || '/')
  } catch {
    showToast('网络异常，切换失败')
  } finally {
    busy = false
    render()
  }
}

async function revokeHost(hostId) {
  if (busy || !deviceId) return
  const target = hosts.find((h) => h.hostId === hostId)
  busy = true
  render()
  try {
    const res = await apiJson(`/v1/hosts/${encodeURIComponent(hostId)}/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
    })
    if (res.status === 401) {
      renderUnpaired()
      return
    }
    if (!res.ok) {
      showToast(res.data?.error?.message || '解除配对失败')
      return
    }
    showToast(target ? `已解除「${target.name}」` : '已解除配对')
    await loadHosts()
  } catch {
    showToast('网络异常，解除配对失败')
  } finally {
    busy = false
  }
}

async function loadHosts() {
  try {
    const res = await apiJson('/v1/hosts')
    if (res.status === 401) {
      renderUnpaired()
      return
    }
    if (!res.ok || !res.data || !Array.isArray(res.data.hosts)) {
      renderError(res.data?.error?.message || '无法读取已配对主机列表。')
      return
    }
    hosts = res.data.hosts
    deviceId = typeof res.data.deviceId === 'string' ? res.data.deviceId : ''
    currentHostId = typeof res.data.currentHostId === 'string' ? res.data.currentHostId : null
    if (res.data.node) {
      const parts = ['dsh-carry 中继节点']
      if (res.data.node.version) parts.push(`v${res.data.node.version}`)
      $('nodeMeta').textContent = parts.join(' · ')
      $('nodeFp').textContent = formatFingerprint(res.data.node.fingerprint)
    }
    render()
  } catch {
    renderError('无法连接到中继节点，请检查网络后重试。')
  }
}

function bindEvents() {
  $('nodeOrigin').textContent = location.host || location.origin

  $('hostList').addEventListener('click', (event) => {
    const revokeBtn = event.target.closest('[data-revoke]')
    if (revokeBtn) {
      pendingRevokeId = revokeBtn.getAttribute('data-revoke')
      const target = hosts.find((h) => h.hostId === pendingRevokeId)
      if (!target) return
      $('revokeModalText').textContent =
        `确定解除与「${target.name}」的配对？解除后仅影响这台电脑，其他已配对电脑不受影响。`
      $('revokeModal').classList.add('open')
      return
    }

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

  $('btnAddHost').addEventListener('click', () => {
    $('addModal').classList.add('open')
  })
  $('btnCloseAdd').addEventListener('click', () => {
    $('addModal').classList.remove('open')
  })
  $('addModal').addEventListener('click', (event) => {
    if (event.target === $('addModal')) $('addModal').classList.remove('open')
  })

  $('btnCancelRevoke').addEventListener('click', () => {
    pendingRevokeId = null
    $('revokeModal').classList.remove('open')
  })
  $('revokeModal').addEventListener('click', (event) => {
    if (event.target === $('revokeModal')) {
      pendingRevokeId = null
      $('revokeModal').classList.remove('open')
    }
  })
  $('btnConfirmRevoke').addEventListener('click', () => {
    const targetId = pendingRevokeId
    pendingRevokeId = null
    $('revokeModal').classList.remove('open')
    if (targetId) void revokeHost(targetId)
  })

  const tipWrap = $('infoTipWrap')
  const tipBtn = $('btnInfoTip')
  tipBtn.addEventListener('click', (event) => {
    event.stopPropagation()
    const next = tipWrap.getAttribute('data-open') !== 'true'
    tipWrap.setAttribute('data-open', String(next))
    tipBtn.setAttribute('aria-expanded', String(next))
  })
  document.addEventListener('click', () => {
    if (tipWrap.getAttribute('data-open') === 'true') {
      tipWrap.setAttribute('data-open', 'false')
      tipBtn.setAttribute('aria-expanded', 'false')
    }
  })
}

initTheme()
bindEvents()
void loadHosts()
