export function engineError(data) {
    const stage = data.stage || "启动识别引擎";
    let message = data.message || "工作线程启动失败";
    let name = data.name || "Error";
    if (data.failedFile) {
        name = "NotReadableError";
        message = "本地识别文件读取中断";
    } else if (name === "Error" && /^-?\d+$/.test(message)) {
        // Native exception pointers are not stable error codes.
        name = "NativeEngineError";
        message = "识别引擎内部异常，请重试或检查资源包";
    }
    const error = Error(stage + "失败：" + message);
    error.name = name;
    error.engineStage = stage;
    error.failedFile = data.failedFile;
    error.failedPosition = data.failedPosition;
    return error;
}

export function openEngine(files, rate, channels, libraries, signal, build, recovery) {
    return new Promise((resolve, reject) => {
        let worker;
        function fail(e) { worker?.terminate(); reject(engineError(e)); }
        signal?.addEventListener("abort", () => fail({message: "会话已关闭"}), {once:true});
        if (signal?.aborted) return fail({message: "会话已关闭"});
        function start(retry) {
            try {
                worker = new Worker("./engine-worker.js" + (retry ? "?v=" + build : ""));
                worker.onerror = fail;
                worker.onmessage = ({data}) => {
                    if (build && data.build !== build) {
                        worker.terminate();
                        if (!retry && !signal?.aborted) return start(true);
                        return fail({stage:"核对识别引擎版本", name:"EngineVersionError",
                            message:"请联网并关闭所有字幕页面后重新打开"});
                    }
                    if (data.type === "ready") resolve(worker);
                    else fail(data);
                };
                worker.postMessage({type:"start", files, rate, channels, libraries, build, recovery});
            } catch (error) { fail(error); }
        }
        start(false);
    });
}
