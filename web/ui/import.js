import {fromAudioBuffer} from '../dsp/resample.js';
import {audioContext} from './context.js';

export async function readSound(file, targetRate) {
    if (file.size > 16 * 1024 * 1024) throw new Error('Choose an audio file under 16 MiB.');
    const buffer = await audioContext().decodeAudioData(await file.arrayBuffer());
    return fromAudioBuffer(buffer, targetRate);
}
