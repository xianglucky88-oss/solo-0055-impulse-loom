import {clip, rate, hallRate} from './clip.js';

// Kaiser-windowed sinc filter banks, one coefficient set per fractional phase,
// each normalized to unity DC gain so resampling adds no delay or level drift.
function besselI0(x) {
    let result = 1, term = 1;
    const y = x*x/4;
    for (let k = 1; k < 40; k++) { term *= y/(k*k); result += term; }
    return result;
}
const sinc = x => x === 0 ? 1 : Math.sin(Math.PI*x)/(Math.PI*x);
function filterBank(inRate, outRate, half, beta) {
    const gcd = (a, b) => b ? gcd(b, a%b) : a;
    const g = gcd(inRate, outRate);
    const step = outRate/g, period = inRate/g;
    const cutoff = .5*Math.min(1, outRate/inRate);
    const window = besselI0(beta);
    const bank = [];
    for (let phase = 0; phase < step; phase++) {
        const frac = phase/step;
        const coeffs = new Float64Array(2*half+1);
        let sum = 0;
        for (let j = -half; j <= half; j++) {
            const u = frac-j;
            const w = Math.abs(u) <= half ? besselI0(beta*Math.sqrt(Math.max(0, 1-(u/half)**2)))/window : 0;
            const h = 2*cutoff*sinc(2*cutoff*u)*w;
            coeffs[j+half] = h;
            sum += h;
        }
        for (let j = 0; j < coeffs.length; j++) coeffs[j] /= sum;
        bank.push(coeffs);
    }
    return {bank, step, period, half};
}
const filters = new Map();
function filterFor(inRate, outRate) {
    const key = `${inRate}/${outRate}`;
    if (!filters.has(key)) filters.set(key, filterBank(inRate, outRate, outRate > inRate ? 64 : 96, 9));
    return filters.get(key);
}
function resampleChannel(input, filter, frames) {
    const {bank, step, period, half} = filter;
    const output = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
        const t = i*period;
        const base = Math.floor(t/step);
        const coeffs = bank[t-base*step];
        const lo = Math.max(-half, -base), hi = Math.min(half, input.length-1-base);
        let sum = 0;
        for (let j = lo; j <= hi; j++) sum += input[base+j]*coeffs[j+half];
        output[i] = sum;
    }
    return output;
}
function resample(sound, outRate) {
    const filter = filterFor(sound.sampleRate, outRate);
    const frames = Math.ceil(sound.frames*outRate/sound.sampleRate);
    return clip(sound.channels.map(channel => resampleChannel(channel, filter, frames)), outRate);
}

// Imported sound joins the 48 kHz master axis; 48 kHz material passes through untouched.
export function toMasterRate(sound) {
    return sound.sampleRate === rate ? sound : resample(sound, rate);
}

// The hall edition keeps only what 24 kHz can carry, taken from the post-gain,
// pre-clip master mix, and covers every 24 kHz instant inside the master duration.
export function toHallRate(master) {
    return master.sampleRate === hallRate ? master : resample(master, hallRate);
}
