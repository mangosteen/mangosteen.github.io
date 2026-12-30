(() => {
    if (window.self !== window.top) return;
    const source = new URL("studio.json", document.currentScript.src);
    const root = document.documentElement;
    let panel, previous, timer, sequence = 0;

    let observer;
    function observeImpression(link) {
        if (!window.IntersectionObserver) return;
        observer = new IntersectionObserver(entries => {
            if (link !== panel || document.hidden || !entries.some(entry =>
                entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0)) return;
            observer.disconnect();
            observer = null;
            window.dispatchEvent(new Event("studio-impression"));
        });
        observer.observe(link);
    }

    async function loadImage(path) {
        if (typeof path !== "string" || !path.trim()) throw Error();
        const url = new URL(path, source);
        if (url.origin !== source.origin) throw Error();
        const image = new Image();
        image.alt = "";
        image.src = url;
        await image.decode();
        return image;
    }

    function rotate(track, interval) {
        const delay = Number.isInteger(interval) && interval >= 500 ? interval : 3000;
        timer = setInterval(() => {
            if (document.hidden || track.getAnimations().length) return;
            const advance = () => track.append(track.firstElementChild);
            if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
                advance();
                return;
            }
            track.animate([
                {transform: "translateX(0)"},
                {transform: "translateX(-100%)"}
            ], {duration: 350, easing: "ease-in-out"}).onfinish = advance;
        }, delay);
    }

    function clear() {
        clearInterval(timer);
        if (observer) observer.disconnect();
        observer = null;
        if (panel) panel.remove();
        panel = previous = null;
        root.classList.remove("with-studio");
    }

    async function refresh() {
        const current = ++sequence;
        try {
            const response = await fetch(source, {cache: "no-store"});
            if (!response.ok) throw Error();
            const data = await response.json();
            if (current !== sequence) return;
            const {title, tagline, steamAppId, artwork} = data;
            if (typeof title !== "string" || !title.trim() ||
                (steamAppId !== undefined && !/^[1-9]\d*$/.test(steamAppId))) throw Error();
            const key = JSON.stringify(data);
            if (key === previous) return;

            const link = document.createElement("a");
            link.id = "studioPick";
            link.href = "https://store.steampowered.com/" + (steamAppId ? "app/" + steamAppId + "/" : "");
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            let track;
            if (artwork) {
                const paths = Array.isArray(artwork) ? artwork : [artwork];
                const images = await Promise.all(paths.map(path => loadImage(path).catch(() => null)));
                if (current !== sequence) return;
                const available = images.filter(Boolean);
                if (!available.length) throw Error();
                const frame = document.createElement("div");
                frame.className = "studio-artwork";
                track = document.createElement("div");
                track.append(...available);
                frame.append(track);
                link.append(frame);
            }
            const copy = document.createElement("span");
            const name = document.createElement("strong");
            name.textContent = title;
            copy.append(name);
            if (tagline) {
                const line = document.createElement("small");
                line.textContent = tagline;
                copy.append(line);
            }
            const action = document.createElement("b");
            action.textContent = "Steam ↗";
            link.append(copy, action);
            clear();
            panel = link;
            previous = key;
            (document.querySelector("#captionView:not([hidden])") || document.body).append(link);
            root.classList.add("with-studio");
            window.dispatchEvent(new Event("resize"));
            if (track && track.childElementCount > 1) rotate(track, data.interval);
            observeImpression(link);
        } catch {
            if (current === sequence) clear();
        }
    }

    refresh();
    window.addEventListener("pageshow", event => { if (event.persisted) refresh(); });
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) { if (observer) observer.disconnect(); }
        else {
            if (observer && panel) observer.observe(panel);
            refresh();
        }
    });
})();
