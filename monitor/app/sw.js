// Service worker for the Intel Monitor app.
// Network first for everything, so updates show straight away; the cache is
// only a fallback when the phone is offline (last app shell + last data snapshot).
const CACHE = 'gim-app-v2';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png',
  '../vendor/maplibre-gl-5.24.1/maplibre-gl.js', '../vendor/maplibre-gl-5.24.1/maplibre-gl.css', '../world.json'];
const DATA_HOST = 'raw.githubusercontent.com';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isData = url.hostname === DATA_HOST && url.pathname.endsWith('/data.json');
  if (url.origin !== location.origin && !isData) return; // fonts etc: browser default
  // data.json carries a cache-busting ?t=; store it under one key so the latest copy is kept
  const key = isData ? url.origin + url.pathname : req;
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
    return res;
  }).catch(() => caches.match(key, { ignoreSearch: !isData }).then(r => r || (req.mode === 'navigate' ? caches.match('./') : Response.error()))));
});
