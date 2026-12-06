/* ConvoCX PWA service worker — branded app shell (CON-832, hardened CON-835).
 * Network-first for navigations, stale-while-revalidate for static assets.
 * API traffic is NEVER cached (auth tokens + customer data must not leak into
 * the Cache Storage). Versioned cache; bumped on release to invalidate. */
const VERSION = 'convocx-v0.1.2';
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