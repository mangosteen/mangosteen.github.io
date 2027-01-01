import { verifyFromPage } from "./engine-client.mjs?api=4";
import { setupSpeech } from "./speech.mjs";
import { setupDiagnosis } from "./diagnosis.mjs?api=2";
import { microphoneScope } from "./waveform.mjs";
import { state, getFiles, libraryIds, packDirectory, removePackFile } from "./storage.mjs?api=2";
import { ForegroundSession } from "./foreground.mjs";
import { currentLines, playbackAfterMatch } from "./timeline.mjs";
import { capture } from "./capture.mjs?api=4";
const el = id => document.getElementById(id);
const appVersion = "7a4ab97856";
el("appVersion").textContent = appVersion;
const micDeniedHint = "麦克风未获授权。请在系统设置和浏览器的网站权限中允许麦克风访问，再点按恢复。";
const status = text => el("status").textContent = text;
status("检查基础包…");
let libraries = libraryIds, policeWorker, audioBusy = false;
let files, active = false, result, shellReady = false;
let wakeTimer, scrollTimer;
const display = document.querySelector(".display");
const voiceLab = document.body.classList.contains("voice-lab");
const voiceInput = el("voiceInput");
const acoustic = () => voiceLab && voiceInput.value === "mic";
let echoCancellation = null;
function showInput(actual) {
    if (!voiceLab) return;
    echoCancellation = actual === undefined ? null : actual;
    const echo = actual === undefined ? "启动后检查回声消除"
        : actual === null ? "浏览器未报告回声消除状态"
        : actual ? "回声消除已开启" : "回声消除未开启";
    el("echoStatus").textContent = acoustic()
        ? echo + " · 外放可能影响识别效果，原声较弱时自动降低朗读音量。"
        : "请在系统中确认 USB 线路输入。分线模式不自动降低朗读音量。";
}
const speech = voiceLab ? setupSpeech(acoustic) : null;
const labEntry = document.querySelector(".lab-entry");
if (voiceLab) {
    if (localStorage.getItem("voiceInput") === "wired") voiceInput.value = "wired";
    showInput();
    voiceInput.onchange = async () => {
        localStorage.setItem("voiceInput", voiceInput.value);
        if (active) {
            await session.update(false, false);
            await sync();
        } else {
            speech?.reset();
            showInput();
        }
    };
    if (matchMedia("(max-width: 58rem), (max-height: 36rem)").matches) {
        document.querySelector(".lab-guide").open = false;
    }
}
const captionView = el("captionView");
const fullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement;
let pageScroll;
el("enterFullscreen").onclick = () => {
    pageScroll = window.scrollY;
    captionView.append(el("lines"));
    if (el("studioPick")) captionView.append(el("studioPick"));
    captionView.hidden = false;
    document.body.classList.add("captions-only");
    el("exitFullscreen").focus({preventScroll: true});
    const request = captionView.requestFullscreen || captionView.webkitRequestFullscreen;
    try {
        if (request) Promise.resolve(request.call(captionView)).catch(() => {}); // Keep viewport mode if declined.
    } catch { /* The caption view already fills the viewport. */ }
};
function closeCaptionView() {
    if (captionView.hidden) return;
    if (fullscreenElement() === captionView) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        exit.call(document)?.catch(() => {});
    }
    display.append(el("lines"));
    if (el("studioPick")) document.body.append(el("studioPick"));
    captionView.hidden = true;
    document.body.classList.remove("captions-only");
    el("enterFullscreen").focus({preventScroll: true});
    window.scrollTo(0, pageScroll);
}
el("exitFullscreen").onclick = closeCaptionView;
document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !captionView.hidden) closeCaptionView();
});
for (const event of ["fullscreenchange", "webkitfullscreenchange"]) {
    document.addEventListener(event, () => {
        if (!fullscreenElement()) closeCaptionView();
    });
}
const awakeButton = el("keepAwake");
let screenLock;
let keepAwakeRequested = false;

function showScreenLock(active, label) {
    awakeButton.setAttribute("aria-pressed", String(active));
    awakeButton.textContent = label;
}

async function acquireScreenLock() {
    if (document.hidden || awakeButton.disabled || (screenLock && !screenLock.released)) return;
    awakeButton.disabled = true;
    try {
        const lock = await navigator.wakeLock.request("screen");
        screenLock = lock;
        const onRelease = () => {
            if (screenLock !== lock) return;
            screenLock = null;
            showScreenLock(false, keepAwakeRequested ? "常亮已暂停，点按恢复" : "保持屏幕常亮");
        };
        lock.addEventListener("release", onRelease, {once: true});
        if (lock.released) onRelease();
        else showScreenLock(true, "屏幕常亮中，点按关闭");
    } catch {
        showScreenLock(false, "常亮未开启，点按重试");
    } finally {
        awakeButton.disabled = false;
    }
}

if (navigator.wakeLock?.request) {
    awakeButton.onclick = async () => {
        if (screenLock && !screenLock.released) {
            keepAwakeRequested = false;
            awakeButton.disabled = true;
            try {
                await screenLock.release();
            } catch {
                if (screenLock && !screenLock.released) {
                    keepAwakeRequested = true;
                    showScreenLock(true, "常亮关闭失败，点按重试");
                }
            } finally {
                awakeButton.disabled = false;
            }
        } else {
            keepAwakeRequested = true;
            await acquireScreenLock();
        }
    };
    document.addEventListener("visibilitychange", () => {
        if (keepAwakeRequested && !document.hidden) acquireScreenLock();
    });
} else {
    awakeButton.disabled = true;
    awakeButton.textContent = "当前浏览器不支持屏幕常亮";
}

function wake() {
    document.body.classList.remove("watching");
    clearTimeout(wakeTimer);
    if (active) wakeTimer = setTimeout(() => document.body.classList.add("watching"), 4500);
}
for (const event of ["pointerdown","keydown","focusin"]) document.addEventListener(event,wake);
display.addEventListener("scroll", () => {
    clearTimeout(scrollTimer);
    if (active) scrollTimer = setTimeout(() => {
        const current = el("subtitle");
        display.scrollTo({top:display.scrollTop + current.getBoundingClientRect().top -
            display.getBoundingClientRect().top - (display.clientHeight - current.offsetHeight) / 2,
            behavior:"smooth"});
    }, 3000);
});
const enabled = () => localStorage.getItem("recognition") !== "off" &&
    localStorage.getItem("micDenied") !== "yes";
el("language").value = localStorage.getItem("language") || "both";
const prefs = {};
const controls = [...document.querySelectorAll("#settings input, #settings select")];
function readControl(input) {
    if (input.type === "checkbox") return input.checked;
    if (input.type === "color" || input.id === "vertical") return input.value;
    return Number(input.value);
}
for (const input of controls) {
    const saved = localStorage.getItem("pref-" + input.id);
    if (input.id === "captionCount" && saved === null &&
        localStorage.getItem("pref-showContext") === "false") input.value = "1";
    if (saved !== null) {
        if (input.type === "checkbox") input.checked = saved === "true";
        else input.value = saved;
    }
    prefs[input.id] = readControl(input);
    input[input.id === "captionCount" ? "oninput" : "onchange"] = async () => {
        if (!input.reportValidity()) return;
        prefs[input.id] = readControl(input);
        localStorage.setItem("pref-" + input.id, prefs[input.id]);
        styleCaptions(); paint();
        if (["radio","music","npc","debug","sensitivity","mic","gain","silence"].includes(input.id)) {
            await session.update(false,false); await refresh();
        }
    };
}
function styleCaptions() {
    const lines = el("lines");
    lines.style.fontSize = prefs.font + "px";
    // Keep the original radio colour preference as the fallback.
    lines.style.color = prefs[result?.library + "Color"] || prefs.color;
    const countLabel = prefs.captionCount + "句";
    const label = el("captionCountLabel");
    if (label) label.value = countLabel;
    el("captionCount")?.setAttribute("aria-valuetext", countLabel);
    el("previous").hidden = el("next").hidden = prefs.captionCount === 1;
    display.classList.toggle("with-backdrop", prefs.showBackdrop);
    display.style.backgroundColor = "rgb(0 0 0 / " + prefs.opacity + "%)";
    el("status").hidden = active && !prefs.showStatus;
    lines.style.marginInline = prefs.margin + "%";
    lines.style.alignSelf = prefs.vertical;
    lines.style.textShadow = prefs.outline ? "1px 1px 2px black, -1px -1px 2px black" : "";
    el("diagnostics").hidden = !prefs.debug;
}
styleCaptions();
function paint() {
    const now = performance.now();
    const lines = currentLines(result?.cues || [], result?.position || 0,
        result ? Math.max(0, (now - result.stamp) / 1000) : 0, prefs.offset, (prefs.captionCount - 1) / 2,
        now < result?.holdUntil);
    const lang = el("language").value;
    const caption = cue => (lang === "src" ? cue?.src : cue?.zh) || "";
    if (labEntry) labEntry.hidden = Boolean(lines.current || lines.previous.length || lines.next.length);
    speech?.update(result, lines.current, lines.remaining);
    el("previous").textContent = lines.previous.map(caption).join("\n");
    el("subtitle").textContent = caption(lines.current);
    el("source").textContent = lang === "both" ? lines.current?.src || "" : "";
    el("next").textContent = lines.next.map(caption).join("\n");
}
function render(value) {
    const previousLibrary = result?.library;
    result = active ? playbackAfterMatch(result, value) : null;
    if (result?.library !== previousLibrary) styleCaptions();
    paint();
    if (prefs.debug && value) el("diagnostics").textContent =
        value.sampleRate + " Hz · " + value.channels + " 声道 · " + value.matchMs.toFixed(1) +
        " ms · 命中阶段 " + value.stage + "\n" + (value.log || "");
}
setInterval(() => { if (result?.track && !document.hidden) paint(); }, 100);
el("language").onchange = () => { localStorage.setItem("language", el("language").value); paint(); };
let retryTimer, retryCount = 0, manualResume = false;
let waitingForInput = false, inputTimer;
let baseManifest, policeManifest, reopenFiles = false;
let failedRead, recoveryFrom;
async function readFiles(signal) {
    if (!reopenFiles) return {files};
    const base = baseManifest, police = policeManifest, recovery = failedRead;
    let fresh;
    try {
        fresh = await getFiles(base);
        if (police) Object.assign(fresh, await getFiles(police));
    } catch (cause) {
        const error = Error(fresh ? "警用包无法重新打开，请关闭警用识别或重新导入 police.zip"
            : "基础识别库无法重新打开，请在基础字幕包中选择“检查更新并修复”");
        error.name = cause.name;
        error.readDetail = " reopen=failed pack=" + (fresh ? "police" : "base");
        throw error;
    }
    if (!signal.aborted && base === baseManifest && police === policeManifest) {
        files = fresh;
        reopenFiles = false;
    }
    return {files:fresh, recovery};
}
function cancelRetry() {
    clearTimeout(inputTimer);
    clearTimeout(retryTimer);
    retryTimer = undefined;
}
function showVersionConflict() {
    el("versionNotice").hidden = false;
    checkEngineUpdate();
}
let versionCheckRequested = false;
function checkEngineUpdate() {
    // An old page cannot safely validate a new pack. Do not loop on visibility changes.
    if (versionCheckRequested || !navigator.serviceWorker?.getRegistration) return;
    versionCheckRequested = true;
    const update = async () => {
        try {
            const reg = await navigator.serviceWorker.getRegistration();
            if (reg && !reg.waiting && !reg.installing) await reg.update();
            if (reg?.waiting) el("versionNotice").textContent =
                "新版本已下载。请等安装或导入完成，关闭所有电台字幕和同声传译页面，再重新打开。已安装的资源包无需删除。";
        } catch (error) {
            el("versionNotice").textContent =
                "页面与识别引擎版本不一致，检查更新失败。请检查网络，等导入完成后关闭所有字幕页面再重开。无需删除资源包。";
            window.reportAppError?.("service-worker", {name:error.name, message:"引擎版本不一致，检查更新失败"});
        }
    };
    if (navigator.onLine) update();
    else window.addEventListener("online", update, {once:true});
}
function rememberRead(previous, file, position = 0) {
    if (!file) return;
    const recent = previous?.file === file ? [previous.position, ...previous.recent] : [];
    return {file, position, recent:recent.filter(at => Math.abs(at - position) >= 4194304).slice(0, 2)};
}
function showError(error, startupId) {
    const id = startupId || error.startupId;
    const denied = error.name === "NotAllowedError";
    recoveryFrom = denied && id ? id : crypto.getRandomValues(new Uint32Array(1))[0].toString(16);
    const pack = error.failedFile?.startsWith("police/") ? policeManifest : baseManifest;
    const entry = error.failedFile && pack?.files.find(file => file.path === error.failedFile);
    const detail = " fault=" + recoveryFrom + (id ? " start=" + id : "")
        + (entry ? " store=" + (entry.indexed ? "idb" : "opfs") : "")
        + (error.readDetail || "")
        + (error.timing || "") + (error.audioDetail || "");
    if (!denied || !id) window.reportAppError?.("recognition", {
        name:error.name, stack:error.stack,
        message:(denied ? "麦克风未获授权" : (error.message || "识别异常").slice(0, 60)) + " retry=" + retryCount
            + " hidden=" + document.hidden + detail
            + (error.name === "EngineVersionError" ? " controlled=" + !!navigator.serviceWorker?.controller : "")
    });
    diagnosis.event("error", {name:error.name, message:error.message, detail});
    active = false;
    waitingForInput = Boolean(error.missingMicrophone || error.inputDisconnected);
    if (error.name === "NotAllowedError") localStorage.setItem("micDenied", "yes");
    render(null);
    const readFailure = !waitingForInput && !error.inputFailure && !error.workletFailure &&
        ["NotReadableError", "NotFoundError"].includes(error.name);
    const nativeFailure = error.name === "NativeEngineError";
    if ((readFailure || nativeFailure) && error.engineStage) {
        reopenFiles = true;
        failedRead = rememberRead(failedRead, error.failedFile, error.failedPosition);
    }
    const engineTimeout = error.engineStage && error.name === "TimeoutError";
    const worklet = error.workletFailure;
    const recoverable = engineTimeout || waitingForInput || readFailure || nativeFailure
        || error.name === "AbortError" || (worklet && error.name === "TimeoutError");
    const reason = error.missingMicrophone ? "未找到麦克风，请检查系统输入设备"
        : error.inputDisconnected ? "麦克风已断开，请检查系统默认输入" : error.message;
    if (waitingForInput && retryCount < 3 &&
        typeof navigator.mediaDevices?.addEventListener === "function" &&
        "ondevicechange" in navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
        manualResume = true;
        el("toggle").textContent = "停止识别";
        status(reason + "。重新连接后会自动重试，也可停止后重新开始。");
        if (error.inputDisconnected && retryCount === 0) scheduleInputCheck();
        return;
    }
    if (error.audioPaused) {
        manualResume = true;
        el("toggle").textContent = "点按恢复";
        status("浏览器暂停了麦克风。请回到前台并点按恢复，若仍无声音，请结束通话或关闭占用麦克风的应用。");
        return;
    }
    const limit = nativeFailure || engineTimeout || worklet ? 1 : 3;
    if (enabled() && recoverable && retryCount < limit) {
        const action = readFailure && reopenFiles ? "正在重新打开本地识别库" : "正在等待自动重连";
        status(reason + "，" + action + "（" + (retryCount + 1) + "/" + limit + "）…");
        el("toggle").textContent = "停止识别";
        cancelRetry();
        retryTimer = setTimeout(sync, 1000 * 2 ** retryCount);
        retryCount++;
        return;
    }
    if (error.name === "EngineVersionError") showVersionConflict();
    manualResume = worklet || recoverable || error.inputFailure || error.name === "EngineVersionError";
    waitingForInput = false;
    el("toggle").textContent = "点按恢复";
    if (worklet) {
        status(reason + "。请保持页面在前台，联网后点按恢复。若仍失败，请关闭其他字幕页并用新版系统浏览器重开。");
        return;
    }
    if (recoverable) {
        status(nativeFailure ? reason : readFailure && reopenFiles ?
            (error.failedFile?.startsWith("police/") || error.readDetail?.includes("pack=police")
                ? "警用包读取失败，请关闭警用识别或重新导入 police.zip"
                : "识别库读取失败，请点按恢复。若仍失败，请在基础字幕包中选择“检查更新并修复”")
            : reason + "，请点按恢复");
        return;
    }
    status(error.name === "NotAllowedError" ? micDeniedHint : error.message);
}
const scope = microphoneScope(el("scopeToggle"), el("scopePanel"), el("scopeCanvas"), el("scopeLabel"));
const diagnosis = setupDiagnosis({
    toggle:el("recordDiagnosis"), download:el("exportDiagnosis"), label:el("recordStatus"),
    context:() => ({appVersion, ...(voiceLab && {voiceInput:voiceInput.value, echoCancellation}),
        libraries:[...libraries], baseVersion:heldVersion, active,
        settings:{gain:prefs.gain, silence:prefs.silence, mic:prefs.mic, sensitivity:prefs.sensitivity}})
});
function traceVoiceStartup(signal) {
    const id = crypto.getRandomValues(new Uint32Array(1))[0].toString(16);
    const start = performance.now();
    const elapsed = () => Math.round(performance.now() - start);
    const stages = [acoustic() ? "mic" : "wired"];
    let done = false, observedTimeout = false, lastState, phase, phaseAt;
    function report(name, error) {
        if (done) return;
        const reason = error?.name ? error.name + (error.audioDetail || "") : (name === "stopped" ?
            (document.hidden ? "hidden" : enabled() ? "session" : "user") : "");
        const detail = phase ? phase + ":" + (elapsed() - phaseAt) + "ms" : "";
        // Keep slow outcomes identifiable even if the observation hit the reporting limit.
        const slow = observedTimeout && name !== "timeout" ? " slow=1" : "";
        window.reportAppError?.("voice-startup", {
            name, message:[id, elapsed() + "ms", reason + slow, detail, ...stages].join(" ")
        });
    }
    const timer = setTimeout(() => {
        observedTimeout = true;
        report("timeout");
    }, 10000);
    function finish(name, error) {
        if (done) return;
        clearTimeout(timer);
        report(name, error);
        done = true;
    }
    signal.addEventListener("abort", () => finish("stopped"), {once:true});
    report("start");
    return {
        id,
        stage(name, state) {
            if (done) return;
            if (name.startsWith("worker:")) {
                phase = name.slice(7);
                phaseAt = elapsed();
                return;
            }
            phase = null;
            stages.push(name + "=" + elapsed() + (state === lastState ? "" : ":" + state));
            lastState = state;
        },
        finish
    };
}

const session = new ForegroundSession({
    readEnabled: enabled, writeEnabled: on => localStorage.setItem("recognition", on ? "on" : "off"),
    async start(signal) {
        waitingForInput = false;
        if (voiceLab) signal.addEventListener("abort", () => {
            speech?.reset();
            showInput();
        }, {once:true});
        signal.addEventListener("abort", () => { diagnosis.event("capture-stop"); scope.reset(); active = false; wake(); styleCaptions(); audioBusy = false; policeWorker?.postMessage({busy:false}); render(null); }, {once:true});
        status("正在连接麦克风…");
        el("toggle").textContent = "停止识别";
        active = true; wake(); styleCaptions();
        if (!libraries.length) throw Error("请至少启用一个识别库");
        diagnosis.event("capture-start", {libraries:[...libraries], baseVersion:heldVersion,
            gain:prefs.gain, silence:prefs.silence, mic:prefs.mic, sensitivity:prefs.sensitivity});
        const trace = voiceLab ? traceVoiceStartup(signal) : null;
        const previousFault = recoveryFrom;
        let recovered = "";
        await capture(readFiles, libraries, signal, value => {
            if (signal.aborted) return;
            if (value) trace?.finish("first-result");
            render(value);
            status(result?.track ? result.library + " · 音轨 " + result.track + (value?.track ? "" : " · 字幕续播") : "正在识别…");
        }, error => {
            if (signal.aborted) return;
            trace?.finish("failed", error);
            session.update(false, false);
            showError(error, trace?.id);
        }, libraries.includes("police") ? 0.25 : prefs.sensitivity === 2 ? 0.42 : 0.5, busy => {
            if (audioBusy !== busy) { audioBusy = busy; policeWorker?.postMessage({busy}); }
        }, {...prefs, echoCancellation:acoustic()}, (pcm, channels) => {
            if (acoustic()) speech?.sample(pcm);
            scope.samples(pcm, channels);
            diagnosis.samples(pcm, channels);
        }, diagnosis, (stage, state) => {
            if (signal.aborted) return;
            if (stage === "recovered") { recovered = state; return; }
            if (stage === "permission") status("请在浏览器提示中允许使用麦克风…");
            if (stage === "basic-audio") status("正在尝试系统默认录音设置…");
            if (stage === "audio") status("正在启动音频…");
            if (stage === "worklet") status("正在加载麦克风采样模块…");
            if (stage === "engine") status("正在打开本地识别库…");
            if (stage.startsWith("worker:")) status("正在" + stage.slice(7) + "，请保持页面在前台…");
            if (stage === "samples") status("正在等待麦克风采样…");
            if (stage === "first-frame") status("已收到音频，正在识别…");
            trace?.stage(stage, state);
            if (stage === "stable") {
                if (retryCount || previousFault || recovered) window.reportAppError?.("recognition-recovery", {
                    name:"stable", message:"处理采样已稳定 retry=" + retryCount
                        + (previousFault ? " from=" + previousFault : "")
                        + (trace ? " start=" + trace.id : "") + recovered
                });
                recoveryFrom = undefined;
                retryCount = 0;
            }
            diagnosis.event("capture-stage", {stage});
        }, appVersion, actual => {
            showInput(actual);
            if (voiceLab) diagnosis.event("voice-input", {mode:voiceInput.value, echoCancellation});
        }).catch(error => {
            trace?.finish("failed", error);
            if (trace && error && Object.isExtensible(error)) error.startupId = trace.id;
            throw error;
        });
    }
});
async function sync() {
    cancelRetry();
    if (document.hidden) {
        // OPFS snapshots may be stale when the suspended page returns.
        if (active && files) reopenFiles = true;
        return session.update(false, false);
    }
    if (manualResume) {
        if (waitingForInput) scheduleInputCheck();
        el("toggle").textContent = waitingForInput ? "停止识别" : "点按恢复";
        return;
    }
    try { await session.update(Boolean(files), true); }
    catch (error) { showError(error); }
}
el("toggle").onclick = async () => {
    if (active || waitingForInput || retryTimer !== undefined) {
        waitingForInput = manualResume = false;
        cancelRetry();
        retryCount = 0;
        recoveryFrom = undefined;
        await session.enable(false);
        status("识别已停止"); el("toggle").textContent = "开始识别";
    } else {
        manualResume = false;
        retryCount = 0;
        localStorage.removeItem("micDenied");
        localStorage.setItem("recognition", "on");
        await sync();
    }
};
function scheduleInputCheck() {
    if (!waitingForInput || document.hidden || !enabled()) return;
    clearTimeout(inputTimer);
    inputTimer = setTimeout(async () => {
        const fault = recoveryFrom;
        if (!waitingForInput || document.hidden || !enabled()) return;
        let devices;
        try { devices = await navigator.mediaDevices.enumerateDevices(); }
        catch { return; }
        if (fault !== recoveryFrom || !waitingForInput || document.hidden || !enabled() ||
            !devices.some(d => d.kind === "audioinput")) return;
        waitingForInput = manualResume = false;
        retryCount++;
        await sync();
    }, 750);
}
navigator.mediaDevices?.addEventListener?.("devicechange", scheduleInputCheck);
document.addEventListener("visibilitychange", sync);
window.addEventListener("pagehide", () => {
    if (active && files) reopenFiles = true;
    cancelRetry();
    session.update(false, false);
});
window.addEventListener("pageshow", sync);
function offlineStatus() {
    el("offline").textContent = files && shellReady ? "离线就绪" : "离线资源未就绪";
}
let releaseVersion, heldVersion;
async function holdVersion(version) {
    if (heldVersion === version) return;
    releaseVersion?.();
    heldVersion = version;
    await new Promise((ready, reject) => {
        navigator.locks.request("base-reader-" + version, {mode:"shared"}, () =>
            new Promise(release => { releaseVersion = release; ready(); })).catch(error => {
                heldVersion = undefined;
                reject(error);
            });
    });
}
async function refresh() {
    if (missing.length) return false;
    const installed = await state("base");
    let base = installed;
    if (base) {
        try {
            if (base.format !== 1) throw Error("基础包格式不兼容");
            await holdVersion(base.version);
            files = await getFiles(base);
        } catch (error) {
            const fallback = await state("previousBase");
            if (!fallback || fallback.format !== 1) { files = null; throw error; }
            await holdVersion(fallback.version);
            files = await getFiles(fallback);
            base = fallback;
            el("progress").textContent = "已恢复上一个基础包，可重试更新。";
        }
    }
    baseManifest = base;
    policeManifest = null;
    reopenFiles = false;
    failedRead = undefined;
    const police = await state("police");
    libraries = libraryIds.filter(id => prefs[id]);
    if (police && !policeWorker) el("policeStatus").textContent = files ? "警用包已就绪" : "警用包已导入，安装基础字幕包后即可识别。";
    if (files && police && localStorage.getItem("usePolice") !== "off") {
        try {
            Object.assign(files, await getFiles(police));
            policeManifest = police;
            libraries = [...libraries, "police"];
        } catch (error) {
            window.reportAppError?.("police-storage", error);
            el("policeStatus").textContent = "警用包文件缺失，请重新导入。";
        }
    }
    if (!policeWorker) {
        el("importPolice").disabled = false;
        el("removePolice").hidden = !police && !localStorage.getItem("policeDownload");
    }
    el("usePoliceLabel").hidden = !police || !files;
    el("usePolice").checked = libraries.includes("police");
    el("radioIntro").hidden = Boolean(files);
    el("toggle").disabled = !files;
    el("install").textContent = files ? "检查更新并修复" :
        localStorage.getItem("baseDownload") ? "继续安装基础包" : "安装基础包";
    status(files ? "识别已停止" : "请先安装基础字幕包");
    if (files && localStorage.getItem("micDenied") === "yes") {
        el("toggle").textContent = "点按恢复";
        status(micDeniedHint);
    }
    offlineStatus();
    await sync();
    if (files) cleanupRetired().catch(() => {});
    return Boolean(base && base === installed);
}
async function cleanupRetired() {
    await navigator.locks.request("install-base", {ifAvailable:true}, async writer => {
        if (!writer) return;
        const retired = await state("retiredBase");
        if (!retired) return;
        await navigator.locks.request("base-reader-" + retired.version, {ifAvailable:true}, async lock => {
            if (!lock) return;
            const protectedHashes = new Set();
            for (const key of ["base","previousBase","police"]) {
                const manifest = await state(key);
                for (const file of manifest?.files || []) protectedHashes.add(file.sha256);
            }
            const dir = await packDirectory();
            for (const file of retired.files) if (!protectedHashes.has(file.sha256)) {
                await removePackFile(dir, file.sha256);
            }
            await state("retiredBase", null);
        });
    });
}
function installBase(file) {
    if (el("install").disabled) return;
    if (file) localStorage.removeItem("baseDownload");
    else localStorage.setItem("baseDownload", "active");
    el("baseNotice").hidden = true;
    status(file ? "正在导入基础字幕包…" : "正在安装基础字幕包…");
    el("progress").textContent = file ? "正在读取 ZIP…" : "正在检查基础包…";
    el("importBase").disabled = true;
    el("install").disabled = true;
    navigator.storage?.persist?.().catch(() => {});
    let worker;
    function failed(event, stage) {
        finish();
        window.reportAppError?.("base-worker", {
            name:event.name || event.type || "Error",
            message:stage + " source=" + (file ? "import" : "download")
                + " controlled=" + !!navigator.serviceWorker?.controller
                + " line=" + (event.lineno || 0) + " col=" + (event.colno || 0)
        });
        const message = "基础包组件加载失败，请联网刷新后重试，或切换到新版系统浏览器。";
        el("baseNotice").textContent = message;
        el("baseNotice").hidden = false;
        status(message);
    }
    try { worker = new Worker("./install-worker.mjs?api=4", {type:"module"}); }
    catch (error) { return failed(error, "construct"); }
    function finish() {
        worker?.terminate();
        el("install").disabled = el("importBase").disabled = false;
        el("progress").textContent = "";
    }
    worker.onerror = event => failed(event, "load");
    worker.onmessageerror = event => failed(event, "decode");
    worker.onmessage = async ({data}) => {
        if (data.verify) return verifyFromPage(data.verify);
        if (data.done) {
            localStorage.removeItem("baseDownload");
            finish(); await session.update(false, false);
            try {
                const ready = await refresh();
                if (file && ready) el("progress").textContent = "基础包 ZIP 导入成功，已就绪";
            } catch (e) { showError(e); }
        } else if (data.busy) {
            finish();
            status("另一个页面正在安装基础包，请等待安装完成后刷新");
        } else if (data.error) {
            const message = data.detail || data.error;
            window.reportAppError?.("base-install", {name:data.name, stack:data.stack,
                message:"source=" + (file ? "import" : "download") + " controlled="
                    + !!navigator.serviceWorker?.controller + " " + message});
            if (data.name === "EngineVersionError") showVersionConflict();
            if (data.stopDownload || data.name === "EngineVersionError")
                localStorage.removeItem("baseDownload");
            finish();
            if (!file && !files && localStorage.getItem("baseDownload"))
                el("install").textContent = "继续安装基础包";
            el("baseNotice").textContent = data.error;
            el("baseNotice").hidden = false;
            status(data.error);
        } else if (data.status) el("progress").textContent = data.status;
        else el("progress").textContent = Math.floor(data.progress * 100) + "%";
    };
    try { worker.postMessage({file, build:appVersion}); }
    catch (error) { failed(error, "send"); }
}
el("install").onclick = () => installBase();
el("importBase").onchange = e => {
    const file = e.target.files[0];
    if (file) installBase(file);
    e.target.value = "";
};
let checkingShell = false;
if ("serviceWorker" in navigator) {
    el("retryShell")?.addEventListener("click", () => registerShell(false));
    navigator.serviceWorker.addEventListener("controllerchange", () => {
        shellReady = false;
        offlineStatus();
        if (!checkingShell) registerShell(false);
    });
    registerShell(true);
}
async function shellDeadline(promise, ms) {
    let timer;
    try {
        return await Promise.race([promise, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new DOMException("离线服务超时", "TimeoutError")), ms);
        })]);
    } finally { clearTimeout(timer); }
}
async function registerShell(canRetry) {
    if (checkingShell || shellReady) return;
    checkingShell = true;
    const button = el("retryShell");
    const noticeText = el("shellNotice");
    noticeText.hidden = true;
    if (button) button.hidden = true;
    const service = navigator.serviceWorker;
    let stage = "注册", reg, channel, reused = false;
    try {
        try {
            reg = await shellDeadline(service.register("./sw.js", {updateViaCache:"none"}), 60000);
        } catch (error) {
            reg = await shellDeadline(service.getRegistration(), 10000).catch(() => null);
            if (!reg?.active) throw error;
            reused = true;
            window.reportAppError?.("service-worker", {name:error.name,
                message:"更新注册失败，继续使用已安装版本 controlled=" + !!service.controller});
        }
        const notice = () => {
            if (reg.waiting) el("progress").textContent = "应用更新已就绪，关闭所有字幕页面后重开。";
        };
        notice();
        reg.onupdatefound = () => reg.installing?.addEventListener("statechange", notice);
        stage = "等待就绪";
        const installing = reg.installing;
        if (!reg.active && !reg.waiting && !installing)
            throw Object.assign(Error("离线服务未安装"), {name:"ShellInstallError"});
        if (installing && !reg.active) {
            let changed;
            const failed = new Promise((_, reject) => {
                changed = () => {
                    if (installing.state === "redundant" && !reg.active && !reg.waiting)
                        reject(Object.assign(Error("安装中断"), {name:"ShellInstallError"}));
                };
                installing.addEventListener("statechange", changed);
                changed();
            });
            try { reg = await shellDeadline(Promise.race([service.ready, failed]), 60000); }
            finally { installing.removeEventListener("statechange", changed); }
        } else reg = await shellDeadline(service.ready, 60000);
        stage = "检查离线资源";
        channel = new MessageChannel();
        const result = new Promise(resolve => {
            channel.port1.onmessage = event => resolve(event.data);
        });
        const checkedWorker = reg.active;
        checkedWorker.postMessage({type:"check-shell", build:appVersion}, [channel.port2]);
        const reply = await shellDeadline(result, 10000);
        if (reply !== "ready") {
            const name = reply === "storage" ? "ShellStorageError"
                : reply === "version" ? "ShellVersionError" : "IncompleteShellError";
            throw Object.assign(Error("离线资源无法确认"), {name});
        }
        if (reg.active !== checkedWorker)
            throw Object.assign(Error("离线服务已切换"), {name:"ControllerChangedError"});
        shellReady = true;
        if (!canRetry && !reused)
            window.reportAppError?.("service-worker-recovery", "重新检查成功，离线资源齐全");
    } catch (error) {
        const name = error?.name || "Error";
        const state = reg ? " installing=" + !!reg.installing + " waiting=" + !!reg.waiting
            + " active=" + !!reg.active + " state=" + (reg.installing?.state || "none") : "";
        window.reportAppError?.("service-worker", {name,
            message:stage + (name === "TimeoutError" ? "超时" : "失败") + state
                + " retry=" + !canRetry + " controlled=" + !!service.controller});
        let reason;
        if (name === "SecurityError" || name === "ShellStorageError")
            reason = "无法读取离线缓存，请检查网站存储权限和剩余空间，或切换到普通浏览窗口";
        else if (reg?.waiting || name === "ShellVersionError")
            reason = "离线版本正在切换。请等安装或导入结束，关闭所有字幕页面后联网重开";
        else if (name === "ShellInstallError")
            reason = "离线服务安装中断，请检查网络和剩余空间后重试";
        else if (name === "TimeoutError" && stage === "检查离线资源")
            reason = "离线服务未响应，可能仍在使用旧版本。请关闭所有字幕页面后联网重开";
        else if (stage === "注册" && name === "AbortError")
            reason = "离线服务注册中断，请保持页面在前台并联网重试";
        else if (name === "IncompleteShellError")
            reason = "离线资源不完整，请联网后重试";
        else reason = (stage === "检查离线资源" ? stage : "离线服务" + stage)
            + (name === "TimeoutError" ? "超时" : "失败") + "，请保持联网并重试";
        noticeText.textContent = reason + "。准备完成前请勿断网。";
        noticeText.hidden = false;
        if (button) button.hidden = false;
        if (canRetry && !reg?.waiting && !["SecurityError", "ShellVersionError"].includes(name)) {
            if (navigator.onLine) setTimeout(() => registerShell(false), 3000);
            else window.addEventListener("online", () => registerShell(false), {once:true});
        }
    } finally {
        channel?.port1.close();
        checkingShell = false;
        offlineStatus();
    }
}
async function readPoliceSlice(file, start, end) {
    const slice = file.slice(start, end);
    try {
        return await slice.arrayBuffer();
    } catch (error) {
        if (error.name !== "NotReadableError") throw error;
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsArrayBuffer(file.slice(start, end));
        });
    }
}

function managePolice(command) {
    if (policeWorker) return;
    el("removePolice").hidden = true;
    let worker;
    const finish = () => {
        worker?.terminate(); policeWorker = null;
        if (command.file) el("importPolice").value = "";
        el("removePolice").hidden = false; el("pausePolice").hidden = true;
        el("importPolice").disabled = false;
    };
    el("importPolice").disabled = true;
    el("pausePolice").hidden = Boolean(command.remove);
    el("policeStatus").textContent = "正在准备…";
    function failed(event, stage) {
        finish();
        window.reportAppError?.("police-worker", {
            name:event.name || event.type || "Error",
            message:stage + " line=" + (event.lineno || 0) + " col=" + (event.colno || 0)
        });
        el("policeStatus").textContent = "警用包组件加载失败，请联网并关闭所有字幕页面后重新打开";
    }
    try { worker = new Worker("./police-worker.mjs?api=4", {type:"module"}); }
    catch (error) { return failed(error, "construct"); }
    policeWorker = worker;
    worker.onerror = event => failed(event, "load");
    worker.onmessageerror = event => failed(event, "decode");
    worker.onmessage = async ({data}) => {
        if (data.verify) return verifyFromPage(data.verify);
        if (data.read) {
            const {start, end, port} = data.read;
            try {
                const bytes = await readPoliceSlice(command.file, start, end);
                if (bytes.byteLength !== end - start) throw Error("ZIP 读取不完整");
                port.postMessage({bytes}, [bytes]);
            } catch (error) {
                port.postMessage({error:"无法读取本地 ZIP（" + error.name +
                    "）。请确认已完整下载并保存到本机，重新选择文件，导入期间请勿移动文件。"});
            }
            return;
        }
        if (data.status) { el("policeStatus").textContent = data.status; return; }
        finish();
        if (data.error) {
            if (data.name === "EngineVersionError") showVersionConflict();
            const action = command.file ? "import" : "remove";
            if (data.error !== "已暂停")
                window.reportAppError?.("police-" + action, {
                    name:data.name, message:data.detail || data.error, stack:data.stack
                });
            el("policeStatus").textContent = data.error;
            return;
        }
        localStorage.removeItem("policeDownload");
        el("policeStatus").textContent = command.remove ? "已卸载" : "警用包已就绪";
        await session.update(false, false); await refresh();
    };
    try {
        worker.postMessage({busy:audioBusy});
        worker.postMessage(command.file ? {fileSize:command.file.size, build:appVersion} : command);
    } catch (error) { failed(error, "send"); }
}
el("importPolice").onchange = e => {
    const file = e.target.files[0];
    if (file) managePolice({file});
};
el("pausePolice").onclick = () => policeWorker?.postMessage({pause:true});
el("removePolice").onclick = () => managePolice({remove:true});
el("usePolice").onchange = async e => {
    localStorage.setItem("usePolice",e.target.checked ? "on" : "off");
    await session.update(false,false); await refresh();
};
function resumeDownload() {
    if (!files && !document.hidden && navigator.onLine && localStorage.getItem("baseDownload") === "active")
        el("install").click();
}
window.addEventListener("online", resumeDownload);
document.addEventListener("visibilitychange", resumeDownload);
const requirements = [
    [window.isSecureContext, "HTTPS 安全连接"],
    [navigator.locks?.request, "跨页面锁（Web Locks）"],
    [window.indexedDB, "离线文件存储（IndexedDB）"],
    [navigator.mediaDevices?.getUserMedia && window.AudioWorkletNode, "麦克风和音频处理"],
    [window.WebAssembly && window.Worker, "本地识别引擎"]
];
const missing = requirements.filter(([ok]) => !ok).map(([,name]) => name);
if (missing.length) {
    const capability = missing.length > 1 ? "MultipleMissing" :
        !window.isSecureContext ? "MissingSecureContext" :
        !navigator.locks?.request ? "MissingLocks" : !window.indexedDB ? "MissingIndexedDB" :
        !navigator.mediaDevices?.getUserMedia ? "MissingMedia" : !window.AudioWorkletNode ? "MissingWorklet" :
        !window.WebAssembly ? "MissingWasm" : "MissingWorker";
    window.reportAppError?.("unsupported", {name:capability, message:missing.join("、")
        + " media=" + !!navigator.mediaDevices?.getUserMedia + " worklet=" + !!window.AudioWorkletNode
        + " wasm=" + !!window.WebAssembly + " worker=" + !!window.Worker});
    el("install").disabled = el("importBase").disabled = true;
    const advice = missing.length === 1 && !navigator.locks?.request
        ? "无法保证多个页面安全安装，请复制网址到新版系统浏览器打开"
        : !window.WebAssembly ? "此环境无法运行本地识别，请复制网址到支持 WebAssembly 的系统浏览器"
        : !navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode
        ? "请复制网址到新版 Safari、Chrome 或 Edge 打开，并允许麦克风访问"
        : "请在新版系统浏览器中打开";
    status("当前浏览器缺少：" + missing.join("、") + "。" + advice);
    el("copyPage").hidden = false;
    el("copyPage").onclick = async () => {
        const address = location.origin + location.pathname;
        try {
            await navigator.clipboard.writeText(address);
            el("copyPage").textContent = "网址已复制，请粘贴到系统浏览器";
        } catch {
            window.prompt("请复制网址并在系统浏览器中打开", address);
        }
    };
} else {
    el("importPolice").disabled = false;
    refresh().then(resumeDownload).catch(e => {
        window.reportAppError?.("startup", e);
        el("install").textContent = "修复基础包";
        status(e.name === "NotFoundError" ? "本地基础包文件缺失，请点按修复基础包" : e.message);
    });
}
