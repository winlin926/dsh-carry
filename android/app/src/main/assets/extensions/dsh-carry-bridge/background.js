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
  let pairingBootstrapKey = null

  function hostnameOf(origin) {
    try {
      return new URL(origin).hostname.toLowerCase()
    } catch (_err) {
      return ''
    }
  }

  function isSecureOrigin(value) {
    try {
      const url = new URL(value)
      return url.protocol === 'https:' && url.origin === value
    } catch {
      return false
    }
  }

  function isCanonicalHttpOrigin(value) {
    try {
      const url = new URL(value)
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value
    } catch {
      return false
    }
  }

  function isValidCredential(value) {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_-]{16,128}$/.test(value)
  }

  function domainMatches(cookieDomain, hostname) {
    if (!cookieDomain || !hostname) return false
    const normalized = cookieDomain.toLowerCase().replace(/^\.+/, '')
    if (!normalized) return false
    return hostname === normalized || hostname.endsWith('.' + normalized)
  }

  async function readCookieHeader(origin) {
    const byName = new Map()
    for (const path of COOKIE_PATHS) {
      try {
        const list = await browser.cookies.getAll({ url: origin + path })
        for (const item of list) {
          if (item && typeof item.name === 'string' && item.name && !byName.has(item.name)) {
            byName.set(item.name, typeof item.value === 'string' ? item.value : '')
          }
        }
      } catch (_err) {
        // Ignore individual path failures; keep best-effort cookies collected so far.
      }
    }
    const pairs = []
    for (const [name, value] of byName.entries()) {
      pairs.push(`${name}=${value}`)
    }
    return pairs.join('; ')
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

  async function mirrorDeviceCookie(fromOrigin, toOrigin, id) {
    let ok = false
    let count = 0
    let skipped = 0
    try {
      const [fromList, toList] = await Promise.all([
        browser.cookies.getAll({ url: fromOrigin + '/' }),
        browser.cookies.getAll({ url: toOrigin + '/' }),
      ])
      for (const item of fromList) {
        if (item?.name !== 'dsh_rc' || typeof item.value !== 'string') continue
        const path = typeof item.path === 'string' && item.path.startsWith('/') ? item.path : '/'
        // Only a secure public credential may seed an HTTPS LAN mirror. A previous mirror value is
        // stale after re-pairing and is overwritten below; plain HTTP LAN never reaches this code.
        if (!item.secure) continue
        const expectedHttpOnly = Boolean(item.httpOnly)
        const matched =
          Array.isArray(toList) &&
          toList.some(
            (existing) =>
              existing?.name === 'dsh_rc' &&
              existing.value === item.value &&
              (existing.path || '/') === path &&
              existing.secure === true &&
              Boolean(existing.httpOnly) === expectedHttpOnly,
          )
        if (matched) {
          count += 1
          skipped += 1
          ok = true
          continue
        }
        const details = {
          url: toOrigin + path,
          name: item.name,
          value: item.value,
          path,
          secure: true,
          httpOnly: expectedHttpOnly,
        }
        if (item.sameSite) details.sameSite = item.sameSite
        try {
          await browser.cookies.set(details)
          count += 1
          ok = true
        } catch (_err) {
          // Try the next applicable path; failure leaves the public fallback intact.
        }
      }
    } catch (_err) {
      ok = false
    }
    safePost({
      type: 'cookieMirrorResult',
      id: id || null,
      ok,
      count,
      skipped: skipped > 0 && skipped === count,
    })
  }

  async function setOriginCookie(origin, credential, id) {
    let ok = false
    if (!isCanonicalHttpOrigin(origin) || !isValidCredential(credential)) {
      safePost({ type: 'setOriginCookieResult', id: id || null, ok: false })
      return
    }
    try {
      await browser.cookies.set({
        url: origin + '/',
        name: 'dsh_rc',
        value: credential,
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: origin.startsWith('https://'),
      })
      ok = true
    } catch (_err) {
      // Write failures leave the existing credential untouched.
    }
    safePost({ type: 'setOriginCookieResult', id: id || null, ok })
  }

  if (browser.webRequest && browser.webRequest.onBeforeRequest) {
    browser.webRequest.onBeforeRequest.addListener(
      (details) => {
        const raw = details?.requestBody?.raw?.[0]?.bytes
        if (details?.method !== 'POST' || !pairingBootstrapKey || !details.url.startsWith('http://') || !raw) return
        try {
          const parsed = JSON.parse(new TextDecoder().decode(raw))
          if (!parsed || typeof parsed !== 'object' || parsed.publicBootstrapKey) return
          parsed.publicBootstrapKey = pairingBootstrapKey
          return { requestBody: { raw: [{ bytes: new TextEncoder().encode(JSON.stringify(parsed)) }] } }
        } catch (_err) {
          return
        }
      },
      { urls: ['http://*/rc/pair/request'] },
      ['blocking', 'requestBody'],
    )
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
      const origin = typeof message.origin === 'string' ? message.origin : ''
      if (!origin) return
      if (message.type === 'getCookies') {
        trackedOrigins.add(origin)
        void pushCookies(origin, typeof message.id === 'string' ? message.id : null)
      } else if (message.type === 'mirrorCookie') {
        const toOrigin = typeof message.toOrigin === 'string' ? message.toOrigin : ''
        if (!isSecureOrigin(origin) || !isSecureOrigin(toOrigin) || origin === toOrigin) {
          safePost({ type: 'cookieMirrorResult', id: message.id || null, ok: false, count: 0 })
          return
        }
        void mirrorDeviceCookie(origin, toOrigin, typeof message.id === 'string' ? message.id : null)
      } else if (message.type === 'setOriginCookie') {
        void setOriginCookie(
          origin,
          typeof message.credential === 'string' ? message.credential : '',
          typeof message.id === 'string' ? message.id : null,
        )
      } else if (message.type === 'setPairingBootstrapKey') {
        const key = typeof message.key === 'string' ? message.key : ''
        pairingBootstrapKey = /^[A-Za-z0-9+/=]{64,1024}$/.test(key) ? key : null
      } else if (message.type === 'trackOrigin') {
        trackedOrigins.add(origin)
        void pushCookies(origin, null)
      } else if (message.type === 'forgetOrigin') {
        trackedOrigins.delete(origin)
        dirtyOrigins.delete(origin)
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
    const cookieDomain = changeInfo?.cookie ? changeInfo.cookie.domain : ''

    for (const origin of trackedOrigins) {
      if (!cookieDomain || domainMatches(cookieDomain, hostnameOf(origin))) {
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
