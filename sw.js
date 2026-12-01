/* NutriSnap – Service Worker: Offline-Start und Teilen-Menü */
const CACHE = 'nutrisnap-v1.0.0';
const SHELL = ['./', './index.html', './style.css', './app.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('nutrisnap-v') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // KI-Anfragen nicht anfassen

  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith(receiveShare(req));
    return;
  }
  if (req.method !== 'GET') return;

  // Zuerst aus dem Netz (damit Updates sofort ankommen), offline aus dem Speicher
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await Promise.race([
        fetch(req),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000))
      ]);
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') return (await cache.match('./index.html')) || (await cache.match('./'));
      return Response.error();
    }
  })());
});

async function receiveShare(req) {
  try {
    const form = await req.formData();
    const file = form.get('image');
    if (file && typeof file !== 'string') {
      const c = await caches.open('nutrisnap-share');
      await c.put(new URL('./shared-image', self.registration.scope).href,
        new Response(file, { headers: { 'content-type': file.type || 'image/jpeg' } }));
    }
  } catch (e) { /* ohne Bild einfach die App öffnen */ }
  return Response.redirect(new URL('./?shared=1', self.registration.scope).href, 303);
}
