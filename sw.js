
const cacheName = "gamesub-shell-" + "b097446bf2eeb339cfcd968df22c29f396b0905c70db33bf68107bfd9a550215";
const hashes = {"analytics.js": "cd469ff82a6e15486d4369d6fd3f59b4380a7cf29486a5d9efdeea1daa88db42", "app.mjs": "b3ed78f3a33c4642a4c3615d21c7d2bc363497a0f00b8fa302d3ae1cd055334e", "base-archive.mjs": "511d94bd319be1b82ee3b4d4448eace8386630a5552cf348256bb7b9079bb60c", "base/v2.2.5.2/manifest.json": "24b519ae4e7d019f544dd943c88fa314793d609d387fd23c39f9a92169640b77", "capture-worklet.js": "6a1d4afe4288964c521cdb8b7b3265a5366a722d236cc5a14ae2d5d0c46dea26", "capture.mjs": "cbccc9a4fd59500347863547a6965a23351af05df40c9ae5c4138d517e66368d", "diagnosis.mjs": "942ee5aae6d034c212e8e89a97ed04e44f8aa85f772b5187d512721db511a214", "engine-client.mjs": "2b5536671056189cf26153a1caab6b56c9f8721d5d943d0db599955f94fc5332", "engine-worker.js": "36c855f9bfb7d2733e50aa9ea62492bfa0fe7c02b47ec4d44816af5e631aad0f", "engine.js": "c81ea762eb573d1ae90996785ae10345340bad153e3f497870da56492d0adb30", "engine.wasm": "b875097bcbeb86e08198045f41e5ed35e33c5329971a72a0afaf5318566d6fad", "foreground.mjs": "94d247dd4e15e1a1baebaf950ec0707fab8a7094406b4efd56a1269f4ebfce8e", "index.html": "37e98fc8c0684dd18d9fbb80deefd78ac1b4e95ea6cde4b583c12ea27bb7de97", "input-gain.mjs": "38350cd301a230dfa42c631daf0d9fdccfa82d2250812644ad3796ac344c4861", "install-worker.mjs": "78023131b822c7ecf8212e475274795c4211bd2cffe1d49fe3b06c8b8af6cfc0", "install.mjs": "969fa8fa4ffe5ca2a983fcc630807c2699173d502c77788fdd94888cfbf2190c", "packs/base/manifest.json": "d0da389be8914f93e15ff76e8f1d758f390dd4f6ff970e59e0d4c28ad9de6cb4", "pako-inflate.mjs": "d69e54aa63d71724594927118be98a7af1a7bd2106c1e23eea87bef388b17dc8", "palm-dawn.webp": "43991590aa53f20773509790cb24d8d1d754adf84d2aa45b36ea99da4b2fa3e5", "pcm-queue.mjs": "b7e47a5ba25e46f327b635150c5fbb5bf023404d8249ad99a928e1fece74bda3", "police-worker.mjs": "acb74a0f7fd481c8badd09567855cbf4994c96751b4c174756a2763e41aa2517", "police.json": "ffb537fbc64a8d5d922571c558621c8922d6136011f3f46420efd13b437cd1a6", "radio-update.mjs": "5f8d200449e6f45be737e2fe44b9eabe5d3cf048004aa5aa31f4e79aadce00ab", "screen.css": "190427a6d237d9ca67455604ca5b62be2e0a22744795c36de35184156f05ae73", "speech.mjs": "ca469bcd59d39ce939eeccc22ca26b23ecbe70d7947fe32d278a8cebfe5026f7", "storage.mjs": "0006321f10dce5d98f1cc758c89ee220f25c9cb67fa4249b1e8ef1f0ced968e9", "tabs.css": "aba19dc8d3c61bad16267dd809ea17d309d57cc5007d5cdd9d0f1372d8113dfb", "timeline.mjs": "9a1f246aa77fc3e699126dfd20cd5004105147d8b27651b50a8a1cb246f0a079", "voice/index.html": "3cf4cd93811d3d274c2816da9d58e9ee55461521c27b3ecc0ebccdb020003e11", "waveform.mjs": "33d618070b34fbe04e98d30c8e2b65863fda9b0b0102ddf815b71f67a69dae9b", "zip.mjs": "2da82f8f26515aee131fa9a044d6b492c2b5bae3c3e0d968d10150fbe367e406"};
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
    const request = new URL(event.request.url);
    let entry = request.href.replace(/\.mjs\?api=2$/, ".mjs").replace(/\/app\.mjs\?api=3$/, "/app.mjs");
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
