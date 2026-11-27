export function pairs(source, impulse) {
    return Array.from({length:Math.max(source.channels.length,impulse.channels.length)}, (_,i) => [source.channels[i] ?? source.channels[0], impulse.channels[i] ?? impulse.channels[0]]);
}
