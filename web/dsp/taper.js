import {clip} from './clip.js';

export function taperImpulse(impulse, endFadeMs) {
    const length = Math.min(impulse.frames, Math.round(endFadeMs*impulse.sampleRate/1000));
    return clip(impulse.channels.map(input => {
        const output = input.slice();
        for (let i = 0; i < length; i++) output[output.length - length + i] *= length === 1 ? 0 : .5+.5*Math.cos(Math.PI*i/(length-1));
        return output;
    }), impulse.sampleRate, impulse.zero ?? 0);
}
