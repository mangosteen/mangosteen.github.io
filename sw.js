
const cacheName = "gamesub-shell-" + "a98eaf05c459193ace7ca1429c0d0e69724ece58efa3aacb3b7429c411f1ad50";
const hashes = {"analytics.js": "9f6b5808589dd5ec331c2c3204827e52e2ce140d7cd6aca5a7aa0d4c164acde3", "app.mjs": "313aee53eab972bc50b2c74333800fb39a259c45491cd1e321ad0567aa14aa0d", "base-archive.mjs": "e4b912760f0ded43a9a1d3ae630c38b84d5b57504af06b7e16041cb3ffc40a2e", "base/v2.2.5.2/manifest.json": "5c0d8311222f3b566b1c933599cdeb97421bd8f39bd61752966be09454ce6cdd", "capture-worklet.js": "6a1d4afe4288964c521cdb8b7b3265a5366a722d236cc5a14ae2d5d0c46dea26", "capture.mjs": "5d09efbfa4eaa662ffe8e7b7cf1bb1db003d8dba3dbe361224ccf72083880946", "diagnosis.mjs": "8a5d70bde5f43dc2bc7b68254bc5f4c254ef9193129ab53007627de39d697eae", "engine-client.mjs": "ba46e4d4dadca4c0f6a72872ad7ae9e9fb504d1cb64fbf1c1e3392d26b71529b", "engine-worker.js": "69924031784e084ac06a0dec29373c82669d2c1c75561059dd4510dac69c9af6", "engine.js": "c81ea762eb573d1ae90996785ae10345340bad153e3f497870da56492d0adb30", "engine.wasm": "b875097bcbeb86e08198045f41e5ed35e33c5329971a72a0afaf5318566d6fad", "foreground.mjs": "94d247dd4e15e1a1baebaf950ec0707fab8a7094406b4efd56a1269f4ebfce8e", "index.html": "f6095b97efaaad7b2ebab7c05b18bfc9a5583d01265d850034145ddbb5126f28", "input-gain.mjs": "38350cd301a230dfa42c631daf0d9fdccfa82d2250812644ad3796ac344c4861", "install-worker.mjs": "30f3dc81c70c790dc1a688911f4c2275c958dd10d6e2d3745ac4c33bb659e649", "install.mjs": "969fa8fa4ffe5ca2a983fcc630807c2699173d502c77788fdd94888cfbf2190c", "packs/base/manifest.json": "d0da389be8914f93e15ff76e8f1d758f390dd4f6ff970e59e0d4c28ad9de6cb4", "palm-dawn.webp": "43991590aa53f20773509790cb24d8d1d754adf84d2aa45b36ea99da4b2fa3e5", "pcm-queue.mjs": "b7e47a5ba25e46f327b635150c5fbb5bf023404d8249ad99a928e1fece74bda3", "police-worker.mjs": "d0cec9efa93afbe27e3abdd099e3b1fd097f514ce68068e6896869cb04692308", "police.json": "ffb537fbc64a8d5d922571c558621c8922d6136011f3f46420efd13b437cd1a6", "radio-update.mjs": "00c6f22c174637f292763a987e8a34d3550d0e3961af62381db30ea0b069d510", "range.mjs": "2b2e25d1308e0e3f88d0f574eb49eed5718fa7b2867c24c170be880716b974b0", "screen.css": "2563a843747597e900cfb4625ef94f5cae506933ce3da83c94f40277b3f28e59", "storage.mjs": "e8650e2dc45ce9190277048ee4b9801205f159b3daab724e57b8234e1fe57ffb", "tabs.css": "aba19dc8d3c61bad16267dd809ea17d309d57cc5007d5cdd9d0f1372d8113dfb", "timeline.mjs": "b7f0a1b4dec7908c1c9503b9b3cfe61a3db860df52baa25f796716235b053398", "waveform.mjs": "33d618070b34fbe04e98d30c8e2b65863fda9b0b0102ddf815b71f67a69dae9b", "zip.mjs": "57cc62767233f504ad9b4f874bb994f905d014140137c408aaa68c7c1e39923c"};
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
