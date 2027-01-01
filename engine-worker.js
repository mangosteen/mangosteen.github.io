importScripts("engine.js");
const workerBuild = "7a4ab97856";
let engine, session, pcmPointer, capacity = 0;
const engineHash = "b875097bcbeb86e08198045f41e5ed35e33c5329971a72a0afaf5318566d6fad";

let transfer = "", loadedVia = "";
async function loadEngine() {
    let previous = "";
    // Bound a stalled body too, so a verified offline copy still gets a chance.
    for (const source of ["primary", "cache", "reload", "retry"]) {
        const reload = source === "reload" || source === "retry";
        if (source === "retry") await new Promise(resolve => setTimeout(resolve, 1000));
        const controller = new AbortController();
        let timer;
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => {
                reject(new DOMException("引擎传输超时", "TimeoutError"));
                controller.abort();
            }, source === "cache" ? 4000 : 45000);
        });
        try {
            transfer = " via=" + source + previous;
            phase(source === "cache" ? "检查引擎缓存" : reload ? "重新请求引擎" : "请求引擎");
            const request = source === "cache" ? caches.match("engine.wasm") :
                fetch(reload ? "engine.wasm?retry=" + Date.now() : "engine.wasm",
                    {signal:controller.signal, cache:reload ? "no-store" : "default"});
            const response = await Promise.race([request, timeout]);
            if (!response) continue;
            if (!response.ok) throw Error("识别引擎下载失败（HTTP " + response.status + "）");
            phase("读取引擎");
            const bytes = await Promise.race([response.arrayBuffer(), timeout]);
            clearTimeout(timer);
            phase("校验引擎");
            const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
            const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
            if (hash !== engineHash) throw Error("识别引擎文件校验失败（收到 " + bytes.byteLength + " 字节）");
            return bytes;
        } catch (error) {
            if (source === "retry" || (source === "reload" &&
                (stage !== "读取引擎" || !["TypeError", "NetworkError"].includes(error.name))))
                throw error;
            const reason = ["TimeoutError", "NetworkError", "TypeError", "AbortError"].includes(error.name)
                ? error.name : "other";
            previous += " " + source + "=" + stage + ":" + reason;
        } finally { clearTimeout(timer); }
    }
}

let stage, failedFile, failedPosition, reportProgress;
let recoveryMode = "normal", readInfo = "";
function phase(value) {
    stage = value;
    if (reportProgress) postMessage({type:"phase", build:workerBuild, stage, transfer});
}
async function recoverReads(fs, files, recovery) {
    const read = fs.stream_ops.read;
    const paths = new WeakMap(Object.entries(files).map(([path, file]) => [file, path]));
    // Keep recovered bytes in the worker. Re-wrapping them in a Blob still uses FileReaderSync.
    const file = recovery && files[recovery.file];
    let bytes, tail, start = 0;
    const recent = [];
    const block = 4 * 1024 * 1024;
    let method = "none";
    if (file) {
        // A whole-file read can fail on memory-constrained devices even after reopening.
        async function load(offset, end) {
            try {
                let data;
                try {
                    data = await file.slice(offset, end).arrayBuffer();
                    method = "buffer";
                } catch (error) {
                    if (!["NotReadableError", "NotFoundError"].includes(error.name) || end - offset > block) throw error;
                    // Retry a bounded slice through the asynchronous FileReader API.
                    data = await new Promise((resolve, reject) => {
                        method = "reader";
                        const reader = new FileReader();
                        reader.onload = () => resolve(reader.result);
                        reader.onerror = reader.onabort = () => reject(reader.error);
                        reader.readAsArrayBuffer(file.slice(offset, end));
                    });
                }
                if (data.byteLength !== end - offset) { method = "short"; return; }
                return new Uint8Array(data);
            } catch { method = "failed"; }
        }
        if (file.size <= 80 * 1024 * 1024) bytes = await load(0, file.size);
        if (!bytes && file.size > block) {
            // Cover reads on either side of the failed position, including a block boundary.
            const position = recovery.position || 0;
            // Keep the entire reported block even when the fault was near its end.
            const blockStart = Math.floor(position / block) * block;
            start = Math.min(Math.max(0, position - block / 2), blockStart, file.size - block);
            bytes = await load(start, start + block);
            if (!bytes) {
                // A smaller window can still cover the fault when a large slice fails.
                const size = block / 8;
                start = Math.min(Math.max(0, position - size / 2), file.size - size);
                bytes = await load(start, start + size);
                method = "small-" + method;
            } else if (start + block < file.size) {
                const firstMethod = method;
                tail = await load(start + block, Math.min(file.size, start + 2 * block));
                method = firstMethod + "+" + method;
            }
            // Re-read older trouble spots from this snapshot, never reuse stale bytes.
            for (const at of (recovery.recent || []).slice(0, 2)) {
                if (at < 0 || at >= file.size) continue;
                if (bytes && at >= start && at < start + bytes.length + (tail?.length || 0)) continue;
                const offset = Math.min(Math.max(0, at - block / 2), file.size - block);
                const primaryMethod = method;
                const data = await load(offset, offset + block);
                method = primaryMethod;
                if (data) recent.push({offset, data});
            }
        }
    }
    const covered = (bytes?.length || 0) + (tail?.length || 0);
    if (recovery) recoveryMode = !bytes ? "reopen" : covered === file.size ? "full" : "block";
    if (recovery) readInfo = " target=" + Math.floor((recovery.position || 0) / block)
        + " load=" + method + " span=" + Math.ceil(covered / block);
    if (recent.length) readInfo += " prev=" + recent.length;
    fs.stream_ops.read = function (stream, buffer, offset, length, position) {
        if (bytes && stream.node.contents === file && position >= start) {
            const count = Math.min(length, file.size - position);
            const at = position - start;
            if (count > 0 && at + count <= covered) {
                const first = Math.max(0, Math.min(count, bytes.length - at));
                if (first) buffer.set(bytes.subarray(at, at + first), offset);
                if (first < count) {
                    const next = at + first - bytes.length;
                    buffer.set(tail.subarray(next, next + count - first), offset + first);
                }
                return count;
            }
        }
        if (stream.node.contents === file) {
            for (const window of recent) {
                const at = position - window.offset;
                if (at >= 0 && at + length <= window.data.length) {
                    buffer.set(window.data.subarray(at, at + length), offset);
                    return length;
                }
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
                if (recovery) readInfo += " same=" + (stream.node.contents === file);
                throw retryError;
            }
        }
    };
}
async function start({files, rate, channels, libraries, recovery}) {
    const wasmBinary = await loadEngine();
    loadedVia = transfer;
    transfer = "";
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
            postMessage({type:"ready", build:workerBuild, recoveryMode, readInfo, loadedVia});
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
        postMessage({type:"error", build:workerBuild, stage, failedFile, failedPosition, recoveryMode, readInfo, transfer, name:error?.name || "Error",
            message:error?.message || String(error)});
    }
};
