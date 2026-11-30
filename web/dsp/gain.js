import {clip} from './clip.js';

export function applyGain(input, decibels) {
    const gain = 10**(decibels/20);
    return clip(input.channels.map(channel => channel.map(sample => sample*gain)), input.sampleRate, input.zero ?? 0);
}
