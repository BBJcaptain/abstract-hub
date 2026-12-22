/* ==========================================================================
   ABSTRACT HUB — service worker
   Generated at build time; APP_VERSION is substituted below.

   Scope is deliberately narrow. This caches the application shell so the app
   launches with no network, and nothing else:

     - library.enc is NOT cached here. The app stores it in IndexedDB and does
       its own conditional GET, so caching it twice would double the storage
       for no benefit and would let a stale SW cache override a fresh library.
     - Only same-origin GET requests are considered. There are no cross-origin
       requests to intercept, and refusing to handle them keeps this worker
       from ever becoming a proxy for something it should not touch.
   ========================================================================== */
'use strict';

const VERSION = '1.29';
const CACHE = `abstract-hub-shell-v${VERSION}`;
// Longest a launch waits for the network before using the cached app.
const NETWORK_WAIT_MS = 3000;

/* The shell. Everything needed to boot to the lock screen offline. */
const SHELL = ['./', './index.html', './manifest.json', './icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('abstract-hub-shell-') && k !== CACHE)
            .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // The encrypted library is the app's business, not the cache's.
  if (url.pathname.endsWith('/library.enc')) return;

  const isNavigation = request.mode === 'navigate'
    || url.pathname.endsWith('/index.html')
    || url.pathname.endsWith('/');

  if (isNavigation) {
    /* Network-first for the app shell, so a published update lands when the app
       is reopened. Offline, on a server error or after NETWORK_WAIT_MS, the
       cached shell boots instead and the download finishes behind it. */
    const network = fetch(request).then(async (fresh) => {
      if (fresh && fresh.ok && fresh.type === 'basic') {
        const cache = await caches.open(CACHE);
        await cache.put('./index.html', fresh.clone()).catch(() => {});
      }
      return fresh;
    }).catch(() => null);
    event.waitUntil(network);

    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = (await cache.match('./index.html'))
        || (await cache.match(request, { ignoreSearch: true }));
      const offline = () => new Response('Offline', { status: 503, statusText: 'Offline' });
      if (!cached) return (await network) || offline();

      const fresh = await Promise.race([
        network, new Promise((r) => setTimeout(r, NETWORK_WAIT_MS, null)),
      ]);
      return fresh && fresh.status < 500 ? fresh : cached;
    })());
    return;
  }

  /* Stale-while-revalidate for the rest of the shell (icon, manifest): paint
     instantly from cache, quietly refresh behind it. */
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request, { ignoreSearch: true });

    const network = fetch(request)
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })
      .catch(() => null);

    if (cached) return cached;

    const fresh = await network;
    if (fresh) return fresh;

    return new Response('Offline', { status: 503, statusText: 'Offline' });
  })());
});
