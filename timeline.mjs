export function currentLines(cues, position, elapsed, offset, radius) {
    const time = position + elapsed + offset;
    const next = cues.findIndex(cue => cue.a > time);
    const i = (next < 0 ? cues.length : next) - 1;
    const current = i >= 0 && cues[i].b > time ? cues[i] : null;
    const after = i + 1;
    const before = current ? i : after;
    return {
        current,
        previous: cues.slice(Math.max(0, before - radius), before),
        next: cues.slice(after, after + radius)
    };
}

export function playbackAfterMatch(current, match) {
    if (!match?.track) return current;
    if (current?.library === match.library && current.track === match.track) {
        if (!match.fresh) return current;
        return {...match, cues:current.cues};
    }
    return match;
}
