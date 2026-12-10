
const cacheName = "gamesub-shell-" + "2a1183c5ed26260927fdcd2f381dc982e0488001765a5b74c71a775875265157";
const hashes = {"app.mjs": "826c98be4b04732007abf028592a133fd7e121c3622218ad7cdd8234bb548df4", "capture-worklet.js": "6a1d4afe4288964c521cdb8b7b3265a5366a722d236cc5a14ae2d5d0c46dea26", "capture.mjs": "e9a2c014a60a76537e54532bd5d0543e4a5addab03e4430ff582b060e1cdb3f3", "diagnosis.mjs": "8a5d70bde5f43dc2bc7b68254bc5f4c254ef9193129ab53007627de39d697eae", "engine-client.mjs": "ba46e4d4dadca4c0f6a72872ad7ae9e9fb504d1cb64fbf1c1e3392d26b71529b", "engine-worker.js": "f942ce83e449b22749b7ae8bd2c0d78b66e43fe3f38e89861e3e64cc9713e115", "engine.js": "c81ea762eb573d1ae90996785ae10345340bad153e3f497870da56492d0adb30", "engine.wasm": "4b3eb540140b2e725da0a8fe0214b1f3a56a8d859a3bbe118af1bbe22aa5edf4", "foreground.mjs": "94d247dd4e15e1a1baebaf950ec0707fab8a7094406b4efd56a1269f4ebfce8e", "index.html": "d2911067bc68f2509411876ad47aec8e7adbb6c31dfb9e389087c3360cc3c69e", "install-worker.mjs": "85422ef15a75ca593c5b59906978c72921082306ff60299cb745bb856539c840", "install.mjs": "969fa8fa4ffe5ca2a983fcc630807c2699173d502c77788fdd94888cfbf2190c", "pcm-queue.mjs": "b7e47a5ba25e46f327b635150c5fbb5bf023404d8249ad99a928e1fece74bda3", "police-worker.mjs": "38d4e2295b686f834cf8d6f756abb80766be1f68874ba1e6e230f4fd341a275a", "police.json": "f8251065e589e7aafd2ee4fbd9a119b54255b93450d11fae9c181b1deacc3371", "range.mjs": "0dd3c2a692ff3b16141baa5080406831296e38c38d2882f65c8de918cb17bb20", "screen.css": "b3b0c040aee33d1eaae846f5f0541c320afe0de546e89a95fa55006c829aa4ca", "storage.mjs": "854e66d7117595cf7c293365a94d8c4436a7d9c45454fa374a69cb6cc4b3649e", "timeline.mjs": "33823f548b232eeee93c0ef0bbbec42a1154da9ea82eb528ec9d7d9d425fe235", "waveform.mjs": "33d618070b34fbe04e98d30c8e2b65863fda9b0b0102ddf815b71f67a69dae9b", "zip.mjs": "57cc62767233f504ad9b4f874bb994f905d014140137c408aaa68c7c1e39923c"};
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
