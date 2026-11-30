const db = value => value === 0 ? '−∞' : (20 * Math.log10(value)).toFixed(1);

/** Per-channel peak/RMS/overrange lines for the delivered film. */
export function describeLevels(output, metrics) {
    output.textContent = metrics.map((m, i) =>
        `Channel ${i + 1} · Peak ${db(m.peak)} dBFS · RMS ${db(m.rms)} dBFS · ${m.over} overrange samples`
    ).join('\n');
}

/**
 * The A/B readout. Always rendered — including while the loop is paused or
 * stopped — so both sides' interval RMS, the attenuation multiplier and its
 * decibel equivalent stay visible. When one side is silent, the match is
 * impossible and both sides stay at their manual level.
 */
export function describeAudition(output, level) {
    if (!level) { output.textContent = 'Loop intervals are empty.'; return; }
    const lines = [
        `Source RMS ${db(level.dryRms)} dBFS · Mix RMS ${db(level.wetRms)} dBFS`,
    ];
    if (!level.matchable) {
        lines.push(`Cannot match: ${level.silent === 'source' ? 'source' : 'mix'} side is silent. Both sides play at manual level.`);
    } else if (level.ratio === 1) {
        lines.push('Both sides already match · multiplier 1.00× (0.0 dB)');
    } else {
        const side = level.louder === 'source' ? 'source' : 'mix';
        lines.push(`Attenuating ${side} · multiplier ${level.ratio.toFixed(2)}× (${db(level.ratio)} dB) · peak bound P ${db(level.P)} dBFS`);
    }
    output.textContent = lines.join('\n');
}
