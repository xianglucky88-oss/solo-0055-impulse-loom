export function pairIndices(source, impulse) {
    const outputs = Math.max(source.channels.length, impulse.channels.length);
    return Array.from({length:outputs}, (_,i) => [
        Math.min(i, source.channels.length - 1),
        Math.min(i, impulse.channels.length - 1)
    ]);
}

export function pairs(source, impulse) {
    return pairIndices(source, impulse).map(([s, i]) => [source.channels[s], impulse.channels[i]]);
}
