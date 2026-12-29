/* Ocean AI app shell. Bump the version when the shell changes. */
const CACHE = "ocean-shell-v37";
const SHELL = [
  "/", "/theme.js", "/markdown.js", "/styles.css", "/ocean.css", "/app.js",
  "/pricing", "/pricing.js",
  "/talk", "/talk.css", "/talk.js",
  "/muse", "/muse.css", "/muse.js", "/muse.webmanifest",
  "/studio", "/studio.css", "/studio.js",
  "/install.html", "/install.js",
  "/shell.css", "/shell.js", "/mail", "/mail.html", "/mail.js", "/mail.css",
  "/manifest.webmanifest", "/favicon.svg", "/icon-192.png", "/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.allSettled(SHELL.map((path) => cache.add(path))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    if (self.registration.navigationPreload?.enable) {
      await self.registration.navigationPreload.enable().catch(() => {});
    }
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/v1/") || url.pathname.startsWith("/admin/") || url.pathname.startsWith("/public/")) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const preloaded = await event.preloadResponse;
        const response = preloaded || await fetch(request);
        if (response.ok) {
          const copy = response.clone();
          const cacheKey = new Request(url.origin + url.pathname);
          caches.open(CACHE).then((cache) => cache.put(cacheKey, copy)).catch(() => {});
        }
        return response;
      } catch {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (url.pathname.startsWith("/muse")) return caches.match("/muse");
        if (url.pathname.startsWith("/talk")) return caches.match("/talk");
        if (url.pathname.startsWith("/install")) return caches.match("/install.html");
        return caches.match("/");
      }
    })());
    return;
  }

  event.respondWith(
    // Exact URL, query string included, so a ?v= bump always fetches the new
    // file instead of matching the previous version in the cache.
    caches.match(request).then((hit) => {
      if (hit) {
        fetch(request).then((response) => {
          if (response.ok) caches.open(CACHE).then((cache) => cache.put(request, response)).catch(() => {});
        }).catch(() => {});
        return hit;
      }
      return fetch(request).then((response) => {
        if (response.ok && /\.(css|js|svg|png|webmanifest)$/.test(url.pathname)) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      });
    })
  );
});
