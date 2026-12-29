// sw.js — PPK DriveHub Service Worker
// v26: Strict network-first with cache:'no-store' for JS/CSS + clean URL no-cache protection
var CACHE_NAME = 'ppk-20261229_0835';

// Only pre-cache truly static fallback assets. HTML/JS/CSS always fetch fresh from network.
var STATIC_ASSETS = [
  '/manifest.json'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(STATIC_ASSETS);
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(
        names.filter(function (n) { return n !== CACHE_NAME; })
             .map(function (n) { return caches.delete(n); })
      );
    }).then(function () { return self.clients.claim(); })
  );
});

// Allow page to trigger immediate activation or full cache purge
self.addEventListener('message', function (e) {
  if (!e.data) return;
  if (e.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (e.data.type === 'CLEAR_CACHES') {
    caches.keys().then(function (names) {
      return Promise.all(names.map(function (n) { return caches.delete(n); }));
    });
  }
});

function isJsCss(url) {
  return /\.(js|css)(\?|$)/i.test(url.pathname);
}

self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  // Never intercept API, version.json, sw.js, or HTML page navigations
  if (url.pathname.startsWith('/api/') || url.pathname === '/version.json' || url.pathname === '/sw.js') return;
  if (e.request.mode === 'navigate') return;

  // JS/CSS: strict network-first bypassing browser HTTP disk cache (offline fallback only)
  if (isJsCss(url)) {
    e.respondWith(
      fetch(new Request(e.request, { cache: 'no-store' })).then(function (resp) {
        if (resp && resp.status === 200 && resp.type === 'basic' && !resp.redirected) {
          var clone = resp.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put(e.request, clone); });
        }
        return resp;
      }).catch(function () {
        return caches.match(e.request).then(function (cached) {
          return cached || fetch(e.request);
        });
      })
    );
    return;
  }

  // Other static assets (images, icons, manifest): stale-while-revalidate
  e.respondWith(
    caches.match(e.request).then(function (cached) {
      var networkFetch = fetch(e.request).then(function (resp) {
        if (resp && resp.status === 200 && resp.type === 'basic' && !resp.redirected) {
          var clone = resp.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put(e.request, clone); });
        }
        return resp;
      }).catch(function () { return cached || new Response('', { status: 503 }); });
      return cached || networkFetch;
    })
  );
});
