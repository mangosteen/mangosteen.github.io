export function currentLines(cues, position, elapsed, offset, radius, holdFinalCue = false) {
    const time = position + elapsed + offset;
    const next = cues.findIndex(cue => cue.a > time);
    const i = (next < 0 ? cues.length : next) - 1;
    const hold = holdFinalCue && i === cues.length - 1;
    const current = i >= 0 && (cues[i].b > time || hold) ? cues[i] : null;
    const after = i + 1;
    const before = current ? i : after;
    return {
        current,
        remaining: current ? Math.max(0, Math.min(current.b, cues[after]?.a ?? Infinity) - time) : 0,
        previous: cues.slice(Math.max(0, before - radius), before),
        next: cues.slice(after, after + radius)
    };
}

export function playbackAfterMatch(current, match, now = performance.now()) {
    if (!match?.track) return current;
    if (match.library === "police" && match.fresh) {
        match = {...match, holdUntil: now + 2000};
    }
    if (current?.library === match.library && current.track === match.track) {
        if (!match.fresh) return current;
        return {...match, cues:current.cues};
    }
    return match;
}
