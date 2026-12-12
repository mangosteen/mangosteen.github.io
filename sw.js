
const cacheName = "gamesub-shell-" + "e0283681191646665c001166feb166da9b4b3109f4df8b3ca92774c4a7a2c3dc";
const hashes = {"analytics.js": "9f6b5808589dd5ec331c2c3204827e52e2ce140d7cd6aca5a7aa0d4c164acde3", "app.mjs": "bbd496b51cf9a85c4cb6352f41e58c1bd0463a54fa0bb3e16d5e10ea6e07c21e", "base-archive.mjs": "ccb6a71590d886f5c60e72308ef75655fd800c4a64f9de3b249085aba9e849a0", "capture-worklet.js": "6a1d4afe4288964c521cdb8b7b3265a5366a722d236cc5a14ae2d5d0c46dea26", "capture.mjs": "14bb8a9a698e02a6f4c0493d1d1b4d609c3b87a0f00377ddb008b5aee2675754", "diagnosis.mjs": "8a5d70bde5f43dc2bc7b68254bc5f4c254ef9193129ab53007627de39d697eae", "engine-client.mjs": "ba46e4d4dadca4c0f6a72872ad7ae9e9fb504d1cb64fbf1c1e3392d26b71529b", "engine-worker.js": "ad88cf58ac44a218036928bb8445c344ecfad070a3bed0ba81c38a67d59cab2c", "engine.js": "c81ea762eb573d1ae90996785ae10345340bad153e3f497870da56492d0adb30", "engine.wasm": "b875097bcbeb86e08198045f41e5ed35e33c5329971a72a0afaf5318566d6fad", "foreground.mjs": "94d247dd4e15e1a1baebaf950ec0707fab8a7094406b4efd56a1269f4ebfce8e", "index.html": "c0db5ab495c29e696b348f978c51594ff85ebf7b00cc49f0c94a82bda991963c", "input-gain.mjs": "38350cd301a230dfa42c631daf0d9fdccfa82d2250812644ad3796ac344c4861", "install-worker.mjs": "7672e0edfd0c69e8eca745d3fe62145e250ba1dfa003401e78134bcac69987b2", "install.mjs": "969fa8fa4ffe5ca2a983fcc630807c2699173d502c77788fdd94888cfbf2190c", "palm-dawn.webp": "43991590aa53f20773509790cb24d8d1d754adf84d2aa45b36ea99da4b2fa3e5", "pcm-queue.mjs": "b7e47a5ba25e46f327b635150c5fbb5bf023404d8249ad99a928e1fece74bda3", "police-worker.mjs": "e52978ca32107d204513f40061dfa47bdcd60c08dc285c9a82370faed589fb2f", "police.json": "371e0025ba673c798058e9f9fe4f14533ff59deef0186494565c1e31f4ade8c3", "range.mjs": "0dd3c2a692ff3b16141baa5080406831296e38c38d2882f65c8de918cb17bb20", "screen.css": "1260fbcfe60b430a5e1fab15d7072ef2067fa3aa7d8b46e60aca6a000e16cb73", "storage.mjs": "854e66d7117595cf7c293365a94d8c4436a7d9c45454fa374a69cb6cc4b3649e", "tabs.css": "aba19dc8d3c61bad16267dd809ea17d309d57cc5007d5cdd9d0f1372d8113dfb", "timeline.mjs": "d1487b7f5393c1cbcf50135c7f28fe2bd2c050348ff81f06fd2398618fe71381", "waveform.mjs": "33d618070b34fbe04e98d30c8e2b65863fda9b0b0102ddf815b71f67a69dae9b", "zip.mjs": "57cc62767233f504ad9b4f874bb994f905d014140137c408aaa68c7c1e39923c"};
const urls = Object.keys(hashes).map(name => new URL(name, self.registration.scope).href);
self.addEventListener("install", event => event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    for (const [name, expected] of Object.entries(hashes)) {
        const url = new URL(name, self.registration.scope);
        const response = await fetch(url, {cache:"reload"});
        if (!response.ok) throw Error("Incomplete release");
        const bytes = await response.clone().arrayBuffer();
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const actual = Array.from(hash, b => b.toString(16).padStart(2,"0")).join("");
        if (actual !== expected) throw Error("Release file mismatch: " + name);
        await cache.put(url, response);
    }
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
    if (urls.includes(entry)) event.respondWith(caches.open(cacheName)
        .then(async cache => await cache.match(entry) || fetch(event.request)));
});
