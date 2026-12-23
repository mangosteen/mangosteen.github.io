import { state } from "./storage.mjs?api=2";

export function inputWindow() {
    let frames = 0, count = 0, peak = 0, squares = 0;
    const db = amplitude => amplitude ? Math.round(200 * Math.log10(amplitude)) / 10 : null;
    return {
        add(pcm, channels) {
            frames += pcm.length / channels;
            count += pcm.length;
            for (const value of pcm) {
                peak = Math.max(peak, Math.abs(value));
                squares += value * value;
            }
        },
        read() {
            const window = {frames, peakDbfs:db(peak), rmsDbfs:db(count && Math.sqrt(squares / count))};
            frames = count = peak = squares = 0;
            return window;
        }
    };
}

export function setupDiagnosis({toggle, download, label, context}) {
    const meter = inputWindow();
    let report, timer, started, storageError = false, ticks;
    function update() {
        toggle.textContent = timer ? "停止记录" : "开始记录诊断";
        download.disabled = !report;
        label.textContent = (timer ? "正在记录" : report ? "已有诊断记录" : "") +
            (storageError ? " · 本机保存失败，请在关闭前下载" : "");
    }
    function save() {
        state("recognition-diagnosis", report).catch(() => { storageError = true; update(); });
    }
    function event(type, details = {}) {
        if (timer) report.events.push({ms:Math.round(performance.now() - started), type, ...details});
    }
    function stop(reason) {
        if (!timer) return;
        event("input", meter.read());
        event("stop", {reason});
        clearInterval(timer);
        timer = null;
        save(); update();
    }
    toggle.disabled = true;
    state("recognition-diagnosis").then(saved => { report = saved; })
        .catch(() => { storageError = true; })
        .finally(() => { toggle.disabled = false; update(); });
    toggle.onclick = () => {
        if (timer) return stop("manual");
        report = {schema:1, startedAt:new Date().toISOString(), browser:navigator.userAgent,
            ...context(), events:[]};
        started = performance.now();
        ticks = 0;
        timer = setInterval(() => {
            event("input", meter.read());
            if (performance.now() - started >= 120000) return stop("time-limit");
            if (++ticks % 2 === 0) save();
        }, 1000);
        event("start"); save(); update();
    };
    download.onclick = () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)],
            {type:"application/json"}));
        const link = document.createElement("a");
        link.href = url;
        link.download = "radio-debug-" + report.startedAt.replace(/:/g, "-") + ".json";
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    };
    document.addEventListener("visibilitychange", () => { if (document.hidden) stop("hidden"); });
    window.addEventListener("pagehide", () => stop("pagehide"));
    return {event, get recording() { return Boolean(timer); },
        samples(pcm, channels) { if (timer) meter.add(pcm, channels); }};
}
