import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clip, rate} from '../web/dsp/clip.js';
import {encodeFloatWav, decodeFloatWav, encodePcm16Wav, encodeWav} from '../web/dsp/wav.js';
import {quantize, pcmToFloat} from '../web/dsp/quantize.js';
import {pcm16} from '../web/dsp/pcm16.js';
import {measure} from '../web/dsp/measure.js';
import {fixPeaks} from '../web/dsp/peak-fix.js';
import {makeDirectPrint, makeRepairedPrint} from '../web/ui/render-print.js';

// A proof master: a >8 s tail, two adjacent opposite-polarity overrange peaks
// whose falloff ranges overlap, and a quiet passage that must stay untouched.
function proofMaster() {
    const frames = Math.round(rate * 9.5);
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
        const t = i / rate;
        left[i] = 0.18 * Math.sin(2 * Math.PI * 220 * t);
        right[i] = 0.18 * Math.sin(2 * Math.PI * 220 * t + 0.6);
    }
    // Left peaks up, right peaks down, 20 frames apart, both 2.4 FS.
    for (let i = 0; i < 60; i++) {
        const shape = Math.exp(-((i - 30) ** 2) / 90);
        left[3000 + i] += 2.4 * shape;
        right[3020 + i] -= 2.4 * Math.exp(-((i - 30) ** 2) / 90);
    }
    // Quiet passage, must survive bit-for-bit.
    for (let i = 5000; i < 5600; i++) {
        left[i] = 0.001 * (i - 5000) / 600 * Math.sin(i);
        right[i] = -0.001 * (i - 5000) / 600 * Math.cos(i);
    }
    return clip([left, right]);
}

test('overlapping falloff peaks keep the left/right relationship and stay under the ceiling', () => {
    const master = proofMaster();
    // Two overlapping regions, one around each peak.
    const peak = fixPeaks(master, {ceiling: 0.9, minGain: 0.2, maxStep: 0.01, regions: [[2840, 3060], [2960, 3180]]});
    assert.deepEqual(peak.regions, [{start: 2840, end: 3180}]);
    for (let i = 2840; i < 3180; i++) {
        for (let c = 0; c < 2; c++) assert.ok(Math.abs(peak.output.channels[c][i]) <= 0.9 + 1e-6, `frame ${i} ch ${c}`);
        // Shared per-frame gain keeps the master's L/R ratio exactly.
        const ratioMaster = master.channels[0][i] / master.channels[1][i];
        const ratioFixed = peak.output.channels[0][i] / peak.output.channels[1][i];
        if (Number.isFinite(ratioMaster) && Number.isFinite(ratioFixed)) {
            assert.ok(Math.abs(ratioMaster - ratioFixed) < 1e-5, `frame ${i}`);
        }
    }
    // Opposite polarity retained.
    const lPeakAt = 3030, rPeakAt = 3050;
    assert.ok(peak.output.channels[0][lPeakAt] > 0);
    assert.ok(peak.output.channels[1][rPeakAt] < 0);
});

test('frames outside the circled union quantize exactly like direct master quantization', () => {
    const master = proofMaster();
    const {output} = fixPeaks(master, {ceiling: 0.9, minGain: 0.2, maxStep: 0.01, regions: [[2840, 3060], [2960, 3180]]});
    for (let c = 0; c < 2; c++) {
        for (let i = 0; i < master.frames; i++) {
            if (i >= 2840 && i < 3180) continue;
            assert.equal(pcm16(output.channels[c][i]), pcm16(master.channels[c][i]), `frame ${i} ch ${c}`);
            assert.equal(output.channels[c][i], master.channels[c][i]);
        }
    }
    // The quiet passage is preserved verbatim.
    for (let c = 0; c < 2; c++) {
        for (let i = 5000; i < 5600; i++) assert.equal(output.channels[c][i], master.channels[c][i]);
    }
});

test('printed PCM16 is the same data auditioned and saved, with frames and channel order intact', () => {
    const master = proofMaster();
    const {print, peak} = makeRepairedPrint(master, {ceiling: 0.85, minGain: 0.2, maxStep: 0.01, regions: [[2840, 3180]]});
    assert.equal(print.pcm.frames, master.frames);
    assert.equal(print.pcm.channels.length, 2);
    assert.equal(print.result.frames, master.frames);
    for (let c = 0; c < 2; c++) {
        for (let i = 0; i < master.frames; i++) {
            assert.equal(print.pcm.channels[c][i], pcm16(peak.output.channels[c][i]) + 0);
            assert.equal(print.result.channels[c][i], print.pcm.channels[c][i] / 32768);
        }
    }
    const wav = encodePcm16Wav(print.pcm);
    const view = new DataView(wav);
    const dataBytes = view.getUint32(40, true);
    assert.equal(dataBytes, master.frames * 2 * 2);
    // Interleaved L,R sample order matches the print.
    for (let i = 0; i < 32; i++) {
        assert.equal(view.getInt16(44 + i * 4, true), print.pcm.channels[0][i]);
        assert.equal(view.getInt16(46 + i * 4, true), print.pcm.channels[1][i]);
    }
});

test('direct print shares the same quantized samples for playback and saving', () => {
    const master = proofMaster();
    const print = makeDirectPrint(master);
    for (let c = 0; c < 2; c++) {
        for (let i = 0; i < master.frames; i += 97) {
            assert.equal(print.pcm.channels[c][i], pcm16(master.channels[c][i]) + 0);
        }
    }
    // Overrange survives in the print's float metrics even though PCM16 clamps.
    assert.ok(print.metrics.some(m => m.over > 0));
});

test('a handoff WAV keeps the >8 s tail and redoing from the reopened master matches', () => {
    const master = proofMaster();
    assert.ok(master.frames > rate * 8);
    const reopened = decodeFloatWav(encodeFloatWav(master));
    assert.equal(reopened.frames, master.frames);
    assert.equal(reopened.channels.length, 2);
    for (let c = 0; c < 2; c++) {
        for (let i = 0; i < master.frames; i++) assert.equal(reopened.channels[c][i], master.channels[c][i]);
    }
    const options = {ceiling: 0.9, minGain: 0.2, maxStep: 0.01, regions: [[2840, 3180]]};
    const a = fixPeaks(master, options);
    const b = fixPeaks(reopened, options);
    for (let c = 0; c < 2; c++) assert.deepEqual(Array.from(a.output.channels[c]), Array.from(b.output.channels[c]));
});

test('reopened master keeps mono channel order', () => {
    const samples = Float32Array.from({length: 10}, (_, i) => (i % 2 ? 1 : -1) * (i + 0.25));
    const back = decodeFloatWav(encodeFloatWav(clip([samples])));
    assert.equal(back.channels.length, 1);
    assert.deepEqual(Array.from(back.channels[0]), Array.from(samples));
});

test('narrowing a region until there is no time to suppress a peak reports failure', () => {
    const master = proofMaster();
    const wide = fixPeaks(master, {ceiling: 0.9, minGain: 0.2, maxStep: 0.005, regions: [[2840, 3180]]});
    assert.ok(wide);
    assert.throws(
        () => fixPeaks(master, {ceiling: 0.9, minGain: 0.2, maxStep: 0.005, regions: [[3029, 3031]]}),
        /Cannot produce a finished output/
    );
});

test('changing regions starts again from the original master, never from a repaired copy', () => {
    // Two separate overrange clusters at frames 1000 and 3000.
    const frames = 4000;
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
        left[i] = 0.1 * Math.sin(i * 0.03);
        right[i] = -0.1 * Math.sin(i * 0.03);
    }
    for (const center of [1000, 3000]) {
        for (let i = -40; i <= 40; i++) {
            left[center + i] += 2.5 * Math.exp(-(i * i) / 500);
            right[center + i] -= 2.5 * Math.exp(-(i * i) / 500);
        }
    }
    const master = clip([left, right]);
    const first = fixPeaks(master, {ceiling: 0.9, minGain: 0.2, maxStep: 0.01, regions: [[900, 1100]]});
    const second = fixPeaks(master, {ceiling: 0.9, minGain: 0.2, maxStep: 0.01, regions: [[2900, 3100]]});
    // Frames untouched by the second region are exactly the master, including
    // the area the first pass had reduced.
    for (let c = 0; c < 2; c++) {
        for (let i = 0; i < 2900; i++) assert.equal(second.output.channels[c][i], master.channels[c][i]);
        for (let i = 3100; i < frames; i++) assert.equal(second.output.channels[c][i], master.channels[c][i]);
    }
    assert.ok(Math.abs(first.output.channels[0][1000]) < Math.abs(master.channels[0][1000]));
    assert.equal(second.output.channels[0][1000], master.channels[0][1000]);
    // The other overrange peak was never circled, so it stays at gain 1.
    assert.equal(first.output.channels[0][3000], master.channels[0][3000]);
});

test('a failed repair keeps the previous audible print untouched', () => {
    const master = proofMaster();
    const good = makeRepairedPrint(master, {ceiling: 0.9, minGain: 0.2, maxStep: 0.01, regions: [[2840, 3180]]});
    const before = good.print.pcm.channels.map(c => Array.from(c));
    let thrown;
    try {
        makeRepairedPrint(master, {ceiling: 0.9, minGain: 0.2, maxStep: 0.005, regions: [[3029, 3031]]});
    } catch (error) { thrown = error; }
    assert.ok(thrown instanceof Error);
    assert.deepEqual(good.print.pcm.channels.map(c => Array.from(c)), before);
});

test('a ceiling below the minimum gain reports the exact reason', () => {
    const master = clip([Float32Array.from({length: 40}, (_, i) => (i === 20 ? 8 : 0.1))]);
    assert.throws(
        () => fixPeaks(master, {ceiling: 0.5, minGain: 0.5, maxStep: 0.5, regions: [[10, 30]]}),
        /below the minimum gain/
    );
});

test('encodeWav still clamps overrange PCM16 exactly like the old rule', () => {
    const master = clip([Float32Array.from([0.2, -0.2, 3, -3])]);
    const bytes = encodeWav(master);
    const view = new DataView(bytes);
    assert.deepEqual([0, 1, 2, 3].map(i => view.getInt16(44 + i * 2, true)),
        [0.2, -0.2, 3, -3].map(pcm16));
    assert.equal(view.getInt16(48, true), 32767);
    assert.equal(view.getInt16(50, true), -32768);
});
