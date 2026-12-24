/* Keeps the till usable without internet. It stores the program itself and product photos, never sales, people or any
   other answer from the API; those are handled by the page, which clears them at sign-out. */
const SHELL = 'sanad-shell-v1', PHOTOS = 'sanad-photos-v1'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== PHOTOS).map((k) => caches.delete(k)))).then(() => self.clients.claim())))
const stored = async (name, request) => { const cache = await caches.open(name), hit = await cache.match(request); if (hit) return hit; const r = await fetch(request); if (r.ok) await cache.put(request, r.clone()); return r }
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (url.pathname.startsWith('/_next/static/') || /^\/icon|^\/manifest/.test(url.pathname)) e.respondWith(stored(SHELL, e.request))
  else if (url.pathname.startsWith('/api/v1/media/')) e.respondWith(stored(PHOTOS, e.request))
  else if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).then(async (r) => { if (r.ok && url.pathname === '/' && !r.redirected) await (await caches.open(SHELL)).put('/', r.clone()); return r }).catch(async () => (await caches.match('/')) ?? Response.error()))
})
self.addEventListener('message', (e) => { if (e.data === 'signed-out') e.waitUntil(caches.delete(PHOTOS)) })
