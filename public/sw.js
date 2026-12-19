const CACHE = "sohbet-shell-v5";
const PRECACHE = [
  "/",
  "/index.html",
  "/styles.css",
  "/app.js",
  "/calls.js",
  "/stickers.js",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-192-maskable.png",
  "/icons/icon-512-maskable.png",
  "/icons/apple-touch-icon.png",
  "/socket.io/socket.io.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(PRECACHE);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

function shouldBypass(request, url) {
  if (request.method !== "GET") return true;
  if (url.origin !== self.location.origin) return true;
  if (url.pathname.startsWith("/api/")) return true;
  if (url.pathname.startsWith("/uploads/")) return true;
  if (url.pathname.startsWith("/socket.io/") && url.pathname !== "/socket.io/socket.io.js") return true;
  if (request.headers.get("upgrade") === "websocket") return true;
  return false;
}

function isImmutable(url) {
  return url.pathname.startsWith("/icons/")
    || url.pathname === "/favicon.svg"
    || url.pathname === "/socket.io/socket.io.js";
}

function isShellAsset(url) {
  return PRECACHE.includes(url.pathname)
    || url.pathname === "/"
    || url.pathname.endsWith(".html")
    || url.pathname.endsWith(".css")
    || url.pathname.endsWith(".js")
    || url.pathname.endsWith(".webmanifest");
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok) cache.put(request, fresh.clone()).catch(() => {});
    return fresh;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === "navigate" || request.destination === "document") {
      const shell = await cache.match("/index.html") || await cache.match("/");
      if (shell) return shell;
    }
    throw new Error("offline");
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const fresh = await fetch(request);
  if (fresh && fresh.ok) cache.put(request, fresh.clone()).catch(() => {});
  return fresh;
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (shouldBypass(event.request, url)) return;

  if (event.request.mode === "navigate" || event.request.destination === "document") {
    event.respondWith(networkFirst(event.request));
    return;
  }

  if (isImmutable(url)) {
    event.respondWith(cacheFirst(event.request).catch(() => caches.match(event.request)));
    return;
  }

  if (isShellAsset(url)) {
    event.respondWith(networkFirst(event.request));
    return;
  }

  event.respondWith(networkFirst(event.request));
});

function notificationPayload(event) {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  return data || {};
}

self.addEventListener("push", (event) => {
  const payload = notificationPayload(event);
  const title = payload.title || "Sohbet";
  const options = {
    body: payload.body || "Yeni bildirim",
    icon: payload.icon || "/icons/icon-192.png",
    badge: payload.badge || "/icons/icon-192.png",
    tag: payload.tag || "sohbet",
    vibrate: payload.vibrate || [80, 40, 80],
    requireInteraction: Boolean(payload.requireInteraction),
    data: payload.data || {},
    renotify: true,
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const conversationId = data.conversationId || "";
  const callId = data.callId ? String(data.callId) : "";
  const target = conversationId
    ? `/?chat=${encodeURIComponent(conversationId)}${data.type === "call" ? `&call=${encodeURIComponent(callId || "1")}` : ""}`
    : "/";

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.location.origin) && "focus" in client) {
        await client.focus();
        client.postMessage({
          type: "open-chat",
          conversationId,
          call: data.type === "call",
          callId: data.callId || null,
        });
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
