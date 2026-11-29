import {speakerName} from '../dsp/layout.js';

export function describeLayout(output, target) {
    const names = output.layout.map(speakerName);
    target.textContent = `${output.layoutLabel} · ${names.join(', ')} · 24 kHz · 16-bit PCM`;
}

export function describeSolo(target, output, onSolo) {
    target.replaceChildren();
    output.layout.forEach((id, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = speakerName(id);
        button.title = `Solo ${speakerName(id)} (PCM as written)`;
        button.onclick = () => onSolo(index);
        target.append(button);
    });
}
