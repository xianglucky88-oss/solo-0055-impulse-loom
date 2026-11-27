import {encodeWav} from '../dsp/wav.js';

export function download(clip) {
    const url = URL.createObjectURL(new Blob([encodeWav(clip)],{type:'audio/wav'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'impulse-loom.wav';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}
