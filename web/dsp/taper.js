import {clip} from './clip.js';

// Number of frames the tail fade really covers. A fade longer than the
// (already trimmed) impulse is reported as the whole impulse length.
export function fadeFrames(impulse, endFadeMs) {
    const requested = Math.round(endFadeMs * impulse.sampleRate / 1000);
    return Math.min(impulse.frames, requested);
}

export function taperImpulse(impulse, endFadeMs) {
    const length = fadeFrames(impulse, endFadeMs);
    return clip(impulse.channels.map(input => {
        const output = input.slice();
        for (let i = 0; i < length; i++) output[output.length - length + i] *= length === 1 ? 0 : .5+.5*Math.cos(Math.PI*i/(length-1));
        return output;
    }), impulse.sampleRate);
}
