/* Service Worker — Voting Acara SMK Wirasaba (PWA) */
var VERSION = '2.0.0-486a7aca03';
var STATIC_CACHE = 'wv-static-' + VERSION;
var STATIC_ASSETS = [
  './',
  './index.html',
  './css/base.css',
  './css/login.css',
  './css/user.css',
  './css/admin.css',
  './css/extra.css',
  './js/config.js',
  './js/store.js',
  './js/app.js',
  './assets/logo.png',
  './assets/logo.svg',
  './assets/icon.png',
  './icons/icon-192.png',
  './icons/icon-180.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './vendor/xlsx.full.min.js',
  './manifest.webmanifest'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(function (cache) {
      return Promise.all(STATIC_ASSETS.map(function (url) {
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () { /* abaikan aset opsional */ });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== STATIC_CACHE && k.indexOf('wv-static-') === 0) return caches.delete(k);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return; // POST ke Apps Script tidak melalui cache

  var url = new URL(req.url);
  // Permintaan ke Apps Script / host lain: langsung jaringan
  if (url.origin !== self.location.origin) return;

  // Navigasi halaman: network-first, fallback ke cache (offline)
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(STATIC_CACHE).then(function (c) { c.put('./index.html', copy); });
        return res;
      }).catch(function () {
        return caches.match('./index.html');
      })
    );
    return;
  }

  // Aset statis: cache-first
  event.respondWith(
    caches.match(req).then(function (cached) {
      if (cached) return cached;
      return fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          var copy = res.clone();
          caches.open(STATIC_CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      });
    })
  );
});
