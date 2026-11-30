import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clip} from '../web/dsp/clip.js';
import {fixPeaks} from '../web/dsp/peak-fix.js';

// Deck handoff commonly has a positive peak in one channel next to a negative
// peak in the other, whose falloffs overlap. Both must be tamed by one shared
// per-frame gain, keeping the L/R sign and magnitude relation.

function deckMaster() {
    const frames = 8000;
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
        left[i] = 0.05 * Math.sin(i * 0.11);
        right[i] = 0.05 * Math.sin(i * 0.11 + 0.5);
    }
    // Left +3.1 overrange at 3000, right -2.7 at 3040; both decay over ~120 frames.
    for (let i = -180; i <= 180; i++) {
        left[3000 + i] += 3.1 * Math.exp(-(i * i) / (2 * 60 * 60));
        right[3040 + i] -= 2.7 * Math.exp(-(i * i) / (2 * 90 * 90));
    }
    return clip([left, right]);
}

test('adjacent opposite-polarity peaks with overlapping falloff share one gain', () => {
    const master = deckMaster();
    const regions = [[2400, 3150], [2950, 3650]];
    const {regions: merged, gains, output} = fixPeaks(master, {ceiling: 0.9, minGain: 0.1, maxStep: 0.002, regions});
    assert.deepEqual(merged, [{start: 2400, end: 3650}]);

    // Every channel under the ceiling within the union.
    for (let i = 2400; i < 3650; i++) {
        for (const channel of output.channels) assert.ok(Math.abs(channel[i]) <= 0.9 + 1e-9, `frame ${i}`);
    }
    // Sign is preserved and the amplitude relation is exactly the shared gain.
    for (let i = 2400; i < 3650; i++) {
        for (let c = 0; c < 2; c++) {
            const before = master.channels[c][i];
            const after = output.channels[c][i];
            if (before !== 0) assert.ok(Math.sign(before) === Math.sign(after), `sign at ${i}/${c}`);
            assert.ok(Math.abs(after - before * gains[i]) < 1e-12, `relation at ${i}/${c}`);
        }
    }
    assert.ok(output.channels[0][3000] > 0);
    assert.ok(output.channels[1][3040] < 0);
});

test('outside the union is untouched even between two originally separate regions', () => {
    const master = deckMaster();
    const {output} = fixPeaks(master, {ceiling: 0.9, minGain: 0.1, maxStep: 0.002, regions: [[2400, 3150], [2950, 3650]]});
    for (let c = 0; c < 2; c++) {
        for (let i = 0; i < 2400; i++) assert.equal(output.channels[c][i], master.channels[c][i]);
        for (let i = 3650; i < master.frames; i++) assert.equal(output.channels[c][i], master.channels[c][i]);
    }
});
