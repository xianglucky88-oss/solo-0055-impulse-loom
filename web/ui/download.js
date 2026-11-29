import {encodeWav} from '../dsp/wav.js';

export function download(clip, name = 'impulse-loom.wav') {
    const url = URL.createObjectURL(new Blob([encodeWav(clip)],{type:'audio/wav'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}
