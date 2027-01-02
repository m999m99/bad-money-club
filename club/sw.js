// Service worker for The Bad Money Club app. Network first, so updates show straight away;
// the cache is only a fallback when the phone is offline (last app + last update).
const CACHE = 'bmc-v10';
const SHELL = ['./', './index.html', './config.js', './services.js', './cities.js', './content.js', './manifest.webmanifest', './logo.png', './icon-192.png',
  '../monitor/vendor/maplibre-gl-5.24.1/maplibre-gl.js', '../monitor/vendor/maplibre-gl-5.24.1/maplibre-gl.css', '../monitor/world.json'];
const DATA_HOST = 'raw.githubusercontent.com';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => (k.startsWith('heads-up-') || k.startsWith('bmc-')) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isData = url.hostname === DATA_HOST && url.pathname.endsWith('/data.json');
  if (url.origin !== location.origin && !isData) return;
  const key = isData ? url.origin + url.pathname : req;
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
    return res;
  }).catch(() => caches.match(key, { ignoreSearch: !isData }).then(r => r || (req.mode === 'navigate' ? caches.match('./') : Response.error()))));
});
// Tapping a notification opens (or focuses) the app on the Alerts tab.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || './#you', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const c = cs.find(x => x.url.startsWith(self.registration.scope));
    if (c) { c.navigate(target); return c.focus(); }
    return self.clients.openWindow(target);
  }));
});
