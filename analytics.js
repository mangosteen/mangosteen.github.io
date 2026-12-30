// Install before the application modules, including on browsers that cannot parse them.
(function () {
    if (location.origin !== "https://mangosteen.github.io") return;
    var seen = Object.create(null), count = 0, voiceCount = 0;

    // Reserve one terminal report per accepted start within the same 20-event budget.
    var pendingVoice = Object.create(null);
    function acceptVoice(name, message) {
        var id = message.split(" ")[0];
        if (!/^[0-9a-f]{1,8}$/.test(id)) return false;
        if (name === "start") {
            if (voiceCount > 18 || pendingVoice[id]) return false;
            pendingVoice[id] = true;
            voiceCount += 2;
        } else if (!pendingVoice[id]) return false;
        else if (name === "timeout") {
            if (voiceCount >= 20) return false;
            voiceCount++;
        } else if (name === "first-result" || name === "failed" || name === "stopped") {
            delete pendingVoice[id];
        } else return false;
        return true;
    }

    // Store only public routes or a known site label, never a URL or search query.
    var sections = ["/", "/voice/", "/map/", "/cheats/", "/guides/", "/rankings/", "/save-editor/"];
    var guides = [
        "chapter-1", "chapter-2", "chapter-3", "chapter-4", "bag-stacking", "alien-rescue",
        "hell-trial", "radar-drug", "final-flush", "farm-strawberry", "mushroom-course",
        "iguana-contest", "russo-experiment", "griffin-gold", "rodgers-gold", "range-practice",
        "golf-practice", "wanted", "manure-spreader"
    ];
    var progress = [
        "", "tracker/", "tracker/sources/", "news/", "privacy/", "guides/before-you-start/",
        "guides/first-hour/", "dex/", "dex/activities/", "dex/animals/", "dex/challenges/",
        "dex/collections/", "dex/contacts/", "dex/equipment/", "dex/gangs/", "dex/places/",
        "dex/robberies/", "dex/vehicles/", "dex/weapons/"
    ];
    var sites = [
        "bing.com", "baidu.com", "sogou.com", "so.com", "duckduckgo.com", "yahoo.com",
        "yandex.com", "yandex.ru", "bilibili.com", "zhihu.com", "github.com", "weixin.qq.com"
    ];
    function currentBuild() {
        var version = document.getElementById("appVersion");
        var build = version && (version.textContent || version.dataset.build);
        var entry = document.getElementById("mapEntry");
        if (!build && entry) {
            var match = entry.src.match(/[?&]v=([a-f0-9]{10})(?:&|$)/);
            if (match) build = match[1];
        }
        return build || "";
    }

    function visitorId() {
        var key = "mangosteen.visitor";
        var lifetime = 365 * 86400000;
        var now = Date.now();
        var stored = (localStorage.getItem(key) || "").split(":");
        var expires = Number(stored[1]);
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(stored[0])
            && expires > now && expires <= now + lifetime) return stored[0];

        var id = crypto.randomUUID();
        localStorage.setItem(key, id + ":" + (now + lifetime));
        return id;
    }

    function usage(event) {
        // Serialize first visits from tabs opened together.
        try {
            if (navigator.locks) {
                navigator.locks.request("mangosteen.visitor", function () {
                    sendUsage(event);
                }).catch(function () {});
                return;
            }
        } catch (_) {}
        sendUsage(event);
    }

    function sendUsage(event) {
        try {
            var feature = location.pathname.split("/")[1];
            if (!feature || feature === "index.html") feature = "radio";
            else if (feature !== "progress" && sections.indexOf("/" + feature + "/") < 0) return;
            var build = currentBuild();
            var query = new URLSearchParams({
                event:event, feature:feature, build:/^[a-f0-9]{10}$/.test(build) ? build : "unknown",
                uid:visitorId()
            });
            fetch("https://ioctl.top/usage_collect?" + query, {
                mode:"no-cors", credentials:"omit", cache:"no-store",
                referrerPolicy:"no-referrer", keepalive:true
            }).catch(function () {});
        } catch (_) { /* Storage or reporting may be unavailable. */ }
    }

    function referral() {
        if (!document.referrer) return "unknown";
        try {
            var from = new URL(document.referrer);
            if (!/^https?:$/.test(from.protocol)) return "unknown";
            if (from.origin === location.origin) {
                var path = from.pathname.replace(/\/index\.html$/, "/");
                if (sections.indexOf(path) >= 0) return path;
                var guide = path.match(/^\/guides\/([^/]+)\/$/);
                if (guide && guides.indexOf(guide[1]) >= 0) return path;
                var entry = path.match(/^\/progress\/zh\/(.*)$/);
                if (entry && progress.indexOf(entry[1]) >= 0) return path;
                return "internal";
            }
            var host = from.hostname;
            if (/(^|\.)google\.(com|com\.hk|com\.tw|co\.jp|co\.uk|com\.sg|de|fr)$/.test(host))
                return "google.com";
            for (var i = 0; i < sites.length; i++) {
                if (host === sites[i] || host.endsWith("." + sites[i])) return sites[i];
            }
            return "external";
        } catch (_) { return "unknown"; }
    }

    function clean(value) {
        return String(value || "")
            .replace(/(?:https?|blob|file|data):\S+|[^\s@]+@[^\s@]+/gi, "[redacted]")
            .replace(/(?:[A-Za-z]:)?[\\/](?!O(?:\s|$))\S+|[?#]\S+|\S+\.(?:zip|sav)\b/gi, "[path]")
            .replace(/(?:token|password|key|secret)\s*[:=]\s*\S+|[\w-]{32,}/gi, "[redacted]")
            .replace(/[\u0000-\u001f]/g, " ").slice(0, 200);
    }

    function report(kind, error, event) {
        try {
            var voice = kind === "voice-startup";
            if ((!voice && count >= 20) || navigator.onLine === false) return;
            var name = clean(error && error.name).slice(0, 60);
            var message = clean(error && error.message || error);
            if (!name) name = (message.match(/\b\w+Error\b/) || [""])[0];
            var origin;
            if (kind === "rejection" || (kind === "error" && event)) {
                var stack = String(error && error.stack || "");
                origin = /(?:safari-web|chrome|moz)-extension:\/\//i.test(stack + " " + (event && event.filename || "")) ? "extension" :
                    stack.indexOf(location.origin + "/") >= 0 ||
                    (event && String(event.filename).indexOf(location.origin + "/") === 0)
                        ? "site-frame" : "unknown";
                if (origin === "extension") message = "外部扩展脚本异常";
                if (kind === "rejection" && name === "AbortError")
                    message = "hidden=" + !!document.hidden + " " + message;
                message = ("origin=" + origin + " " + message).slice(0, 200);
            }
            var ua = navigator.userAgent;
            var os = ua.match(/(?:Android|Windows NT|Mac OS X|CPU OS|iPhone OS) [\d._]+/);
            var browser = ua.match(/(?:MiuiBrowser|MicroMessenger|SamsungBrowser|HeyTapBrowser|GSA|Quark|UCBrowser|EdgA|EdgiOS|Firefox|Edg|CriOS|FxiOS)\/[\d.]+/) ||
                ua.match(/(?:Chrome|Version)\/[\d.]+/);
            if (/BytedanceWebview/i.test(ua)) browser = ["BytedanceWebview"];
            var frames = String(error && error.stack || "")
                .match(/[\w.-]+\.(?:m?js|html):\d+(?::\d+)?/g) || [];
            if (origin === "extension") frames = [];
            if (event && event.filename && origin === "site-frame") {
                var file = clean(event.filename.split(/[?#]/)[0].split("/").pop());
                frames.unshift(file + ":" + event.lineno + ":" + event.colno);
            }
            var source = frames.slice(0, 4).join(" ").slice(0, 160);
            var key = JSON.stringify([kind, name, message, source]);
            if (seen[key]) return;
            if (voice && !acceptVoice(name, message)) return;
            seen[key] = true;
            if (!voice) count++;
            var data = {
                kind:kind, name:name, message:message, source:source,
                page:location.pathname.slice(0, 100), build:currentBuild(),
                referrer:referral(),
                browser:[os && os[0], browser && browser[0]].join(" ").trim().slice(0, 120)
            };
            var url = "https://ioctl.top/error_collect?e=" + encodeURIComponent(JSON.stringify(data));
            fetch(url, {mode:"no-cors", credentials:"omit", cache:"no-store",
                referrerPolicy:"no-referrer", keepalive:true}).catch(function () {});
        } catch (_) { /* Reporting must never break the app or report itself. */ }
    }

    if (window.self === window.top) {
        window.addEventListener("studio-impression", function () { usage("banner"); });
        usage("visit");
    }

    window.reportAppError = report;
    window.addEventListener("error", function (event) {
        if (event.target === window) {
            if (event.message !== "Script error.") report("error", event.error || event.message, event);
        } else if (event.target && /^(SCRIPT|LINK)$/.test(event.target.tagName)) {
            var url = event.target.src || event.target.href || "";
            if (url.indexOf(location.origin + "/") === 0) {
                var target = event.target, status = "unknown";
                try {
                    var timings = performance.getEntriesByName(url, "resource");
                    var timing = timings[timings.length - 1];
                    if (timing && timing.responseStatus) status = Number(timing.responseStatus);
                } catch (_) {}
                var type = target.tagName === "SCRIPT" ? (target.type === "module" ? "module" : "script")
                    : target.rel === "preload" ? "preload" : "link";
                var as = /^(font|fetch|script|style)$/.test(target.as) ? target.as : "other";
                report("resource", url.split(/[?#]/)[0].split("/").pop()
                    + " type=" + type + " as=" + as + " http=" + status
                    + " controlled=" + !!(navigator.serviceWorker && navigator.serviceWorker.controller));
            }
        }
    }, true);
    window.addEventListener("unhandledrejection", function (event) {
        report("rejection", event.reason);
    });
})();

if (location.origin === "https://mangosteen.github.io" && navigator.onLine) {
    const measurementId = "G-KHYK6GVMPN";
    window.dataLayer = window.dataLayer || [];
    function gtag() { window.dataLayer.push(arguments); }
    gtag("js", new Date());
    gtag("config", measurementId, {allow_google_signals:false, allow_ad_personalization_signals:false});
    const tag = document.createElement("script");
    tag.async = true;
    tag.src = "https://www.googletagmanager.com/gtag/js?id=" + measurementId;
    document.head.append(tag);

    window._hmt = window._hmt || [];
    const baiduTag = document.createElement("script");
    baiduTag.async = true;
    baiduTag.src = "https://hm.baidu.com/hm.js?c1a8960bbc0a7ae69ad1737f920d9e54";
    document.head.append(baiduTag);

    if (document.getElementById("voiceInput")) {
        // Fixed action labels only. Never include audio, subtitle text or voice names.
        function trackVoice(action) {
            gtag("event", action);
            window._hmt.push(["_trackEvent", "voice", action]);
        }
        document.getElementById("voiceInput").addEventListener("change", function () {
            trackVoice(this.value === "wired" ? "voice_input_wired" : "voice_input_mic");
        });
        document.addEventListener("click", function (event) {
            if (event.target.id === "readChinese")
                trackVoice(event.target.getAttribute("aria-pressed") === "true" ? "voice_enable" : "voice_disable");
            if (event.target.id === "testVoice") trackVoice("voice_preview_click");
        });
    }
}
