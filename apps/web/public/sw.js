// يعمل على صفحة الكاشير فقط (scope: /pos). بيانات المنتجات والمبيعات في IndexedDB وليست هنا
const V = 'pos-v1';
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(['/pos', '/icons/icon-192.png', '/manifest.webmanifest'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== V && x !== 'pos-img').map((x) => caches.delete(x)))).then(() => self.clients.claim())); });
const trim = async (name, max) => { const c = await caches.open(name), k = await c.keys(); for (const r of k.slice(0, Math.max(0, k.length - max))) await c.delete(r); };
self.addEventListener('message', (e) => { if (e.data?.type === 'cache' && Array.isArray(e.data.urls)) e.waitUntil(caches.open(V).then((c) => Promise.all(e.data.urls.map(async (u) => { if (!(await c.match(u))) await c.add(u).catch(() => {}); })))); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (e.request.mode === 'navigate' && u.pathname === '/pos') {
    e.respondWith((async () => { const c = await caches.open(V); try { const r = await fetch(e.request, { signal: AbortSignal.timeout(6000) }); if (r.ok && !r.redirected) { await c.put('/pos', r.clone()); return r; } if (r.status >= 500) throw 0; return r; } catch { return (await c.match('/pos')) || Response.error(); } })());
  } else if (u.pathname.startsWith('/_next/static/') || u.pathname.startsWith('/icons/')) {
    e.respondWith((async () => { const c = await caches.open(V), hit = await c.match(e.request); if (hit) return hit; const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()); return r; })());
  } else if (u.pathname.startsWith('/api/files/')) {
    e.respondWith((async () => { const c = await caches.open('pos-img'), hit = await c.match(e.request); if (hit) return hit; const r = await fetch(e.request); if (r.ok) { await c.put(e.request, r.clone()); trim('pos-img', 1500); } return r; })());
  }
});
