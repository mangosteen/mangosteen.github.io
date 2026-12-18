
const cacheName = "gamesub-shell-" + "154878eb48669dfb797b4b602c238278b82f175ad07453ad39a469a36995f7be";
const hashes = {"analytics.js": "e77d6f4631ff156ff73f1e8c742ee735adc95925a63407364f0ad4691e3dd57b", "app.mjs": "ca9b80dedab521f533154950abeda4cbfd7579d52a8fa7ea02d536b989c852bd", "base-archive.mjs": "f0c22f3a1efc6557cdfd2057a035a8ab1ab255648e28866a60ac50fd783af11e", "base/v2.2.5.2/manifest.json": "5c0d8311222f3b566b1c933599cdeb97421bd8f39bd61752966be09454ce6cdd", "capture-worklet.js": "6a1d4afe4288964c521cdb8b7b3265a5366a722d236cc5a14ae2d5d0c46dea26", "capture.mjs": "0652678ed29a599d15f004041f527d98a69d612de806905cae55f3c80a3af149", "diagnosis.mjs": "8a5d70bde5f43dc2bc7b68254bc5f4c254ef9193129ab53007627de39d697eae", "engine-client.mjs": "fd162c4e0414897d921d464e4ba6c1f7d0c91482be7efae84a037ed80ea47cf6", "engine-worker.js": "8c9ea7fea2f27b6c922236a8f0641f70cffebd92cf7bab27eed9765d69637b99", "engine.js": "c81ea762eb573d1ae90996785ae10345340bad153e3f497870da56492d0adb30", "engine.wasm": "b875097bcbeb86e08198045f41e5ed35e33c5329971a72a0afaf5318566d6fad", "foreground.mjs": "94d247dd4e15e1a1baebaf950ec0707fab8a7094406b4efd56a1269f4ebfce8e", "index.html": "92d57b16c7f23a14421be499b6cbce4539f42e63913f9b63611c075777de04f2", "input-gain.mjs": "38350cd301a230dfa42c631daf0d9fdccfa82d2250812644ad3796ac344c4861", "install-worker.mjs": "a8e17413830270864ff1c3bbf16f83fb614f05c924bdf103a9260e3485a3c746", "install.mjs": "969fa8fa4ffe5ca2a983fcc630807c2699173d502c77788fdd94888cfbf2190c", "packs/base/manifest.json": "d0da389be8914f93e15ff76e8f1d758f390dd4f6ff970e59e0d4c28ad9de6cb4", "palm-dawn.webp": "43991590aa53f20773509790cb24d8d1d754adf84d2aa45b36ea99da4b2fa3e5", "pcm-queue.mjs": "b7e47a5ba25e46f327b635150c5fbb5bf023404d8249ad99a928e1fece74bda3", "police-worker.mjs": "2eb00d416e0c46fde08e72a84b795ab9268c9d70bf981802b2af97eb4f6d522d", "police.json": "ffb537fbc64a8d5d922571c558621c8922d6136011f3f46420efd13b437cd1a6", "radio-update.mjs": "13b20a1b74fba77bd532b00f04648b0909f8960f5bb279b86caa4e4da1594e78", "screen.css": "2563a843747597e900cfb4625ef94f5cae506933ce3da83c94f40277b3f28e59", "storage.mjs": "1de00305966ca1ed62bda7dbbd66a5f9a1e9d2f838282116f58a2262d473c7df", "tabs.css": "aba19dc8d3c61bad16267dd809ea17d309d57cc5007d5cdd9d0f1372d8113dfb", "timeline.mjs": "63e8e4356e3f89bb0e393c0ae458e222276dc9bfc26e941d11b98c5fb7b40d44", "waveform.mjs": "33d618070b34fbe04e98d30c8e2b65863fda9b0b0102ddf815b71f67a69dae9b", "zip.mjs": "fe5362da5b0ce81d982c3bc95b1f023fb2d8c19ca3e0ad6a5ec01ca516c2b3e3"};
const expectedHashes = new Map(Object.entries(hashes).map(([name, digest]) =>
    [new URL(name, self.registration.scope).href, digest]));
const urls = [...expectedHashes.keys()];
async function verifiedAsset(url) {
    const response = await fetch(url, {cache:"reload"});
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
        const cache = await caches.open(cacheName);
        const cached = await cache.match(entry);
        if (cached) return cached;
        // A missing module must still belong to this worker's release.
        try {
            const response = await verifiedAsset(entry);
            await cache.put(entry, response.clone()).catch(() => {});
            return response;
        } catch {
            return new Response("离线资源不完整，请联网并关闭所有字幕页面后重新打开", {
                status:503, headers:{"Cache-Control":"no-store"}
            });
        }
    })());
});
