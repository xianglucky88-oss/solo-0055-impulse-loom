import {clip, rate} from './clip.js';
import {SOURCE_BUILTIN_ID, BUILTIN_SOURCE_NAME, withIdentity} from './identity.js';

export function strike() {
    const samples = new Float32Array(rate * 2);
    for (const [when, freq] of [[.08,196],[.43,247],[.79,294],[1.29,392]]) {
        const offset = Math.round(when * rate);
        for (let i = offset; i < samples.length; i++) {
            const t = (i - offset) / rate;
            samples[i] += .58 * Math.min(1, t * 900) * Math.exp(-t * 19) * (Math.sin(2*Math.PI*freq*t) + .27*Math.sin(2*Math.PI*freq*2.76*t));
        }
    }
    return withIdentity(clip([samples]), SOURCE_BUILTIN_ID, BUILTIN_SOURCE_NAME);
}
