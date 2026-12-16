import { InputGain } from "./input-gain.mjs";
import { PcmQueue } from "./pcm-queue.mjs";
import { engineError, openEngine } from "./engine-client.mjs";
export async function capture(readFiles, libraries, signal, onResult, onError, period, onBacklog, settings, onSamples, diagnosis, onStage = () => {}) {
    let stage = "context";
    function enter(next) {
        stage = next;
        onStage(stage);
    }
    const ctx = new AudioContext();
    let stream, worker, node, watchdog;
    function close() {
        clearInterval(watchdog);
        node?.disconnect();
        stream?.getTracks().forEach(t => t.stop());
        worker?.terminate();
        if (ctx.state !== "closed") ctx.close().catch(() => {});
    }
    signal.addEventListener("abort", close, {once:true});
    try {
        // Ask to resume within the caller's user gesture when Safari requires one.
        const resume = ctx.resume();
        resume.catch(() => {});
        enter("permission");
        stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: {ideal:settings.mic === 3 ? 1 : 2},
            echoCancellation: false, noiseSuppression: false, autoGainControl: false}});
        if (signal.aborted) { close(); return; }
        enter("audio");
        if (ctx.state !== "running") {
            let timer;
            try {
                await Promise.race([resume, new Promise(resolve => { timer = setTimeout(resolve, 3000); })]);
            } finally { clearTimeout(timer); }
            if (signal.aborted) return;
            if (ctx.state !== "running")
                throw new DOMException("浏览器暂停了麦克风", "AbortError");
        }
        enter("worklet");
        await ctx.audioWorklet.addModule("./capture-worklet.js");
        const channels = Math.max(1, Math.min(2, stream.getAudioTracks()[0].getSettings().channelCount || 1));
        if (signal.aborted) return;
        enter("engine");
        const resources = await readFiles();
        if (signal.aborted) return;
        worker = await openEngine(resources, ctx.sampleRate, channels, libraries, signal);
        worker.postMessage({type:"configure", settings});
        if (signal.aborted) { close(); return; }
        enter("samples");
        const source = ctx.createMediaStreamSource(stream);
        node = new AudioWorkletNode(ctx, "capture-pcm", {channelCount:channels, channelCountMode:"explicit", processorOptions:{channels}});
        const interrupted = message => onError(new DOMException(message, "AbortError"));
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
        watchdog = setInterval(() => {
            if (!document.hidden && performance.now() - lastSample >= 10000) {
                interrupted("麦克风采样中断");
            }
        }, 2000);
        node.port.onmessage = ({data}) => {
            if (signal.aborted) return;
            lastSample = performance.now();
            onSamples(data.pcm, channels, ctx.sampleRate, data.time);
            onBacklog(pending.length >= 2);
            const droppedBlocks = pending.push(data);
            if (droppedBlocks) {
                diagnosis.event("queue-reset", {droppedBlocks});
                onResult(null);
            }
            send();
        };
        worker.onmessage = ({data}) => {
            if (data.type === "error") return onError(engineError(data));
            busy = false;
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
        worker.onerror = onError;
        stream.getAudioTracks()[0].onended = () => interrupted("麦克风已断开");
    } catch (error) {
        close();
        if (error instanceof TypeError && !error.engineStage)
            throw new TypeError("识别启动失败（" + stage + "）：" + error.message);
        throw error;
    }
}
