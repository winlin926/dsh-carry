export const PWA_MANIFEST_PATH = '/rc/manifest.webmanifest'
export const PWA_ICON_PATH = '/rc/icon-512.png'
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
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
    !/^\/rc\/workspace-preview\/[A-Za-z0-9_-]{43}\//.test(url.pathname)) return;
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
      badge: '/rc/icon-512.png',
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
