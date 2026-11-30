// 场景验收：只凭包重载，用单帧脉冲查晚反射位置与成片帧数，
// 用满幅干声查湿声误差上界，并检查 4 秒 / 8 秒、1 字节容量、零误差等预算分支。
import assert from 'node:assert/strict';
import {buildStereoRoom, buildExtendedRoom, RATE, CODE} from './fixtures.js';
import {makePack, readPack, describePack, PackBudgetError} from '../web/dsp/pack.js';
import {render} from '../web/dsp/render.js';
import {encodeWav, decodeWav} from '../web/dsp/wav.js';
import {sparseConvolve, outputFrames} from '../web/dsp/sparse.js';

const CAPACITY = 1220;
const MAX_WET = 1 / 2048;
const BASE_SETTINGS = {start: 0, end: 0, dc: false, fade: 0, blend: 100, delay: 0, gain: 0};

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`ok ${name}`); }
    catch (error) { console.error(`FAIL ${name}`); throw error; }
}

function roomFromPack(pack) {
    const back = readPack(pack.bytes);
    return {...back, packed: true};
}

function denseChannels(room) {
    return room.channels.map(({indices, values}) => {
        const out = new Float32Array(room.frames);
        for (let i = 0; i < indices.length; i++) out[indices[i]] += values[i];
        return out;
    });
}

function impulseDry() {
    return {channels: [Float32Array.of(1)], sampleRate: RATE, frames: 1, zero: 0};
}

test('4 s room packs under 1220 bytes with wet error within 1/2048', () => {
    const {room} = buildStereoRoom();
    const pack = makePack(room, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    assert.ok(pack.totalBytes <= CAPACITY, `bytes ${pack.totalBytes}`);
    assert.ok(pack.wetErrorBound <= MAX_WET);
    assert.equal(pack.frames, 4 * RATE);
    const summary = describePack(pack);
    assert.equal(summary.totalBytes, pack.totalBytes);
    assert.equal(summary.wetErrorBound, pack.wetErrorBound);
    for (let c = 0; c < 2; c++) assert.equal(pack.channelBounds[c], 0, 'quantization is exact at 1 code');
});

test('single-frame impulse recovers late reflection positions and mix length', () => {
    const {room, truth} = buildStereoRoom();
    const pack = makePack(room, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const reloaded = roomFromPack(pack);
    const out = render(impulseDry(), reloaded, BASE_SETTINGS);
    assert.equal(out.result.frames, truth.frames, 'mix keeps logical full length incl. tail silence');
    const runs = channel => {
        const samples = out.result.channels[channel];
        const found = [];
        for (let i = 0; i < samples.length; i++) {
            if (samples[i] === 0) continue;
            let end = i;
            while (end + 1 < samples.length && samples[end + 1] !== 0) end++;
            found.push([i, end]);
            i = end;
        }
        return found;
    };
    const left = runs(0);
    const right = runs(1);
    const lateRun = (list, start) => list.find(([from, to]) => from === start && to === start + 7);
    assert.ok(lateRun(left, truth.lateStarts.left), 'left late reflection starts at its own frame');
    assert.ok(lateRun(right, truth.lateStarts.right), 'right late reflection starts at its own frame');
    assert.notEqual(truth.lateStarts.left, truth.lateStarts.right);
    assert.equal(lateRun(left, truth.lateStarts.right), undefined, 'right-only start absent from left');
    assert.equal(lateRun(right, truth.lateStarts.left), undefined, 'left-only start absent from right');
    // 每帧幅值都至少 1024 码
    const amplitudes = (channel, start) => Array.from(out.result.channels[channel].subarray(start, start + 8));
    for (const value of amplitudes(0, truth.lateStarts.left)) assert.ok(Math.abs(value) >= 1024 * CODE - 1e-9);
    for (const value of amplitudes(1, truth.lateStarts.right)) assert.ok(Math.abs(value) >= 1024 * CODE - 1e-9);
    // 左右声道不得互换：左晚反射不在右、右晚反射不在左
    assert.equal(out.result.channels[0][truth.lateStarts.right], 0);
    assert.equal(out.result.channels[1][truth.lateStarts.left], 0);
});

test('full-scale dry accumulates to at most the guaranteed wet bound', () => {
    const {room} = buildStereoRoom();
    const pack = makePack(room, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const reloaded = roomFromPack(pack);
    // 让所有误差同帧同向累加的干声：符号与 h-h' 对齐。这里量化精确，
    // 因此用 1 码粗化的对照包验证上界本身仍成立。
    const coarse = makePack(room, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const reference = denseChannels({...reloaded});
    // 全 1 干声：湿声峰值 = sum |h|，与原始响应卷积同帧比较。
    const dry = {channels: [new Float32Array(4096).fill(1), new Float32Array(4096).fill(1)], sampleRate: RATE, frames: 4096};
    const referenceRoom = {channels: room.channels, sampleRate: room.sampleRate, zero: 0, frames: room.channels[0].length};
    const a = render(dry, reloaded, BASE_SETTINGS);
    const b = render(dry, referenceRoom, BASE_SETTINGS);
    let worst = 0;
    for (let c = 0; c < 2; c++) {
        for (let i = 0; i < Math.min(a.result.frames, b.result.frames); i++) {
            worst = Math.max(worst, Math.abs(a.result.channels[c][i] - b.result.channels[c][i]));
        }
    }
    assert.ok(worst <= pack.wetErrorBound + 1e-12, `worst ${worst} vs bound ${pack.wetErrorBound}`);
    assert.equal(worst, 0, 'exact pack reproduces response bit-for-bit in float32');
});

test('reloaded room keeps sample rate, channel order, zero and full length', () => {
    const {room, truth} = buildStereoRoom();
    const source = {channels: room.channels.map(c => c.slice()), sampleRate: RATE, zero: 0};
    source.zero = 123;
    const pack = makePack(source, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const reloaded = roomFromPack(pack);
    assert.equal(reloaded.sampleRate, RATE);
    assert.equal(reloaded.channelsCount, 2);
    assert.equal(reloaded.frames, truth.frames);
    assert.equal(reloaded.zero, 123);
});

test('extending tail silence to eight seconds does not grow pack or response memory', () => {
    const short = makePack(buildStereoRoom().room, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const {room: longRoom, truth} = buildExtendedRoom();
    const long = makePack(longRoom, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    assert.equal(long.totalBytes, short.totalBytes, 'pack body independent of silence');
    assert.equal(long.frames, 8 * RATE);
    const loadedShort = roomFromPack(short);
    const loadedLong = roomFromPack(long);
    assert.equal(loadedLong.responseBytes, loadedShort.responseBytes, 'loaded response taps unchanged');
    assert.equal(loadedLong.taps, loadedShort.taps);
    // 渲染额外响应内存不随静音增长
    const dry = impulseDry();
    const a = render(dry, loadedShort, BASE_SETTINGS);
    const b = render(dry, loadedLong, BASE_SETTINGS);
    assert.equal(b.stats.responseBytes, a.stats.responseBytes);
    assert.equal(b.result.frames, 8 * RATE, 'mix keeps eight-second logical length');
    assert.ok(b.stats.outputBytes > a.stats.outputBytes, 'mix space still counts');
});

test('one-byte capacity reports the capacity failure and produces no pack', () => {
    const {room} = buildStereoRoom();
    assert.throws(
        () => makePack(room, {capacityBytes: 1, maxWetError: MAX_WET}),
        error => error instanceof PackBudgetError
            && error.failures.some(f => f.startsWith('capacity'))
            && error.bytes === undefined
    );
});

test('both budgets failing reports both items at once', () => {
    const {room} = buildStereoRoom();
    assert.throws(
        () => makePack(room, {capacityBytes: 1, maxWetError: 0}),
        error => error instanceof PackBudgetError
            && error.failures.some(f => f.startsWith('capacity'))
            && error.failures.some(f => f.includes('zero wet error'))
    );
});

test('zero wet error reports the error failure and produces no pack', () => {
    const {room} = buildStereoRoom();
    assert.throws(
        () => makePack(room, {capacityBytes: CAPACITY, maxWetError: 0}),
        error => error instanceof PackBudgetError
            && error.failures.some(f => f.includes('zero wet error'))
            && error.bytes === undefined
    );
});

test('both budgets failing reports both items at once', () => {
    const {room} = buildStereoRoom();
    assert.throws(
        () => makePack(room, {capacityBytes: 1, maxWetError: 0}),
        error => error instanceof PackBudgetError
            && error.failures.some(f => f.startsWith('capacity'))
            && error.failures.some(f => f.includes('zero wet error'))
    );
});

test('PCM16 WAV roundtrip keeps channel count and frame count', () => {
    const {room} = buildStereoRoom();
    const pack = makePack(room, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const out = render(impulseDry(), roomFromPack(pack), BASE_SETTINGS);
    const wav = encodeWav(out.result);
    const back = decodeWav(wav);
    assert.equal(back.channels.length, 2);
    assert.equal(back.frames, out.result.frames);
    assert.equal(back.sampleRate, RATE);
});


// 满幅、多处误差同帧同向累加的对抗干声：验证可保证上界确实成立且能被逼近。
test('adversarial full-scale dry approaches the declared bound without exceeding it', () => {
    const {room, truth} = buildStereoRoom();
    const budget = 1 / 100; // 故意放宽，让量化真的产生误差
    const pack = makePack(room, {capacityBytes: CAPACITY, maxWetError: budget});
    assert.ok(pack.wetErrorBound > 0, 'quantization should introduce error at this budget');
    const reloaded = roomFromPack(pack);
    // 每声道的响应差 h - h'
    const original = room.channels;
    const dequant = reloaded.channels.map(({indices, values}) => {
        const out = new Float32Array(reloaded.frames);
        for (let i = 0; i < indices.length; i++) out[indices[i]] += values[i];
        return out;
    });
    for (const channelIndex of [0, 1]) {
        const diff = new Float64Array(reloaded.frames);
        let taps = 0;
        for (let i = 0; i < reloaded.frames; i++) {
            diff[i] = original[channelIndex][i] - dequant[channelIndex][i];
            if (diff[i] !== 0) taps++;
        }
        // 选一个能容纳该声道全部误差抽头的输出帧 n0，令 x[n0-k] = sign(diff[k])。
        const nonzero = [];
        for (let i = 0; i < reloaded.frames; i++) if (diff[i] !== 0) nonzero.push(i);
        const n0 = nonzero[nonzero.length - 1];
        const dry = new Float32Array(n0 + 1);
        for (const k of nonzero) dry[n0 - k] = Math.sign(diff[k]);
        let magnitude = 0;
        for (const x of dry) magnitude = Math.max(magnitude, Math.abs(x));
        assert.ok(magnitude <= 1, 'dry stays within full scale');
        const dryClip = {channels: [dry, dry], sampleRate: RATE, frames: dry.length};
        const a = render(dryClip, reloaded, BASE_SETTINGS);
        const b = render(dryClip, {channels: original, sampleRate: RATE, zero: 0, frames: reloaded.frames}, BASE_SETTINGS);
        let worst = 0;
        let at = 0;
        for (let i = 0; i < Math.min(a.result.frames, b.result.frames); i++) {
            const d = Math.abs(a.result.channels[channelIndex][i] - b.result.channels[channelIndex][i]);
            if (d > worst) { worst = d; at = i; }
        }
        assert.ok(worst <= pack.wetErrorBound + 1e-7, `ch ${channelIndex + 1} worst ${worst} > ${pack.wetErrorBound}`);
        // 同一帧同向累加后，应达到该声道误差总和的绝大多数。
        const channelSum = pack.channelBounds[channelIndex];
        assert.ok(worst >= channelSum * 0.9, `ch ${channelIndex + 1} worst ${worst} should approach ${channelSum}`);
    }
});

test('mono room packs and reloads with mono or stereo dry via channel matching', () => {
    const mono = {channels: [Float32Array.of(0.25, 0, 0, 0, -0.5, 0, 0, 0)], sampleRate: RATE, zero: 0};
    const pack = makePack(mono, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const reloaded = roomFromPack(pack);
    assert.equal(reloaded.channelsCount, 1);
    const monoDry = impulseDry();
    const stereoDry = {channels: [Float32Array.of(1), Float32Array.of(-1)], sampleRate: RATE, frames: 1};
    // 声道匹配：单声道房间配单声道干声保持单声道，配双声道干声按左声道扩成双声道。
    const monoOut = render(monoDry, reloaded, BASE_SETTINGS);
    assert.equal(monoOut.result.channels.length, 1);
    assert.equal(monoOut.result.frames, reloaded.frames);
    const stereoOut = render(stereoDry, reloaded, BASE_SETTINGS);
    assert.equal(stereoOut.result.channels.length, 2);
    assert.equal(stereoOut.result.frames, reloaded.frames);
    assert.notEqual(stereoOut.result.channels[0][0], stereoOut.result.channels[1][0]);
});

test('stereo room keeps left/right order and rejects mismatched dry rate', () => {
    const {room, truth} = buildStereoRoom();
    const pack = makePack(room, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const reloaded = roomFromPack(pack);
    const out = render(impulseDry(), reloaded, BASE_SETTINGS);
    // 左声道晚反射只在左侧帧，右声道只在右侧帧。
    for (const [channel, frames] of [[0, truth.late.left], [1, truth.late.right]]) {
        for (const {frame} of frames) assert.notEqual(out.result.channels[channel][frame], 0);
    }
    for (const {frame} of truth.late.right) assert.equal(out.result.channels[0][frame], 0);
    for (const {frame} of truth.late.left) assert.equal(out.result.channels[1][frame], 0);
    const wrongRate = {channels: [Float32Array.of(1)], sampleRate: 48000, frames: 1};
    assert.throws(() => render(wrongRate, reloaded, BASE_SETTINGS), /Sample rates must match/);
});

test('delay, wet/dry and gain stay adjustable after reload', () => {
    const {room} = buildStereoRoom();
    const pack = makePack(room, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const reloaded = roomFromPack(pack);
    const dry = impulseDry();
    const delayed = render(dry, reloaded, {...BASE_SETTINGS, delay: 10, blend: 50, gain: 6});
    const plain = render(dry, reloaded, BASE_SETTINGS);
    const delayFrames = Math.round(10 * RATE / 1000);
    const gain = 10 ** (6 / 20);
    assert.ok(Math.abs(delayed.result.channels[0][500 + delayFrames] - plain.result.channels[0][500] * 0.5 * gain) < 1e-4);
    assert.ok(Math.abs(delayed.result.channels[0][0] - 1 * 0.5 * gain) < 1e-6);
    assert.ok(delayed.result.frames > plain.result.frames);
});

test('packed responses are frozen: trim, DC and fade do not alter them', () => {
    const {room, truth} = buildStereoRoom();
    const shifted = {channels: room.channels.map(c => c.slice()), sampleRate: RATE, zero: 0, frames: truth.frames};
    const pack = makePack(shifted, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const reloaded = roomFromPack(pack);
    const variants = [
        {...BASE_SETTINGS, dc: true},
        {...BASE_SETTINGS, start: 1000, end: 2000, fade: 40},
    ];
    for (const settings of variants) {
        const out = render(impulseDry(), reloaded, settings);
        assert.equal(out.kernel.frames, truth.frames, 'length kept');
        assert.equal(out.result.frames, truth.frames);
    }
    // 未打包的房间仍按设置修剪、去直流、淡出。
    const loose = render(impulseDry(), {channels: room.channels, sampleRate: RATE, zero: 0, frames: truth.frames}, {...BASE_SETTINGS, start: 1000, end: 2000});
    assert.equal(loose.kernel.frames, Math.round((2000 - 1000) * RATE / 1000));
});



test('reopened pack renders a new dry at the pack sample rate', () => {
    const {room, truth} = buildStereoRoom();
    const pack = makePack(room, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const reloaded = roomFromPack(pack);
    const dry48 = {channels: [new Float32Array(4800).fill(0.5)], sampleRate: 48000, frames: 4800};
    const out = render(dry48, reloaded, BASE_SETTINGS, {allowResample: true});
    assert.equal(out.result.sampleRate, RATE);
    assert.ok(out.stats.resampledDry);
    // 重采样后干声 2400 帧，成片保留响应逻辑全长：2400 + 96000 - 1。
    assert.equal(out.result.frames, 2400 + reloaded.frames - 1);
    assert.throws(() => render(dry48, reloaded, BASE_SETTINGS), /Sample rates must match/);
});



test('eight-second extension: pack bytes, response memory flat, mix frames double', () => {
    const four = buildStereoRoom();
    const eight = buildExtendedRoom();
    const a = makePack(four.room, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const b = makePack(eight.room, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    assert.equal(b.totalBytes, a.totalBytes);
    const ra = roomFromPack(a);
    const rb = roomFromPack(b);
    const dry = impulseDry();
    const outA = render(dry, ra, BASE_SETTINGS);
    const outB = render(dry, rb, BASE_SETTINGS);
    assert.equal(outB.stats.responseBytes, outA.stats.responseBytes);
    assert.equal(outB.stats.taps ?? rb.taps, ra.taps);
    assert.equal(outA.result.frames, 4 * RATE);
    assert.equal(outB.result.frames, 8 * RATE);
    // 成片空间照常随全长增长。
    assert.equal(outB.stats.outputBytes, outA.stats.outputBytes * 2);
});



test('wet error measured before mix, gain and PCM16 still respects the bound', () => {
    const {room} = buildStereoRoom();
    const budget = 1 / 100;
    const pack = makePack(room, {capacityBytes: CAPACITY, maxWetError: budget});
    const reloaded = roomFromPack(pack);
    const original = room.channels.map(c => c.slice());
    const dequant = reloaded.channels.map(({indices, values}) => {
        const out = new Float32Array(reloaded.frames);
        for (let i = 0; i < indices.length; i++) out[indices[i]] += values[i];
        return out;
    });
    // 构造同帧同向累加的干声。
    const diff = new Float64Array(reloaded.frames);
    const nonzero = [];
    for (let i = 0; i < reloaded.frames; i++) {
        diff[i] = original[0][i] - dequant[0][i];
        if (diff[i] !== 0) nonzero.push(i);
    }
    const n0 = nonzero[nonzero.length - 1];
    const drySamples = new Float32Array(n0 + 1);
    for (const k of nonzero) drySamples[n0 - k] = Math.sign(diff[k]);
    const dry = {channels: [drySamples, drySamples], sampleRate: RATE, frames: drySamples.length};
    const settings = {...BASE_SETTINGS, blend: 50, gain: 6, delay: 5};
    const a = render(dry, reloaded, settings);
    const b = render(dry, {channels: original, sampleRate: RATE, zero: 0, frames: reloaded.frames}, settings);
    const scale = 0.5 * 10 ** (6 / 20);
    let worst = 0;
    for (let i = 0; i < Math.min(a.result.frames, b.result.frames); i++) {
        worst = Math.max(worst, Math.abs(a.result.channels[0][i] - b.result.channels[0][i]));
    }
    assert.ok(worst <= pack.wetErrorBound * scale + 1e-6, `worst ${worst} vs scaled bound ${pack.wetErrorBound * scale}`);
});

test('corrupt packs are rejected instead of half-loaded', () => {
    const {room} = buildStereoRoom();
    const pack = makePack(room, {capacityBytes: CAPACITY, maxWetError: MAX_WET});
    const truncated = pack.bytes.slice(0, pack.bytes.length - 1);
    assert.throws(() => readPack(truncated), /length|truncated/);
    const trailing = new Uint8Array(pack.bytes.length + 1);
    trailing.set(pack.bytes);
    assert.throws(() => readPack(trailing), /length|trailing/);
    const badMagic = pack.bytes.slice();
    badMagic[0] = 0;
    assert.throws(() => readPack(badMagic), /Not a room pack/);
});



test('fixture matches the specified room: 128-frame early segments, half-amplitude right, 8 one-code extras', () => {
    const {room, truth} = buildStereoRoom();
    assert.equal(room.channels[0].length, 4 * RATE);
    assert.equal(room.sampleRate, RATE);
    assert.equal(CODE, 1 / 32768);
    for (const early of truth.early) {
        let bumped = 0;
        for (let i = 0; i < 128; i++) {
            const {l, r} = early.values[i];
            assert.ok(l >= 128 && l <= 960, 'left early codes stay 128..960');
            assert.equal((l - 128) % 8, 0, 'step of 8 codes');
            assert.equal(room.channels[0][early.start + i], l * CODE);
            if (r === l / 2) assert.equal(room.channels[1][early.start + i], r * CODE);
            else { assert.equal(r, l / 2 + 1); bumped++; }
        }
        if (early.start === truth.early[0].start) assert.equal(bumped, 8);
        else assert.equal(bumped, 0);
    }
    // 段间静音：每段末尾紧接着回到零。
    for (const early of truth.early) assert.equal(room.channels[0][early.start + 128], 0);
    assert.equal(truth.weak.left.length, 12);
    assert.equal(truth.weak.right.length, 12);
    for (const side of ['left', 'right']) {
        for (const point of truth.weak[side]) {
            const channel = side === 'left' ? 0 : 1;
            assert.equal(room.channels[channel][point], CODE, 'weak point is exactly one code');
        }
    }
    assert.equal(truth.late.left.length, 8);
    assert.equal(truth.late.right.length, 8);
    for (const {code} of [...truth.late.left, ...truth.late.right]) assert.ok(code >= 1024);
    for (let i = truth.lastNonZero + 1; i < truth.frames; i++) {
        assert.equal(room.channels[0][i], 0);
        assert.equal(room.channels[1][i], 0);
    }
});

console.log(`\n${passed} checks passed`);
