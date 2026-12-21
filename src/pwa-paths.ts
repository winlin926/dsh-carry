export const PWA_MANIFEST_PATH = '/rc/manifest.webmanifest'
export const PWA_ICON_PATH = '/rc/icon-512.png'
export const PWA_BADGE_PATH = '/rc/notification-badge.png'
export const APPLE_TOUCH_ICON_PATH = '/apple-touch-icon.png'
export const PWA_WORKER_PATH = '/rc/pwa-sw.js'
export const PREVIEW_WORKER_PATH = '/rc/preview-worker.js'

/**
 * Unified Service Worker script shared by `/rc/pwa-sw.js` and legacy `/rc/preview-worker.js`.
 * Combines direct workspace HTML preview proxying with Web Push notification display,
 * remote dismissal, and notification click window focusing.
 */
export function unifiedWorkerScript(): string {
  return String.raw`
const ASSET_CACHE = 'dsh-rc-assets-v1';
const ASSET_CACHE_PREFIX = 'dsh-rc-assets';
const ASSET_CACHE_LIMIT = 400;
const ASSET_REV = /^[\w-]{1,64}$/;
const ASSET_HASHED_NAME = /^\/assets\/.+[-.][A-Za-z0-9_-]{6,}\.(?:js|mjs|css|woff2?|svg|png|webp)$/i;
function cacheStore() {
  if (self.caches) return self.caches;
  return typeof caches === 'undefined' ? null : caches;
}
function assetRev(url) {
  const rev = url.searchParams.get('rev');
  return rev && ASSET_REV.test(rev) ? rev : null;
}
function isCacheableAsset(url) {
  let pathname = url.pathname;
  for (let i = 0; i < 3; i++) {
    let next;
    try { next = decodeURIComponent(pathname); } catch { return false; }
    if (next === pathname) break;
    pathname = next;
  }
  if (/[\\\x00-\x1f]/.test(pathname) || pathname.startsWith('//')) return false;
  if (pathname.split('/').some(part => part === '.' || part === '..')) return false;
  const lower = pathname.toLowerCase();
  if (lower === '/' || lower === '/index.html' || lower.endsWith('/index.html')) return false;
  if (/^\/(?:api|rc|v1|\.well-known)(?:\/|$)/.test(lower)) return false;
  if (assetRev(url) !== null) return true;
  return ASSET_HASHED_NAME.test(pathname);
}
function isNoStore(response) {
  const headers = response.headers;
  const value = headers && typeof headers.get === 'function' ? headers.get('cache-control') || '' : '';
  return /(?:^|,)\s*no-store\s*(?:,|$)/i.test(value);
}
async function maintainAssetCache(cache, url) {
  const rev = assetRev(url);
  if (rev !== null) {
    const keys = await cache.keys();
    for (const key of keys) {
      let cached;
      try { cached = new URL(key.url); } catch { continue; }
      if (cached.origin !== url.origin || cached.pathname !== url.pathname) continue;
      if (cached.searchParams.get('rev') !== rev) await cache.delete(key);
    }
  }
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - ASSET_CACHE_LIMIT; i++) await cache.delete(keys[i]);
}
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  try {
    const store = cacheStore();
    if (store) {
      const names = await store.keys();
      await Promise.all(names
        .filter(name => name.startsWith(ASSET_CACHE_PREFIX) && name !== ASSET_CACHE)
        .map(name => store.delete(name)));
    }
  } catch {}
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (/^\/rc\/workspace-preview\/[A-Za-z0-9_-]{43}\//.test(url.pathname)) {
    event.respondWith((async () => {
    const owner = event.clientId && await self.clients.get(event.clientId);
    const pages = await self.clients.matchAll({type: 'window'});
    for (const page of new Set([owner, ...pages.filter(page => page.visibilityState === 'visible'), ...pages])) {
      if (!page) continue;
      const path = new URL(page.url).pathname;
      if (path !== '/' && path !== '/index.html') continue;
      const moved = await new Promise(resolve => {
        const pipe = new MessageChannel();
        const end = value => { clearTimeout(timeout); pipe.port1.close(); resolve(value); };
        const timeout = setTimeout(() => end(null), 2000);
        pipe.port1.onmessage = ({data}) => end(data);
        try { page.postMessage({ type: 'dsh-preview', url: url.href }, [pipe.port2]); }
        catch { end(null); }
      });
      if (moved) return new Response(moved.body, {status: moved.status, headers: moved.headers});
    }
    return fetch(request);
  })());
    return;
  }
  if (!isCacheableAsset(url)) return;
  event.respondWith((async () => {
    const store = cacheStore();
    let cache = null;
    if (store) {
      try { cache = await store.open(ASSET_CACHE); } catch {}
    }
    if (cache) {
      try {
        const hit = await cache.match(request, {ignoreVary: true});
        if (hit) return hit;
      } catch {}
    }
    const response = await fetch(request);
    if (cache && response.status === 200 && !isNoStore(response)) {
      try {
        const copy = response.clone();
        const stored = cache.put(request, copy)
          .then(() => maintainAssetCache(cache, url))
          .catch(() => {});
        if (typeof event.waitUntil === 'function') event.waitUntil(stored);
      } catch {}
    }
    return response;
  })());
});
self.addEventListener('push', event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    try {
      const text = event.data ? event.data.text() : '';
      data = text ? { body: text } : {};
    } catch {
      data = {};
    }
  }
  if (data && data.kind === 'dismiss') {
    if (data.tag) {
      event.waitUntil(
        self.registration.getNotifications({ tag: data.tag }).then(list => {
          list.forEach(n => n.close());
        })
      );
    }
    return;
  }
  const title = (data && typeof data.title === 'string' && data.title) || 'DSH';
  const body = (data && typeof data.body === 'string' && data.body) || '';
  const tag = (data && typeof data.tag === 'string' && data.tag) || 'dsh-notification';
  const url = (data && typeof data.url === 'string' && data.url) || '/';
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
    icon: '/rc/icon-512.png',
    badge: '/rc/notification-badge.png',
      renotify: true,
      data: { url },
    })
  );
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const rawUrl = (event.notification && event.notification.data && typeof event.notification.data.url === 'string')
    ? event.notification.data.url
    : '/';
  const resolved = new URL(rawUrl, self.location.origin);
  const targetUrl = resolved.origin === self.location.origin ? resolved.href : self.location.origin + '/';
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of list) {
      try {
        if (new URL(client.url).origin === self.location.origin) {
          if (typeof client.focus === 'function') await client.focus();
          return;
        }
      } catch {}
    }
    if (typeof self.clients.openWindow === 'function') {
      await self.clients.openWindow(targetUrl);
    }
  })());
});`
}
