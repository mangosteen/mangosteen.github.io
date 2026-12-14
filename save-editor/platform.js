const platforms = document.querySelectorAll(".platform a");
const topics = document.querySelectorAll(".topics a");
const sections = document.querySelectorAll("article > section");
const suffixes = Array.from(topics, link => link.hash.slice("#ps5".length));

function markCurrent(link, active) {
    if (active) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
}

function showGuide() {
    const selected = Array.from(sections).find(section => "#" + section.id === location.hash)
        || sections[0];
    const [platform, topic] = selected.id.split("-");
    for (const section of sections) section.hidden = section !== selected;
    for (const link of platforms) {
        const id = link === platforms[0] ? "ps5" : "xbox";
        link.hash = id + (topic ? "-" + topic : "");
        markCurrent(link, id === platform);
    }
    topics.forEach((link, index) => {
        link.hash = platform + suffixes[index];
        markCurrent(link, link.hash === "#" + selected.id);
    });
}

for (const link of [...platforms, ...topics]) {
    link.addEventListener("click", event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (location.hash !== link.hash) history.pushState(null, "", link.hash);
        showGuide();
    });
}
window.addEventListener("hashchange", showGuide);
showGuide();
