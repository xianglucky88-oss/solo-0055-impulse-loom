import {encodeCodes} from '../dsp/wav.js';

// Write the exact quantized codes so the saved file matches the soloed PCM.
export function download(print, name = 'impulse-loom-5.1.wav') {
    const buffer = encodeCodes(print.codes, print.result.sampleRate, print.result.mask);
    const url = URL.createObjectURL(new Blob([buffer], {type: 'audio/wav'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}
