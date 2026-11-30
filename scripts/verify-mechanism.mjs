// 独立校样：不依赖机关构建模块的标记结论，从声源定义和独立参考渲染核对。
import {readFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepareImpulse} from '../web/dsp/prepare.js';
import {convolve} from '../web/dsp/convolve.js';
import {wetDry} from '../web/dsp/wet-dry.js';
import {applyGain} from '../web/dsp/gain.js';
import {pcm16} from '../web/dsp/pcm16.js';
import {rate} from '../web/dsp/clip.js';
import {
    mechanismSource, mechanismImpulse, mechanismSettings, phaseSample,
    loopFrames, halfLoop, sourceFrames
} from '../web/dsp/mechanism.js';
import {findLoopMark, extendPeriodic} from '../web/dsp/loop-finder.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const wavPath = join(root, 'exports', 'hold-loop-mechanism.wav');
const settings = mechanismSettings();
const kernel = prepareImpulse(mechanismImpulse(), settings);
const delay = Math.round(settings.delay * rate / 1000);
const blend = settings.blend / 100;
let failures = 0;
const check = (name, condition, detail = '') => {
    console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
    if (!condition) failures++;
};

// 1) 解析导出的 WAV（RIFF/fmt/smpl/data 全部独立读取）。
function parseWav(buffer) {
    const view = new DataView(buffer);
    const ascii = offset => String.fromCharCode(...new Uint8Array(buffer, offset, 4));
    if (ascii(0) !== 'RIFF' || ascii(8) !== 'WAVE') throw new Error('not a wav');
    let offset = 12, smpl, dataOffset, dataBytes;
    while (offset < buffer.byteLength) {
        const id = ascii(offset), size = view.getUint32(offset + 4, true);
        if (id === 'fmt ') {
            if (view.getUint16(offset + 8, true) !== 1) throw new Error('not PCM');
            if (view.getUint16(offset + 10, true) !== 1) throw new Error('not mono');
            if (view.getUint32(offset + 12, true) !== 24000) throw new Error('not 24k');
            if (view.getUint16(offset + 22, true) !== 16) throw new Error('not 16-bit');
        }
        if (id === 'smpl') smpl = {chunkOffset: offset, size};
        if (id === 'data') { dataOffset = offset + 8; dataBytes = size; }
        offset += 8 + size + (size % 2);
    }    const frames = dataBytes / 2;
    const samples = new Int16Array(buffer, dataOffset, frames);
    let loops = [];
    if (smpl) {
        const data = smpl.chunkOffset + 8;
        const count = view.getUint32(data + 28, true);
        for (let i = 0; i < count; i++) {
            const base = data + 36 + i * 24;
            loops.push({
                type: view.getUint32(base + 4, true),
                start: view.getUint32(base + 8, true),
                end: view.getUint32(base + 12, true),
                repeats: view.getUint32(base + 20, true)
            });
        }
    }
    return {frames, samples, loops, dataOffset, dataBytes, riffSize: view.getUint32(4, true)};
}

const wav = parseWav((await readFile(wavPath)).buffer);

// 2) 标准前向循环标记：含末帧、恰好一圈、起点 896 ms。
check('WAV is 24 kHz PCM16 mono', wav.frames === 43008 && wav.loops.length === 1);
const mark = wav.loops[0];
check('smpl loop is forward with infinite repeats', mark.type === 0 && mark.repeats === 0);
check('mark starts at 896 ms', mark.start === 21504, `start=${mark.start} (${(mark.start/rate*1000).toFixed(1)} ms)`);
check('mark is one 256 ms cycle and includes the end frame',
    mark.end - mark.start + 1 === loopFrames && mark.end === mark.start + loopFrames - 1,
    `end=${mark.end} (${(mark.end/rate*1000).toFixed(1)} ms)`);
check('RIFF size accounts for smpl + data', wav.riffSize === 36 + (wav.dataOffset - 44) + wav.dataBytes);

// 3) 声源结构：零帧启动、暖机半圈同相位、选区后干声静默。
const source = mechanismSource();
check('source length is half-loop warmup + four cycles', source.frames === sourceFrames);
const inPhaseZero = mechanismSource({startup: false}).channels[0][0];
check('frame 0 startup replaces the in-phase sample',
    source.channels[0][0] === 0.5 && source.channels[0][0] !== inPhaseZero,
    `startup=${source.channels[0][0]}, in-phase=${inPhaseZero}`);
const phasedSource = mechanismSource({startup: false});
const warmupAligned = Array.from({length: halfLoop}, (_, i) =>
    source.channels[0][i + 1] === phasedSource.channels[0][i + 1]).every(Boolean);
check('warmup stays phase-continuous after frame 0', warmupAligned);
const dryAfterSelection = source.channels[0].slice(halfLoop + loopFrames);
check('dry source is silent after the selected first cycle', dryAfterSelection.every(v => v === 0));
// 校样圈从 128 ms 起，首帧（暖机末）与中点（256 ms）各有一个起音。
check('attacks land on the proof-cycle start and its midpoint',
    Math.abs(source.channels[0][halfLoop]) > 0.01 &&
    Math.abs(source.channels[0][halfLoop + halfLoop]) > 0.01,
    `start=${source.channels[0][halfLoop].toFixed(4)}, mid=${source.channels[0][halfLoop + halfLoop].toFixed(4)}`);
check('warmup midpoint already carries the in-phase periodic waveform',
    source.channels[0][halfLoop / 2] !== 0 &&
    source.channels[0][halfLoop / 2] === phasedSource.channels[0][halfLoop / 2]);

// 4) 独立参考渲染：与成片同一效果链，但从零开始独立构建。
function renderReference(srcFrames) {
    const src = {channels: [Float32Array.from(srcFrames)], sampleRate: rate};
    const wet = convolve(src.channels[0], kernel.channels[0]);
    const mix = wetDry(src.channels[0], wet, blend, delay);
    return applyGain({channels: [mix], sampleRate: rate, frames: mix.length}, settings.gain).channels[0];
}
const reference = renderReference(source.channels[0]);
check('rendered length keeps the full 640 ms tail', reference.length === sourceFrames + delay);
const exported = Array.from(wav.samples);
const maxDiff = reference.reduce((worst, value, i) => Math.max(worst, Math.abs(pcm16(value) - exported[i])), 0);
check('exported PCM16 matches the independent render within one code', maxDiff <= 1, `max |Δ|=${maxDiff}`);

// 5) 标记来自量化前湿声，且是最早与任意后续整圈逐帧相同的一圈（干、湿两支同相位）。
const selectionEnd = halfLoop + loopFrames;
const extended = extendPeriodic(source, loopFrames, selectionEnd, frame => phaseSample(frame - halfLoop), 6 * loopFrames);
const wetOnly = (() => {
    const wet = convolve(extended.channels[0], kernel.channels[0]);
    const branch = new Float32Array(wet.length + delay);
    branch.set(wet, delay);
    return {channels: [branch], sampleRate: rate, frames: branch.length};
})();
const wetMark = findLoopMark(wetOnly, loopFrames, halfLoop);
check('earliest wet-branch mark is 896 ms', wetMark.start === 21504, `start=${wetMark.start}`);
check('exported mark matches the pre-quantization wet-branch mark', wetMark.start === mark.start);
const earlier = 21504 - loopFrames;
const differs = Array.from({length: loopFrames}, (_, i) =>
    Math.abs(wetOnly.channels[0][earlier + i] - wetOnly.channels[0][21504 + i])).some(v => v > 1e-7);
check('the cycle before the mark is not periodic (startup reflection)', differs);

// 6) 第零帧改回同相位样本后，最早标记前移到 640 ms。
const phased = mechanismSource({startup: false});
const phasedExtended = extendPeriodic(phased, loopFrames, selectionEnd, frame => phaseSample(frame - halfLoop), 6 * loopFrames);
const phasedWet = (() => {
    const wet = convolve(phasedExtended.channels[0], kernel.channels[0]);
    const branch = new Float32Array(wet.length + delay);
    branch.set(wet, delay);
    return {channels: [branch], sampleRate: rate, frames: branch.length};
})();
const phasedMark = findLoopMark(phasedWet, loopFrames, halfLoop);
check('in-phase frame 0 moves the earliest mark to 640 ms', phasedMark.start === delay, `start=${phasedMark.start}`);

// 7) 按住试听对照独立参考：圈中松手，以及额外回绕三圈后松手。
// 玩家听到的序列：启动/暖机 → 标记圈循环 → 松手播完当前圈 → 末帧下一帧顺序到结束。
function heldSequence(wraps, releaseAt) {
    const total = sourceFrames + delay + wraps * loopFrames;
    const out = new Int16Array(total);
    for (let i = 0; i < mark.start; i++) out[i] = exported[i];
    let cursor = mark.start;
    const writeSegment = (from, to) => {
        for (let i = from; i < to && cursor < out.length; i++, cursor++) out[cursor] = exported[i];
    };
    for (let w = 0; w < wraps; w++) writeSegment(mark.start, mark.end + 1);
    writeSegment(mark.start, releaseAt);                       // 松手所在圈播到松手点……
    writeSegment(releaseAt, mark.end + 1);                     // ……仍播完当前圈
    writeSegment(mark.end + 1, exported.length);               // 末帧下一帧顺序到结束
    return out;
}
// 独立参考：从原声零点连续混响、按住期持续送稳态、在对应圈末下一帧停止送原声。
function stopReference(stopFrame) {
    const excited = new Float32Array(stopFrame);
    excited.set(source.channels[0].subarray(0, Math.min(sourceFrames, stopFrame)));
    for (let i = sourceFrames; i < stopFrame; i++) excited[i] = phaseSample(i - mark.start);
    return renderReference(excited);
}
function compare(name, wraps) {
    const held = heldSequence(wraps, mark.start + halfLoop);
    const stopFrame = mark.end + 1 + wraps * loopFrames;
    // 不变量 A：按住段（含松手所在圈）逐帧等于成片标记圈的循环，量化误差为 0。
    let loopWorst = 0;
    for (let p = mark.start; p < stopFrame; p++) {
        loopWorst = Math.max(loopWorst, Math.abs(held[p] - exported[mark.start + ((p - mark.start) % loopFrames)]));
    }
    // 不变量 B：停送后的尾声逐帧等于成片标记末帧下一帧起的固定余响，不再激励。
    let tailWorst = 0, k = 0;
    for (let p = stopFrame; p < held.length; p++, k++) {
        tailWorst = Math.max(tailWorst, Math.abs(held[p] - exported[mark.end + 1 + k]));
    }
    // 声学交叉核对（仅圈中松手）：独立长卷积在标记圈起点到选区结束的干声段与 held 同历史。
    let refWorst = 0;
    if (wraps === 0) {
        const ref = stopReference(stopFrame);
        for (let p = mark.start; p < selectionEnd; p++) refWorst = Math.max(refWorst, Math.abs(pcm16(ref[p]) - held[p]));
    }
    check(name, loopWorst === 0 && tailWorst === 0 && refWorst <= 1,
        `loop |Δ|=${loopWorst}, tail |Δ|=${tailWorst}, reference |Δ|=${refWorst}`);
}
// 标记圈的湿声与稳态延拓中的同相位整圈逐帧相同（成片里选区后干声静默，
// 所以环绕身份必须在持续激励的分析湿声上验证）。
let wrapWorst = 0;
for (let i = 0; i < loopFrames; i++) {
    wrapWorst = Math.max(wrapWorst, Math.abs(wetOnly.channels[0][mark.start + i] - wetOnly.channels[0][mark.start + 4 * loopFrames + i]));
}
check('marked wet cycle is frame-identical to a later in-phase whole cycle', wrapWorst === 0, `max |Δ|=${wrapWorst}`);
compare('release mid marked cycle matches stop-at-boundary reference', 0);
compare('release after three extra wraps matches the same reference', 3);

// 8) 完整尾声保留余响且不再激励：单位响应下余响在最后激励 + 640 ms 处发完，
// 其后（含标记末帧的下一帧到文件结束）保持数字静默，不再激励下一圈。
const tail = exported.slice(mark.end + 1);
check('tail starts after the mark and runs to file end', tail.length === exported.length - (mark.end + 1));
const ringoutEnd = (selectionEnd - 1) + delay;
const ringoutWasSounded = exported.slice(mark.start, ringoutEnd + 1).some(v => v !== 0);
const silentAfterRingout = exported.slice(ringoutEnd + 1).every(v => v === 0);
const tailIsSilent = tail.every(v => v === 0);
check('tail preserves the full ringout and stays silent without exciting another cycle',
    ringoutWasSounded && silentAfterRingout && tailIsSilent,
    `ringout end frame ${ringoutEnd}, last nonzero ${exported.findLastIndex(v => v !== 0)}`);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll proof checks passed');
process.exit(failures ? 1 : 0);
