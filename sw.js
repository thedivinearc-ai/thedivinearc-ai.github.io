/* もじのくに Service Worker: オフラインでも開けるようにする */
const CACHE = "mojinokuni-v3.730";
const ASSETS = [
  "./", "./index.html", "./css/style.css", "./manifest.webmanifest", "./icon.svg",
  "./js/kanji-data.js", "./js/questions.js", "./js/story.js", "./js/choco.js", "./js/updates.js", "./js/core.js", "./js/share-import.js", "./js/gacha.js", "./js/analytics.js", "./js/stats.js", "./js/app.js"
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});
