import {rate} from './clip.js';
import {convolve} from './convolve.js';

// Bass management crossover: a linear-phase Kaiser lowpass at 100 Hz. The
// complementary highpass is formed as `input - lowpass`, so the two paths sum
// back to the unsplit signal at every frame (0 dB, in phase) and the split is
// identical for every main speaker.
export const cutoff = 100;
const taps = 801;
const attenuation = 70;

function besselI0(x) {
    let sum = 1, term = 1;
    for (let k = 1; k < 100; k++) {
        term *= (x / (2 * k)) ** 2;
        sum += term;
        if (term < 1e-16 * Math.max(1, sum)) break;
    }
    return sum;
}

export function designLowpass(sampleRate = rate, frequency = cutoff, length = taps, db = attenuation) {
    if (length % 2 === 0) throw new Error('Crossover length must be odd.');
    const center = (length - 1) / 2;
    const beta = db > 50 ? .1102 * (db - 8.7) : .5842 * (db - 21) ** .4 + .07886 * (db - 21);
    const angular = 2 * Math.PI * frequency / sampleRate;
    const denominator = besselI0(beta);
    const kernel = new Float64Array(length);
    let total = 0;
    for (let n = 0; n < length; n++) {
        const offset = n - center;
        const ideal = offset === 0 ? angular / Math.PI : Math.sin(angular * offset) / (Math.PI * offset);
        const ratio = offset / center;
        const window = besselI0(beta * Math.sqrt(Math.max(0, 1 - ratio * ratio))) / denominator;
        kernel[n] = ideal * window;
        total += kernel[n];
    }
    for (let n = 0; n < length; n++) kernel[n] /= total;
    return kernel;
}

const kernels = new Map();
export function crossoverKernel(sampleRate = rate) {
    if (!kernels.has(sampleRate)) kernels.set(sampleRate, designLowpass(sampleRate));
    return kernels.get(sampleRate);
}

export function delayOf(kernel) {
    return (kernel.length - 1) / 2;
}

// Split one signal into the subwoofer (low) and main (high) paths. The
// lowpass FIR is linear phase; its group delay is compensated so both paths
// describe the same frame indices as the unsplit mix.
export function splitComplement(signal, kernel = crossoverKernel()) {
    const delay = delayOf(kernel);
    const filtered = convolve(signal, kernel);
    const length = signal.length + delay;
    const low = new Float32Array(length);
    for (let n = 0; n < length; n++) low[n] = filtered[n + delay];
    const high = new Float32Array(length);
    for (let n = 0; n < length; n++) high[n] = (n < signal.length ? signal[n] : 0) - low[n];
    return {low, high, delay};
}

export function kernelMagnitude(kernel, frequency, sampleRate = rate) {
    let real = 0, imaginary = 0;
    const center = delayOf(kernel);
    for (let n = 0; n < kernel.length; n++) {
        const phase = 2 * Math.PI * frequency * (n - center) / sampleRate;
        real += kernel[n] * Math.cos(phase);
        imaginary -= kernel[n] * Math.sin(phase);
    }
    return Math.hypot(real, imaginary);
}
