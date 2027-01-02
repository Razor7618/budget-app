// Keeps the page itself on the device, so it opens without a network. No figures pass through here: those come straight from the spreadsheet.
const NAME = "budget-", KEEP = NAME + "04cc42efad";
const FILES = ["./", "app.css", "head.js", "core.js", "store.js", "app.js", "manrope.woff2", "manifest.webmanifest", "icon.svg", "icon-180.png", "icon-192.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(KEEP).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(all => Promise.all(all.filter(k => k.startsWith(NAME) && k !== KEEP).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url), at = self.registration.scope;
  if (e.request.method !== "GET" || !u.href.startsWith(at)) return;
  // an empty page of the device itself: the cookie with the key belongs to it, and so never leaves the device (store.js)
  if (u.href === at + "key/") return e.respondWith(new Response("<!DOCTYPE html>", { headers: { "Content-Type": "text/html" } }));
  e.respondWith(caches.open(KEEP).then(c => c.match(e.request.mode === "navigate" ? "./" : e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
