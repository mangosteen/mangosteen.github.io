import { InputGain } from "./input-gain.mjs";
import { PcmQueue } from "./pcm-queue.mjs";
import { engineError, openEngine } from "./engine-client.mjs?api=4";

async function resumeAudio(ctx, signal) {
    if (ctx.state === "running" || signal.aborted) return;
    // Mic permission may have changed the browser's audio policy since the first resume.
    let timer;
    try {
        await Promise.race([
            ctx.resume().catch(() => {}),
            new Promise(resolve => { timer = setTimeout(resolve, 3000); })
        ]);
    } finally { clearTimeout(timer); }
    if (!signal.aborted && ctx.state !== "running") {
        const error = new DOMException("浏览器暂停了麦克风", "AbortError");
        error.audioPaused = true;
        error.audioDetail = " state=" + ctx.state;
        throw error;
    }
}

export async function capture(readFiles, libraries, signal, onResult, onError, period, onBacklog,
    settings, onSamples, diagnosis, onStage = () => {}, build, onInput) {
    let stage = "context";
    function enter(next) {
        stage = next;
        onStage(stage, ctx.state);
    }
    const ctx = new AudioContext();
    let stream, worker, node, watchdog, workletAt, cancelWorklet;
    function close() {
        clearInterval(watchdog);
        cancelWorklet?.();
        node?.disconnect();
        stream?.getTracks().forEach(t => { t.onended = null; t.stop(); });
        worker?.terminate();
        if (ctx.state !== "closed") ctx.close().catch(() => {});
    }
    signal.addEventListener("abort", close, {once:true});
    try {
        // Ask to resume within the caller's user gesture when Safari requires one.
        ctx.resume().catch(() => {});
        enter("permission");
        const media = navigator.mediaDevices;
        const audio = {
            channelCount: {ideal:settings.mic === 3 ? 1 : 2},
            echoCancellation: settings.echoCancellation ? {ideal:true} : false,
            noiseSuppression: false, autoGainControl: false
        };
        try {
            stream = await media.getUserMedia({audio});
        } catch (error) {
            // Only relax unsupported constraints. Never retry a denial or a closed session.
            if (signal.aborted || !media?.getUserMedia ||
                !(error instanceof TypeError || error.name === "OverconstrainedError")) throw error;
            onStage("basic-audio", ctx.state);
            stream = await media.getUserMedia({audio:true});
        }
        if (signal.aborted) { close(); return; }
        const track = stream.getAudioTracks()[0];
        function disconnected() {
            const error = new DOMException("麦克风已断开", "AbortError");
            error.inputDisconnected = true;
            error.audioDetail = " state=" + ctx.state + " stage=" + stage;
            return error;
        }
        if (!track || track.readyState === "ended") throw disconnected();
        track.onended = () => { if (!signal.aborted) onError(disconnected()); };
        const input = track.getSettings?.() || {};
        onInput?.(input.echoCancellation === undefined ? null : input.echoCancellation);
        enter("audio");
        await resumeAudio(ctx, signal);
        if (signal.aborted) return;
        enter("worklet");
        if (signal.aborted) return;
        workletAt = performance.now();
        let workletTimer;
        try {
            await Promise.race([
                ctx.audioWorklet.addModule("./capture-worklet.js"),
                new Promise((resolve, reject) => {
                    cancelWorklet = resolve;
                    workletTimer = setTimeout(() => reject(new DOMException(
                        "采样模块加载超时", "TimeoutError")), 15000);
                })
            ]);
        } finally {
            cancelWorklet = undefined;
            clearTimeout(workletTimer);
        }
        const channels = Math.max(1, Math.min(2, input.channelCount || 1));
        if (signal.aborted) return;
        enter("engine");
        const {files, recovery} = await readFiles(signal);
        if (signal.aborted) return;
        enter("worker");
        worker = await openEngine(files, ctx.sampleRate, channels, libraries, signal, build, recovery,
            phase => onStage("worker:" + phase, ctx.state));
        if (signal.aborted) { close(); return; }
        if (worker.recoveryDetail) onStage("recovered", worker.recoveryDetail);
        worker.postMessage({type:"configure", settings});
        if (track.readyState === "ended") throw disconnected();
        enter("samples");
        const source = ctx.createMediaStreamSource(stream);
        node = new AudioWorkletNode(ctx, "capture-pcm", {channelCount:channels, channelCountMode:"explicit", processorOptions:{channels}});
        let lastTick = performance.now(), tickDelay = 0;
        const interrupted = message => {
            if (signal.aborted) return;
            const error = new DOMException(message, "AbortError");
            error.audioDetail = " state=" + ctx.state + " track=" + track?.readyState
                + " muted=" + track?.muted + " gapMs=" + Math.round(performance.now() - lastSample)
                + " lagMs=" + tickDelay + " busy=" + busy + " queued=" + pending.length;
            onError(error);
        };
        node.onprocessorerror = () => interrupted("麦克风采样器中断");
        source.connect(node).connect(ctx.destination);
        let busy = false;
        const inputGain = new InputGain(ctx.sampleRate, channels, settings.gain);
        let displayedProgramme = "";
        const pending = new PcmQueue(period);
        function send() {
            if (busy || !pending.length) return;
            busy = true;
            const {pcm, time, match, reset} = pending.shift();
            const boost = inputGain.apply(pcm);
            worker.postMessage({type:"pcm", displayedProgramme, boost, pcm, channels, time, match, reset, debug:settings.debug || diagnosis.recording}, [pcm.buffer]);
        }
        let lastSample = performance.now();
        let resuming = false;
        watchdog = setInterval(async () => {
            if (signal.aborted || document.hidden || resuming) return;
            const now = performance.now();
            tickDelay = Math.max(0, Math.round(now - lastTick - 2000));
            lastTick = now;
            if (track.readyState === "ended") return onError(disconnected());
            if (ctx.state === "running") {
                if (performance.now() - lastSample >= 10000)
                    interrupted(track.muted ? "麦克风已静音，请检查耳机连接或其他应用占用" : "麦克风采样中断");
                return;
            }
            resuming = true;
            try {
                await resumeAudio(ctx, signal);
                lastSample = performance.now();
            } catch (error) {
                if (!signal.aborted) onError(error);
            } finally { resuming = false; }
        }, 2000);
        node.port.onmessage = ({data}) => {
            if (signal.aborted) return;
            lastSample = performance.now();
            if (stage === "samples") enter("first-frame");
            onSamples(data.pcm, channels, ctx.sampleRate, data.time);
            onBacklog(pending.length >= 2);
            const droppedBlocks = pending.push(data);
            if (droppedBlocks) {
                diagnosis.event("queue-reset", {droppedBlocks});
                onResult(null);
            }
            send();
        };
        let stableAt;
        worker.onmessage = ({data}) => {
            if (signal.aborted) return;
            if (data.type === "error") return onError(engineError(data));
            busy = false;
            // Successful processing does not require a programme match.
            if (stableAt === undefined) stableAt = performance.now() + 10000;
            if (stableAt && performance.now() >= stableAt) {
                stableAt = 0;
                onStage("stable", ctx.state);
            }
            if (data.result && diagnosis.recording) {
                const {library, track, state, stage, position, matchMs, log} = data.result;
                diagnosis.event("match", {audioTime:data.time, sampleRate:ctx.sampleRate, channels, period,
                    inputBoostDb:20 * Math.log10(data.boost), queuedBlocks:pending.length, library, track, state, stage, position, fresh:data.result.fresh, matchMs,
                    log:log?.slice(0, 4096), logTruncated:(log?.length || 0) > 4096});
            }
            if (data.result?.track && !pending.resetPending) displayedProgramme = data.result.library + "/" + data.result.track;
            if (data.result && !pending.resetPending) onResult({...data.result, sampleRate:ctx.sampleRate, channels,
                stamp:performance.now() - Math.max(0, ctx.currentTime - data.time) * 1000});
            send();
        };
        worker.onerror = event => {
            if (signal.aborted) return;
            const error = Error("识别线程异常");
            error.audioDetail = " stage=" + stage + " line=" + (event.lineno || 0);
            onError(error);
        };
        worker.onmessageerror = () => interrupted("引擎消息解码失败");
    } catch (error) {
        const state = ctx.state;
        close();
        if (stage === "worklet" && !signal.aborted) {
            const failure = Error(error.name === "TimeoutError" ? "麦克风采样模块加载超时"
                : error.name === "AbortError" ? "麦克风采样模块加载中断" : "无法加载麦克风采样模块");
            failure.name = ["TimeoutError", "AbortError"].includes(error.name) ? error.name : "WorkletError";
            failure.workletFailure = true;
            failure.audioDetail = " stage=worklet state=" + state
                + " ms=" + Math.round(performance.now() - workletAt);
            throw failure;
        }
        if (error.name === "AbortError" && !error.audioPaused && !error.inputDisconnected && !signal.aborted) {
            const failure = new DOMException("识别启动中止（" + stage + "）", "AbortError");
            failure.audioDetail = " state=" + state + " stage=" + stage;
            throw failure;
        }
        if (!error.engineStage && !error.audioDetail && Object.isExtensible(error))
            error.audioDetail = " stage=" + stage + " state=" + state;
        if (stage === "permission" && error.name === "NotFoundError")
            error.missingMicrophone = true;
        if (stage === "permission" && (error instanceof TypeError ||
            ["OverconstrainedError", "NotReadableError", "SecurityError"].includes(error.name))) {
            const message = error.name === "NotReadableError"
                ? "无法打开麦克风，请关闭占用录音的应用，检查系统输入设备后点按恢复"
                : "无法申请麦克风，请检查系统和网站权限，或在新版系统浏览器中打开";
            const failure = new Error(message);
            failure.name = error.name;
            failure.audioDetail = " stage=permission state=" + state;
            failure.inputFailure = true;
            throw failure;
        }
        if (error instanceof TypeError && !error.engineStage)
            throw new TypeError("识别启动失败（" + stage + "）：" + error.message);
        throw error;
    }
}
