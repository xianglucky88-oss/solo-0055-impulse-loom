// 稀疏响应：只保存非零抽头，卷积时逐抽头累加。
// 房间包重载后用它恢复响应，不分配「逻辑全长」数组，
// 因此段间或末尾静音拉长不会增加加载/渲染的响应内存。

import {clip} from './clip.js';

export function toSparse(impulse) {
    if (impulse?.packed && impulse.channels?.[0]?.indices) return impulse;
    const frames = impulse.channels[0].length;
    const channels = impulse.channels.map(channel => {
        const indices = [];
        const values = [];
        for (let i = 0; i < channel.length; i++) {
            if (channel[i] !== 0) {
                indices.push(i);
                values.push(channel[i]);
            }
        }
        return {indices: Int32Array.from(indices), values: Float32Array.from(values)};
    });
    return {
        channels,
        frames,
        sampleRate: impulse.sampleRate,
        zero: impulse.zero ?? 0,
        sparse: true,
        packed: Boolean(impulse.packed),
        taps: channels.reduce((sum, channel) => sum + channel.indices.length, 0),
        responseBytes: channels.reduce((sum, channel) => sum + channel.indices.byteLength + channel.values.byteLength, 0),
    };
}

// 稀疏程度判断：非零抽头很少时走稀疏卷积，避免逻辑全长数组与 FFT。
export function isSparseEnough(impulse) {
    if (impulse?.packed && impulse.channels?.[0]?.indices) return true;
    const frames = impulse?.channels?.[0]?.length ?? 0;
    if (!frames) return false;
    let taps = 0;
    for (const channel of impulse.channels) for (const x of channel) if (x !== 0) taps++;
    return taps * 8 <= frames;
}

export function sparseBytes(sparse) {
    return sparse.channels.reduce((sum, channel) => sum + channel.indices.byteLength + channel.values.byteLength, 0);
}

export function denseBytes(sparse) {
    return sparse.frames * sparse.channels.length * 4;
}

export function denseChannel(sparse, channelIndex, frames = sparse.frames) {
    const output = new Float32Array(frames);
    const {indices, values} = sparse.channels[channelIndex];
    for (let i = 0; i < indices.length; i++) output[indices[i]] += values[i];
    return output;
}

export function dense(sparse) {
    return clip(sparse.channels.map((_, c) => denseChannel(sparse, c)), sparse.sampleRate, sparse.zero ?? 0);
}

// 湿声分支的逻辑长度：零点把响应第 zero 帧对齐到干声第 0 帧。
export function wetFrames(dryFrames, responseFrames, zero = 0) {
    return Math.max(dryFrames, dryFrames + responseFrames - 1 - zero);
}

// 成片长度：湿声再加预延迟；干声长度与湿声长度取大。
export function outputFrames(dryFrames, responseFrames, zero = 0, delay = 0) {
    return Math.max(dryFrames, wetFrames(dryFrames, responseFrames, zero) + delay);
}

// 对一条干声与一条稀疏响应做线性卷积（不含预延迟、干湿比和增益）。
// 只分配输出数组，不分配与响应逻辑全长等长的中间数组。
export function sparseConvolve(dry, indices, values, {zero = 0, frames, target} = {}) {
    const length = target ?? wetFrames(dry.length, frames, zero);
    const out = new Float64Array(length);
    for (let t = 0; t < indices.length; t++) {
        const offset = indices[t] - zero;
        const start = Math.max(0, -offset);
        const end = Math.min(dry.length, length - offset);
        const weight = values[t];
        for (let j = start; j < end; j++) out[j + offset] += dry[j] * weight;
    }
    return out;
}
