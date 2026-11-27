const db = value => value === 0 ? '−∞' : (20*Math.log10(value)).toFixed(1);
export function describeLevels(output, metrics) {
    output.textContent = metrics.map((m,i) => `Channel ${i+1} · Peak ${db(m.peak)} dBFS · RMS ${db(m.rms)} dBFS · ${m.over} overrange samples`).join('\n');
}
