import {clip} from './clip.js';
import {prepareImpulse} from './prepare.js';
import {pairs} from './routing.js';
import {convolve} from './convolve.js';
import {wetDry} from './wet-dry.js';
import {applyGain} from './gain.js';
import {measure} from './measure.js';
import {toSparse, sparseConvolve, isSparseEnough, sparseBytes, denseBytes, wetFrames} from './sparse.js';
import {resampleClip} from './resample.js';

// 稠密卷积路径也遵守零点：把响应第 zero 帧对齐到干声第 0 帧。
function outputFramesFor(dryFrames, responseFrames, zero) {
    return wetFrames(dryFrames, responseFrames, zero);
}

function alignZero(wet, zero, length) {
    if (!zero) return wet;
    const out = new Float32Array(length);
    const from = Math.max(0, zero);
    const to = Math.min(wet.length, length + zero);
    if (to > from) out.set(wet.subarray(from, to), Math.max(0, -zero));
    return out;
}

// 房间包加载后是稀疏响应；此时走稀疏卷积，不按逻辑全长分配数组。
export function render(inputSource, impulse, settings, {allowResample = false} = {}) {
    if (inputSource.sampleRate !== impulse.sampleRate && !allowResample) throw new Error('Sample rates must match.');
    // 重开后新干声沿用包的采样率：渲染环节可直接重采样干声。
    const source = inputSource.sampleRate === impulse.sampleRate ? inputSource : resampleClip(inputSource, impulse.sampleRate);
    const kernel = prepareImpulse(impulse, settings);
    const delay = Math.round(settings.delay*source.sampleRate/1000);
    const zero = kernel.zero ?? 0;
    const sparse = isSparseEnough(kernel) ? toSparse(kernel) : null;
    const mix = pairs(source,kernel).map(([dry], index) => {
        const route = Math.min(index, sparse ? sparse.channels.length - 1 : kernel.channels.length - 1);
        const wet = sparse
            ? sparseConvolve(dry, sparse.channels[route].indices, sparse.channels[route].values, {zero, frames: sparse.frames})
            : alignZero(convolve(dry, kernel.channels[route]), zero, outputFramesFor(dry.length, kernel.frames, zero));
        return wetDry(dry, wet, settings.blend/100, delay);
    });
    const result = applyGain(clip(mix,source.sampleRate),settings.gain);
    // 额外响应内存：稀疏时为抽头本身，稠密时为逻辑全长；成片空间另计。
    const stats = {
        sparse: Boolean(sparse),
        responseBytes: sparse ? sparseBytes(sparse) : kernel.frames*kernel.channels.length*4,
        denseResponseBytes: denseBytes(sparse ?? {frames: kernel.frames, channels: kernel.channels}),
        responseFrames: kernel.frames,
        outputBytes: result.frames*result.channels.length*4,
        outputFrames: result.frames,
        dryBytes: source.frames*source.channels.length*4,
        resampledDry: source !== inputSource,
        sourceFrames: inputSource.frames,
        sourceRate: inputSource.sampleRate,
    };
    return {result,kernel,metrics:measure(result),stats};
}
