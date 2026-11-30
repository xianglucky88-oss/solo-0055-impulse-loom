import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clip} from '../web/dsp/clip.js';
import {fixPeaks} from '../web/dsp/peak-fix.js';
import {feasible} from './feasible.mjs';

// Deterministic PRNG so failures are reproducible.
function rng(seed) {
    let state = seed >>> 0;
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 4294967296;
    };
}

function randomMaster(random, frames) {
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
        left[i] = (random() * 2 - 1) * (random() < 0.08 ? 3.5 : 0.6);
        right[i] = (random() * 2 - 1) * (random() < 0.08 ? 3.5 : 0.6);
    }
    return clip([left, right]);
}

test('solver success/failure agrees with an independent feasibility check', () => {
    const random = rng(12345);
    let solved = 0;
    let failed = 0;
    for (let trial = 0; trial < 300; trial++) {
        const frames = 60 + Math.floor(random() * 200);
        const master = randomMaster(random, frames);
        const count = 1 + Math.floor(random() * 2);
        const regions = Array.from({length: count}, () => {
            const width = 20 + Math.floor(random() * 140);
            const start = Math.floor(random() * frames);
            const end = Math.min(frames, start + width);
            return [start, end];
        }).filter(([s, e]) => e > s);
        if (!regions.length) continue;
        const ceiling = 0.2 + random() * 0.79;
        const minGain = 0.01 + random() * 0.2;
        const maxStep = 0.005 + random() * 0.08;

        const merged = [];
        for (const region of regions.slice().sort((a, b) => a[0] - b[0])) {
            const last = merged[merged.length - 1];
            if (last && region[0] <= last[1]) last[1] = Math.max(last[1], region[1]);
            else merged.push([...region]);
        }
        const expected = feasible(master, {regions: merged, ceiling, minGain, maxStep});
        let result;
        try {
            result = fixPeaks(master, {ceiling, minGain, maxStep, regions});
        } catch (error) {
            assert.equal(expected, false, `solver failed unexpectedly: ${error.message} for trial ${trial}`);
            failed++;
            continue;
        }
        assert.equal(expected, true, `solver succeeded where interval check disagrees at trial ${trial}`);
        solved++;

        // Verify every hard constraint directly against the returned envelope.
        const total = master.frames;
        for (let i = 0; i < total; i++) {
            const g = result.gains[i];
            assert.ok(g >= minGain - 1e-12 && g <= 1 + 1e-12, `gain bounds at ${i}`);
            if (i > 0) assert.ok(Math.abs(g - result.gains[i - 1]) <= maxStep + 1e-12, `step at ${i}`);
            const inUnion = merged.some(([s, e]) => i >= s && i < e);
            if (!inUnion) assert.equal(g, 1, `gain outside region at ${i}`);
            else for (const channel of result.output.channels) {
                assert.ok(Math.abs(channel[i]) <= ceiling + 1e-5, `ceiling at ${i}`);
            }
        }
    }
    assert.ok(solved > 20 && failed > 20, `expected a mix of outcomes, got ${solved}/${failed}`);
});
