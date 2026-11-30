import {clip} from './clip.js';

export function removeDC(impulse) {
    return clip(impulse.channels.map(input => {
        let total = 0;
        for (const x of input) total += x;
        const mean = total / input.length;
        return input.map(x => x - mean);
    }), impulse.sampleRate, impulse.zero ?? 0);
}
