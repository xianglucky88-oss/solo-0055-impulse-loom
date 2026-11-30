import {clip} from './clip.js';
import {prepareImpulse} from './prepare.js';
import {pairs} from './routing.js';
import {convolve} from './convolve.js';
import {wetDry} from './wet-dry.js';
import {applyGain} from './gain.js';
import {measure} from './measure.js';
import {planPreEcho, renderPreEchoProgram, serializePlan} from './pre-echo.js';

function hasPreEcho(settings) {
    return (settings.strikes?.length ?? 0) > 0 || (settings.regions?.length ?? 0) > 0;
}

// The ordinary forward mix keeps its historical full convolution length.
function plainPlan(result, delay) {
    return {
        feasible: true,
        conflict: null,
        strikes: [],
        segments: [],
        regions: [],
        startFrame: 0,
        endFrame: result.frames,
        cueFrame: 0,
        channels: result.channels.length,
        frames: result.frames,
        sampleRate: result.sampleRate,
        blend: null,
        gain: null,
        gainDb: null,
        delay,
        wetScale: null,
        kernelFrames: null
    };
}

export function render(source, impulse, settings) {
    if (source.sampleRate !== impulse.sampleRate) throw new Error('Sample rates must match.');
    const kernel = prepareImpulse(impulse, settings);
    if (!hasPreEcho(settings)) {
        const delay = Math.round(settings.delay*source.sampleRate/1000);
        const mix = pairs(source,kernel).map(([dry,ir]) => wetDry(dry,convolve(dry,ir),settings.blend/100,delay));
        const result = applyGain(clip(mix,source.sampleRate),settings.gain);
        return {result,kernel,metrics:measure(result),plan:plainPlan(result,delay)};
    }

    const plan = planPreEcho(source, kernel, {
        strikes: settings.strikes,
        regions: settings.regions,
        blend: settings.blend,
        gain: settings.gain,
        delay: settings.delay
    });
    if (!plan.feasible) {
        return {kernel, metrics: [], plan: serializePlan(plan), infeasible: true};
    }
    const result = renderPreEchoProgram(source, kernel, plan);
    return {result, kernel, metrics: measure(result), plan: serializePlan(plan)};
}
