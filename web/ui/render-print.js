import {measure} from '../dsp/measure.js';
import {normalizeRegions, readPeakSettings, fixPeaks} from '../dsp/peak-fix.js';
import {quantize, pcmToFloat} from '../dsp/quantize.js';

function framesOf(master) {
    return master?.channels?.[0]?.length ?? 0;
}

function ensureMaster(source) {
    if (!source || !Array.isArray(source.channels) || source.channels.length === 0) {
        throw new Error('Render a floating-point master before fixing peaks.');
    }
    return source;
}

function buildPrint(master, peak, kernel) {
    const pcm = quantize(peak.output);
    return {
        master,
        float: peak.output,
        pcm,
        result: pcmToFloat(pcm),
        metrics: measure(peak.output),
        kernel,
        peak,
        repaired: true,
    };
}

// Build one finished version from the untouched float master: the same
// quantize() result feeds both playback and WAV saving. Metrics stay on the
// float samples so overrange remains visible before quantization clamps it.
export function makeDirectPrint(master, kernel, metrics) {
    const base = ensureMaster(master);
    const pcm = quantize(base);
    return {
        master: base,
        float: base,
        pcm,
        result: pcmToFloat(pcm),
        metrics: metrics ?? measure(base),
        kernel,
        peak: undefined,
        repaired: false,
    };
}

// Repair the original float master and return the finished PCM16 version.
// `master` is never mutated, so redoing a repair or changing regions always
// starts over from the post-gain float mix.
export function makeRepairedPrint(master, options, kernel) {
    const base = ensureMaster(master);
    const frames = framesOf(base);
    const regions = normalizeRegions(options.regions, frames);
    if (regions.length === 0) throw new Error('Circle at least one frame region to fix peaks.');
    const limits = readPeakSettings(options);
    const peak = fixPeaks(base, {...limits, regions});
    return {peak, print: buildPrint(base, peak, kernel)};
}

export {measure, quantize, pcmToFloat};
