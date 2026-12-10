import { openEngine } from "./engine-client.mjs";
export async function capture(files, libraries, signal, onResult, onError, period, onBacklog, settings, onSamples, diagnosis) {
    const ctx = new AudioContext();
    let stream, worker, node;
    function close() {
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
        stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: {ideal:settings.mic === 3 ? 1 : 2},
            echoCancellation: false, noiseSuppression: false, autoGainControl: false}});
        if (signal.aborted) { close(); return; }
        if (ctx.state !== "running") {
            await Promise.race([resume, new Promise((_, reject) =>
                setTimeout(() => reject(Error("点按恢复麦克风")), 1000))]);
        }
        await ctx.audioWorklet.addModule("./capture-worklet.js");
        const channels = Math.max(1, Math.min(2, stream.getAudioTracks()[0].getSettings().channelCount || 1));
        worker = await openEngine(files, ctx.sampleRate, channels, libraries, signal);
        worker.postMessage({type:"configure", settings});
        if (signal.aborted) { close(); return; }
        const source = ctx.createMediaStreamSource(stream);
        node = new AudioWorkletNode(ctx, "capture-pcm", {channelCount:channels, channelCountMode:"explicit", processorOptions:{channels}});
        source.connect(node).connect(ctx.destination);
        let busy = false, pending = [], reset = false, previous = -Infinity;
        function send() {
            if (busy || !pending.length) return;
            busy = true;
            const {pcm, time} = pending.shift();
            const match = time - previous >= period;
            if (match) previous = time;
            worker.postMessage({type:"pcm", pcm, channels, time, match, reset, debug:settings.debug || diagnosis.recording}, [pcm.buffer]);
            reset = false;
        }
        node.port.onmessage = ({data}) => {
            if (signal.aborted) return;
            onSamples(data.pcm, channels);
            onBacklog(pending.length >= 2);
            if (pending.length >= 10) { diagnosis.event("queue-reset", {droppedBlocks:pending.length}); pending = []; reset = true; onResult(null); }
            pending.push(data);
            send();
        };
        worker.onmessage = ({data}) => {
            if (data.type === "error") return onError(Error(data.message));
            busy = false;
            if (data.result && diagnosis.recording) {
                const {library, track, state, stage, position, matchMs, log} = data.result;
                diagnosis.event("match", {audioTime:data.time, sampleRate:ctx.sampleRate, channels, period,
                    queuedBlocks:pending.length, library, track, state, stage, position, matchMs,
                    log:log?.slice(0, 4096), logTruncated:(log?.length || 0) > 4096});
            }
            if (data.result) onResult({...data.result, sampleRate:ctx.sampleRate, channels,
                stamp:performance.now() - Math.max(0, ctx.currentTime - data.time) * 1000});
            send();
        };
        worker.onerror = onError;
        stream.getAudioTracks()[0].onended = () => onError(Error("麦克风已断开"));
    } catch (error) { close(); throw error; }
}
