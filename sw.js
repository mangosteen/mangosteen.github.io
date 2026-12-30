
const cacheName = "gamesub-shell-" + "a2c27d276f0b92cfbbd4409bc83b099f83f286a585e166475329a1eca339e5e3";
const hashes = {"analytics.js": "ea0be7c27a28e3729310ed4ef49c724fcc944d8769b78dce4bc0702cd035ae51", "app.mjs": "c51cf309e9edd5dd667ece89249c0e213b709f4ff2fd680bbc805be440dcd497", "base-archive.mjs": "9b6027ff37394f019ef30717949a6ec27874e2e2afa6f9bb5ec31ab65630994d", "base/v2.2.5.2/manifest.json": "24b519ae4e7d019f544dd943c88fa314793d609d387fd23c39f9a92169640b77", "capture-worklet.js": "6a1d4afe4288964c521cdb8b7b3265a5366a722d236cc5a14ae2d5d0c46dea26", "capture.mjs": "e3fa4bad2e8ff7988d908fbe4d6861e23dfe30f944c66d8b726a4f764095d939", "diagnosis.mjs": "942ee5aae6d034c212e8e89a97ed04e44f8aa85f772b5187d512721db511a214", "engine-client.mjs": "19ead313d88e223ba2e81e9bff6c004f540cebf6730e5a7cbf9829bbbf6281e8", "engine-worker.js": "4583600b4763fa4b8493f370d5f4f42d49ffa8769912a2c46e306c99b538f626", "engine.js": "c81ea762eb573d1ae90996785ae10345340bad153e3f497870da56492d0adb30", "engine.wasm": "b875097bcbeb86e08198045f41e5ed35e33c5329971a72a0afaf5318566d6fad", "foreground.mjs": "94d247dd4e15e1a1baebaf950ec0707fab8a7094406b4efd56a1269f4ebfce8e", "index.html": "c356abeec37bb3e224f13129bc419665f41a2d2a7469dfb37a66f73050fa322e", "input-gain.mjs": "38350cd301a230dfa42c631daf0d9fdccfa82d2250812644ad3796ac344c4861", "install-worker.mjs": "432123d949f8f78911820be0978c6d14da001f8b4329c38f30071f99bd298bd5", "install.mjs": "969fa8fa4ffe5ca2a983fcc630807c2699173d502c77788fdd94888cfbf2190c", "packs/base/manifest.json": "d0da389be8914f93e15ff76e8f1d758f390dd4f6ff970e59e0d4c28ad9de6cb4", "pako-inflate.mjs": "d69e54aa63d71724594927118be98a7af1a7bd2106c1e23eea87bef388b17dc8", "palm-dawn.webp": "43991590aa53f20773509790cb24d8d1d754adf84d2aa45b36ea99da4b2fa3e5", "pcm-queue.mjs": "b7e47a5ba25e46f327b635150c5fbb5bf023404d8249ad99a928e1fece74bda3", "police-worker.mjs": "bacd5fd2d8bed182edc25deba84db13962cdec3f42f5bdce154a5e86b8bd99fb", "police.json": "ffb537fbc64a8d5d922571c558621c8922d6136011f3f46420efd13b437cd1a6", "radio-update.mjs": "be3625238c0b4fb15a25dc346bc6a42cf567c27c622c1353556ef310e0d5c7eb", "screen.css": "190427a6d237d9ca67455604ca5b62be2e0a22744795c36de35184156f05ae73", "speech.mjs": "ca469bcd59d39ce939eeccc22ca26b23ecbe70d7947fe32d278a8cebfe5026f7", "storage.mjs": "0e2d943153f561f3231987b57e4178afce669fc664faab47dc9ea552d1bb8e31", "studio.css": "dd481c25b101874bdf5ce7a156cdb2e102a54d4231f1f184adf088f2458afe13", "studio.js": "d5b1e02dd2875e87234d37efacb80a3be342f5e561fee56625c76c8d9f522f35", "tabs.css": "aba19dc8d3c61bad16267dd809ea17d309d57cc5007d5cdd9d0f1372d8113dfb", "timeline.mjs": "9a1f246aa77fc3e699126dfd20cd5004105147d8b27651b50a8a1cb246f0a079", "voice/index.html": "fe86d35189a1aba2468ed2a5d302ff004f832718f2bfd88f86cabc0588dd2ad1", "waveform.mjs": "33d618070b34fbe04e98d30c8e2b65863fda9b0b0102ddf815b71f67a69dae9b", "zip.mjs": "c7328525936ddcad9b3b415e09891e96c69f51318a0d02d1ca03f5de6fd49748"};
const expectedHashes = new Map(Object.entries(hashes).map(([name, digest]) =>
    [new URL(name, self.registration.scope).href, digest]));
const urls = [...expectedHashes.keys()];
async function verifiedAsset(url, cached, signal) {
    const response = cached || await fetch(url, {cache:"reload", signal});
    if (!response.ok) throw Error("Incomplete release");
    const bytes = await response.clone().arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const actual = Array.from(hash, b => b.toString(16).padStart(2,"0")).join("");
    if (actual !== expectedHashes.get(url)) throw Error("Release file mismatch");
    return response;
}
self.addEventListener("install", event => event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    // Bound stalled transfers and avoid serial network latency on a cold install.
    const pending = urls.values();
    async function download() {
        for (const url of pending) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 45000);
            try {
                await cache.put(url, await verifiedAsset(url, undefined, controller.signal));
            } finally { clearTimeout(timer); }
        }
    }
    await Promise.all([download(), download(), download()]);
})()));
self.addEventListener("message", event => {
    if (event.data !== "check-shell") return;
    event.waitUntil((async () => {
        let ready = false;
        try {
            const cache = await caches.open(cacheName);
            const available = new Set((await cache.keys()).map(req => req.url));
            ready = urls.every(url => available.has(url));
        } catch { /* A blocked cache cannot confirm offline readiness. */ }
        event.ports[0].postMessage(ready);
    })());
});
self.addEventListener("activate", event => event.waitUntil((async () => {
    await self.clients.claim();
    for (const key of await caches.keys())
        if (key.startsWith("gamesub-shell-") && key !== cacheName) await caches.delete(key);
})()));
self.addEventListener("fetch", event => {
    const request = new URL(event.request.url);
    let entry = request.href.replace(/\.mjs\?api=[234]$/, ".mjs");
    if (event.request.mode === "navigate" && request.origin === self.location.origin) {
        const scope = new URL(self.registration.scope);
        const path = request.pathname;
        if (path === scope.pathname || path === scope.pathname + "index.html")
            entry = new URL("index.html", scope).href;
        else if (path === scope.pathname + "voice/" || path === scope.pathname + "voice/index.html")
            entry = new URL("voice/index.html", scope).href;
    }
    if (!expectedHashes.has(entry)) return;
    event.respondWith((async () => {
        // Cache storage may become unavailable while this worker still controls the page.
        let cache, cached;
        try {
            cache = await caches.open(cacheName);
            cached = await cache.match(entry);
        } catch { /* Fall through to a verified network response. */ }
        if (cached) {
            if (!entry.endsWith(".mjs") && !entry.endsWith("/engine-worker.js")) return cached;
            try { return await verifiedAsset(entry, cached); }
            catch { await cache.delete(entry).catch(() => {}); }
        }
        // A missing or stale module must still belong to this worker's release.
        try {
            const response = await verifiedAsset(entry);
            await cache?.put(entry, response.clone()).catch(() => {});
            return response;
        } catch {
            return new Response("离线资源不完整，请联网并关闭所有字幕页面后重新打开", {
                status:503, headers:{"Cache-Control":"no-store"}
            });
        }
    })());
});
