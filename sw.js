// Cache d'abord, revalidation en arrière-plan (stale-while-revalidate) : l'application s'ouvre tout de suite,
// même hors ligne ou sur une connexion très lente, et se met à jour discrètement.
// Une nouvelle version (nom de cache changé) s'installe en attente ; la page propose « Mise à jour disponible — Recharger ».
const CACHE = 'gns-budget-v15';
const FILES = ['./', 'index.html', 'native.js', 'config.js', 'lib.js', 'catalog.js', 'i18n.js', 'rates.js', 'sms.js', 'qr.js', 'sync.js', 'jsqr.min.js', 'report.js', 'pdf.js', 'storage.js', 'crypto.js', 'drive.js', 'confidentialite.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'logo-mark.png'];

// Réponse sûre à mettre en cache : 200 complète, même origine, ni redirection ni page de portail captif (HTML au lieu d'un script/image).
function cacheable(req, r) {
  if (!r || !r.ok || r.status !== 200 || r.type !== 'basic' || r.redirected) return false;
  const html = /text\/html/i.test(r.headers.get('content-type') || '');
  const wantsHtml = req.mode === 'navigate' || /\.html?$/.test(new URL(req.url).pathname) || /\/$/.test(new URL(req.url).pathname);
  return wantsHtml || !html;
}
const sig = r => r.headers.get('etag') || r.headers.get('last-modified') || '';
async function notify() {
  const cs = await self.clients.matchAll({ type: 'window' });
  cs.forEach(c => c.postMessage({ type: 'gns-update' }));
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(FILES.map(async f => {
      const req = new Request(f, { cache: 'reload' }), r = await fetch(req);
      if (!cacheable(req, r)) throw new Error('precache ' + f + ' ' + r.status);
      await c.put(f, r);
    }));
  })());   // pas de skipWaiting : la mise à jour attend l'accord de l'utilisateur (message SKIP_WAITING)
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('gns-budget-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting(); });

async function respond(e) {
  const req = e.request, url = new URL(req.url), nav = req.mode === 'navigate';
  const key = nav ? new Request(url.origin + url.pathname) : req;   // une seule entrée par page, sans paramètres
  const cache = await caches.open(CACHE);
  const hit = await cache.match(key, { ignoreSearch: true });
  const net = fetch(req).then(async r => {
    if (cacheable(req, r)) {
      await cache.put(key, r.clone());
      if (hit && sig(hit) && sig(r) && sig(hit) !== sig(r)) notify();
    }
    return r;
  }).catch(() => null);
  if (hit) { e.waitUntil(net); return hit; }
  const r = await net;
  if (r) return r;
  if (nav) { const f = await cache.match('index.html'); if (f) return f; }
  return Response.error();
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || e.request.headers.has('range')) return;
  e.respondWith(respond(e));
});
