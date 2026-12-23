// 離線快取。更新程式時把版本號加一。
const V = 'cadcheck-v15';
const FILES = ['./', 'index.html', 'app.js', 'worker.js', 'demo.js', 'acis.js', 'earcut.js', 'models.js', 'view3d.js', 'three.min.js', 'web-ifc-api.js', 'web-ifc.wasm', 'libredwg-web.js', 'libredwg-web.wasm', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('cadcheck-') && x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => { if (e.request.method === 'GET' && new URL(e.request.url).origin === location.origin) e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request))); });
