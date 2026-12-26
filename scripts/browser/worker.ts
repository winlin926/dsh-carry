export default function installWorker(
  self: ServiceWorkerGlobalScope,
  ASSET_CACHE: string,
  ASSET_CACHE_PREFIX: string,
  CACHE_CLEAR_QUERY: string,
  ASSET_REV: RegExp,
  BOOT_VERSION: RegExp,
  ASSET_HASHED_NAME: RegExp,
  PACKAGE_HASHED_ASSET: RegExp,
) {
  const ASSET_CACHE_LIMIT = 400
  function cacheStore() {
    if (self.caches) return self.caches
    return typeof caches === 'undefined' ? null : caches
  }
  function assetRev(url: URL) {
    const rev = url.searchParams.get('rev')
    return rev && ASSET_REV.test(rev) ? rev : null
  }
  function bootVer(url: URL) {
    if (url.pathname !== '/rc/boot.js') return null
    const v = url.searchParams.get('v')
    return v && BOOT_VERSION.test(v) ? v : null
  }
  function assetSlotKey(url: URL) {
    const slot = new URL(url.href)
    slot.searchParams.delete('rev')
    slot.hash = ''
    return slot.href
  }
  function isCacheableAsset(url: URL) {
    let pathname = url.pathname
    for (let i = 0; i < 3; i++) {
      let next: string
      try {
        next = decodeURIComponent(pathname)
      } catch {
        return false
      }
      if (next === pathname) break
      pathname = next
    }
    if (/[\\\x00-\x1f]/.test(pathname) || pathname.startsWith('//')) return false
    if (pathname.split('/').some((part) => part === '.' || part === '..')) return false
    const lower = pathname.toLowerCase()
    if (lower === '/rc/boot.js') return bootVer(url) !== null
    if (lower === '/' || lower === '/index.html' || lower.endsWith('/index.html')) return false
    if (/^\/(?:api|rc|v1|\.well-known)(?:\/|$)/.test(lower)) return false
    if (assetRev(url) !== null) return true
    return ASSET_HASHED_NAME.test(pathname) || PACKAGE_HASHED_ASSET.test(pathname)
  }
  function isNoStore(response: Response) {
    const headers = response.headers
    const value = headers && typeof headers.get === 'function' ? headers.get('cache-control') || '' : ''
    return /(?:^|,)\s*no-store\s*(?:,|$)/i.test(value)
  }
  function isImmutable(response: Response) {
    const headers = response.headers
    const value = headers && typeof headers.get === 'function' ? headers.get('cache-control') || '' : ''
    return /(?:^|,)\s*immutable\s*(?:,|$)/i.test(value)
  }
  async function resolvePreload(event: FetchEvent) {
    if (!event.preloadResponse) return null
    try {
      const preloaded = await event.preloadResponse
      if (preloaded && preloaded.type !== 'error') return preloaded
    } catch {}
    return null
  }
  async function clearAssetCaches() {
    const store = cacheStore()
    if (!store) return 0
    const names = await store.keys()
    const targets = names.filter((name) => name.startsWith(ASSET_CACHE_PREFIX))
    await Promise.all(targets.map((name) => store.delete(name)))
    return targets.length
  }
  async function maintainAssetCache(cache: Cache, url: URL) {
    const boot = bootVer(url)
    if (boot !== null) {
      const keys = await cache.keys()
      for (const key of keys) {
        let cached: URL
        try {
          cached = new URL(key.url)
        } catch {
          continue
        }
        if (cached.origin !== url.origin || cached.pathname !== '/rc/boot.js') continue
        if (cached.searchParams.get('v') !== boot) await cache.delete(key)
      }
    } else {
      const rev = assetRev(url)
      if (rev !== null) {
        const slot = assetSlotKey(url)
        const keys = await cache.keys()
        for (const key of keys) {
          let cached: URL
          try {
            cached = new URL(key.url)
          } catch {
            continue
          }
          if (assetSlotKey(cached) !== slot) continue
          if (cached.searchParams.get('rev') !== rev) await cache.delete(key)
        }
      }
    }
    const keys = await cache.keys()
    for (let i = 0; i < keys.length - ASSET_CACHE_LIMIT; i++) await cache.delete(keys[i]!)
  }
  self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()))
  self.addEventListener('activate', (event) =>
    event.waitUntil(
      (async () => {
        try {
          const store = cacheStore()
          if (store) {
            const names = await store.keys()
            await Promise.all(
              names
                .filter((name) => name.startsWith(ASSET_CACHE_PREFIX) && name !== ASSET_CACHE)
                .map((name) => store.delete(name)),
            )
          }
        } catch {}
        try {
          const preload = self.registration?.navigationPreload
          if (preload && typeof preload.enable === 'function') await preload.enable()
        } catch {}
        await self.clients.claim()
      })(),
    ),
  )
  self.addEventListener('message', (event) => {
    if (event.data?.type !== 'dsh-clear-asset-cache') return
    const port = event.ports?.[0]
    const work = clearAssetCaches().then(
      (cleared) => {
        if (port) port.postMessage({ ok: true, cleared })
      },
      () => {
        if (port) port.postMessage({ ok: false, cleared: 0 })
      },
    )
    if (typeof event.waitUntil === 'function') event.waitUntil(work)
  })
  self.addEventListener('fetch', (event) => {
    const request = event.request
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.origin !== self.location.origin) return
    if (/^\/rc\/workspace-preview\/[A-Za-z0-9_-]{43}\//.test(url.pathname)) {
      event.respondWith(
        (async () => {
          const owner = event.clientId && (await self.clients.get(event.clientId))
          const pages = await self.clients.matchAll({ type: 'window' })
          for (const page of new Set([
            owner,
            ...pages.filter((page) => page.visibilityState === 'visible'),
            ...pages,
          ])) {
            if (!page) continue
            const path = new URL(page.url).pathname
            if (path !== '/' && path !== '/index.html') continue
            type Moved = { body: BodyInit | null; status: number; headers: HeadersInit }
            const moved = await new Promise<Moved | null>((resolve) => {
              const pipe = new MessageChannel()
              const end = (value: Moved | null) => {
                clearTimeout(timeout)
                pipe.port1.close()
                resolve(value)
              }
              const timeout = setTimeout(() => end(null), 2000)
              pipe.port1.onmessage = ({ data }) => end(data)
              try {
                page.postMessage({ type: 'dsh-preview', url: url.href }, [pipe.port2])
              } catch {
                end(null)
              }
            })
            if (moved) {
              if (event.preloadResponse && typeof event.waitUntil === 'function') {
                event.waitUntil(Promise.resolve(event.preloadResponse).catch(() => {}))
              }
              return new Response(moved.body, { status: moved.status, headers: moved.headers })
            }
          }
          const preloaded = await resolvePreload(event)
          if (preloaded) return preloaded
          return fetch(request)
        })(),
      )
      return
    }
    const isClearCacheNav =
      url.searchParams.has(CACHE_CLEAR_QUERY) &&
      (request.mode === 'navigate' ||
        (!isCacheableAsset(url) && !/^\/(?:api|rc|v1|\.well-known)(?:\/|$)/i.test(url.pathname)))
    if (isClearCacheNav) {
      event.respondWith(
        (async () => {
          try {
            await clearAssetCaches()
          } catch {}
          const preloaded = await resolvePreload(event)
          if (preloaded) return preloaded
          return fetch(request)
        })(),
      )
      return
    }
    if (request.mode === 'navigate' && 'preloadResponse' in event) {
      event.respondWith(
        (async () => {
          const preloaded = await resolvePreload(event)
          if (preloaded) return preloaded
          return fetch(request)
        })(),
      )
      return
    }
    if (!isCacheableAsset(url)) return
    event.respondWith(
      (async () => {
        const store = cacheStore()
        let cache = null
        if (store) {
          try {
            cache = await store.open(ASSET_CACHE)
          } catch {}
        }
        if (cache) {
          try {
            const hit = await cache.match(request, { ignoreVary: true })
            if (hit) return hit
          } catch {}
        }
        const response = await fetch(request)
        const requireImmutable = bootVer(url) !== null
        if (cache && response.status === 200 && !isNoStore(response) && (!requireImmutable || isImmutable(response))) {
          try {
            const copy = response.clone()
            const stored = cache
              .put(request, copy)
              .then(() => maintainAssetCache(cache, url))
              .catch(() => {})
            if (typeof event.waitUntil === 'function') event.waitUntil(stored)
          } catch {}
        }
        return response
      })(),
    )
  })
  self.addEventListener('push', (event) => {
    let data: { kind?: string; title?: string; body?: string; tag?: string; url?: string } = {}
    try {
      data = event.data ? event.data.json() : {}
    } catch {
      try {
        const text = event.data ? event.data.text() : ''
        data = text ? { body: text } : {}
      } catch {
        data = {}
      }
    }
    if (data && data.kind === 'dismiss') {
      if (data.tag) {
        event.waitUntil(
          self.registration.getNotifications({ tag: data.tag }).then((list) => {
            for (const notification of list) notification.close()
          }),
        )
      }
      return
    }
    const title = (data && typeof data.title === 'string' && data.title) || 'DSH'
    const body = (data && typeof data.body === 'string' && data.body) || ''
    const tag = (data && typeof data.tag === 'string' && data.tag) || 'dsh-notification'
    const url = (data && typeof data.url === 'string' && data.url) || '/'
    event.waitUntil(
      self.registration.showNotification(title, {
        body,
        tag,
        icon: '/rc/icon-512.png',
        badge: '/rc/notification-badge.png',
        renotify: true,
        data: { url },
      } as NotificationOptions),
    )
  })
  self.addEventListener('notificationclick', (event) => {
    event.notification.close()
    const rawUrl = typeof event.notification?.data?.url === 'string' ? event.notification.data.url : '/'
    const resolved = new URL(rawUrl, self.location.origin)
    const targetUrl = resolved.origin === self.location.origin ? resolved.href : self.location.origin + '/'
    event.waitUntil(
      (async () => {
        const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        for (const client of list) {
          try {
            if (new URL(client.url).origin === self.location.origin) {
              if (typeof client.focus === 'function') await client.focus()
              return
            }
          } catch {}
        }
        if (typeof self.clients.openWindow === 'function') {
          await self.clients.openWindow(targetUrl)
        }
      })(),
    )
  })
}
