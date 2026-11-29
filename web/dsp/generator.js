import {clip, rate} from './clip.js';
import {rearMask} from './layout.js';

export function strike() {
    const samples = new Float32Array(rate * 2);
    for (const [when, freq] of [[.08,196],[.43,247],[.79,294],[1.29,392]]) {
        const offset = Math.round(when * rate);
        for (let i = offset; i < samples.length; i++) {
            const t = (i - offset) / rate;
            samples[i] += .58 * Math.min(1, t * 900) * Math.exp(-t * 19) * (Math.sin(2*Math.PI*freq*t) + .27*Math.sin(2*Math.PI*freq*2.76*t));
        }
    }
    return clip([samples]);
}

// Built-in 5.1 source used before a file is loaded. The five main speakers
// carry the mallet phrase; the LFE is silent, so the subwoofer content comes
// from the bass-management crossover. A short pair of late hits in the
// surrounds exercises the room tail and the final reflection.
export function surround() {
    const frames = rate * 2;
    const voice = (notes, gain, hit) => {
        const samples = new Float32Array(frames);
        for (const [when, freq] of notes) {
            const offset = Math.round(when * rate);
            for (let i = offset; i < samples.length; i++) {
                const t = (i - offset) / rate;
                samples[i] += gain * Math.min(1, t * 900) * Math.exp(-t * 19) * (Math.sin(2*Math.PI*freq*t) + .27*Math.sin(2*Math.PI*freq*2.76*t));
            }
        }
        if (hit) {
            const offset = Math.round(hit.when * rate);
            const length = Math.round(.14 * rate);
            for (let i = offset; i < samples.length && i < offset + length; i++) {
                const t = (i - offset) / rate;
                const edge = Math.min(1, (i - offset) / 24, (offset + length - i) / 240);
                samples[i] += gain * edge * Math.exp(-t * 34) * Math.sin(2*Math.PI*hit.freq*t);
            }
        }
        return samples;
    };
    const phrase = [[.08,196],[.43,247],[.79,294],[1.29,392]];
    const detuned = shift => phrase.map(([when, freq]) => [when, freq + shift]);
    return clip([
        voice(phrase, .58),
        voice(detuned(2), .58),
        voice(detuned(-49), .48),
        new Float32Array(frames),
        voice([], .3, {when:1.72, freq:523.25}),
        voice([], .3, {when:1.76, freq:659.25}),
    ], rate, {mask: rearMask, layout: ['FL','FR','FC','LFE','BL','BR'], layoutLabel: '5.1 rear'});
}
