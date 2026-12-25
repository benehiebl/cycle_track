// Network first (so updates arrive), cached copy when offline.
var CACHE = "cycle-v1";
var FILES = ["./", "index.html", "style.css", "model.js", "app.js", "plotly.min.js",
  "manifest.json", "icon-180.png", "icon-192.png", "icon-512.png"];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }));
});

self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  // no-cache: ask the server, so the browser's own cache cannot serve old files
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then(function (res) {
    if (res.ok) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
    }
    return res;
  }).catch(function () { return caches.match(e.request); }));
});
