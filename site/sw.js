// Keeps the app itself available offline. Definitions are saved separately, by js/data.js.
// tools/stamp.py rewrites this line; a new value is what makes phones pick up an update.
const VERSION = '69bbb6352f19';
const FILES = ['./', 'style.css', 'manifest.webmanifest', 'js/app.js', 'js/search.js', 'js/data.js', 'js/store.js',
  'data/index.bin', 'icons/icon-180.png', 'icons/icon-192.png'];
const CACHE = `app-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) =>
    cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('app-') && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(request.mode === 'navigate' ? './' : request, { ignoreSearch: true });
    return saved ?? fetch(request);
  })());
});
