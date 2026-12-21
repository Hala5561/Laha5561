const CACHE = "sifa-danisman-v2";
const SHELL = [
  "/room.html",
  "/styles.css",
  "/i18n.js",
  "/app.js",
  "/room.js",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ws")) return;
  const isHtmlNav =
    event.request.mode === "navigate" ||
    url.pathname === "/" ||
    /^\/(tr|en|de|ar|ru|fr)\/?$/.test(url.pathname) ||
    url.pathname === "/robots.txt" ||
    url.pathname === "/sitemap.xml";
  if (isHtmlNav) {
    event.respondWith(fetch(event.request).catch(() => caches.match("/room.html")));
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {});
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || caches.match("/room.html")))
  );
});
