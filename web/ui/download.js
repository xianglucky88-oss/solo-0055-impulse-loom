import {encodeWav} from '../dsp/wav.js';

export function download(clip, {cueFrame, filename = 'impulse-loom.wav'} = {}) {
    const url = URL.createObjectURL(new Blob([encodeWav(clip,{cueFrame})],{type:'audio/wav'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}
