import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createConvolver} from '../web/dsp/stream-convolver.js';
import {convolve} from '../web/dsp/convolve.js';
import {createMixStream} from '../web/dsp/mix-stream.js';
import {render} from '../web/dsp/render.js';
import {clip} from '../web/dsp/clip.js';
import {makeImpulse, maxCodeDiff} from './fixtures.js';

function naiveConvolve(input, impulse) {
    const out = new Float64Array(input.length + impulse.length - 1);
    for (let n = 0; n < input.length; n++)
        for (let k = 0; k < impulse.length; k++) out[n + k] += input[n]*impulse[k];
    return out;
}
function randomArray(seed, length) {
    let state = seed >>> 0;
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        out[i] = state/4294967296 - 0.5;
    }
    return out;
}
function concat(parts) {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Float32Array(total);
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
}

test('streamed convolution matches a naive reference and keeps full length', () => {
    const input = randomArray(7, 300);
    const impulse = randomArray(13, 120);
    const stream = createConvolver(impulse);
    const parts = [];
    for (let offset = 0; offset < input.length; offset += 37)
        parts.push(stream.push(input.subarray(offset, Math.min(offset + 37, input.length))));
    parts.push(stream.flush());
    const got = concat(parts);
    const want = naiveConvolve(input, impulse);
    assert.equal(got.length, input.length + impulse.length - 1, 'convolution length N + M - 1');
    let worst = 0;
    for (let i = 0; i < want.length; i++) worst = Math.max(worst, Math.abs(got[i] - want[i]));
    assert.ok(worst < 1e-5, `streamed convolution deviates by ${worst}`);
});

test('streamed convolution agrees with the one-shot convolve within one PCM16 code', () => {
    const input = randomArray(3, 20000);
    const impulse = randomArray(5, 5000);
    const stream = createConvolver(impulse);
    const parts = [];
    for (let offset = 0; offset < input.length; offset += 997)
        parts.push(stream.push(input.subarray(offset, Math.min(offset + 997, input.length))));
    parts.push(stream.flush());
    const got = {channels: [concat(parts)]};
    const want = {channels: [convolve(input, impulse)]};
    assert.ok(maxCodeDiff(got, want) <= 1, 'batched convolution differs from one-shot by more than one code');
});

test('equal-length appends cost equal work no matter how much was delivered', () => {
    const impulse = makeImpulse().channels[0]; // the full ~8 s response
    const stream = createConvolver(impulse);
    const push = 24000;
    const costs = [];
    let previous = 0;
    for (let k = 0; k < 8; k++) {
        stream.push(randomArray(100 + k, push));
        costs.push(stream.work - previous);
        previous = stream.work;
    }
    assert.ok(costs[0] > 0, 'the convolver does measurable work');
    for (const cost of costs) assert.equal(cost, costs[0], 'append work must not grow with delivered program');
});

test('delivered dry buffers may be recycled by the upstream immediately', () => {
    const impulse = randomArray(9, 2000);
    const a = randomArray(21, 5000), b = randomArray(22, 5000);
    const pristine = concat([a.slice(), b.slice()]);
    const stream = createConvolver(impulse);
    const parts = [stream.push(a)];
    a.fill(NaN); // upstream recycles the batch right after delivery
    parts.push(stream.push(b));
    b.fill(NaN);
    parts.push(stream.flush());
    const got = concat(parts);
    const want = naiveConvolve(pristine, impulse);
    for (let i = 0; i < want.length; i++) {
        assert.ok(Number.isFinite(got[i]), `recycled input leaked into frame ${i}`);
        assert.ok(Math.abs(got[i] - want[i]) < 1e-5, 'output changed after upstream recycled a batch');
    }
});

test('mix stream output is stable when the caller reuses delivered dry batches', () => {
    const kernel = clip([randomArray(31, 1500), randomArray(32, 1500)]);
    const settings = {start: 0, end: 0, fade: 0, blend: 60, delay: 12, gain: -3, dc: false};
    const first = [randomArray(41, 3000), randomArray(42, 3000)];
    const second = [randomArray(43, 2500), randomArray(44, 2500)];
    const stream = createMixStream({kernel, settings});
    const parts = [stream.pushDry(first)];
    first[0].fill(9); first[1].fill(-9); // caller recycles both batches
    parts.push(stream.pushDry(second));
    second[0].fill(9); second[1].fill(-9);
    const {chunk, totalFrames} = stream.finish();
    parts.push(chunk);
    const got = {channels: [0, 1].map(c => concat(parts.filter(Boolean).map(part => part.channels[c])))};
    const source = clip([concat([randomArray(41, 3000), randomArray(43, 2500)]),
                         concat([randomArray(42, 3000), randomArray(44, 2500)])]);
    const want = render(source, kernel, settings);
    assert.equal(got.channels[0].length, totalFrames);
    assert.ok(maxCodeDiff(got, want.result) <= 1, 'recycled dry batches corrupted the mix');
});
