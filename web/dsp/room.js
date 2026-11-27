import {clip, rate} from './clip.js';

export function chamber() {
    return clip([1, 2].map(seed => {
        const samples = new Float32Array(Math.round(rate * .58));
        for (const [delay, gain] of [[0,.6],[.031,.34],[.057,-.22],[.091,.16]]) samples[Math.round(rate*(delay+(delay ? seed*.001 : 0)))]=gain;
        let random = seed;
        for (let i=Math.round(rate*.11); i<samples.length; i++) {
            random = (Math.imul(random,1664525)+1013904223) >>> 0;
            samples[i] = (random/4294967296-.5) * .11 * Math.exp(-(i/rate-.11)*9);
        }
        return samples;
    }));
}
