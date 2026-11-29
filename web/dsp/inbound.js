import {maxSeconds, rate} from './clip.js';
import {decodeWav} from './wav.js';
import {toMasterRate} from './resample.js';

export const maxBytes = 16*1024*1024;

// Single import entry: PCM16 WAV at 44.1 or 48 kHz, mono or stereo,
// at most 16 MiB and 8 seconds, normalized onto the 48 kHz master axis.
export function inbound(buffer, bytes = buffer.byteLength) {
    if (bytes > maxBytes) throw new Error('Choose an audio file under 16 MiB.');
    const sound = decodeWav(buffer);
    if (![44100, 48000].includes(sound.sampleRate)) throw new Error('Use 44.1 or 48 kHz audio.');
    const master = toMasterRate(sound);
    if (master.frames > maxSeconds*rate) throw new Error(`Audio must be ${maxSeconds} seconds or shorter.`);
    return master;
}
