/* Berix Ledger service worker: works fully offline + receives files shared from other apps.
   Bump VERSION when you change files. */
const VERSION = 'berix-ledger-v1.3.1';
const FONTS = 'berix-fonts';
const SHELL = ['./', './index.html', './styles.css', './db.js', './app.js', './plan.js', './docs.js', './import.js', './security.js',
  './manifest.webmanifest', './icons/logo.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== FONTS).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/* ---- "Share to Berix Ledger" (PDFs / photos from Gmail, Drive, Files) ---- */
function openDocsDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('berix-ledger-docs', 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('docs')) r.result.createObjectStore('docs', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function handleShare(req) {
  let n = 0;
  try {
    const fd = await req.formData();
    const files = fd.getAll('files').filter((f) => f && typeof f !== 'string' && f.size);
    const title = String(fd.get('title') || '').slice(0, 80);
    const d = new Date();
    const today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const db = await openDocsDB();
    await new Promise((res, rej) => {
      const tx = db.transaction('docs', 'readwrite');
      const st = tx.objectStore('docs');
      files.forEach((f, i) => {
        st.put({ id: Date.now().toString(36) + i + Math.random().toString(36).slice(2, 7), name: f.name || 'shared-file', mime: f.type || 'application/octet-stream', size: f.size, blob: f,
          addedAt: Date.now(), date: today, type: 'expense', party: '', amt: null, note: title, txId: null, inbox: true });
        n++;
      });
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
  } catch (err) { /* fall through: open app anyway */ }
  return Response.redirect(new URL('./?view=docs&shared=' + n, self.registration.scope).href, 303);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) { e.respondWith(handleShare(req)); return; }
  if (req.method !== 'GET') return;
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONTS).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  // App files: cached copy instantly, refresh in background (stale-while-revalidate)
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net;
    if (res) return res;
    if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
    return Response.error();
  })());
});
