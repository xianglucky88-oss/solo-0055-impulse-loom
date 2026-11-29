import {clip} from './clip.js';
import {prepareImpulse} from './prepare.js';
import {pairs} from './routing.js';
import {convolve} from './convolve.js';
import {wetDry} from './wet-dry.js';
import {applyGain} from './gain.js';
import {measure} from './measure.js';
import {buildRecord} from './record.js';

export function render(source, impulse, settings) {
    if (source.sampleRate !== impulse.sampleRate) throw new Error('Sample rates must match.');
    if (!source.identity || !impulse.identity) throw new Error('Materials must carry stable identities.');
    const kernel = prepareImpulse(impulse, settings);
    const delay = Math.round(settings.delay*source.sampleRate/1000);
    const mix = pairs(source,kernel).map(([dry,ir]) => wetDry(dry,convolve(dry,ir),settings.blend/100,delay));
    const result = applyGain(clip(mix,source.sampleRate),settings.gain);
    const record = buildRecord({source, impulse, settings, kernel});
    return {result,kernel,metrics:measure(result),record};
}
