importScripts("engine.js");
let engine, session, pcmPointer, capacity = 0;
const engineHash = "b875097bcbeb86e08198045f41e5ed35e33c5329971a72a0afaf5318566d6fad";

async function fetchEngine(url, options) {
    const response = await fetch(url, options);
    if (!response.ok) throw Error("识别引擎下载失败（HTTP " + response.status + "）");
    const bytes = await response.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
    if (hash !== engineHash) throw Error("识别引擎文件校验失败（收到 " + bytes.byteLength + " 字节）");
    return bytes;
}

async function loadEngine() {
    try {
        return await fetchEngine("engine.wasm");
    } catch {
        return fetchEngine("engine.wasm?retry=" + Date.now(), {cache: "no-store"});
    }
}

async function start({files, rate, channels, libraries}) {
    engine = await createGameSub({wasmBinary: await loadEngine()});
    for (const name of libraries) {
        engine.FS.mkdir("/" + name);
        const blobs = Object.entries(files).filter(([path]) => path.startsWith(name + "/"))
            .map(([path, data]) => ({name: path.split("/")[1], data}));
        engine.FS.mount(engine.WORKERFS, {blobs}, "/" + name);
    }
    session = new engine.Session(libraries, rate, channels);
}
self.onmessage = async ({data}) => {
    try {
        if (data.type === "start") {
            await start(data);
            postMessage({type: "ready"});
        } else if (data.type === "configure") {
            const {silence,gain,sensitivity,mic} = data.settings;
            session.configure(silence,gain,sensitivity,mic);
        } else if (data.type === "pcm") {
            const pcm = data.pcm;
            if (pcm.byteLength > capacity) {
                engine._free(pcmPointer || 0);
                capacity = pcm.byteLength;
                pcmPointer = engine._malloc(capacity);
                if (!pcmPointer) throw Error("识别内存不足");
            }
            if (data.reset) session.reset();
            engine.HEAPF32.set(pcm, pcmPointer / 4);
            session.push(pcmPointer, pcm.length / data.channels);
            const result = data.match ? session.step(data.time) : null;
            if (result?.track && data.displayedProgramme !== result.library + "/" + result.track)
                result.cues = session.programmeCues();
            if (result && data.debug) result.log = session.diagnostics();
            postMessage({type: "processed", result, boost:data.boost, time:data.time});
        }
    } catch (error) { postMessage({type: "error", message: String(error)}); }
};
