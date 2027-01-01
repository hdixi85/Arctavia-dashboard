// Arctavia Desk service worker: telepíthetőség + offline jelzés + gyors indulás mobilon.
// Adatot NEM gyorsítótáraz (levelek, tervezetek mindig a szerverről jönnek) – csak a változatlan programfájlokat
// (/_next/static: a fájlnévben tartalom-hash van, sosem változik) és az ikonokat, így újranyitáskor nem tölti le újra őket.
const SHELL = 'desk-shell-v4';
const STATIC = 'desk-static-v1';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/offline.html', '/icons/icon-192.png'])));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== STATIC).map((k) => caches.delete(k)))));
  self.clients.claim();
  // az oldal kérése ne várjon a háttérprogram elindulására (telefonon ez induláskor érezhető)
  if (self.registration.navigationPreload) e.waitUntil(self.registration.navigationPreload.enable());
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === self.location.origin && (u.pathname.startsWith('/_next/static/') || u.pathname.startsWith('/icons/'))) {
    e.respondWith(caches.open(STATIC).then(async (c) => {
      const hit = await c.match(r);
      if (hit) return hit;
      const res = await fetch(r);
      if (res.ok) c.put(r, res.clone()).then(() => trim(c)).catch(() => {});
      return res;
    }));
    return;
  }
  if (r.mode !== 'navigate') return;
  e.respondWith(Promise.resolve(e.preloadResponse).then((p) => p || fetch(r)).catch(() => caches.match('/offline.html')));
});
// a régi verziók fájljai ne gyűljenek a végtelenségig
async function trim(c) {
  const ks = await c.keys();
  if (ks.length > 150) await Promise.all(ks.slice(0, ks.length - 150).map((k) => c.delete(k)));
}

// Push értesítés (2. fázis): csak címet, rövid szöveget és belső linket kap – levéltartalmat nem.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Arctavia Desk', body: e.data ? e.data.text() : '' }; }
  const url = typeof d.url === 'string' && d.url.startsWith('/') ? d.url : '/projektek';
  e.waitUntil(self.registration.showNotification(d.title || 'Arctavia Desk', { body: d.body || '', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { url }, tag: d.tag }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/projektek';
  // jelzés az appnak: értesítésből nyílt, ezért ne vigyen a Ma oldalra (ResumeHome) – akkor is, ha a telefon közben bezárta
  const mark = caches.open(SHELL).then((c) => c.put('/__ertesites', new Response(String(Date.now())))).catch(() => {});
  e.waitUntil(mark.then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true })).then((cs) => {
    for (const c of cs) if ('focus' in c) { c.postMessage({ type: 'ertesites' }); c.navigate(url); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
