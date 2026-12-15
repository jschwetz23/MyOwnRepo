// FitTrack service worker: makes the app work offline and installable.
//
// Strategy: "stale-while-revalidate". The app opens instantly from the cache
// (even with no signal at the gym), and a fresh copy is fetched in the
// background, so updates show up the next time you open the app.
// Bump CACHE when the list of files changes.
const CACHE = "fittrack-v2";
const FILES = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./calculator.js",
  "./exercisePlans.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
