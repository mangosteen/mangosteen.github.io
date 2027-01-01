// Keeps the map usable with no signal: the page and data come from the network when it answers and
// from the cache when it doesn't. Built files in assets/ have content-hashed names, so the cache is
// final for them. Tiles, pins and screenshots can be replaced under the same name, so they show from
// the cache at once and are refreshed in the background for next time. Only what you have already opened is cached, so a
// tile you never zoomed to stays blank offline.
// ponytail: the cache only grows (old built files, every tile viewed, at most ~250 MB for the whole
// site); add an expiry pass if that ever matters.

const CACHE = `map:${self.registration.scope}`; // PR previews live under the same origin; keep them apart
const LOCATIONS = new URL("data/locations.json", self.registration.scope);
const PLACES = new URL("data/places.json", self.registration.scope);
const FRESH_FIRST = /\/(data\/[^/]+\.json)?$|\.html$/; // the page itself and the data it loads

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.add("./")));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.endsWith("/sw.js")) return;
  const p = url.pathname;
  if (p.endsWith("/studio.json")) return;
  if (p === LOCATIONS.pathname || p === PLACES.pathname) {
    e.respondWith(locationsResponse(e, p === PLACES.pathname ? PLACES.href : LOCATIONS.href));
    return;
  }
  e.respondWith(
    FRESH_FIRST.test(p) ? networkFirst(e.request) : p.includes("/assets/") ? cacheFirst(e.request) : staleWhileRevalidate(e),
  );
});

// The large location list can render immediately from the last valid response.
// A timed-out, truncated, or error response must never evict it.
function locationsResponse(event, key = LOCATIONS.href) {
  const cache = caches.open(CACHE).catch(() => null);
  async function checked(response) {
    if (!response || !response.ok) throw Error("Location data unavailable");
    const rows = await response.clone().json();
    if (!Array.isArray(rows) || !rows.length || !rows.every(row =>
      row && typeof row.id === "string" && typeof row.name === "string" &&
      typeof row.kind === "string" && Number.isFinite(row.x) && Number.isFinite(row.y)))
      throw Error("Invalid locations");
    return response;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  const refresh = fetch(event.request, {signal: controller.signal}).then(checked)
    .finally(() => clearTimeout(timer));
  event.waitUntil(refresh.then(async response => {
    const copy = response.clone();
    const store = await cache;
    if (store) await store.put(key, copy);
  }).catch(() => {}));
  // A retry must be able to bypass a blocked CacheStorage backend.
  if (new URL(event.request.url).searchParams.has("retry")) return refresh;
  const hit = cache.then(store => store && store.match(key)).then(checked);
  return Promise.race([hit, refresh.catch(() => hit)]).catch(() => refresh);
}

async function networkFirst(req) {
  const cache = await caches.open(CACHE).catch(() => null);
  if (!cache) return fetch(req);
  try {
    const res = await fetch(req);
    if (res.ok) await cache.put(req, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    // Any ?view=, ?id= or ?district= link opens the cached page.
    const hit = (await cache.match(req, { ignoreSearch: true })) || (req.mode === "navigate" && (await cache.match("./")));
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE).catch(() => null);
  if (!cache) return fetch(req);
  const hit = await cache.match(req).catch(() => null);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) await cache.put(req, res.clone()).catch(() => {});
  return res;
}

function staleWhileRevalidate(e) {
  const refresh = fetch(e.request).then(async (res) => {
    if (res.ok) {
      await caches.open(CACHE).then(cache => cache.put(e.request, res.clone())).catch(() => {});
    }
    return res;
  });
  e.waitUntil(refresh.catch(() => {})); // offline: keep the cached copy
  return caches.match(e.request, { cacheName: CACHE }).catch(() => null).then((hit) => hit || refresh);
}
