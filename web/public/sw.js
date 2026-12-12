/* Recuerdos PoC service worker.
 * Purpose for slice 2: let the installed PWA start offline so persisted
 * TanStack DB rows can be restored on an offline launch.
 * Rules:
 * - /api is ALWAYS network-only: authenticated data is never cached here.
 *   It belongs in the user-scoped TanStack DB persistence layer.
 * - Navigations: network-first, falling back to the cached app shell.
 * - Other same-origin GETs (JS/CSS/wasm/worker assets): stale-while-
 *   revalidate into the shell cache.
 * This is a demonstrator strategy, not the production update policy.
 */
const CACHE = 'recuerdos-shell-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest'];

/* Precache the shell AND the JS-referenced assets (lazy chunks, the
 * wa-sqlite .wasm, the OPFS worker script). Runtime caching alone misses
 * them: the first load is uncontrolled, so their fetches bypass the SW and
 * an offline reload would fail to boot OPFS persistence. */
async function precacheShell(cache) {
  const html = await (await fetch('/index.html')).text();
  const urls = new Set(SHELL);
  for (const match of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    urls.add(match[1]);
  }
  await cache.addAll([...urls]);

  // BFS: lazy chunks reference further chunks (e.g. query-sync pulls in
  // ordered-source-loader), so keep scanning newly discovered JS files.
  const extra = new Set();
  const queue = [...urls].filter((u) => u.endsWith('.js'));
  const scanned = new Set();
  while (queue.length > 0) {
    const url = queue.shift();
    if (!url || scanned.has(url)) continue;
    scanned.add(url);
    const text = await (await fetch(url)).text();
    for (const match of text.matchAll(/assets\/[\w.-]+\.(?:js|wasm|css)/g)) {
      const found = `/${match[0]}`;
      if (!extra.has(found)) {
        extra.add(found);
        if (found.endsWith('.js')) queue.push(found);
      }
    }
  }
  if (extra.size > 0) {
    await cache.addAll([...extra]);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => precacheShell(cache))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // network-only, never cached

  if (request.mode === 'navigate') {
    // NOTE: fetch(navigationRequest) throws in Chrome (mode 'navigate' is
    // not fetchable); fetch the URL string instead.
    event.respondWith(
      fetch(request.url)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put('/index.html', copy));
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE);
          const cached = (await cache.match('/index.html')) ?? (await cache.match('/'));
          if (cached) return cached;
          throw new Error('offline and no cached shell');
        }),
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      const network = fetch(request)
        .then((response) => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch((error) => {
          if (cached) return cached;
          throw error;
        });
      return cached ?? network;
    }),
  );
});
