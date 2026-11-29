import {encodeWav} from '../dsp/wav.js';

export function download(pcm, name) {
    const url = URL.createObjectURL(new Blob([encodeWav(pcm)],{type:'audio/wav'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}
