import {clip, rate} from './clip.js';
import {prepareImpulse} from './prepare.js';
import {pairs} from './routing.js';
import {convolve} from './convolve.js';
import {wetDry} from './wet-dry.js';
import {applyGain} from './gain.js';
import {measure} from './measure.js';
import {toHallRate} from './resample.js';

export function render(source, impulse, settings) {
    if (source.sampleRate !== rate || impulse.sampleRate !== rate) throw new Error('Source and impulse must sit on the 48 kHz master axis.');
    const kernel = prepareImpulse(impulse, settings);
    const delay = Math.round(settings.delay*rate/1000);
    const mix = pairs(source,kernel).map(([dry,ir]) => wetDry(dry,convolve(dry,ir),settings.blend/100,delay));
    const master = applyGain(clip(mix,rate),settings.gain);
    const hall = toHallRate(master);
    return {master,hall,kernel,metrics:{master:measure(master),hall:measure(hall)}};
}
