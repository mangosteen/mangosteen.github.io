export function currentLines(cues, position, elapsed, offset) {
    const time = position + elapsed + offset;
    const next = cues.findIndex(cue => cue.a > time);
    const i = (next < 0 ? cues.length : next) - 1;
    const current = i >= 0 && cues[i].b > time ? cues[i] : null;
    return {current, previous:cues[current ? i - 1 : i], next:cues[next]};
}

export function playbackAfterMatch(current, match) {
    if (!match?.track) return current;
    if (current?.library === match.library && current.track === match.track) {
        if (!match.fresh) return current;
        return {...match, cues:current.cues};
    }
    return match;
}
