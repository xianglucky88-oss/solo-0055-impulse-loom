import {fromAudioBuffer} from '../dsp/resample.js';
import {audioContext} from './context.js';
import {withIdentity} from '../dsp/identity.js';

// The identifier is derived from the raw file bytes before decoding, so the
// same renamed file keeps its id and different contents always differ.
export async function readSound(file) {
    if (file.size > 16 * 1024 * 1024) throw new Error('Choose an audio file under 16 MiB.');
    const data = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', data);
    const hex = Array.from(new Uint8Array(digest))
        .map(byte => byte.toString(16).padStart(2, '0'))
        .join('');
    const buffer = await audioContext().decodeAudioData(data);
    return withIdentity(fromAudioBuffer(buffer), `sha256:${hex}`, file.name);
}
