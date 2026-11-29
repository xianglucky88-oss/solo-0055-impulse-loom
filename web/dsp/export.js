import {clip} from './clip.js';
import {pcm16} from './pcm16.js';

// Quantize a float mix once; the same integers drive both the WAV export and audition.
export function exportPcm(mix) {
    return {sampleRate: mix.sampleRate, frames: mix.frames,
        channels: mix.channels.map(channel => {
            const ints = new Int16Array(mix.frames);
            for (let i = 0; i < mix.frames; i++) ints[i] = pcm16(channel[i]);
            return ints;
        })};
}

// Audition clip at the exported PCM16 levels.
export function pcmLevel(pcm) {
    return clip(pcm.channels.map(channel => {
        const floats = new Float32Array(pcm.frames);
        for (let i = 0; i < pcm.frames; i++) floats[i] = channel[i]/32768;
        return floats;
    }), pcm.sampleRate);
}
