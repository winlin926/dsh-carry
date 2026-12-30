;(() => {
  // biome-ignore lint/suspicious/noRedundantUseStrict: Firefox runs a classic background script.
  'use strict'

  const COOKIE_PATHS = ['/', '/rc', '/rc/workspace-preview', '/rc/workspace-file']
  const trackedOrigins = new Set()
  let port = null
  let reconnectTimer = null
  // The built-in background page can start before Android registers its native delegate.
  let reconnectDelay = 25
  let changeTimer = null
  const dirtyOrigins = new Set()

  function isCanonicalHttpOrigin(value) {
    try {
      const url = new URL(value)
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value
    } catch {
      return false
    }
  }

  function isValidCredential(value) {
    return (
      typeof value === 'string' && /^(?:relay-[a-f0-9]{64}|[A-Za-z0-9_-]{1,64})\.[A-Za-z0-9_-]{16,128}$/.test(value)
    )
  }

  function domainMatches(cookieDomain, hostname) {
    if (!cookieDomain || !hostname) return false
    const normalized = cookieDomain.toLowerCase().replace(/^\.+/, '')
    if (!normalized) return false
    return hostname === normalized || hostname.endsWith(`.${normalized}`)
  }

  async function readCookieHeader(origin) {
    const byName = new Map()
    const paths = await Promise.allSettled(COOKIE_PATHS.map((path) => browser.cookies.getAll({ url: origin + path })))
    for (const result of paths) {
      if (result.status === 'rejected') continue
      for (const item of result.value) {
        if (item && typeof item.name === 'string' && item.name && !byName.has(item.name)) {
          byName.set(item.name, typeof item.value === 'string' ? item.value : '')
        }
      }
    }
    // A successful renewal copied the old cookie to this exact entry. A different
    // legacy value may still be the only login for another port on the same host.
    const legacy = byName.get('dsh_rc')
    if (legacy && legacy === byName.get(deviceCookies.name(origin))) {
      void browser.cookies.remove({ url: `${origin}/`, name: 'dsh_rc' })
    }
    return deviceCookies.select(origin, Array.from(byName, ([name, value]) => `${name}=${value}`).join('; '))
  }

  function safePost(message) {
    if (!port) return
    try {
      port.postMessage(message)
    } catch (_err) {
      // Port may have disconnected while the app is tearing down.
    }
  }

  async function pushCookies(origin, id) {
    const cookie = await readCookieHeader(origin)
    safePost({
      type: 'cookies',
      id: id || null,
      origin,
      cookie,
    })
  }

  async function setOriginCookie(origin, credential, id, maxAge) {
    let ok = false
    if (!isCanonicalHttpOrigin(origin) || !isValidCredential(credential)) {
      safePost({ type: 'setOriginCookieResult', id: id || null, ok: false })
      return
    }
    try {
      await browser.cookies.set({
        url: `${origin}/`,
        name: deviceCookies.name(origin),
        value: credential,
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: origin.startsWith('https://'),
        ...(origin.startsWith('https://') && Number.isInteger(maxAge) && maxAge > 0 && maxAge <= 2592000
          ? { expirationDate: Math.floor(Date.now() / 1000) + maxAge }
          : {}),
      })
      ok = true
    } catch (_err) {
      // Write failures leave the existing credential untouched.
    }
    safePost({ type: 'setOriginCookieResult', id: id || null, ok })
  }

  function connect() {
    if (port) return
    try {
      port = browser.runtime.connectNative('dshCarryCookies')
    } catch (_err) {
      scheduleReconnect()
      return
    }
    port.onMessage.addListener((message) => {
      reconnectDelay = 25
      if (!message || typeof message !== 'object') return
      if (message.type === 'storage') {
        const { id, origins, targets, web, offline, shared } = message
        if (!origins.every(isCanonicalHttpOrigin) || !targets.every((target) => origins.includes(target))) {
          safePost({ type: 'storageResult', id, ok: false })
          return
        }
        browser.carryStorage.manage(origins, targets, web, offline, shared).then(
          (result) => safePost({ type: 'storageResult', id, ...result }),
          () => safePost({ type: 'storageResult', id, ok: false }),
        )
        return
      }
      const origin = typeof message.origin === 'string' ? message.origin : ''
      if (!origin) return
      if (message.type === 'getCookies') {
        trackedOrigins.add(origin)
        void pushCookies(origin, typeof message.id === 'string' ? message.id : null)
      } else if (message.type === 'setOriginCookie') {
        void setOriginCookie(
          origin,
          typeof message.credential === 'string' ? message.credential : '',
          typeof message.id === 'string' ? message.id : null,
          message.maxAge,
        )
      } else if (message.type === 'trackOrigin') {
        trackedOrigins.add(origin)
        void pushCookies(origin, null)
      } else if (message.type === 'forgetOrigin') {
        trackedOrigins.delete(origin)
        dirtyOrigins.delete(origin)
        void browser.cookies.remove({ url: `${origin}/`, name: deviceCookies.name(origin) })
      }
    })
    port.onDisconnect.addListener(() => {
      port = null
      scheduleReconnect()
    })
  }

  function scheduleReconnect() {
    if (reconnectTimer !== null) return
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      connect()
    }, reconnectDelay)
    reconnectDelay = Math.min(250, reconnectDelay * 2)
  }

  browser.cookies.onChanged.addListener((changeInfo) => {
    if (trackedOrigins.size === 0) return
    const { domain, name } = changeInfo.cookie

    for (const origin of trackedOrigins) {
      if (name.startsWith('dsh_rc_') && name !== deviceCookies.name(origin)) continue
      if (domainMatches(domain, new URL(origin).hostname)) {
        dirtyOrigins.add(origin)
      }
    }
    if (dirtyOrigins.size === 0 || changeTimer !== null) return
    changeTimer = setTimeout(() => {
      changeTimer = null
      for (const origin of dirtyOrigins) {
        void pushCookies(origin, null)
      }
      dirtyOrigins.clear()
    }, 80)
  })

  connect()
})()
