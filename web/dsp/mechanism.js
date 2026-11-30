import {clip, rate} from './clip.js';

// 按住循环机关的校样素材，全部在工作台的统一 24 kHz 域内。
// 一圈 256 ms（6144 帧），起音在圈首帧与 128 ms 中点（3072 帧）。
export const loopFrames = Math.round(rate * 0.256);
export const halfLoop = loopFrames / 2;
// 预延迟与单位响应合计 640 ms 处恰好一次反射。
export const reflectionDelayMs = 640;
// 圈前暖机：与循环同相位的半圈（128 ms），第零帧再换成启动音。
export const warmupFrames = halfLoop;
// 选区只保留一圈原声；其后留若干整圈的干声静默，供湿声余响完整收尾。
export const steadyCycles = 4;
export const sourceFrames = warmupFrames + steadyCycles * loopFrames;

// 单个起音：首帧是明确的起音脉冲，随后接在半圈内衰减干净的正弦音，不越到下一个起音。
function strike(fraction, amplitude) {
    if (fraction === 0) return amplitude;
    const envelope = (1 - Math.exp(-fraction * 1200)) * Math.exp(-fraction * 8);
    return amplitude * envelope *
        (0.82 * Math.sin(2 * Math.PI * 220 * fraction + Math.PI / 4) +
         0.18 * Math.sin(2 * Math.PI * 330 * fraction + Math.PI / 4));
}

// 由圈内相位（0..loopFrames）给出稳态周期波形：首帧与中点各一个起音。
export function phaseSample(phase) {
    const local = ((phase % loopFrames) + loopFrames) % loopFrames;
    return strike(local / rate, 0.32) +
        (local >= halfLoop ? strike((local - halfLoop) / rate, 0.28) : 0);
}

export function mechanismSource(options = {}) {
    const samples = new Float32Array(sourceFrames);
    // 从原声零帧启动：暖机与循环相位接上，持续做整圈周期延拓。
    for (let i = 0; i < sourceFrames; i++) {
        samples[i] = phaseSample(i - warmupFrames);
    }
    // 选区只保留一圈原声：首圈之后干声静默，湿声余响仍完整保留。
    samples.fill(0, warmupFrames + loopFrames);
    // 唯独第零帧换成启动音（单帧撞击），其余暖机保持同相位。
    if (options.startup !== false) samples[0] = 0.5;
    return clip([samples]);
}

export function mechanismImpulse() {
    // 单位响应：唯一反射完全由湿声分支的预延迟放置，保证只反射一次。
    const samples = new Float32Array(1);
    samples[0] = 1;
    return clip([samples]);
}

export function mechanismSettings() {
    // 沿用工作台的响应准备、预延迟、干湿比与增益；尾淡为 0 以保留单位响应。
    return {
        start: 0,
        end: 0,
        fade: 0,
        dc: false,
        blend: 45,
        delay: reflectionDelayMs,
        gain: 0
    };
}
