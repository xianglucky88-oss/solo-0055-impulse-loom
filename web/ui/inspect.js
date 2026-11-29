import {inspectWav} from '../dsp/wav-reader.js';
import {fromAudioBuffer} from '../dsp/resample.js';
import {audioContext} from './context.js';

// Re-open a delivered WAV in a fresh workbench. Audio decoding and record
// recovery are independent: a damaged or missing record only disables the
// record view, the decodable audio still opens.
export async function openMixWav(file) {
    const data = new Uint8Array(await file.arrayBuffer());
    const info = inspectWav(data);
    if (!info.wav) throw new Error('Choose a WAV file written by Impulse Loom.');
    let clip;
    try {
        const buffer = await audioContext().decodeAudioData(data.slice().buffer);
        clip = fromAudioBuffer(buffer);
    } catch {
        throw new Error('The audio in this WAV could not be decoded.');
    }
    return {info, clip};
}
