const onOff = value => value ? 'on' : 'off';

// Render the recovered production record, or a single unavailable notice.
// All values are inserted via textContent so record text is never treated
// as markup.
export function showRecord(element, info) {
    element.replaceChildren();
    if (!info.recordAvailable) {
        const note = document.createElement('p');
        note.className = 'record-unavailable';
        note.textContent = 'Production record unavailable';
        element.append(note);
        return;
    }
    const r = info.record;
    const rows = [
        ['Source', `${r.source.name} · ${r.source.id}`],
        ['Room response', `${r.room.name} · ${r.room.id}`],
        ['Trimmed frames', `[${r.trim.startFrame}, ${r.trim.endFrame}) @ ${r.sampleRate} Hz`],
        ['Tail fade', `${r.fadeFrames} frame${r.fadeFrames === 1 ? '' : 's'}`],
        ['Remove DC', onOff(r.removeDC)],
        ['Pre-delay', `${r.preDelayMs} ms`],
        ['Wet / dry', `${r.wetPercent}% wet`],
        ['Output gain', `${r.outputGainDb} dB`]
    ];
    const title = document.createElement('p');
    title.className = 'record-title';
    title.textContent = `Production record · format v${r.version}`;
    const list = document.createElement('dl');
    for (const [label, value] of rows) {
        const term = document.createElement('dt');
        term.textContent = label;
        const detail = document.createElement('dd');
        detail.textContent = value;
        list.append(term, detail);
    }
    element.append(title, list);
}
