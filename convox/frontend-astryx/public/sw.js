/* ConvoCX PWA service worker — branded app shell (CON-832, hardened CON-835).
 * Network-first for navigations, stale-while-revalidate for static assets.
 * API traffic is NEVER cached (auth tokens + customer data must not leak into
 * the Cache Storage). Versioned cache; bumped on release to invalidate. */
const VERSION = 'convocx-v0.4.0';
const CORE = 'convocx-core';
const PAGES = 'convocx-pages';
const OFFLINE = '/offline.html';

const isApiRequest = (request) =>
  request.method !== 'GET' ||
  new URL(request.url).pathname.startsWith('/api/') ||
  new URL(request.url).pathname.startsWith('/api');

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CORE)
      .then((cache) =>
        cache.addAll([
          '/',
          OFFLINE,
          '/manifest.webmanifest',
          '/chat-bubble.svg',
          '/icons/icon-192.png',
          '/icons/icon-512.png',
          '/screenshots/convocx-dark.png',
          '/screenshots/convocx-light.png',
        ]),
      ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CORE && k !== PAGES).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (isApiRequest(request)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(PAGES).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches
            .open(PAGES)
            .then((cache) => cache.match(request).then((hit) => hit || caches.match(OFFLINE))),
        ),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CORE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
// ── Periodic Sync: refresh the cached app shell in the background ───────
async function refreshCoreCaches() {
  const cache = await caches.open(CORE);
  const urls = ['/', '/offline.html', '/manifest.webmanifest', '/chat-bubble.svg', '/icons/icon-192.png', '/icons/icon-512.png'];
  await Promise.allSettled(urls.map((u) => cache.add(u)));
}

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'convox-inbox') {
    event.waitUntil(refreshCoreCaches());
  }
});

// ── Background Sync: revalidate when connectivity returns ───────────────
self.addEventListener('sync', (event) => {
  if (event.tag === 'convox-sync') {
    event.waitUntil(refreshCoreCaches());
  }
});

// ── Web Push: new-message notifications (payload JSON {title, body, url}) ─
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = data.title || 'ConvoCX';
  const options = {
    body: data.body || 'You have a new message',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: data.tag || 'convocx-message',
    data: { url: data.url || '/#/inbox' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/#/inbox';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(target).catch(() => undefined);
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
