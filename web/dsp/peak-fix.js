import {clip} from './clip.js';

const EPSILON = 1e-12;
// The repaired master is held in double precision, so only a relative rounding
// margin is needed to keep a peak that lands exactly on the ceiling from
// evaluating a hair above it. A frame already within the ceiling keeps gain 1.
const SAFETY = 1 - 1e-12;

function parseRegion(region, index) {
    let start;
    let end;
    if (Array.isArray(region)) {
        [start, end] = region;
    } else if (region && typeof region === 'object') {
        ({start, end} = region);
    } else {
        throw new Error(`Peak region ${index + 1} must be a [start, end) pair.`);
    }
    return {start, end};
}

// Regions are program-frame ranges with an inclusive start and an exclusive end.
// They may overlap or touch; only their union matters for repair.
export function normalizeRegions(regions, frames) {
    if (regions == null) return [];
    if (!Number.isInteger(frames) || frames < 0) throw new Error('Peak regions need a frame count.');
    let list = regions;
    if (!Array.isArray(list)) list = [list];
    if (list.length > 0 && list.every(value => typeof value === 'number')) {
        if (list.length % 2) throw new Error('Peak regions must pair each start with an end.');
        list = Array.from({length: list.length / 2}, (_, i) => [list[i * 2], list[i * 2 + 1]]);
    }
    const parsed = list.map((region, index) => {
        const {start, end} = parseRegion(region, index);
        if (!Number.isInteger(start) || !Number.isInteger(end)) {
            throw new Error(`Peak region ${index + 1} must use whole frames.`);
        }
        if (start < 0 || end > frames || end <= start) {
            throw new Error(`Peak region ${index + 1} must satisfy 0 <= start < end <= ${frames}.`);
        }
        return {start, end};
    });
    parsed.sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [];
    for (const region of parsed) {
        const last = merged[merged.length - 1];
        if (last && region.start <= last.end) last.end = Math.max(last.end, region.end);
        else merged.push({...region});
    }
    return merged;
}

const regionPattern = /^\s*\[?\s*(-?\d+)\s*(?:-|–|—|:|,|\s)\s*(-?\d+)\s*\)?\s*$/;

// UI helper: "1200-2400, 2400:3100" -> [{start, end}, ...].
export function parseRegionText(text, frames) {
    if (Array.isArray(text) || (text && typeof text === 'object')) return normalizeRegions(text, frames);
    const source = String(text ?? '').trim();
    if (!source) return [];
    const regions = source
        .split(/[;|\n]+/)
        .flatMap(part => part.split(/\s*,\s*/))
        .filter(Boolean)
        .map((part, index) => {
            const match = regionPattern.exec(part);
            if (!match) throw new Error(`Peak region ${index + 1} should look like start-end.`);
            return {start: Number(match[1]), end: Number(match[2])};
        });
    return normalizeRegions(regions, frames);
}

function checkOption(value, name, min, max, {allowMin = false} = {}) {
    const lowOk = allowMin ? value >= min : value > min;
    if (!Number.isFinite(value) || !lowOk || value > max) {
        const low = allowMin ? `at least ${min}` : `greater than ${min}`;
        throw new Error(`${name} must be ${low} and at most ${max}.`);
    }
    return value;
}

export function readPeakSettings(options = {}) {
    const ceiling = options.ceiling ?? options.peakCeiling ?? options.maxPeak
        ?? options.fullScale ?? options.limit ?? options.peak;
    const minGain = options.minGain ?? options.minimumGain ?? options.lowestGain
        ?? options.minMultiplier ?? options.minFactor ?? options.min;
    const maxStep = options.maxStep ?? options.maxGainStep ?? options.maxChange
        ?? options.maxDelta ?? options.maxSlope ?? options.step;
    checkOption(ceiling, 'Peak ceiling (fraction of full scale)', 0, 1);
    checkOption(minGain, 'Minimum gain', 0, 1);
    if (!Number.isFinite(maxStep) || maxStep <= 0) throw new Error('Maximum gain change per frame must be greater than 0.');
    return {ceiling, minGain, maxStep};
}

function masterFrames(master) {
    if (!master || !Array.isArray(master.channels) || master.channels.length === 0) {
        throw new Error('A floating-point master is required.');
    }
    if (![1, 2].includes(master.channels.length)) throw new Error('The floating-point master must be mono or stereo.');
    const frames = master.channels[0]?.length ?? 0;
    if (master.channels.some(channel => channel.length !== frames)) throw new Error('Master channels must be the same length.');
    return frames;
}

function framePeaks(channels, frames) {
    const peak = new Float64Array(frames);
    for (const channel of channels) {
        for (let i = 0; i < frames; i++) {
            const magnitude = Math.abs(channel[i]);
            if (magnitude > peak[i]) peak[i] = magnitude;
        }
    }
    return peak;
}

function regionLabel(start, end, frames) {
    return `[${start}, ${end}) of ${frames} frames`;
}

// Build the highest per-frame gain envelope that:
// - is exactly 1 outside the union of the repair regions,
// - keeps every channel's magnitude at or below the ceiling inside them,
// - stays between minGain and 1,
// - changes by at most maxStep between adjacent frames, including region edges.
//
// Inside a region the ceiling gives an upper bound per frame. The largest
// Lipschitz envelope below those bounds is their min-plus smoothing. Reaching it
// from the untouched frame outside the region also imposes a lower bound on the
// gain; when that lower bound is above the smoothed envelope, the region is too
// narrow to suppress the peak in time and no finished output can be produced.
export function solveGains(master, options = {}) {
    const frames = masterFrames(master);
    const regions = normalizeRegions(options.regions ?? options.zones ?? options.peakRegions, frames);
    const peaks = framePeaks(master.channels, frames);
    const gains = new Float64Array(frames).fill(1);
    const inRegion = new Uint8Array(frames);

    if (regions.length === 0) {
        return {
            gains, regions, peaks, inRegion,
            ceiling: options.ceiling ?? 1,
            minGain: options.minGain ?? 0,
            maxStep: options.maxStep ?? 1,
            repaired: false,
        };
    }

    const {ceiling, minGain, maxStep} = readPeakSettings(options);
    const upper = new Float64Array(frames).fill(1);

    for (const {start, end} of regions) {
        for (let i = start; i < end; i++) {
            inRegion[i] = 1;
            let needed = 1;
            if (peaks[i] > ceiling) {
                const exact = ceiling / peaks[i];
                if (exact < minGain) {
                    throw new Error(
                        `Frame ${i} peaks at ${peaks[i].toFixed(6)} of full scale and needs gain ${exact.toFixed(6)} ` +
                        `to stay under a ${(ceiling * 100).toFixed(2)}% ceiling, below the minimum gain ${minGain}.`
                    );
                }
                needed = Math.max(minGain, (ceiling * SAFETY) / peaks[i]);
            }
            upper[i] = Math.min(1, needed);
        }
    }

    for (const {start, end} of regions) {
        for (let i = start; i < end; i++) gains[i] = upper[i];
        for (let i = start + 1; i < end; i++) gains[i] = Math.min(gains[i], gains[i - 1] + maxStep);
        for (let i = end - 2; i >= start; i--) gains[i] = Math.min(gains[i], gains[i + 1] + maxStep);
    }

    for (const {start, end} of regions) {
        for (let i = start; i < end; i++) {
            const rampIn = start > 0 ? 1 - maxStep * (i - start + 1) : 0;
            const rampOut = end < frames ? 1 - maxStep * (end - i) : 0;
            const required = Math.max(minGain, rampIn, rampOut);
            if (gains[i] + EPSILON >= required) continue;
            if (upper[i] + EPSILON < minGain) {
                throw new Error(
                    `Frame ${i} peaks at ${peaks[i].toFixed(6)} of full scale and must stay under a ` +
                    `${(ceiling * 100).toFixed(2)}% ceiling, which needs gain ${upper[i].toFixed(6)} — below the ` +
                    `minimum gain ${minGain}.`
                );
            }
            if (gains[i] + EPSILON < minGain) {
                throw new Error(
                    `Cannot produce a finished output: suppressing the peak in peak region ` +
                    `${regionLabel(start, end, frames)} would force gain ${gains[i].toFixed(6)} at frame ${i}, ` +
                    `below the minimum gain ${minGain}. Widen the region or lower the minimum gain.`
                );
            }
            throw new Error(
                `Cannot produce a finished output: peak region ${regionLabel(start, end, frames)} is too narrow to ` +
                `reach gain ${gains[i].toFixed(6)} at frame ${i} and return to unity while changing by at most ` +
                `${maxStep} per frame (it can only reach ${required.toFixed(6)}). Widen the region or raise the ` +
                `per-frame change limit.`
            );
        }
    }

    return {gains, regions, peaks, inRegion, ceiling, minGain, maxStep, repaired: true};
}

export function applyGains(master, gains) {
    const frames = masterFrames(master);
    if (!gains || gains.length !== frames) throw new Error('Gain envelope must match the master frame count.');
    // Keep the repaired samples in double precision. The result is only used to
    // quantize PCM16 (the handoff float master stays untouched), so avoiding a
    // float32 round keeps a peak that lands exactly on the ceiling from
    // rounding above it.
    const channels = master.channels.map(channel => {
        const output = new Float64Array(frames);
        for (let i = 0; i < frames; i++) output[i] = channel[i] * gains[i];
        return output;
    });
    return clip(channels, master.sampleRate);
}

// Repair a floating-point master. The returned `output` is still floating point;
// callers quantize it with the workbench's existing PCM16 rule before audition
// and saving so both use exactly the same samples. `master` is never modified,
// so a new region set always starts again from the original post-gain mix.
export function fixPeaks(master, options = {}) {
    const solved = solveGains(master, options);
    const output = applyGains(master, solved.gains);
    return {...solved, output, result: output, master};
}

export const repairPeaks = fixPeaks;
export const solvePeakGains = solveGains;
