importScripts("engine.js");
const workerBuild = "4d91243bc1";
let engine, session, pcmPointer, capacity = 0;
const engineHash = "b875097bcbeb86e08198045f41e5ed35e33c5329971a72a0afaf5318566d6fad";

async function verifiedEngine(response) {
    if (!response.ok) throw Error("识别引擎下载失败（HTTP " + response.status + "）");
    phase("读取引擎");
    const bytes = await response.arrayBuffer();
    phase("校验引擎");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
    if (hash !== engineHash) throw Error("识别引擎文件校验失败（收到 " + bytes.byteLength + " 字节）");
    return bytes;
}

async function loadEngine() {
    try {
        phase("请求引擎");
        return await verifiedEngine(await fetch("engine.wasm"));
    } catch {
        // An uncontrolled page can still have a verified offline copy.
        try {
            const cached = await caches.match("engine.wasm");
            if (cached) return await verifiedEngine(cached);
        } catch { /* Cache access can be denied or the cached version may differ. */ }
        phase("重新请求引擎");
        const response = await fetch("engine.wasm?retry=" + Date.now(), {cache:"no-store"});
        try {
            return await verifiedEngine(response);
        } catch (error) {
            if (stage !== "读取引擎" || !["TypeError", "NetworkError"].includes(error.name))
                throw error;
            await new Promise(resolve => setTimeout(resolve, 1000));
            phase("重试引擎传输");
            return verifiedEngine(await fetch("engine.wasm?retry=" + Date.now(), {cache:"no-store"}));
        }
    }
}

let stage, failedFile, failedPosition, reportProgress;
let recoveryMode = "normal";
function phase(value) {
    stage = value;
    if (reportProgress) postMessage({type:"phase", build:workerBuild, stage});
}
async function recoverReads(fs, files, recovery) {
    const read = fs.stream_ops.read;
    const paths = new WeakMap(Object.entries(files).map(([path, file]) => [file, path]));
    // Keep recovered bytes in the worker. Re-wrapping them in a Blob still uses FileReaderSync.
    const file = recovery && files[recovery.file];
    let bytes, start = 0;
    if (file) {
        const block = 4 * 1024 * 1024;
        // A whole-file read can fail on memory-constrained devices even after reopening.
        async function load(offset, end) {
            try {
                let data;
                try { data = await file.slice(offset, end).arrayBuffer(); }
                catch (error) {
                    if (error.name !== "NotReadableError" || end - offset > block) throw error;
                    // Retry a bounded slice through the asynchronous FileReader API.
                    data = await new Promise((resolve, reject) => {
                        const reader = new FileReader();
                        reader.onload = () => resolve(reader.result);
                        reader.onerror = reader.onabort = () => reject(reader.error);
                        reader.readAsArrayBuffer(file.slice(offset, end));
                    });
                }
                if (data.byteLength !== end - offset) return;
                start = offset;
                bytes = new Uint8Array(data);
            } catch { /* Try a smaller region or the fresh synchronous reader. */ }
        }
        if (file.size <= 80 * 1024 * 1024) await load(0, file.size);
        if (!bytes && file.size > block) {
            const offset = Math.min(recovery.position || 0, file.size - block);
            await load(offset, offset + block);
        }
    }
    if (recovery) recoveryMode = !bytes ? "reopen" : bytes.length === file.size ? "full" : "block";
    fs.stream_ops.read = function (stream, buffer, offset, length, position) {
        if (bytes && stream.node.contents === file && position >= start) {
            const count = Math.min(length, file.size - position);
            if (count > 0 && position + count <= start + bytes.length) {
                buffer.set(bytes.subarray(position - start, position - start + count), offset);
                return count;
            }
        }
        try {
            return read.call(this, stream, buffer, offset, length, position);
        } catch (error) {
            if (!["NotReadableError", "NotFoundError"].includes(error.name)) throw error;
            // A transient reader failure need not discard the current programme.
            fs.reader = new FileReaderSync();
            try {
                return read.call(this, stream, buffer, offset, length, position);
            } catch (retryError) {
                failedFile = paths.get(stream.node.contents);
                failedPosition = position;
                throw retryError;
            }
        }
    };
}
async function start({files, rate, channels, libraries, recovery}) {
    const wasmBinary = await loadEngine();
    phase("创建引擎");
    engine = await createGameSub({wasmBinary});
    phase("挂载资源");
    await recoverReads(engine.WORKERFS, files, recovery);
    for (const name of libraries) {
        engine.FS.mkdir("/" + name);
        const blobs = Object.entries(files).filter(([path]) => path.startsWith(name + "/"))
            .map(([path, data]) => ({name: path.split("/")[1], data}));
        engine.FS.mount(engine.WORKERFS, {blobs}, "/" + name);
    }
    phase("初始化识别库");
    session = new engine.Session(libraries, rate, channels);
}
self.onmessage = async ({data}) => {
    failedFile = undefined;
    failedPosition = undefined;
    try {
        if (data.type === "start") {
            if (data.build && data.build !== workerBuild)
                return postMessage({type:"mismatch", build:workerBuild});
            reportProgress = data.progress;
            await start(data);
            postMessage({type:"ready", build:workerBuild});
        } else if (data.type === "configure") {
            stage = "配置识别";
            const {silence,gain,sensitivity,mic} = data.settings;
            session.configure(silence,gain,sensitivity,mic);
        } else if (data.type === "pcm") {
            stage = "处理采样";
            const pcm = data.pcm;
            if (pcm.byteLength > capacity) {
                engine._free(pcmPointer || 0);
                capacity = pcm.byteLength;
                pcmPointer = engine._malloc(capacity);
                if (!pcmPointer) throw Error("识别内存不足");
            }
            if (data.reset) session.reset();
            engine.HEAPF32.set(pcm, pcmPointer / 4);
            stage = "推入采样";
            session.push(pcmPointer, pcm.length / data.channels);
            stage = "匹配识别库";
            const result = data.match ? session.step(data.time) : null;
            stage = "读取节目字幕";
            if (result?.track && data.displayedProgramme !== result.library + "/" + result.track)
                result.cues = session.programmeCues();
            stage = "读取诊断";
            if (result && data.debug) result.log = session.diagnostics();
            postMessage({type: "processed", result, boost:data.boost, time:data.time});
        }
    } catch (error) {
        postMessage({type:"error", build:workerBuild, stage, failedFile, failedPosition, recoveryMode, name:error?.name || "Error",
            message:error?.message || String(error)});
    }
};
