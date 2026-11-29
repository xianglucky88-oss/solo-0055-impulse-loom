import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareImpulse} from '../web/dsp/prepare.js';
import {makeSource, makeImpulse, SETTINGS, SECOND} from './fixtures.js';

test('verification material: two ~8 s stereo clips within app limits', () => {
    const source = makeSource();
    const impulse = makeImpulse();
    for (const clip of [source, impulse]) {
        assert.equal(clip.channels.length, 2, 'stereo');
        assert.equal(clip.sampleRate, 24000, 'internal 24 kHz');
        const seconds = clip.frames/clip.sampleRate;
        assert.ok(seconds > 7.5 && seconds <= 8, `near eight seconds, got ${seconds}`);
    }
});

test('dry program peaks at most at full scale and stays aperiodic enough to spot edits', () => {
    const source = makeSource();
    let peak = 0;
    for (const channel of source.channels)
        for (const value of channel) peak = Math.max(peak, Math.abs(value));
    assert.ok(peak <= 1, `dry peak ${peak} exceeds full scale`);
    assert.ok(peak > 0.5, 'dry program is not degenerate');
    // Per-100 ms RMS blocks are all distinct: any dropped or replayed frame
    // shifts the block sequence and is immediately detectable.
    const block = Math.round(SECOND/10);
    const rms = new Set();
    for (let start = 0; start + block <= source.frames; start += block) {
        let square = 0;
        for (let i = start; i < start + block; i++) square += source.channels[0][i]**2;
        const value = Math.sqrt(square/block);
        for (const seen of rms) assert.ok(Math.abs(seen - value) > 1e-6, 'repeating dry block would hide dropped frames');
        rms.add(value);
    }
});

test('prepared response sums to at most 1 per channel and ends non-zero', () => {
    const kernel = prepareImpulse(makeImpulse(), SETTINGS);
    assert.equal(kernel.frames, makeImpulse().frames, 'untrimmed settings keep the full response');
    for (const channel of kernel.channels) {
        let sum = 0;
        for (const value of channel) sum += Math.abs(value);
        assert.ok(sum <= 1, `prepared response sums to ${sum}`);
        assert.notEqual(channel[channel.length - 1], 0, 'response must reach its final sample');
    }
});
