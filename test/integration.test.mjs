import {test} from 'node:test';
import assert from 'node:assert/strict';
import {render} from '../web/dsp/render.js';
import {measure} from '../web/dsp/measure.js';
import {encodeFloatWav, decodeFloatWav} from '../web/dsp/wav.js';
import {fixPeaks} from '../web/dsp/peak-fix.js';
import {quantize, pcmToFloat} from '../web/dsp/quantize.js';
import {pcm16} from '../web/dsp/pcm16.js';
import {strike} from '../web/dsp/generator.js';
import {chamber} from '../web/dsp/room.js';

const settings = {start: 0, end: 0, fade: 40, blend: 45, delay: 25, gain: 12, dc: false};

function findWorstFrames(master, count) {
    const frames = master.frames;
    const peaks = new Float64Array(frames);
    for (const channel of master.channels) {
        for (let i = 0; i < frames; i++) peaks[i] = Math.max(peaks[i], Math.abs(channel[i]));
    }
    return Array.from(peaks.keys())
        .filter(i => peaks[i] > 1)
        .sort((a, b) => peaks[b] - peaks[a])
        .slice(0, count);
}

test('night shift: render, save handoff, reopen, repair, print', () => {
    const source = strike();
    const impulse = chamber();
    const output = render(source, impulse, settings);
    const master = output.result;
    assert.ok(master.channels.length === 2);
    assert.equal(master.frames, output.master.frames);

    const reopened = decodeFloatWav(encodeFloatWav(master));
    assert.equal(reopened.frames, master.frames);
    assert.equal(reopened.sampleRate, 24000);
    assert.equal(reopened.channels.length, 2);

    const over = findWorstFrames(reopened, 1);
    assert.ok(over.length > 0, 'default mix with +12 dB output gain should overrange');
    const hot = over[0];
    const region = [Math.max(0, hot - 2400), Math.min(reopened.frames, hot + 2400)];
    const peak = fixPeaks(reopened, {ceiling: 0.95, minGain: 0.05, maxStep: 0.0005, regions: [region]});
    for (let c = 0; c < reopened.channels.length; c++) {
        for (let i = region[0]; i < region[1]; i++) {
            assert.ok(Math.abs(peak.output.channels[c][i]) <= 0.95 + 1e-5, `frame ${i} ch ${c}`);
        }
    }
    const pcm = quantize(peak.output);
    const playback = pcmToFloat(pcm);
    assert.equal(playback.frames, master.frames);
    for (let c = 0; c < pcm.channels.length; c++) {
        for (let i = 0; i < pcm.frames; i += 53) {
            assert.equal(playback.channels[c][i], pcm.channels[c][i] / 32768);
        }
    }
    // Frames outside the region keep the direct master quantization.
    for (let c = 0; c < master.channels.length; c++) {
        for (let i = 0; i < region[0]; i += 31) assert.equal(pcm.channels[c][i], pcm16(master.channels[c][i]) + 0);
        for (let i = region[1]; i < master.frames; i += 31) assert.equal(pcm.channels[c][i], pcm16(master.channels[c][i]) + 0);
    }
});

test('repair errors do not disturb the float master handed in', () => {
    const master = render(strike(), chamber(), settings).result;
    const copy = master.channels.map(channel => Float32Array.from(channel));
    const hot = findWorstFrames(master, 1)[0];
    assert.throws(() => fixPeaks(master, {ceiling: 0.95, minGain: 0.05, maxStep: 0.000001, regions: [[hot, hot + 1]]}));
    for (let c = 0; c < master.channels.length; c++) {
        assert.deepEqual(Array.from(master.channels[c]), Array.from(copy[c]));
    }
});

test('measure reports overrange from the float master, not the clamped PCM16', () => {
    const master = render(strike(), chamber(), settings).result;
    const metrics = measure(master);
    assert.ok(metrics.some(m => m.peak > 1 && m.over > 0));
});
