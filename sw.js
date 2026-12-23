
const cacheName = "gamesub-shell-" + "8133c45aa8a29a47a0808ded0e25b9a6bd845c676274830dd0e716b06073dd5f";
const hashes = {"analytics.js": "726f5c8e779d6bb835ddd889c7b29b9bfc29bebcdde27d0948ad339a49747b2b", "app.mjs": "fe7008d16c7d1b6f6f0e041355a012b559307947f892cec72b9c20c134cd8279", "base-archive.mjs": "be6ef41fcc2f17d7efd4d44700b5819f4ecf369f88bd522c7fa94725a280cfc1", "base/v2.2.5.2/manifest.json": "24b519ae4e7d019f544dd943c88fa314793d609d387fd23c39f9a92169640b77", "capture-worklet.js": "6a1d4afe4288964c521cdb8b7b3265a5366a722d236cc5a14ae2d5d0c46dea26", "capture.mjs": "1c99c5aa565f02e51657f5fe9ae12172f431e5bd81a3fb319789bc02fb020c69", "diagnosis.mjs": "942ee5aae6d034c212e8e89a97ed04e44f8aa85f772b5187d512721db511a214", "engine-client.mjs": "2b5536671056189cf26153a1caab6b56c9f8721d5d943d0db599955f94fc5332", "engine-worker.js": "4643be8d038fd663754e79b2848d7945c5f3441318aba1801cb6ff5f8b9417f0", "engine.js": "c81ea762eb573d1ae90996785ae10345340bad153e3f497870da56492d0adb30", "engine.wasm": "b875097bcbeb86e08198045f41e5ed35e33c5329971a72a0afaf5318566d6fad", "foreground.mjs": "94d247dd4e15e1a1baebaf950ec0707fab8a7094406b4efd56a1269f4ebfce8e", "index.html": "17cfbfa48a2fb92c422c7f935267c54a8eba0d790842c78304f761f057dba1c9", "input-gain.mjs": "38350cd301a230dfa42c631daf0d9fdccfa82d2250812644ad3796ac344c4861", "install-worker.mjs": "de9889f1421cae2c77cd6f76750a927f06bcc5460b3298bcd5682289dd221758", "install.mjs": "969fa8fa4ffe5ca2a983fcc630807c2699173d502c77788fdd94888cfbf2190c", "packs/base/manifest.json": "d0da389be8914f93e15ff76e8f1d758f390dd4f6ff970e59e0d4c28ad9de6cb4", "palm-dawn.webp": "43991590aa53f20773509790cb24d8d1d754adf84d2aa45b36ea99da4b2fa3e5", "pcm-queue.mjs": "b7e47a5ba25e46f327b635150c5fbb5bf023404d8249ad99a928e1fece74bda3", "police-worker.mjs": "acb74a0f7fd481c8badd09567855cbf4994c96751b4c174756a2763e41aa2517", "police.json": "ffb537fbc64a8d5d922571c558621c8922d6136011f3f46420efd13b437cd1a6", "radio-update.mjs": "5f8d200449e6f45be737e2fe44b9eabe5d3cf048004aa5aa31f4e79aadce00ab", "screen.css": "c752c2db5bbd1da95a1bb1c98106714dc7adff4d1a36db61d6655ca8004d071b", "speech.mjs": "86721cc071cb492a9fa5949245cb9d4a6c4dea5338532f3098ed738c19edb968", "storage.mjs": "9989f281655e4b952497f82751759178870443afa935837641ca9a20b8f31455", "tabs.css": "aba19dc8d3c61bad16267dd809ea17d309d57cc5007d5cdd9d0f1372d8113dfb", "timeline.mjs": "63e8e4356e3f89bb0e393c0ae458e222276dc9bfc26e941d11b98c5fb7b40d44", "waveform.mjs": "33d618070b34fbe04e98d30c8e2b65863fda9b0b0102ddf815b71f67a69dae9b", "zip.mjs": "2a4908b89333a17a3a0081f65a3e16bcf43393c29658775efd4613c25d3e3cae"};
const expectedHashes = new Map(Object.entries(hashes).map(([name, digest]) =>
    [new URL(name, self.registration.scope).href, digest]));
const urls = [...expectedHashes.keys()];
async function verifiedAsset(url, cached) {
    const response = cached || await fetch(url, {cache:"reload"});
    if (!response.ok) throw Error("Incomplete release");
    const bytes = await response.clone().arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const actual = Array.from(hash, b => b.toString(16).padStart(2,"0")).join("");
    if (actual !== expectedHashes.get(url)) throw Error("Release file mismatch");
    return response;
}
self.addEventListener("install", event => event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    for (const url of urls) await cache.put(url, await verifiedAsset(url));
})()));
self.addEventListener("message", event => {
    if (event.data !== "check-shell") return;
    event.waitUntil((async () => {
        const cache = await caches.open(cacheName);
        const available = new Set((await cache.keys()).map(req => req.url));
        event.ports[0].postMessage(urls.every(url => available.has(url)));
    })());
});
self.addEventListener("activate", event => event.waitUntil((async () => {
    await self.clients.claim();
    for (const key of await caches.keys())
        if (key.startsWith("gamesub-shell-") && key !== cacheName) await caches.delete(key);
})()));
self.addEventListener("fetch", event => {
    // Modules with the updated storage and capture interfaces use a fresh HTTP cache key.
    // Map just this API version to the same digest-verified copy for offline reloads.
    const url = event.request.url.replace(/\.mjs\?api=2$/, ".mjs");
    const entry = event.request.mode === "navigate" &&
        new URL(url).pathname === new URL(self.registration.scope).pathname
        ? new URL("index.html", self.registration.scope).href : url;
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
