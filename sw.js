/* Keeps the app on the phone so it opens without internet. Raise VERSION with every release. */
const VERSION = 'trivista-11';
const CORE = ['./', 'style.css', 'js/files.js', 'js/store.js', 'js/items.js', 'js/edit.js', 'js/pdf.js', 'js/parts.js', 'js/tools.js', 'js/app.js', 'js/imaging.js', 'js/upright.js', 'logo.svg', 'mark.svg', 'vendor/anek.woff2', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'sample.jpg'];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('trivista-') && k !== VERSION && k !== 'trivista-big').map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const big = /\/(lang|vendor)\//.test(u.pathname) && !u.pathname.endsWith('.woff2'); // language and reader files: fetched once, when first used
  e.respondWith((async () => {
    const hit = await caches.match(e.request, { ignoreSearch: true }); if (hit) return hit;
    const r = await fetch(e.request); if (r.ok && r.status === 200) { const c = r.clone(); e.waitUntil(caches.open(big ? 'trivista-big' : VERSION).then(x => x.put(e.request, c))); } return r;
  })());
});
