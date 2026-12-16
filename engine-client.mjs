export function engineError(data) {
    const stage = data.stage || "启动识别引擎";
    const message = data.message || "工作线程启动失败";
    const error = Error(stage + "失败：" + message);
    error.name = data.name || "Error";
    error.engineStage = stage;
    return error;
}

export function openEngine(files, rate, channels, libraries, signal) {
    const worker = new Worker("./engine-worker.js");
    return new Promise((resolve, reject) => {
        function fail(e) { worker.terminate(); reject(engineError(e)); }
        signal?.addEventListener("abort", () => fail({message: "会话已关闭"}), {once:true});
        if (signal?.aborted) return fail({message: "会话已关闭"});
        worker.onerror = fail;
        worker.onmessage = ({data}) => {
            if (data.type === "ready") resolve(worker);
            else fail(data);
        };
        worker.postMessage({type:"start", files, rate, channels, libraries});
    });
}
