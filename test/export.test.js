import {test} from 'node:test';
import assert from 'node:assert/strict';
import {render} from '../web/dsp/render.js';
import {clip} from '../web/dsp/clip.js';
import {encodeWav} from '../web/dsp/wav.js';
import {makeSource, makeImpulse, maxCodeDiff} from './fixtures.js';
import {createRig} from './rig.js';

// Deterministic pseudo-random batchings of the same program.
function batchings(frames, seed, count) {
    let state = seed >>> 0;
    const rand = n => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return 1 + (state/4294967296)*n | 0;
    };
    const plans = [];
    for (let k = 0; k < count; k++) {
        const cuts = [];
        let at = 0;
        while (at < frames) {
            const step = Math.min(rand(30000), frames - at);
            cuts.push([at, at + step]);
            at += step;
        }
        plans.push(cuts);
    }
    return plans;
}

const source = makeSource();
const impulse = makeImpulse();
const program = clip(source.channels.map(channel => channel.slice(0, 96000))); // 4 s keeps the matrix fast
const room = clip(impulse.channels.map(channel => channel.slice(0, 28800)));   // 1.2 s response
const settingsMatrix = [
    {start: 0, end: 0, fade: 0, blend: 50, delay: 30, gain: 0, dc: false},
    {start: 0, end: 0, fade: 0, blend: 100, delay: 0, gain: -6, dc: false},
    {start: 40, end: 900, fade: 60, blend: 25, delay: 250, gain: 3, dc: true},
];

test('any batching exports within one PCM16 code of the one-shot render', () => {
    for (const settings of settingsMatrix) {
        const want = render(program, room, settings).result;
        for (const cuts of batchings(program.frames, 99, 4)) {
            const rig = createRig({impulse: room, settings});
            for (const [from, to] of cuts) rig.deliver(program.channels.map(channel => channel.slice(from, to)));
            rig.finish();
            const exported = rig.tracker.result();
            assert.equal(exported.frames, want.frames, 'full length preserved for every batching');
            assert.ok(maxCodeDiff(exported, want) <= 1,
                `batching ${JSON.stringify(cuts.slice(0, 3))}… deviates under settings ${JSON.stringify(settings)}`);
        }
    }
});

test('mono program through a stereo room exports stereo and matches one-shot', () => {
    const mono = clip([program.channels[0]]);
    const settings = settingsMatrix[0];
    const want = render(mono, room, settings).result;
    const rig = createRig({impulse: room, settings, channels: 2});
    for (const [from, to] of batchings(mono.frames, 7, 2)[0]) rig.deliver([mono.channels[0].slice(from, to)]);
    rig.finish();
    const exported = rig.tracker.result();
    assert.equal(exported.channels.length, 2, 'mono source expands to the stereo room');
    assert.ok(maxCodeDiff(exported, want) <= 1);
});

test('export reuses auditioned frames with 24 kHz PCM16, channels, pre-delay and full length', () => {
    const settings = settingsMatrix[0];
    const want = render(program, room, settings).result;
    const rig = createRig({impulse: room, settings});
    for (const [from, to] of batchings(program.frames, 55, 1)[0]) rig.deliver(program.channels.map(channel => channel.slice(from, to)));
    rig.finish();
    const exported = rig.tracker.result();
    assert.equal(exported.sampleRate, 24000, '24 kHz preserved');
    assert.equal(exported.channels.length, 2, 'channel count preserved');
    const delay = Math.round(settings.delay*24000/1000);
    const expected = Math.max(program.frames, program.frames + room.frames - 1 + delay);
    assert.equal(exported.frames, expected, 'pre-delay and full tail preserved');
    assert.equal(exported.frames, want.frames);

    const bytes = encodeWav(exported);
    const view = new DataView(bytes);
    const ascii = (offset, length) => String.fromCharCode(...new Uint8Array(bytes, offset, length));
    assert.equal(ascii(0, 4), 'RIFF');
    assert.equal(ascii(8, 4), 'WAVE');
    assert.equal(view.getUint16(22, true), 2, 'stereo in the header');
    assert.equal(view.getUint32(24, true), 24000, '24 kHz in the header');
    assert.equal(view.getUint16(34, true), 16, 'PCM16 in the header');
    assert.equal(view.getUint32(40, true), exported.frames*2*2, 'data length matches frames × channels × 2');
    assert.equal(bytes.byteLength, 44 + exported.frames*2*2);
});
