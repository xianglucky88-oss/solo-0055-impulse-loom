import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clip} from '../web/dsp/clip.js';
import {encodeFloatWav, decodeFloatWav, encodeWav} from '../web/dsp/wav.js';
import {quantize} from '../web/dsp/quantize.js';
import {pcm16} from '../web/dsp/pcm16.js';
import {fixPeaks, solveGains, normalizeRegions, parseRegionText, readPeakSettings} from '../web/dsp/peak-fix.js';

const near = (actual, expected, epsilon = 1e-6) => Math.abs(actual - expected) <= epsilon;

function ramp(frames, amplitude = 0.5) {
    return clip([Float32Array.from({length: frames}, (_, i) => (i % 2 ? -1 : 1) * amplitude)]);
}

function stereo(frames) {
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
        left[i] = Math.sin(i * 0.07) * (i > 40 && i < 60 ? 2.2 : 0.4);
        right[i] = Math.sin(i * 0.07 + Math.PI) * (i > 40 && i < 60 ? 2.2 : 0.4);
    }
    return clip([left, right]);
}

test('float WAV round-trips samples, channels, frame count and long tails', () => {
    const frames = 24000 * 10 + 17;
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
        left[i] = Math.sin(i / 13) * 3.5;
        right[i] = -Math.cos(i / 7) * 0.0001;
    }
    const master = clip([left, right]);
    const bytes = encodeFloatWav(master);
    const back = decodeFloatWav(bytes);
    assert.equal(back.sampleRate, 24000);
    assert.equal(back.frames, frames);
    assert.equal(back.channels.length, 2);
    for (let c = 0; c < 2; c++) {
        for (let i = 0; i < frames; i++) assert.equal(back.channels[c][i], master.channels[c][i]);
    }
});

test('mono float WAV survives values above full scale exactly', () => {
    const samples = Float32Array.from([0, 1, -1, 2.5, -7.25, 1e-7, -1e-7, 1e9]);
    const master = clip([samples]);
    const back = decodeFloatWav(encodeFloatWav(master));
    assert.equal(back.channels.length, 1);
    assert.deepEqual(Array.from(back.channels[0]), Array.from(samples));
});

test('PCM16 output still uses the existing quantization and rounding', () => {
    const master = clip([Float32Array.from([0, 0.5, -0.5, 1, -1, 1.7, -1.7])]);
    const bytes = encodeWav(master);
    const view = new DataView(bytes);
    const values = [0, 1, 2, 3, 4, 5, 6].map(i => view.getInt16(44 + i * 2, true));
    assert.deepEqual(values, [0, 0.5, -0.5, 1, -1, 1.7, -1.7].map(pcm16));
    const pcm = quantize(master);
    assert.ok(pcm.channels[0] instanceof Int16Array);
});

test('regions merge when they overlap or touch and stay [start, end)', () => {
    assert.deepEqual(normalizeRegions([[10, 20], [15, 25], [25, 30], [40, 45]], 100), [{start: 10, end: 30}, {start: 40, end: 45}]);
    assert.deepEqual(normalizeRegions([], 100), []);
    assert.throws(() => normalizeRegions([[5, 5]], 100));
    assert.throws(() => normalizeRegions([[5, 101]], 100));
    assert.doesNotThrow(() => normalizeRegions([[95, 100]], 100));
    assert.deepEqual(parseRegionText('10-20, 15:25', 100), [{start: 10, end: 25}]);
});

test('gain is exactly one outside the region and capped inside it', () => {
    const master = stereo(400);
    const settings = {ceiling: 0.8, minGain: 0.1, maxStep: 0.01};
    const {gains, output} = fixPeaks(master, {...settings, regions: [[100, 200]]});
    for (let i = 0; i < 400; i++) {
        if (i < 100 || i >= 200) assert.equal(gains[i], 1, `frame ${i}`);
    }
    for (let c = 0; c < 2; c++) {
        for (let i = 100; i < 200; i++) assert.ok(Math.abs(output.channels[c][i]) <= 0.8 + 1e-6);
    }
    // Untouched frames are bit-identical to the master.
    for (let c = 0; c < 2; c++) {
        for (let i = 0; i < 100; i++) assert.equal(output.channels[c][i], master.channels[c][i]);
        for (let i = 200; i < 400; i++) assert.equal(output.channels[c][i], master.channels[c][i]);
    }
});

test('adjacent frames change by no more than maxStep, including at region edges', () => {
    const master = stereo(600);
    const {gains} = fixPeaks(master, {ceiling: 0.5, minGain: 0.01, maxStep: 0.004, regions: [[200, 300], [280, 360]]});
    for (let i = 1; i < gains.length; i++) assert.ok(Math.abs(gains[i] - gains[i - 1]) <= 0.004 + 1e-12, `frame ${i}`);
    assert.ok(near(gains[199], 1) && near(gains[360], 1));
});

test('stereo channels share the same gain and keep left/right amplitude relations', () => {
    const master = stereo(200);
    const {gains, output} = fixPeaks(master, {ceiling: 0.9, minGain: 0.1, maxStep: 0.05, regions: [[40, 80]]});
    for (let i = 40; i < 80; i++) {
        const left = master.channels[0][i];
        const right = master.channels[1][i];
        assert.ok(near(output.channels[0][i], left * gains[i]));
        assert.ok(near(output.channels[1][i], right * gains[i]));
        assert.ok(Math.sign(left) === Math.sign(output.channels[0][i]) || left === 0);
    }
});

test('repairing starts from the original master when redone', () => {
    const master = stereo(300);
    const first = fixPeaks(master, {ceiling: 0.7, minGain: 0.1, maxStep: 0.02, regions: [[100, 150]]});
    const second = fixPeaks(master, {ceiling: 0.7, minGain: 0.1, maxStep: 0.02, regions: [[100, 150]]});
    assert.deepEqual(Array.from(first.output.channels[0]), Array.from(second.output.channels[0]));
    assert.deepEqual(Array.from(master.channels[0]), Array.from(stereo(300).channels[0]));
});

test('a region too narrow to reach the needed gain is reported', () => {
    const master = clip([Float32Array.from({length: 100}, (_, i) => (i === 50 ? 3 : 0.1))]);
    assert.throws(
        () => fixPeaks(master, {ceiling: 0.5, minGain: 0.1, maxStep: 0.01, regions: [[50, 51]]}),
        /too narrow|Cannot produce/
    );
});

test('a peak below the minimum gain is reported', () => {
    const master = clip([Float32Array.from({length: 100}, (_, i) => (i === 50 ? 100 : 0.1))]);
    assert.throws(
        () => fixPeaks(master, {ceiling: 0.5, minGain: 0.1, maxStep: 1, regions: [[40, 60]]}),
        /minimum gain/
    );
});

test('peak settings reject out-of-range limits', () => {
    assert.throws(() => readPeakSettings({ceiling: 1.1, minGain: 0.5, maxStep: 0.1}));
    assert.throws(() => readPeakSettings({ceiling: 0.9, minGain: 0, maxStep: 0.1}));
    assert.throws(() => readPeakSettings({ceiling: 0.9, minGain: 1.1, maxStep: 0.1}));
    assert.throws(() => readPeakSettings({ceiling: 0.9, minGain: 0.5, maxStep: 0}));
});

test('a master already within the ceiling keeps gain 1 and quantizes like direct', () => {
    const master = clip([Float32Array.from({length: 64}, (_, i) => Math.sin(i) * 0.2)]);
    const {gains, output} = fixPeaks(master, {ceiling: 0.9, minGain: 0.1, maxStep: 0.01, regions: [[10, 40]]});
    for (const gain of gains) assert.equal(gain, 1);
    assert.deepEqual(Array.from(output.channels[0]), Array.from(master.channels[0]));
});

test('gain envelope never exceeds one even with a ceiling of one', () => {
    const master = ramp(100, 2);
    const {gains} = fixPeaks(master, {ceiling: 1, minGain: 0.1, maxStep: 0.02, regions: [[0, 100]]});
    for (const gain of gains) assert.ok(gain <= 1 + 1e-12);
    for (const gain of gains) assert.ok(gain >= 0.1 - 1e-12);
});

test('solveGains with no regions is a no-op', () => {
    const master = stereo(50);
    const solved = solveGains(master, {regions: []});
    assert.equal(solved.repaired, false);
    assert.deepEqual(Array.from(solved.gains), new Array(50).fill(1));
});
