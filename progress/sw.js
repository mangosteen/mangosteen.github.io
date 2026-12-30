// Service worker. The two placeholders are filled by integrations/precache.mjs at build.
const VERSION = "0d81f5c94a"
const PRECACHE = ["404.html", "LICENSE-zh-terms.txt", "LICENSE.txt", "_astro/Base.0205b386.css", "_astro/Base.astro_astro_type_script_index_0_lang.CJ05zESA.js", "_astro/Dashboard.Ui375xqi.js", "_astro/Footer.astro_astro_type_script_index_0_lang.DTeYmcMf.js", "_astro/Hub.BK69ws6J.js", "_astro/InstallPrompt.BFfazMRl.js", "_astro/StatStrip.CfRTI8UG.js", "_astro/Tracker.BZ2Cvvvq.js", "_astro/_category_.CBD15cZf.css", "_astro/app.DmGPRFDE.js", "_astro/bebas-neue-latin-400-normal.9mHNbWWO.woff2", "_astro/bebas-neue-latin-ext-400-normal.DWiEslNC.woff2", "_astro/client.Dv7lsSSn.js", "_astro/dm-sans-latin-ext-wght-normal.BOFOeGcA.woff2", "_astro/dm-sans-latin-wght-normal.Xz1IZZA0.woff2", "_astro/edition.Bfee4oQ4.js", "_astro/i18n.D8GXlK7M.js", "_astro/index.Cipsmz8t.css", "_astro/index.astro_astro_type_script_index_0_lang.CipKVup2.js", "_astro/inter-latin-ext-wght-normal.DO1Apj_S.woff2", "_astro/inter-latin-wght-normal.Dx4kXJAl.woff2", "_astro/news.9j0ksDc5.css", "_astro/react.tJlBrjTh.js", "_astro/search.BJeJgvVq.js", "_astro/settings.B-2U4j_g.css", "_astro/settings.astro_astro_type_script_index_0_lang.BQQL4YBE.js", "_astro/site.Y_OGSXZ0.js", "_astro/transfer.B1kEZFDD.js", "_astro/useTracker.B7hIoG0o.js", "_astro/zh.CGQ6tXo6.js", "data/activities.a447b4c73a.json", "data/animals.708dc4c237.json", "data/challenges.8f8fa20fee.json", "data/collections.b8247e5214.json", "data/contacts.52f557c09f.json", "data/equipment.bee37c9f6e.json", "data/gangs.826b35c1ad.json", "data/places.e76e3bf90f.json", "data/robberies.60dc459b76.json", "data/seed-index.94c3161cfc.json", "data/vehicles.d1f98ac6f9.json", "data/weapons.66e67e4288.json", "icon.png", "./", "manifest.webmanifest", "sitemap.xml", "zh/dex/activities/", "zh/dex/animals/", "zh/dex/challenges/", "zh/dex/collections/", "zh/dex/contacts/", "zh/dex/equipment/", "zh/dex/gangs/", "zh/dex/", "zh/dex/places/", "zh/dex/robberies/", "zh/dex/vehicles/", "zh/dex/weapons/", "zh/guides/before-you-start/", "zh/guides/first-hour/", "zh/", "zh/news/", "zh/privacy/", "zh/settings/", "zh/tracker/", "zh/tracker/sources/"]
const prefix = `rookdex:${self.registration.scope}:`
const CACHE = prefix + VERSION

// URLs whose name changes whenever their bytes do: Astro's hashed assets, the seed chunks and the
// seed index file (/data/<name>.<10 hex>.json, the hash in src/model/seedDelivery.ts).
const CONTENT_ADDRESSED = /^\/(?:_astro\/|data\/[a-z0-9-]+\.[0-9a-f]{10}\.json$)/

// The new worker precaches, then waits. The page's update notice asks it to take over, so an open
// page never runs half on the old version and half on the new (feedback spec §10.1).
self.addEventListener("install", (event) => {
	event.waitUntil(precache())
})

/**
 * Fills this version's cache (spec §5). A content-addressed file a Rookdex cache already holds is
 * kept or copied from there, so a deploy downloads only what changed, and an install retried after
 * a failure downloads only what it is still missing. Pages, the root, icons and the manifest keep
 * their URL across versions, so they are always fetched, past the HTTP cache and checked against
 * this version (see `fetchOwn`). Any failed fetch rejects install: a half-filled cache never
 * activates.
 */
async function precache() {
	const cache = await caches.open(CACHE)
	const names = (await caches.keys()).filter((key) => key.startsWith(prefix) && key !== CACHE)
	const older = await Promise.all(names.map((name) => caches.open(name)))
	await Promise.all(
		PRECACHE.map(async (entry) => {
			const url = new URL(entry, self.registration.scope).href
			if (entry === "_astro/Base.astro_astro_type_script_index_0_lang.CJ05zESA.js" || !CONTENT_ADDRESSED.test("/" + entry)) {
				await cache.put(url, await fetchOwn(url))
				return
			}
			// This version's own cache first: a retried install finds what the failed attempt stored.
			for (const source of [cache, ...older]) {
				try {
					const copy = await source.match(url)
					if (copy?.ok) {
						if (source !== cache) await cache.put(url, copy)
						return
					}
				} catch {
					// A copy that cannot be read or stored is fetched instead of failing the install.
				}
			}
			await cache.add(url)
		})
	)
}

/**
 * A file whose URL outlives a version, fetched for this one. `cache: "reload"` skips the browser's
 * HTTP cache, which may still hold the last version's page. Right after a deploy the edge can still
 * answer from the old build: that page would ask for scripts this version no longer has, so a
 * response stamped with another version fails the install, and the next update check tries again.
 * Hashed files are not checked: the same bytes keep their name, whichever build serves them.
 */
async function fetchOwn(url) {
	const response = await fetch(new Request(url, { cache: "reload" }))
	if (!response.ok) throw new TypeError(`Request failed: ${url}`)
	if (!sameVersion(response)) throw new TypeError(`Wrong version: ${url}`)
	return response
}

self.addEventListener("message", (event) => {
	if (event.data?.type === "SKIP_WAITING") self.skipWaiting()
})

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(keys.filter((key) => key.startsWith(prefix) && key !== CACHE).map((key) => caches.delete(key)))
			)
			.then(() => self.clients.claim())
	)
})

self.addEventListener("fetch", (event) => {
	const { request } = event
	if (request.method !== "GET") return
	const url = new URL(request.url)
	if (!url.href.startsWith(self.registration.scope)) return

	// Hashed build assets never change under the same name.
	if (url.pathname.startsWith("/_astro/")) {
		event.respondWith(cacheFirst(event))
		return
	}
	// Pages: cached copy at once, refreshed in the background; a deploy shows on the next load.
	if (request.mode === "navigate") {
		event.respondWith(staleWhileRevalidate(event, url))
		return
	}
	event.respondWith(cacheFirst(event))
})

async function cacheFirst(event) {
	const { request } = event
	const path = "/" + request.url.slice(self.registration.scope.length)
	const data = path.startsWith("/data/") && CONTENT_ADDRESSED.test(path)
	const lookup = caches.open(CACHE).then(cache => cache.match(request)).catch(() => null)
	// On a slow cache, try the network but retain a late hit if the connection fails.
	async function cachedWithin(ms) {
		let timer
		try {
			return await Promise.race([lookup, new Promise(resolve => { timer = setTimeout(resolve, ms) })])
		} finally { clearTimeout(timer) }
	}
	const hit = data && self.navigator.onLine !== false ? await cachedWithin(1500) : await lookup
	if (hit) return hit
	let response
	try {
		response = await fetch(request)
	} catch (error) {
		if (!data || request.signal.aborted)
			throw error
		await new Promise(resolve => setTimeout(resolve, 1000))
		const late = await cachedWithin(0)
		if (late) return late
		if (request.signal.aborted) throw error
		response = await fetch(request, {cache: "reload"})
	}
	if (response.ok) {
		// Cache writes must not delay delivery of an already available response.
		const copy = response.clone()
		event.waitUntil(caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {}))
	}
	return response
}

/** How long a page refresh behind a cached copy may keep the worker busy. A busy old worker keeps
 *  a new one from taking over when the visitor presses Reload. */
const REFRESH_TIMEOUT = 10_000

async function staleWhileRevalidate(event, url) {
	// The query string is dropped from the key so /en/tracker/?show=wildlife hits the precached page.
	const key = url.origin + url.pathname
	const cache = await caches.open(CACHE)
	const cached = await cache.match(key)
	// A new version waiting to take over brings its own fresh pages, and this cache is deleted when
	// it does, so a refresh here would only hold the take-over back.
	if (cached && self.registration?.waiting) return cached
	const refresh = fetch(event.request)
		.then(async (response) => {
			if (response.ok && sameVersion(response)) {
				try {
					await cache.put(key, response.clone())
				} catch {
					// A full cache must not turn a good network response into the home-page fallback.
				}
			}
			return response
		})
		.catch(() => undefined)
	if (cached) {
		// The worker stays busy for the refresh only so long. The request itself is left as it is: a
		// navigation request rebuilt with an abort signal would lose its mode. A refresh slower than
		// this may be stopped with the worker before it is stored; the next load refreshes again.
		event.waitUntil(
			Promise.race([refresh, new Promise((done) => setTimeout(done, REFRESH_TIMEOUT))])
		)
		return cached
	}
	const response = await refresh
	if (response) return response
	// Unknown page while offline: the same language's home, else the root, which resolves the language
	// itself (an old /no/ bookmark has no /no/ home in the cache any more).
	return (await cache.match(new URL("zh/", self.registration.scope))) ?? Response.error()
}

/**
 * A page belongs in this worker's cache only if the server built it for this worker's version
 * (or didn't say). While a new worker waits, the old one still serves; without this, it would
 * store new pages that ask for scripts its cache never had. The page is still shown either way.
 */
function sameVersion(response) {
	const version = response.headers.get("X-Rookdex-Version")
	return version === null || version === VERSION
}
