// Opens the app offline. Network first, so a new version published to
// GitHub Pages shows up on the next launch; the cache is only the fallback.
// Only this site's own files go through here: the sheet, the catalogues and
// the cover images are fetched directly (the app keeps its own copy of the
// data in localStorage).
const CACHE = 'libreria-v10';
const SHELL = [
  './', 'index.html', 'manifest.json', 'css/style.css',
  'js/app.js', 'js/api.js', 'js/covers.js', 'js/family.js', 'js/scanner.js', 'js/ui.js',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png',
  ...['papa', 'mamma', 'tommi', 'vitto', 'checco', 'giachi', 'gio', 'ale'].map((n) => `icons/family/${n}.svg`),
  'data/books.json', 'data/loans.json',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || (e.request.mode === 'navigate' ? caches.match('index.html') : undefined)))
  );
});
