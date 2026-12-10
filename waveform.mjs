// Preserve short peaks and opposite-polarity stereo signals in each column.
export function envelope(pcm, channels, framesPerColumn = 256) {
    const columns = [];
    const step = channels * framesPerColumn;
    for (let start = 0; start < pcm.length; start += step) {
        let low = 0, high = 0;
        const end = Math.min(start + step, pcm.length);
        for (let i = start; i < end; i++) {
            low = Math.min(low, pcm[i]);
            high = Math.max(high, pcm[i]);
        }
        columns.push([low, high]);
    }
    return columns;
}

export function microphoneScope(button, panel, canvas, label) {
    const history = [];
    let timer;
    function draw() {
        const ctx = canvas.getContext("2d");
        const mid = canvas.height / 2;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#667269";
        ctx.fillRect(0, mid, canvas.width, 1);
        ctx.fillStyle = "#9ee6ae";
        let x = canvas.width - history.length;
        for (const [low, high] of history) {
            // A fixed square-root scale makes quiet input visible across batches.
            const top = mid * (1 - Math.sqrt(high));
            const bottom = mid * (1 + Math.sqrt(-low));
            ctx.fillRect(x++, top, 1, Math.max(1, bottom - top));
        }
    }
    function reset() {
        clearTimeout(timer);
        history.length = 0;
        if (!panel.hidden) {
            draw();
            label.textContent = "未收到采样，请检查识别状态和麦克风权限。";
        }
    }
    button.onclick = () => {
        panel.hidden = !panel.hidden;
        button.setAttribute("aria-expanded", String(!panel.hidden));
        reset();
    };
    return {reset, samples(pcm, channels) {
        if (panel.hidden) return;
        const columns = envelope(pcm, channels);
        history.push(...columns);
        history.splice(0, Math.max(0, history.length - canvas.width));
        draw();
        const peak = Math.max(...columns.map(([low, high]) => Math.max(-low, high)));
        label.textContent = peak ? "收到声音 · 峰值 " + Math.round(20 * Math.log10(peak)) + " dBFS"
            : "收到采样 · 本段静音";
        clearTimeout(timer);
        timer = setTimeout(reset, 1000);
    }};
}
