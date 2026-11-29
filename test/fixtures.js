import {clip, rate} from '../web/dsp/clip.js';
import {pcm16} from '../web/dsp/pcm16.js';

export const SECOND = rate; // 24000 frames
// Room settings shared by the streaming scenarios: no trim/fade/DC so the
// prepared impulse keeps its full length and its non-zero end.
export const SETTINGS = {start: 0, end: 0, fade: 0, blend: 50, delay: 30, gain: 0, dc: false};

function lcg(seed) {
    let state = seed >>> 0;
    return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// ~8 s stereo program. Distinct inharmonic transients every half second plus
// a slow unique amplitude contour make every frame identifiable, so a dropped
// or replayed frame shifts the whole sequence and is trivially detectable.
export function makeSource() {
    const frames = 191520; // 7.98 s
    const left = new Float32Array(frames), right = new Float32Array(frames);
    const rand = lcg(20261128);
    for (let k = 0; k < 16; k++) {
        const onset = Math.round((k*0.5 + 0.03*(k % 3))*rate);
        const freq = 137 + 29*k + 211*(k % 5);
        const amp = 0.16 + 0.023*(k % 5);
        const decay = 5.5 + (k % 4);
        const phase = rand()*6.283;
        for (let i = onset; i < frames; i++) {
            const t = (i - onset)/rate;
            const env = Math.min(1, t*700)*Math.exp(-t*decay);
            const v = amp*env*(Math.sin(2*Math.PI*freq*t + phase) + 0.41*Math.sin(2*Math.PI*freq*1.73*t));
            left[i] += v;
            right[i] += v*0.87 + 0.13*amp*env*Math.sin(2*Math.PI*freq*2.31*t + phase);
        }
    }
    // slow contour so even steady regions encode their position
    for (let i = 0; i < frames; i++) {
        const t = i/rate;
        const contour = 0.05*Math.sin(2*Math.PI*0.31*t + 1.7*Math.sin(2*Math.PI*0.07*t));
        left[i] += contour;
        right[i] += contour*0.9;
    }
    let peak = 0;
    for (let i = 0; i < frames; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    const scale = 0.9/peak; // dry peak stays under full scale
    for (let i = 0; i < frames; i++) { left[i] *= scale; right[i] *= scale; }
    return clip([left, right]);
}

// ~8 s stereo room response: a direct tap, a few early reflections and a long
// decaying noise tail that stays non-zero through the final sample. Scaled so
// each channel sums to |ir| <= 1 after preparation.
export function makeImpulse() {
    const frames = 191994; // ~8 s, deliberately not a round number
    const channels = [11, 29].map(seed => {
        const rand = lcg(seed);
        const out = new Float32Array(frames);
        out[0] = 0.31;
        for (const [ms, gain] of [[17, 0.12], [53, -0.08], [121, 0.05]])
            out[Math.round(ms*rate/1000 + seed)] += gain;
        for (let i = Math.round(0.006*rate); i < frames; i++)
            out[i] += (rand()*2 - 1)*0.5*Math.exp(-1.2*i/rate);
        return out;
    });
    for (const channel of channels) {
        let sum = 0;
        for (const value of channel) sum += Math.abs(value);
        const scale = 0.8/sum;
        for (let i = 0; i < channel.length; i++) channel[i] *= scale;
    }
    return clip(channels);
}

export function quantize(channels) {
    return channels.map(samples => {
        const codes = new Int16Array(samples.length);
        for (let i = 0; i < samples.length; i++) codes[i] = pcm16(samples[i]);
        return codes;
    });
}

// Largest per-frame per-channel PCM16 code difference between two clips.
export function maxCodeDiff(a, b) {
    let max = 0;
    const qa = quantize(a.channels), qb = quantize(b.channels);
    for (let c = 0; c < qa.length; c++)
        for (let i = 0; i < qa[c].length; i++) {
            const diff = Math.abs(qa[c][i] - qb[c][i]);
            if (diff > max) max = diff;
        }
    return max;
}
