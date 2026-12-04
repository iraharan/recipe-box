// Offline support: the app shell is served from cache (refreshed in the background);
// reading libraries from the CDN are cached the first time they are used.
const SHELL = "recipebox-shell-v17";
const LIBS = "recipebox-libs-v1";
const FILES = ["./", "index.html", "style.css", "parser.js", "store.js", "shared.js", "sharing.js", "icons.js", "app.js", "manifest.webmanifest",
  "icon.svg", "fonts/kalidoscope-regular.woff2", "fonts/kalidoscope-medium.woff2", "fonts/kalidoscope-bold.woff2", "fonts/cormorant-semibold.woff2", "fonts/cormorant-bold.woff2", "icon-180.png", "icon-192.png", "icon-512.png"];

// Install fetches every file fresh (cache: "reload"), so a new version never mixes with old files.
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => ![SHELL, LIBS].includes(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (url.hostname.endsWith("googleapis.com")) return; // Gemini: always live
  if (url.origin === location.origin) {
    if (url.pathname.endsWith(".enc.json")) return; // always fetch the newest family collection and updates
    // Stale-while-revalidate: instant from cache, updated for next time.
    e.respondWith(caches.open(SHELL).then(async (c) => {
      const hit = await c.match(e.request, { ignoreSearch: true });
      const net = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (/cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|tessdata|unpkg\.com/.test(url.hostname + url.pathname)) {
    e.respondWith(caches.open(LIBS).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    }));
  }
});
