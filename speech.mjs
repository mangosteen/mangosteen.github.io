// Only the laboratory page creates a speech controller. Keep playback opt-in per visit.
export function setupSpeech(acoustic) {
    const el = id => document.getElementById(id);
    const toggle = el("readChinese");
    const preview = el("testVoice");
    const voice = el("voiceName");
    const rate = el("voiceRate");
    const mode = el("voiceRateMode");
    const volume = el("voiceVolume");
    const status = text => el("voiceStatus").textContent = text;
    function unavailable(error) {
        if (error) window.reportAppError?.("speech", error);
        for (const input of [toggle, preview, voice, mode, rate, volume]) {
            if (input) input.disabled = true;
        }
        status("此浏览器无法朗读，仍可查看字幕。请尝试系统浏览器。");
        return null;
    }
    let synth;
    try {
        synth = window.speechSynthesis;
        if (typeof window.SpeechSynthesisUtterance !== "function" ||
            ["getVoices", "speak", "cancel"].some(key => typeof synth?.[key] !== "function"))
            return unavailable();
    } catch (error) { return unavailable(error); }
    for (const input of [rate, volume]) {
        input.value = localStorage.getItem(input.id) ?? input.value;
        input.oninput = () => {
            el("rateValue").textContent = Number(rate.value).toFixed(1) + "×";
            el("volumeValue").textContent = volume.value + "%";
        };
        input.oninput();
        input.onchange = () => localStorage.setItem(input.id, input.value);
    }
    if (mode) {
        mode.value = localStorage.getItem(mode.id) === "fixed" ? "fixed" : "auto";
        rate.parentElement.hidden = mode.value !== "fixed";
        mode.onchange = () => {
            rate.parentElement.hidden = mode.value !== "fixed";
            localStorage.setItem(mode.id, mode.value);
        };
    }
    let voices = [];
    let enabled = false;
    function refreshVoices() {
        try { populateVoices(); }
        catch (error) { setEnabled(false); unavailable(error); }
    }
    function populateVoices() {
        voices = synth.getVoices().filter(item => /^(zh|cmn|yue)([-_]|$)/i.test(item.lang));
        voice.length = 1;
        for (const item of voices) {
            const label = item.name + (item.localService ? " · 本地" : " · 在线");
            voice.add(new Option(label, item.voiceURI));
        }
        const saved = localStorage.getItem(voice.id);
        if (voices.some(item => item.voiceURI === saved)) voice.value = saved;
    }
    try {
        populateVoices();
        if (typeof synth.addEventListener === "function")
            synth.addEventListener("voiceschanged", refreshVoices);
        else if ("onvoiceschanged" in synth && !synth.onvoiceschanged)
            synth.onvoiceschanged = refreshVoices;
        else voice.addEventListener("focus", refreshVoices);
    } catch (error) { return unavailable(error); }
    voice.onchange = () => localStorage.setItem(voice.id, voice.value);

    let speaking = null;
    let testing = false;
    let lastKey = "";
    let track = "";
    let level = null, listenAfter = 0;
    function sample(pcm) {
        // Don't measure our own output or the room echo immediately after it.
        if (speaking || performance.now() < listenAfter || !pcm.length) return;
        let power = 0;
        for (const value of pcm) power += value * value;
        const rms = Math.sqrt(power / pcm.length);
        level = level === null ? rms : 0.9 * level + 0.1 * rms;
    }
    function reset() {
        stop();
        level = null;
        lastKey = track = "";
    }
    function idle() {
        listenAfter = performance.now() + 350;
        testing = false;
        preview.textContent = "试听";
        status(enabled ? "朗读已开启，等待下一句中文字幕。" :
            "朗读已关闭。可先试听，在线音色可能将文字发送至语音服务。");
    }
    function stop() {
        if (!speaking) return;
        speaking = null;
        try { synth.cancel(); }
        catch (error) { window.reportAppError?.("speech", error); }
        idle();
    }
    function setEnabled(value) {
        enabled = value;
        toggle.textContent = value ? "关闭朗读" : "开启朗读";
        toggle.setAttribute("aria-pressed", String(value));
        idle();
    }
    // Approximate punctuation pauses in character units. Learn only from completed speech.
    const speeds = new Map();
    function speak(text, message, test = false, scale = 1, remaining) {
        // Replace stale speech instead of queuing it behind fast dialogue.
        stop();
        try { play(text, message, test, scale, remaining); }
        catch (error) {
            speaking = null;
            setEnabled(false);
            unavailable(error);
        }
    }
    function play(text, message, test, scale, remaining) {
        const utterance = new SpeechSynthesisUtterance(text);
        const selected = voices.find(item => item.voiceURI === voice.value);
        if (selected) utterance.voice = selected;
        utterance.lang = selected?.lang || "zh-CN";
        const key = voice.value;
        const units = text.replace(/\s/g, "").replace(/[，、,；;：:]+/g, "，")
            .replace(/[。！？.!?…]+/g, "。。").length;
        const speed = speeds.get(key) ?? 4.5;
        const auto = mode?.value === "auto";
        const target = remaining > 0 ? units / speed / (remaining * 0.9) : 1;
        utterance.rate = auto ? Math.min(2, Math.max(1, target)) : Number(rate.value);
        if (auto && remaining > 0) message += " 语速 " + utterance.rate.toFixed(2) + "×";
        let started;
        utterance.onstart = () => { started = performance.now(); };
        utterance.volume = Number(volume.value) / 100 * scale;
        speaking = utterance;
        testing = test;
        if (test) preview.textContent = "停止试听";
        status(message);
        utterance.onend = () => {
            if (speaking !== utterance) return;
            const seconds = (performance.now() - started) / 1000;
            const measured = units / (seconds * utterance.rate);
            if (units >= 4 && measured >= 2 && measured <= 9) {
                speeds.set(key, speed * 0.7 + measured * 0.3);
            }
            speaking = null;
            idle();
        };
        utterance.onerror = () => {
            if (speaking !== utterance) return;
            speaking = null;
            setEnabled(false);
            status("朗读失败。请检查系统中文语音包，或切换音色后重新试听。");
        };
        try { synth.speak(utterance); }
        catch { utterance.onerror(); }
    }
    function update(result, cue, remaining) {
        const next = result?.track ? JSON.stringify([result.library, result.track]) : "";
        if (track !== next) {
            if (track) stop();
            track = next;
            lastKey = "";
        }
        if (!enabled || testing || document.hidden || !next) return;
        // playbackAfterMatch keeps the last confirmed timestamp through missed matches.
        const age = acoustic() ? performance.now() - result.stamp : 0;
        if (!cue?.zh?.trim()) return;
        const key = track + "/" + cue.a;
        if (key === lastKey) return;
        lastKey = key;
        // Change gain only between cues. The user's volume remains the upper bound.
        const scale = !acoustic() ? 1 : age > 2000 ? 0.5
            : level === null ? 0.75 : Math.min(1, 0.6 + level * 10);
        speak(cue.zh.trim(), scale < 1 ? "正在朗读，已自动调低音量。" : "正在朗读中文字幕…",
            false, scale, remaining);
    }
    toggle.onclick = () => {
        stop();
        setEnabled(!enabled);
        if (enabled) {
            lastKey = "";
            // Initiate playback inside the user's gesture on mobile browsers.
            speak("已开启朗读", "朗读已开启");
        }
    };
    preview.onclick = () => {
        if (testing) stop();
        else speak("欢迎收听，接下来为你播报城市交通状况。", "正在试听中文音色…", true);
    };
    document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
    window.addEventListener("pagehide", stop);
    setEnabled(false);
    return {update, sample, reset};
}
