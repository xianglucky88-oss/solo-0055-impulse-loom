import {encodePcm16Wav, encodeFloatWav} from '../dsp/wav.js';
import {quantize} from '../dsp/quantize.js';

function save(buffer, filename) {
    const url = URL.createObjectURL(new Blob([buffer],{type:'audio/wav'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return {buffer, filename};
}

// Save the exact quantized PCM16 samples that were auditioned, not a
// re-quantized float copy. Accepts a finished print, a quantized PCM bundle or
// a plain float clip (quantized here with the existing rule).
export function download(print) {
    const source = print?.pcm ?? print;
    if (!source?.channels?.length) throw new Error('Nothing to save yet.');
    const pcm = source.channels[0] instanceof Int16Array ? source : quantize(source);
    return save(encodePcm16Wav(pcm), 'impulse-loom.wav');
}

export function downloadFloat(master) {
    if (!master?.channels?.length) throw new Error('No float master to save.');
    return save(encodeFloatWav(master), 'impulse-loom-handoff.wav');
}
