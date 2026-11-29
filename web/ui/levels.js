const db = value => value === 0 ? '−∞' : (20*Math.log10(value)).toFixed(1);
export function describeLevels(output, sections) {
    output.textContent = sections.flatMap(({label,metrics}) =>
        metrics.map((m,i) => `${label} · Channel ${i+1} · Peak ${db(m.peak)} dBFS · RMS ${db(m.rms)} dBFS · ${m.over} overrange samples`)
    ).join('\n');
}
