const platforms = document.querySelectorAll(".platform a");

function showPlatform() {
    const selected = location.hash === "#xbox" ? "#xbox" : "#ps5";
    for (const link of platforms) {
        const active = link.hash === selected;
        document.querySelector(link.hash).hidden = !active;
        if (active) link.setAttribute("aria-current", "true");
        else link.removeAttribute("aria-current");
    }
}

for (const link of platforms) {
    link.addEventListener("click", event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (location.hash !== link.hash) history.pushState(null, "", link.hash);
        showPlatform();
    });
}
window.addEventListener("hashchange", showPlatform);
showPlatform();
