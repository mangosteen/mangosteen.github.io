const el = id => document.getElementById(id);
const prices = new Set(["registrationCost", "sellValue", "price"]);
const integerScores = new Set(["roadRating", "offroadRating", "magazine"]);
let data;
let group = "vehicles";

function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (className) element.className = className;
    return element;
}

function value(item, key) {
    const number = item.values[key];
    if (number == null) return "暂无";
    const display = prices.has(key) ? "$" + number.toLocaleString("en-US")
        : integerScores.has(key) ? String(number) : number.toFixed(1);
    return display + (item.unconfirmed.includes(key) ? "*" : "");
}

function entry(item, rank, metric, labels) {
    const row = node("details");
    const head = node("summary");
    let cover = node("small", "暂无图", "no-image");
    if (item.image) {
        cover = node("img");
        cover.loading = "lazy";
        cover.alt = "";
        cover.src = item.image;
    }
    const title = node("div");
    title.append(node("strong", item.name));
    if (item.name !== item.en) title.append(node("small", item.en));
    title.append(node("small", item.kind));
    head.append(node("b", rank == null ? "—" : rank, "rank"), cover, title,
        node("b", value(item, metric), "value"));
    const body = node("div", null, "details");
    const stats = node("dl");
    for (const key of Object.keys(labels)) {
        if (item.values[key] == null) continue;
        const field = node("div");
        field.append(node("dt", labels[key]), node("dd", value(item, key)));
        stats.append(field);
    }
    const mapLinks = node("div", null, "map-locations");
    if (item.locations && item.locations.length) {
        mapLinks.append(node("strong", "收集地图 · 相关标点"));
        item.locations.forEach(([id, name, area], index) => {
            const link = node("a", (index + 1) + ". " + [area, name].filter(Boolean).join(" · "));
            link.href = "../map/?id=" + encodeURIComponent(id);
            mapLinks.append(link);
        });
    } else {
        const vehicle = group === "vehicles";
        mapLinks.append(node("small", "暂无对应标点"));
        const link = node("a", vehicle ? "查看收集地图上的全部载具点" : "查看收集地图上的全部武器点");
        link.href = "../map/?kinds=" + (vehicle ? "vehicle" : "weapon");
        mapLinks.append(link);
    }
    body.append(stats, mapLinks);
    row.append(head, body);
    return row;
}

function replaceContents(element, ...children) {
    element.textContent = "";
    element.append(...children);
}

function render() {
    const {items, labels} = data[group];
    const metric = el("metric").value;
    const kind = el("kind").value;
    const query = el("query").value.trim().toLowerCase();
    const scoreOf = item => item.values[metric] == null ? -1 : item.values[metric];
    const sorted = items.filter(item => !kind || item.kind === kind)
        .sort((a, b) => scoreOf(b) - scoreOf(a));
    const rows = document.createDocumentFragment();
    let rank, previous, shown = 0;
    sorted.forEach((item, index) => {
        const score = item.values[metric];
        if (score !== previous) rank = index + 1;
        previous = score;
        if (!(item.name + " " + item.en).toLowerCase().includes(query)) return;
        rows.append(entry(item, score == null ? null : rank, metric, labels));
        shown++;
    });
    el("status").textContent = shown ? labels[metric] + "从高到低 · " + shown + " 项 · 点击条目查看详情" : "没有匹配的条目";
    replaceContents(el("rows"), rows);
}

function selectGroup(next) {
    group = next;
    const {items, labels} = data[group];
    for (const button of document.querySelectorAll("[data-group]")) {
        button.setAttribute("aria-pressed", String(button.dataset.group === group));
    }
    replaceContents(el("kind"), new Option("全部类别", ""),
        ...Array.from(new Set(items.map(item => item.kind)), kind => new Option(kind, kind)));
    replaceContents(el("metric"), ...Object.entries(labels).map(([key, label]) => new Option(label, key)));
    el("metric").value = group === "vehicles" ? "speed" : "damage";
    el("query").value = "";
    el("note").textContent = (group === "vehicles" ? "速度采用游戏菜单的十分制评分。" : "伤害、精准度、操控性和射程采用游戏菜单的十分制评分。")
        + "价格单位为游戏美元，* 表示来源尚未交叉确认。";
    render();
}

async function loadRankings() {
    const response = await fetch("./catalog.json");
    if (!response.ok) throw Error();
    data = await response.json();
    selectGroup(group);
    document.querySelectorAll("[data-group]").forEach(button =>
        button.addEventListener("click", () => selectGroup(button.dataset.group)));
    for (const id of ["kind", "metric"]) el(id).addEventListener("change", render);
    el("query").addEventListener("input", render);
}
loadRankings().catch(() => {
    el("status").textContent = "榜单读取失败，请刷新重试。";
});
