importScripts("engine.js");
let engine, session, pcmPointer, capacity = 0;
async function start({files, rate, channels, libraries}) {
    engine = await createGameSub();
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
