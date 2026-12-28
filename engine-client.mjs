export function engineError(data) {
    const stage = data.stage || "启动识别引擎";
    let message = data.message || "工作线程启动失败";
    let name = data.name || "Error";
    let readDetail = "";
    if (data.failedFile) {
        name = "NotReadableError";
        const cause = ["NotReadableError", "NotFoundError"].includes(data.name) ? data.name : "other";
        const block = Math.floor((data.failedPosition || 0) / 4194304);
        message = "本地识别文件读取中断";
        readDetail = " cause=" + cause + " block=" + block
            + " recovery=" + (data.recoveryMode || "unknown")
            + " file=" + (data.failedFile.endsWith("/fp_index.bin") ? "index" :
                data.failedFile.endsWith("/subtitles.sqlite") ? "subtitle" : "other")
            + (data.readInfo || "");
    } else if (name === "Error" && /^-?\d+$/.test(message)) {
        // Native exception pointers are not stable error codes.
        name = "NativeEngineError";
        message = "识别引擎内部异常，请重试或检查资源包";
    }
    const error = Error(stage + "失败：" + message);
    error.name = name;
    error.engineStage = stage;
    error.readDetail = readDetail + (data.transfer || "");
    error.failedFile = data.failedFile;
    error.failedPosition = data.failedPosition;
    return error;
}

export function openEngine(files, rate, channels, libraries, signal, build, recovery, onPhase) {
    return new Promise((resolve, reject) => {
        let worker, stage = "创建线程", transfer = "", mismatch = "";
        const started = performance.now();
        let entered = started;
        // Bound each stall separately, without counting microphone permission time.
        let timer;
        function phase(value) {
            clearTimeout(timer);
            stage = value;
            entered = performance.now();
            onPhase?.(stage);
            timer = setTimeout(() => fail({name:"TimeoutError", message:"引擎启动超时"}), 60000);
        }
        function abort() { fail({message:"会话已关闭"}); }
        function cleanup() {
            if (worker) worker.onmessage = worker.onmessageerror = worker.onerror = null;
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
        }
        function fail(e) {
            cleanup();
            worker?.terminate();
            worker = null;
            const error = engineError({...e, stage:e.stage || stage, name:e.name, message:e.message,
                transfer:e.transfer || transfer});
            if (mismatch) error.readDetail += mismatch;
            const now = performance.now();
            error.timing = " stageMs=" + Math.round(now - entered) + " totalMs=" + Math.round(now - started);
            reject(error);
        }
        if (signal?.aborted) return abort();
        signal?.addEventListener("abort", abort, {once:true});
        function start(retry) {
            try {
                phase(retry ? "重新加载线程" : "创建线程");
                const current = new Worker("./engine-worker.js" + (retry ? "?v=" + build : ""));
                worker = current;
                current.onerror = e => {
                    if (current === worker) fail({message:e.message || "引擎脚本加载失败"});
                };
                current.onmessageerror = () => {
                    if (current === worker) fail({message:"引擎消息解码失败"});
                };
                current.onmessage = ({data}) => {
                    if (worker !== current) return;
                    if (build && data.build !== build) {
                        const version = value => /^[a-f0-9]{10}$/.test(value) ? value : "unknown";
                        mismatch = " expected=" + version(build) + " actual=" + version(data.build)
                            + " reload=" + retry;
                        if (!retry && !signal?.aborted) {
                            current.terminate();
                            return start(true);
                        }
                        return fail({stage:"核对识别引擎版本", name:"EngineVersionError",
                            message:"请联网并关闭所有字幕页面后重新打开"});
                    }
                    if (data.type === "phase") {
                        transfer = data.transfer || "";
                        return phase(data.stage);
                    }
                    if (data.type !== "ready") return fail(data);
                    cleanup();
                    worker = null;
                    transfer = data.loadedVia || "";
                    current.recoveryDetail = (recovery ? " recovery=" + data.recoveryMode + (data.readInfo || "") : "")
                        + (mismatch ? " versionReload=true" : "") + (transfer.includes("via=primary") ? "" : transfer);
                    resolve(current);
                };
                current.postMessage({type:"start", progress:true, files, rate, channels, libraries, build, recovery});
            } catch (error) { fail(error); }
        }
        start(false);
    });
}

// Some browsers expose Worker only on the page. Keep the install lock until verification finishes.
export async function verifyPack(files, libraries, signal, build, recovery) {
    if (typeof Worker === "function") {
        const worker = await openEngine(files, 11025, 1, libraries, signal, build, recovery);
        worker.terminate();
        return;
    }
    if (signal?.aborted) throw signal.reason || new DOMException("已取消", "AbortError");
    await new Promise((resolve, reject) => {
        const {port1, port2} = new MessageChannel();
        const timer = setTimeout(() => finish(Error("页面校验超时")), 180000);
        function abort() { finish(signal.reason || new DOMException("已取消", "AbortError")); }
        function finish(error) {
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
            if (error) port1.postMessage("cancel");
            port1.close();
            if (error) reject(error);
            else resolve();
        }
        signal?.addEventListener("abort", abort, {once:true});
        port1.onmessage = ({data}) => finish(data?.ok === true ? null :
            Object.assign(Error(data?.message || "页面校验失败"), data));
        port1.onmessageerror = () => finish(Error("校验结果解码失败"));
        try { postMessage({verify:{files, libraries, build, recovery, port:port2}}, [port2]); }
        catch (error) { finish(error); }
    });
}

export async function verifyFromPage({files, libraries, build, recovery, port}) {
    const controller = new AbortController();
    port.onmessage = () => controller.abort();
    try {
        const worker = await openEngine(files, 11025, 1, libraries, controller.signal, build, recovery);
        worker.terminate();
        port.postMessage({ok:true});
    } catch (error) {
        const {name, message, failedFile, failedPosition, timing, readDetail} = error;
        port.postMessage({name, message, failedFile, failedPosition, timing, readDetail});
    } finally { port.close(); }
}
