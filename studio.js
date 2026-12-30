(() => {
    if (window.self !== window.top) return;
    const source = new URL("studio.json", document.currentScript.src);
    const root = document.documentElement;
    let panel, previous, sequence = 0;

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

    function clear() {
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
            if (artwork) {
                const url = new URL(artwork, source);
                if (url.origin !== source.origin) throw Error();
                const image = new Image();
                image.alt = "";
                image.src = url;
                await image.decode();
                if (current !== sequence) return;
                link.append(image);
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
