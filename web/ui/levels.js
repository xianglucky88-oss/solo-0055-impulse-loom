const db = value => value === 0 ? '−∞' : (20*Math.log10(value)).toFixed(1);
const names = {FL:'FL',FR:'FR',FC:'FC',LFE:'LFE',BL:'BL',BR:'BR',SL:'SL',SR:'SR'};
export function describeLevels(output, metrics, layout = []) {
    output.textContent = metrics.map((m,i) => {
        const tag = names[layout[i]] ? `${names[layout[i]]} · ` : '';
        return `${tag}Channel ${i+1} · Peak ${db(m.peak)} dBFS · RMS ${db(m.rms)} dBFS · ${m.over} overrange samples`;
    }).join('\n');
}
