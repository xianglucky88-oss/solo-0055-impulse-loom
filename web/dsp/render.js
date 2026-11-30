import {clip} from './clip.js';
import {prepareImpulse} from './prepare.js';
import {pairs} from './routing.js';
import {convolve} from './convolve.js';
import {wetDry} from './wet-dry.js';
import {applyGain} from './gain.js';
import {measure} from './measure.js';

// Render the floating-point mix. `result` is the post-output-gain master; it is
// kept in floating point so peak repair can work on the exact levels the night
// shift receives in the handoff WAV.
export function render(source, impulse, settings) {
    if (source.sampleRate !== impulse.sampleRate) throw new Error('Sample rates must match.');
    const kernel = prepareImpulse(impulse, settings);
    const delay = Math.round(settings.delay*source.sampleRate/1000);
    const mix = pairs(source,kernel).map(([dry,ir]) => wetDry(dry,convolve(dry,ir),settings.blend/100,delay));
    const result = applyGain(clip(mix,source.sampleRate),settings.gain);
    return {result, master: result, kernel, metrics:measure(result)};
}

export const renderMaster = render;
