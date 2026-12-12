const query = document.querySelector("#query");
const category = document.querySelector("#category");
const sections = [...document.querySelectorAll("[data-category]")];

function filter() {
    const term = query.value.trim().toLowerCase();
    let total = 0;
    for (const section of sections) {
        let matches = 0;
        for (const card of section.querySelectorAll("article")) {
            card.hidden = (category.value !== "" && section.dataset.category !== category.value)
                || !card.textContent.toLowerCase().includes(term);
            if (!card.hidden) matches++;
        }
        section.hidden = matches === 0;
        section.querySelector("small").textContent = matches;
        total += matches;
    }
    document.querySelector("#count").textContent = total + " 条指令";
    document.querySelector("#empty").hidden = total !== 0;
}

query.addEventListener("input", filter);
category.addEventListener("change", filter);
document.querySelector("#empty button").addEventListener("click", () => {
    query.value = "";
    category.value = "";
    filter();
    query.focus();
});
document.querySelector(".tools").hidden = false;
filter();
