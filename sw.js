// Opens the app offline, and quickly on a slow connection.
//
// The app's own files: network first, so a new version published to GitHub
// Pages shows up on the next launch, but after 2.5 s without an answer the
// saved copy is used (and the network's answer, when it comes, is saved for
// next time). The sheet and the catalogues are fetched directly; the app
// keeps its own copy of the data in localStorage.
//
// Covers are kept here once loaded, so they show at once from then on, even
// after the browser has cleared its own cache (a home-screen app on iPhone
// does that often): Open Library (redirected to archive.org: about 2 s each,
// and only cached for 3 hours by the browser), Apple Books and Amazon. These
// hosts allow CORS, so the responses are ordinary ones, not opaque: they take
// their real size in storage. IBS and Google Books don't (an opaque response
// counts as megabytes in the storage quota), and stay with the browser's cache.
// The cache name and SHELL are stamped at each deploy (scripts/stamp.mjs):
// 'libreria-<version>' and every file under js/ and css/. These are the
// repository's own values, for a local server and the tests.
const CACHE = 'libreria-dev';
const COVERS = 'libreria-covers-v1';
const COVER_HOSTS = ['covers.openlibrary.org', 'is1-ssl.mzstatic.com', 'is2-ssl.mzstatic.com', 'is3-ssl.mzstatic.com', 'is4-ssl.mzstatic.com', 'is5-ssl.mzstatic.com', 'images-na.ssl-images-amazon.com', 'm.media-amazon.com'];
const MAX_COVERS = 1500;
// Fraunces from Google Fonts: kept after the first load so the app looks the same offline.
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const NETWORK_WAIT = 2500;
const SHELL = [
  './', 'index.html', 'manifest.json', 'css/style.css',
  'js/add-scan.js', 'js/add.js', 'js/api.js', 'js/app.js', 'js/book.js', 'js/check.js', 'js/chrome.js', 'js/cover-rules.js',
  'js/covers.js', 'js/famiglia.js', 'js/family.js', 'js/io.js', 'js/libreria.js', 'js/menu.js',
  'js/prestiti.js', 'js/rules.js', 'js/scanner.js', 'js/state.js', 'js/sync.js', 'js/tidy.js', 'js/ui.js',
  'js/version.js', 'js/wishlist.js',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== COVERS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin === location.origin) return e.respondWith(shell(e));
  if (COVER_HOSTS.includes(url.host)) return e.respondWith(cover(e.request));
  if (FONT_HOSTS.includes(url.host)) return e.respondWith(font(e.request));
});

function shell(e) {
  const saved = () => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || (e.request.mode === 'navigate' ? caches.match('index.html') : undefined));
  let saving = null;
  const net = fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); saving = caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  });
  // Keeps the worker alive until the fresh copy is saved, even after answering from the cache.
  e.waitUntil(net.then(() => saving, () => {}).catch(() => {}));
  return new Promise((resolve) => {
    let done = false;
    const finish = (res) => { if (res && !done) { done = true; resolve(res); } };
    net.then(finish, () => saved().then((hit) => finish(hit || Response.error())));
    // Slow network: the saved copy now, if there is one; otherwise keep waiting.
    setTimeout(() => saved().then(finish), NETWORK_WAIT);
  });
}

// Cache first. A failed or non-image answer (a 404 for "no cover") is passed
// on and never kept, so the app still sees the cover as missing.
async function cover(req) {
  const cache = await caches.open(COVERS);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  try {
    const res = await fetch(req.url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (res.ok && /^image\//.test(res.headers.get('content-type') || '')) {
      await cache.put(req.url, res.clone());
      trim(cache);
    }
    return res;
  } catch {
    return fetch(req); // CORS refused after all: let the browser load it as usual
  }
}

let trimming = false;
async function trim(cache) {
  if (trimming) return;
  trimming = true;
  try {
    const keys = await cache.keys();
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_COVERS))) await cache.delete(k);
  } finally {
    trimming = false;
  }
}

async function font(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}
