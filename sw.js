
const cacheName = "gamesub-shell-" + "75bc806ab2f6bed850b00d06803dcc13c8944bc04a873e902bbe7eae25ac122d";
const hashes = {"analytics.js": "32292a6adf73c29d9decf1156089eb153b3c7981458e8bf44201cd720eb2f4e0", "app.mjs": "1963d631a6b02bca7b69976f5a9105497f3123c20ec863d896c653dc87dbf24c", "base-archive.mjs": "1484a3163381d508b3dae0352bde374991af499c537d04e50b4b05fd7caf28e3", "base/v2.2.5.2/manifest.json": "24b519ae4e7d019f544dd943c88fa314793d609d387fd23c39f9a92169640b77", "capture-worklet.js": "6a1d4afe4288964c521cdb8b7b3265a5366a722d236cc5a14ae2d5d0c46dea26", "capture.mjs": "bece1c2a6e3d1180a6f2e4ff971470b34a87cded5969bad1aefcb4da329d8bc1", "diagnosis.mjs": "942ee5aae6d034c212e8e89a97ed04e44f8aa85f772b5187d512721db511a214", "engine-client.mjs": "19ead313d88e223ba2e81e9bff6c004f540cebf6730e5a7cbf9829bbbf6281e8", "engine-worker.js": "04a019d83d09ed7e35cdf07789b8bdb9f7a0cfe0baf457f37fceb792084bbbdf", "engine.js": "c81ea762eb573d1ae90996785ae10345340bad153e3f497870da56492d0adb30", "engine.wasm": "b875097bcbeb86e08198045f41e5ed35e33c5329971a72a0afaf5318566d6fad", "foreground.mjs": "94d247dd4e15e1a1baebaf950ec0707fab8a7094406b4efd56a1269f4ebfce8e", "index.html": "160ea9dc58ecb559e0fd05e726fc6cadf9cd7f02392798801da3e6cffbf95868", "input-gain.mjs": "38350cd301a230dfa42c631daf0d9fdccfa82d2250812644ad3796ac344c4861", "install-worker.mjs": "e7559283c5b279e1724828e676e75baf0c17f5910ccb4bcf481c36545cb8ab32", "install.mjs": "969fa8fa4ffe5ca2a983fcc630807c2699173d502c77788fdd94888cfbf2190c", "packs/base/manifest.json": "d0da389be8914f93e15ff76e8f1d758f390dd4f6ff970e59e0d4c28ad9de6cb4", "pako-inflate.mjs": "d69e54aa63d71724594927118be98a7af1a7bd2106c1e23eea87bef388b17dc8", "palm-dawn.webp": "43991590aa53f20773509790cb24d8d1d754adf84d2aa45b36ea99da4b2fa3e5", "pcm-queue.mjs": "b7e47a5ba25e46f327b635150c5fbb5bf023404d8249ad99a928e1fece74bda3", "police-worker.mjs": "aa4fb5e71cb88a5ae4342aa6b1afea8b675d005aaf0d3ad6d6f6c269875a2b90", "police.json": "ffb537fbc64a8d5d922571c558621c8922d6136011f3f46420efd13b437cd1a6", "radio-update.mjs": "be3625238c0b4fb15a25dc346bc6a42cf567c27c622c1353556ef310e0d5c7eb", "screen.css": "190427a6d237d9ca67455604ca5b62be2e0a22744795c36de35184156f05ae73", "speech.mjs": "ca469bcd59d39ce939eeccc22ca26b23ecbe70d7947fe32d278a8cebfe5026f7", "studio.css": "1c169d0c2237e424fcd8e8941d046379fb33d2b23901bec0e700bfde2ccaf280", "studio.js": "240d8e30f275547a7d73fc9d345f05aa07796a8479911419058e7a6213c61f09", "storage.mjs": "0e2d943153f561f3231987b57e4178afce669fc664faab47dc9ea552d1bb8e31", "tabs.css": "aba19dc8d3c61bad16267dd809ea17d309d57cc5007d5cdd9d0f1372d8113dfb", "timeline.mjs": "9a1f246aa77fc3e699126dfd20cd5004105147d8b27651b50a8a1cb246f0a079", "voice/index.html": "7f89734c433169309a7a7b36da1b3dc9be311bcbfaf7eebc8f1c8d43cd549df5", "waveform.mjs": "33d618070b34fbe04e98d30c8e2b65863fda9b0b0102ddf815b71f67a69dae9b", "zip.mjs": "2da82f8f26515aee131fa9a044d6b492c2b5bae3c3e0d968d10150fbe367e406"};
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
