import {fromAudioBuffer} from '../dsp/resample.js';
import {decodeFloatWav, wavInfo} from '../dsp/wav.js';
import {rate} from '../dsp/clip.js';
import {audioContext} from './context.js';

const LIMIT = 16 * 1024 * 1024;
// A handoff tail can legitimately exceed the 8-second program limit, so float
// WAVs are read directly and keep their full frame count.
const HANDOFF_BYTES = 256 * 1024 * 1024;

export async function readSound(file) {
    if (file.size > LIMIT) throw new Error('Choose an audio file under 16 MiB.');
    const buffer = await audioContext().decodeAudioData(await file.arrayBuffer());
    return fromAudioBuffer(buffer);
}

export async function readHandoff(file) {
    if (file.size > HANDOFF_BYTES) throw new Error('Choose a handoff WAV under 256 MiB.');
    const bytes = await file.arrayBuffer();
    const info = wavInfo(bytes);
    if (!info?.float) throw new Error('Handoff files must be 32-bit IEEE float WAV.');
    if (info.sampleRate !== rate) throw new Error(`Handoff WAV must be ${rate} Hz.`);
    return decodeFloatWav(bytes);
}
