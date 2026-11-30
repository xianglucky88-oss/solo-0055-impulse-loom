const db = value => value === 0 ? '−∞' : (20*Math.log10(value)).toFixed(1);
export function describeLevels(output, metrics) {
    output.textContent = metrics.map((m,i) => `Channel ${i+1} · Peak ${db(m.peak)} dBFS · RMS ${db(m.rms)} dBFS · ${m.over} overrange samples`).join('\n');
}

// Peaks of the repaired float master inside the circled union. The ceiling only
// applies there; frames outside are left exactly as they were in the master.
function peaksInside(peak) {
    const metrics = peak.master.channels.map(() => 0);
    for (const {start, end} of peak.regions) {
        for (let i = start; i < end; i++) {
            peak.output.channels.forEach((channel, c) => {
                metrics[c] = Math.max(metrics[c], Math.abs(channel[i]));
            });
        }
    }
    return metrics;
}

// Report the union the operator circled, the gain actually reached, and whether
// every channel is at or below the ceiling before quantization.
export function describePeakFix(output, peak) {
    if (!peak) { output.textContent = ''; return; }
    const frames = peak.regions.reduce((total, region) => total + region.end - region.start, 0);
    let low = 1;
    let high = 1;
    for (const gain of peak.gains) { low = Math.min(low, gain); high = Math.max(high, gain); }
    const inside = peaksInside(peak);
    const worst = inside.length ? Math.max(...inside) : 0;
    output.textContent = [
        `Regions: ${peak.regions.map(r => `[${r.start}, ${r.end})`).join(', ')} · ${frames} frames`,
        `Gain ${low.toFixed(6)}…${high.toFixed(6)} · ceiling ${(peak.ceiling*100).toFixed(2)}% FS · max change ${peak.maxStep}/frame`,
        worst <= peak.ceiling + 1e-9
            ? `Peaks inside the union are within the ceiling before quantization (worst ${worst.toFixed(6)}).`
            : `Peaks inside the union are still above the ceiling (worst ${worst.toFixed(6)}).`,
    ].join('\n');
}
