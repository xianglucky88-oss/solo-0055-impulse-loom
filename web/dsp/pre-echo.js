// Reverse room pre-echo for stage strikes.
//
// Each struck region is convolved, per channel, with the *time-reversed*
// prepared room response.  That turns the room's decay into a swell that leads
// into the strike: the latest reflections arrive first, while every reflection
// keeps its original amplitude ratio and polarity.  Only the struck region's
// own source frames feed that pre-echo, so the original frame order and spacing
// of the performance are untouched.
//
// Per strike the user chooses a whole-number range of empty frames between the
// pre-echo's final frame and the strike's first frame, plus a minimum wet
// retention ratio.  The actual multiplier may move continuously between that
// floor and 1 and is shared by all channels of the strike.  Pre-echoes of other
// strikes may still occupy those empty frames.
//
// Dialogue protection regions live on the 24 kHz program axis and may cover
// negative frames.  They cap the signed composite wet signal (ordinary forward
// wet plus every reverse pre-echo) frame by frame and channel by channel, so
// contributions at the same frame and channel can reinforce or cancel.  The dry
// signal never enters that measurement.
//
// The gap search and the retention search are coupled, so we search the
// discrete gaps and let a small LP decide the largest compliant multipliers.
// When no combination works we return a smallest set of protection regions that
// cannot be honoured together.

import {clip} from './clip.js';
import {convolve} from './convolve.js';
import {pairIndices} from './routing.js';
import {solveLP} from './lp.js';

const GUARD = 1e-6;
const MAX_GAP_COMBINATIONS = 200000;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function validateStrikes(strikes, frames) {
    const list = (strikes ?? []).map((strike, index) => {
        const start = Math.round(strike.start);
        const end = Math.round(strike.end);
        const gapMin = Math.max(0, Math.round(strike.gapMin ?? 0));
        const gapMax = Math.max(gapMin, Math.round(strike.gapMax ?? gapMin));
        const retainMin = clamp(Number(strike.retainMin ?? strike.retain ?? 1), 0, 1);
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > frames) {
            throw new Error(`Strike ${index + 1} needs a half-open interval inside the source.`);
        }
        if (!Number.isFinite(retainMin)) throw new Error(`Strike ${index + 1} needs a retention ratio.`);
        return {start, end, gapMin, gapMax, retainMin};
    }).sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++) {
        if (list[i].start < list[i - 1].end) throw new Error('Strike intervals must not overlap.');
    }
    return list.map((strike, index) => ({...strike, index}));
}

export function validateRegions(regions) {
    return (regions ?? []).map((region, index) => {
        const start = Math.round(region.start);
        const end = Math.round(region.end);
        const ceiling = Number(region.ceiling);
        const active = region.active ?? true;
        if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) {
            throw new Error(`Protection region ${index + 1} needs a half-open interval.`);
        }
        if (!Number.isFinite(ceiling) || ceiling < 0) {
            throw new Error(`Protection region ${index + 1} needs a non-negative ceiling.`);
        }
        return {start, end, ceiling, active, index};
    });
}

function reverse(samples) {
    const output = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) output[i] = samples[samples.length - 1 - i];
    return output;
}

// reverseStrikes[i][channel] is the time-reversed convolution of strike i's dry
// region against that channel's prepared response.  Index 0 is the earliest
// pre-echo frame.
function buildReverseStrikes(source, kernel, strikes) {
    const routing = pairIndices(source, kernel);
    const reversedKernels = routing.map(([, kernelChannel]) => reverse(kernel.channels[kernelChannel]));
    return strikes.map(strike => routing.map(([sourceChannel], channel) => {
        const segment = source.channels[sourceChannel].subarray(strike.start, strike.end);
        return convolve(segment, reversedKernels[channel]);
    }));
}

function buildForwardWet(source, kernel) {
    return pairIndices(source, kernel).map(([sourceChannel, kernelChannel]) =>
        convolve(source.channels[sourceChannel], kernel.channels[kernelChannel]));
}

// A strike's pre-echo spans `region length + full response length - 1` frames
// (leading and trailing silence included) and ends `gap` frames before the
// strike's first frame.
export function preEchoGeometry(strike, gapFrames, kernelFrames) {
    const length = strike.end - strike.start + kernelFrames - 1;
    const end = strike.start - gapFrames; // exclusive
    const start = end - length;
    return {start, end, length};
}

// Enumerate empty-frame assignments, tightest total spacing first, then the
// tightest earlier strikes.  The count is bounded so a pathological range fails
// loudly instead of grinding.
function* gapCombinations(strikes) {
    const options = strikes.map(strike => {
        const values = [];
        for (let gap = strike.gapMin; gap <= strike.gapMax; gap++) values.push(gap);
        return values;
    });
    const scratch = new Array(strikes.length);
    let visited = 0;
    function* walk(index) {
        if (index === options.length) {
            if (++visited > MAX_GAP_COMBINATIONS) throw new Error('Too many empty-frame combinations; narrow a strike range.');
            yield scratch.slice();
            return;
        }
        for (const value of options[index]) { scratch[index] = value; yield* walk(index + 1); }
    }
    const all = [...walk(0)];
    all.sort((a, b) => {
        const sumA = a.reduce((total, value) => total + value, 0);
        const sumB = b.reduce((total, value) => total + value, 0);
        if (sumA !== sumB) return sumA - sumB;
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
        return 0;
    });
    yield* all;
}

function forwardAt(forwardWet, channel, frame, delay) {
    const index = frame - delay;
    const samples = forwardWet[channel];
    return index >= 0 && index < samples.length ? samples[index] : 0;
}

function reverseAt(samples, origin, frame) {
    const index = frame - origin;
    return index >= 0 && index < samples.length ? samples[index] : 0;
}

// Signed composite wet before quantisation, excluding dry.  `multipliers` may
// override the planned values for exploratory checks.
export function compositeWetAt(plan, frame, channel, multipliers = plan._multipliers) {
    const {kernelFrames} = plan;
    let value = forwardAt(plan._forwardWet, channel, frame, plan.delay);
    plan.strikes.forEach((strike, i) => {
        const geometry = preEchoGeometry(strike, plan._gaps[i], kernelFrames);
        value += multipliers[i] * reverseAt(plan._reverseStrikes[i][channel], geometry.start, frame);
    });
    return value * plan.wetScale;
}

// Frame range that can carry a non-zero composite wet sample: the union of the
// forward wet support and every strike's reverse pre-echo support, intersected
// with the region.  Scanning only this range keeps wide regions affordable.
function activeRange(state, gaps, region) {
    const {forwardWet, strikes, delay, kernel} = state;
    const forwardLength = forwardWet.length ? forwardWet[0].length : 0;
    let low = region.start;
    let high = region.end;
    if (forwardLength > 0) {
        low = Math.max(low, delay);
        high = Math.min(high, delay + forwardLength);
    }
    // Reverse supports can start well before the forward wet; widen downward.
    let reverseLow = Infinity;
    let reverseHigh = -Infinity;
    strikes.forEach((strike, i) => {
        const geometry = preEchoGeometry(strike, gaps[i], kernel.frames);
        reverseLow = Math.min(reverseLow, geometry.start);
        reverseHigh = Math.max(reverseHigh, geometry.end);
    });
    const unionLow = Math.min(forwardLength > 0 ? delay : Infinity, reverseLow);
    const unionHigh = Math.max(forwardLength > 0 ? delay + forwardLength : -Infinity, reverseHigh);
    return {
        start: Math.max(region.start, Number.isFinite(unionLow) ? unionLow : region.start),
        end: Math.min(region.end, Number.isFinite(unionHigh) ? unionHigh : region.end)
    };
}

// If the whole box of multipliers maps this frame entirely outside the ceiling
// the candidate gap assignment can never work; if it maps entirely inside, the
// row is redundant and can be dropped.  Otherwise the row constrains the LP.
function classify(constraint, floor, span, wetScale) {
    let low = constraint.base;
    let high = constraint.base;
    for (let i = 0; i < constraint.coeffs.length; i++) {
        const atFloor = constraint.coeffs[i] * floor[i];
        const atOne = constraint.coeffs[i];
        low += Math.min(atFloor, atOne);
        high += Math.max(atFloor, atOne);
    }
    low *= wetScale;
    high *= wetScale;
    if (low > constraint.ceiling + GUARD || high < -constraint.ceiling - GUARD) return 'impossible';
    if (low >= -constraint.ceiling - GUARD && high <= constraint.ceiling + GUARD) return 'redundant';
    return 'constraining';
}

// Build only the rows that actually constrain the LP for one gap assignment.
// Returns null as soon as a single frame is impossible for every multiplier.
function buildRows(state, gaps, regions) {
    const {forwardWet, reverseStrikes, strikes, delay, kernel, wetScale} = state;
    const floor = strikes.map(strike => strike.retainMin);
    const span = strikes.map(strike => 1 - strike.retainMin);
    const rows = [];
    for (const region of regions) {
        const {start, end} = activeRange(state, gaps, region);
        for (let frame = start; frame < end; frame++) {
            for (let channel = 0; channel < forwardWet.length; channel++) {
                const base = forwardAt(forwardWet, channel, frame, delay);
                const coeffs = strikes.map((strike, i) => {
                    const geometry = preEchoGeometry(strike, gaps[i], kernel.frames);
                    return reverseAt(reverseStrikes[i][channel], geometry.start, frame);
                });
                const constraint = {base, coeffs, ceiling: region.ceiling, region: region.index, frame, channel};
                const verdict = classify(constraint, floor, span, wetScale);
                if (verdict === 'impossible') return null;
                if (verdict === 'constraining') rows.push(constraint);
            }
        }
    }
    return rows;
}

// Signed composite wet before quantisation, excluding dry.
function composite(constraint, multipliers, wetScale) {
    let total = constraint.base;
    for (let i = 0; i < multipliers.length; i++) total += constraint.coeffs[i] * multipliers[i];
    return total * wetScale;
}

function compliant(constraint, multipliers, wetScale) {
    return Math.abs(composite(constraint, multipliers, wetScale)) <= constraint.ceiling + GUARD;
}

// Multiplier a_i = retainMin_i + (1 - retainMin_i) t_i with t_i in [0, 1].
// Maximising Σ (1 - retainMin_i) t_i keeps as much wet as the ceilings allow.
// Every row is expressed directly in wet-scaled units (the same units the
// audio measurement uses) so no division by a tiny blend can blow up the LP.
function solveMultipliers(strikes, rows, wetScale) {
    const n = strikes.length;
    const floor = strikes.map(strike => strike.retainMin);
    const span = strikes.map(strike => 1 - strike.retainMin);
    const A = [];
    const b = [];
    for (const constraint of rows) {
        const row = new Float64Array(n);
        let fixed = wetScale * constraint.base;
        for (let i = 0; i < n; i++) {
            fixed += wetScale * constraint.coeffs[i] * floor[i];
            row[i] = wetScale * constraint.coeffs[i] * span[i];
        }
        A.push(row);
        b.push(constraint.ceiling - fixed);
        A.push(row.map(value => -value));
        b.push(constraint.ceiling + fixed);
    }
    for (let i = 0; i < n; i++) {
        const row = new Float64Array(n);
        row[i] = 1;
        A.push(row);
        b.push(1);
    }
    if (n === 0) {
        for (const bound of b) if (bound < -GUARD) return null;
        return [];
    }
    const result = solveLP(A, b, span);
    if (result.status !== 'optimal') return null;
    const multipliers = strikes.map((strike, i) => clamp(floor[i] + span[i] * result.x[i], 0, 1));
    for (const constraint of rows) {
        if (!compliant(constraint, multipliers, wetScale)) return null;
    }
    return multipliers;
}

function findFeasibleGaps(state, regions) {
    const {strikes} = state;
    for (const gaps of (strikes.length ? gapCombinations(strikes) : [[]])) {
        const rows = buildRows(state, gaps, regions);
        if (rows === null) continue;
        const multipliers = solveMultipliers(strikes, rows, state.wetScale);
        if (multipliers) return {gaps, multipliers, rows};
    }
    return null;
}

// Smallest subset of the active regions whose joint retention has no solution.
function minimalConflict(state, regions) {
    const active = regions.filter(region => region.active);
    if (active.length === 0) return [];
    const subset = chosen => active.filter(region => chosen.includes(region.index));
    for (let size = 1; size <= active.length; size++) {
        const search = (start, chosen) => {
            if (chosen.length === size) return findFeasibleGaps(state, subset(chosen)) ? null : chosen.slice();
            for (let i = start; i < active.length; i++) {
                chosen.push(active[i].index);
                const found = search(i + 1, chosen);
                chosen.pop();
                if (found) return found;
            }
            return null;
        };
        const found = search(0, []);
        if (found) return found;
    }
    return active.map(region => region.index);
}

function regionReport(state, region, gaps, multipliers) {
    const {forwardWet, reverseStrikes, strikes, delay, kernel, wetScale} = state;
    let peak = 0;
    let peakFrame = region.start;
    let peakChannel = 0;
    for (let frame = region.start; frame < region.end; frame++) {
        for (let channel = 0; channel < forwardWet.length; channel++) {
            let value = forwardAt(forwardWet, channel, frame, delay);
            for (let i = 0; i < strikes.length; i++) {
                const geometry = preEchoGeometry(strikes[i], gaps[i], kernel.frames);
                value += multipliers[i] * reverseAt(reverseStrikes[i][channel], geometry.start, frame);
            }
            const magnitude = Math.abs(value * wetScale);
            if (magnitude > peak) { peak = magnitude; peakFrame = frame; peakChannel = channel; }
        }
    }
    return {...region, peak, peakFrame, peakChannel, compliant: region.active ? peak <= region.ceiling + GUARD : true};
}

export function planPreEcho(source, kernel, options = {}) {
    const strikes = validateStrikes(options.strikes, source.frames);
    const regions = validateRegions(options.regions);
    const blend = (options.blend ?? 50) / 100;
    const gainDb = options.gain ?? 0;
    const gain = 10 ** (gainDb / 20);
    const delay = Math.round((options.delay ?? 0) * source.sampleRate / 1000);
    const wetScale = blend * gain;
    const activeRegions = regions.filter(region => region.active);

    const reverseStrikes = buildReverseStrikes(source, kernel, strikes);
    const forwardWet = buildForwardWet(source, kernel);
    const state = {source, kernel, strikes, regions, activeRegions, delay, wetScale, forwardWet, reverseStrikes};

    const solution = findFeasibleGaps(state, activeRegions);
    const feasible = solution !== null;
    const gaps = feasible ? solution.gaps : strikes.map(strike => strike.gapMin);
    const multipliers = feasible ? solution.multipliers : strikes.map(strike => strike.retainMin);
    const conflict = feasible ? null : minimalConflict(state, regions);

    const segments = strikes.map((strike, i) => {
        const geometry = preEchoGeometry(strike, gaps[i], kernel.frames);
        return {
            index: i,
            start: strike.start,
            end: strike.end,
            gap: gaps[i],
            gapMin: strike.gapMin,
            gapMax: strike.gapMax,
            retain: multipliers[i],
            retainMin: strike.retainMin,
            preEchoStart: geometry.start,
            preEchoEnd: geometry.end,
            length: geometry.length
        };
    });

    const report = regions.map(region => regionReport(state, region, gaps, multipliers));
    // The program runs from the earlier of program zero and the earliest complete
    // pre-echo start through the original sound's final frame.
    const startFrame = Math.min(0, ...segments.map(segment => segment.preEchoStart));
    const endFrame = source.frames;
    const cueFrame = startFrame === 0 ? 0 : -startFrame; // file frame of source frame 0

    return {
        feasible,
        conflict,
        strikes,
        segments,
        regions: report,
        activeRegions,
        startFrame,
        endFrame,
        cueFrame,
        channels: forwardWet.length,
        frames: endFrame - startFrame,
        sampleRate: source.sampleRate,
        blend,
        gain,
        gainDb,
        delay,
        wetScale,
        kernelFrames: kernel.frames,
        _reverseStrikes: reverseStrikes,
        _forwardWet: forwardWet,
        _gaps: gaps,
        _multipliers: multipliers
    };
}

// Serializable summary for the worker boundary and the waveform overlays.
export function serializePlan(plan) {
    return {
        feasible: plan.feasible,
        conflict: plan.conflict,
        strikes: plan.strikes.map(strike => ({...strike})),
        segments: plan.segments.map(segment => ({...segment})),
        regions: plan.regions.map(region => ({...region})),
        startFrame: plan.startFrame,
        endFrame: plan.endFrame,
        cueFrame: plan.cueFrame,
        channels: plan.channels,
        frames: plan.frames,
        sampleRate: plan.sampleRate,
        blend: plan.blend,
        gain: plan.gain,
        gainDb: plan.gainDb,
        delay: plan.delay,
        wetScale: plan.wetScale,
        kernelFrames: plan.kernelFrames
    };
}

// Render the program window.  Dry appears exactly once at the original program
// frames; the forward wet keeps its ordinary pre-delay; every reverse pre-echo
// lands at its chosen gap.
export function renderPreEchoProgram(source, kernel, plan) {
    const {startFrame, endFrame, channels} = plan;
    const frames = endFrame - startFrame;
    const output = Array.from({length: channels}, () => new Float32Array(frames));
    const routing = pairIndices(source, kernel);

    routing.forEach(([sourceChannel], channel) => {
        const dry = source.channels[sourceChannel];
        const lane = output[channel];
        for (let frame = Math.max(0, startFrame); frame < endFrame; frame++) {
            lane[frame - startFrame] += dry[frame] * (1 - plan.blend) * plan.gain;
        }
    });

    plan._forwardWet.forEach((wet, channel) => {
        const lane = output[channel];
        for (let index = 0; index < wet.length; index++) {
            const frame = index + plan.delay;
            if (frame >= startFrame && frame < endFrame) lane[frame - startFrame] += wet[index] * plan.wetScale;
        }
    });

    plan.strikes.forEach((strike, i) => {
        const geometry = preEchoGeometry(strike, plan._gaps[i], kernel.frames);
        const multiplier = plan._multipliers[i];
        for (let channel = 0; channel < channels; channel++) {
            const samples = plan._reverseStrikes[i][channel];
            const lane = output[channel];
            for (let index = 0; index < samples.length; index++) {
                const frame = geometry.start + index;
                if (frame >= startFrame && frame < endFrame) lane[frame - startFrame] += samples[index] * plan.wetScale * multiplier;
            }
        }
    });

    return clip(output, source.sampleRate);
}

export function mixWithPreEcho(source, kernel, options) {
    const plan = planPreEcho(source, kernel, options);
    const result = plan.feasible ? renderPreEchoProgram(source, kernel, plan) : null;
    return {plan, result};
}
