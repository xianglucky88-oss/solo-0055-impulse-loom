const db = value => value === 0 ? '−∞' : (20*Math.log10(value)).toFixed(1);

export function describeLevels(output, metrics, plan) {
    const lines = metrics.map((m,i) => `Channel ${i+1} · Peak ${db(m.peak)} dBFS · RMS ${db(m.rms)} dBFS · ${m.over} overrange samples`);
    if (plan?.segments?.length) {
        for (const segment of plan.segments) {
            lines.push(`Strike ${segment.index + 1} · ${segment.gap} empty frame${segment.gap === 1 ? '' : 's'} · retain ${segment.retain.toFixed(3)} · pre-echo ${segment.preEchoStart}…${segment.preEchoEnd}`);
        }
    }
    if (plan?.regions?.length) {
        for (const region of plan.regions) {
            const state = region.active ? (region.compliant ? 'ok' : 'over') : 'off';
            lines.push(`Protect ${region.start}…${region.end} · peak ${region.peak.toFixed(4)} ≤ ${region.ceiling} · ${state}`);
        }
    }
    if (plan && !plan.feasible) {
        lines.push(`No compliant landing. Regions kept together block every option: ${plan.conflict.join(', ')}.`);
    }
    output.textContent = lines.join('\n');
}
