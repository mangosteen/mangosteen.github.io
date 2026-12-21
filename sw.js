
const cacheName = "gamesub-shell-" + "1e42be02459c468d50265dab8e1936a62a7e177e620469990d6633ff1f502a93";
const hashes = {"analytics.js": "e77d6f4631ff156ff73f1e8c742ee735adc95925a63407364f0ad4691e3dd57b", "app.mjs": "a1b2427d5886c60f67c869e9ed99f4a5e55942844e6112581505c50d7f7380a9", "base-archive.mjs": "d862a1475d0baa7412d670a46891ed8856fa18138d7dd4a0cc3f0fa93f39fbb5", "base/v2.2.5.2/manifest.json": "5c0d8311222f3b566b1c933599cdeb97421bd8f39bd61752966be09454ce6cdd", "capture-worklet.js": "6a1d4afe4288964c521cdb8b7b3265a5366a722d236cc5a14ae2d5d0c46dea26", "capture.mjs": "6cefe59289d95a9316c9840d3a5be5a3093cb9a05b87951e0f0213b4e972b6f9", "diagnosis.mjs": "8a5d70bde5f43dc2bc7b68254bc5f4c254ef9193129ab53007627de39d697eae", "engine-client.mjs": "fd162c4e0414897d921d464e4ba6c1f7d0c91482be7efae84a037ed80ea47cf6", "engine-worker.js": "8b987f99dfd0ed8d9f8f9e45d1924b4294c071de7ba2affdcbeabb23c710ef1f", "engine.js": "c81ea762eb573d1ae90996785ae10345340bad153e3f497870da56492d0adb30", "engine.wasm": "b875097bcbeb86e08198045f41e5ed35e33c5329971a72a0afaf5318566d6fad", "foreground.mjs": "94d247dd4e15e1a1baebaf950ec0707fab8a7094406b4efd56a1269f4ebfce8e", "index.html": "eb373a48c1e44af5958663fd3fbb56b1952673b17cacf65cd185a349ea85f024", "input-gain.mjs": "38350cd301a230dfa42c631daf0d9fdccfa82d2250812644ad3796ac344c4861", "install-worker.mjs": "e3109df9c6cc63cbeac93da486ffc5086cad1ae63af7d74a037b11c871bb2142", "install.mjs": "969fa8fa4ffe5ca2a983fcc630807c2699173d502c77788fdd94888cfbf2190c", "packs/base/manifest.json": "d0da389be8914f93e15ff76e8f1d758f390dd4f6ff970e59e0d4c28ad9de6cb4", "palm-dawn.webp": "43991590aa53f20773509790cb24d8d1d754adf84d2aa45b36ea99da4b2fa3e5", "pcm-queue.mjs": "b7e47a5ba25e46f327b635150c5fbb5bf023404d8249ad99a928e1fece74bda3", "police-worker.mjs": "e50f241c4795e6e00b40cbc99f70e7bb9aa772d322e3ed98a30d4a463acafb0d", "police.json": "ffb537fbc64a8d5d922571c558621c8922d6136011f3f46420efd13b437cd1a6", "radio-update.mjs": "5fcc40ee5815227985c102bc32f8b7df16145b6df3357140d9000e22ead3d837", "screen.css": "2563a843747597e900cfb4625ef94f5cae506933ce3da83c94f40277b3f28e59", "storage.mjs": "024da5039a7a8288c8be36c154822ba50fcfe7a03c126020271819da8ac3f52e", "tabs.css": "aba19dc8d3c61bad16267dd809ea17d309d57cc5007d5cdd9d0f1372d8113dfb", "timeline.mjs": "63e8e4356e3f89bb0e393c0ae458e222276dc9bfc26e941d11b98c5fb7b40d44", "waveform.mjs": "33d618070b34fbe04e98d30c8e2b65863fda9b0b0102ddf815b71f67a69dae9b", "zip.mjs": "7eaab4e7d0a7bc5906e3be30b34814957939db04ad406089ba99e6d82af5ff9d"};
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
    const url = event.request.url;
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
            if (!entry.endsWith(".mjs")) return cached;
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
