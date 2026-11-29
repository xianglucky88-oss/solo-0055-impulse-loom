import {test} from 'node:test';
import assert from 'node:assert/strict';
import {render} from '../web/dsp/render.js';
import {clip} from '../web/dsp/clip.js';
import {createRenderRound} from '../web/dsp/render-round.js';
import {makeSource, makeImpulse, SETTINGS, SECOND, maxCodeDiff} from './fixtures.js';
import {createRig} from './rig.js';

const source = makeSource();
const impulse = makeImpulse();
let reference; // one-shot render of the full program, computed once
function oneShot() {
    reference ??= render(source, impulse, SETTINGS);
    return reference;
}
const slice = (from, to) => source.channels.map(channel => channel.slice(from, to));

function assertPlayedMatches(rig, want, from, to, message) {
    const played = rig.played();
    assert.ok(rig.player.cursor >= to, `${message}: not enough frames played`);
    for (let c = 0; c < played.length; c++) {
        const got = {channels: [played[c].subarray(from, to)]};
        const exp = {channels: [want.result.channels[c].subarray(from, to)]};
        assert.ok(maxCodeDiff(got, exp) <= 1, `${message}: played channel ${c + 1} deviates`);
    }
}

test('withheld seconds stall at exact seams, resume in place, and carry reverb tails', () => {
    const want = oneShot();
    const rig = createRig({impulse, settings: SETTINGS});

    // Deliver the first second: the accurate first second is ready and Play
    // mix may start while the rest of the program is still undelivered.
    rig.deliver(slice(0, SECOND));
    assert.equal(rig.tracker.frames, SECOND, 'exactly the first second finalized');
    assert.ok(rig.tracker.canPlay, 'Play mix unlocks at the accurate first second');
    assert.ok(!rig.tracker.canSave, 'Save WAV stays locked before the tail completes');

    // Play through the first second at normal cadence, then the player must
    // stall exactly on the seam, freeze its cursor and ask once for more.
    for (let k = 0; k < 10; k++) assert.equal(rig.tick(), 2400, 'ready frames keep normal sample spacing');
    assert.equal(rig.tick(), 0, 'starved tick produces no frames');
    assert.deepEqual(rig.waits, [SECOND], 'single waiting notice at the frozen cursor');
    assert.equal(rig.tick(), 0, 'cursor stays frozen while starved');
    assert.deepEqual(rig.waits, [SECOND], 'no repeated waiting notices for one stall');
    assert.equal(rig.player.cursor, SECOND, 'cursor frozen on the seam');
    assertPlayedMatches(rig, want, 0, SECOND, 'first second as played');

    // Release only the second second: playback resumes from the frozen frame.
    rig.deliver(slice(SECOND, 2*SECOND));
    assert.deepEqual(rig.resumes, [SECOND], 'resume continues from the frozen frame');
    for (let k = 0; k < 10; k++) assert.equal(rig.tick(), 2400);
    assert.equal(rig.tick(), 0);
    assert.deepEqual(rig.waits, [SECOND, 2*SECOND], 'second stall lands on the next seam');
    assertPlayedMatches(rig, want, 0, 2*SECOND, 'two seconds as played');

    // Release the third second, then after the second resume send the rest.
    rig.deliver(slice(2*SECOND, 3*SECOND));
    assert.deepEqual(rig.resumes, [SECOND, 2*SECOND]);
    rig.deliver(slice(3*SECOND, source.frames));
    rig.finish();
    assert.ok(rig.tracker.canSave, 'Save WAV unlocks once program and tail complete');
    rig.runUntil(() => rig.isEnded());
    assert.equal(rig.player.cursor, rig.tracker.totalFrames, 'played to the exact end');
    assert.equal(rig.tracker.totalFrames, want.result.frames, 'streamed length matches one-shot length');

    // The whole played program matches the one-shot render: no dropped or
    // replayed frames anywhere (the dry contour makes any edit visible).
    const played = rig.played();
    assert.equal(played[0].length, want.result.frames, 'no frames missing or duplicated');
    assert.ok(maxCodeDiff({channels: played}, want.result) <= 1, 'played program deviates from one-shot');

    // Both seams must carry a non-zero reverb tail from the dry audio that
    // arrived before them, and the stream must actually contain it.
    for (const seam of [SECOND, 2*SECOND]) {
        const preSeam = render(clip(slice(0, seam)), impulse, SETTINGS).result;
        const window = 4800; // 200 ms right after the seam
        let tail = 0;
        for (const channel of preSeam.channels)
            for (let i = seam; i < seam + window; i++) tail = Math.max(tail, Math.abs(channel[i]));
        assert.ok(tail > 1e-4, `no reverb tail measured after the seam at ${seam}`);
        assertPlayedMatches(rig, want, seam, seam + window, `seam at ${seam} keeps the tail`);
    }

    // Export reuses the auditioned frames and matches the one-shot render.
    const exported = rig.tracker.result();
    assert.equal(exported.frames, want.result.frames);
    assert.ok(maxCodeDiff(exported, want.result) <= 1, 'export deviates from one-shot render');
});

test('unequal batches delivered ahead never stall and stay sample-continuous', () => {
    const want = oneShot();
    const rig = createRig({impulse, settings: SETTINGS});
    rig.deliver(slice(0, SECOND));
    // Unequal batches after the first second; each lands while the previous
    // ones are still playing (delivery stays ahead of the cursor).
    const bounds = [SECOND, 27000, 31500, 55500, 60000, 123456, 150000, source.frames];
    for (let b = 0; b < bounds.length - 1; b++) {
        rig.deliver(slice(bounds[b], bounds[b + 1]));
        assert.ok(rig.player.available > rig.player.cursor, 'next segment ready before the previous played out');
        rig.tick();
        rig.tick();
    }
    rig.finish();
    rig.runUntil(() => rig.isEnded());
    assert.deepEqual(rig.waits, [], 'no false waits when delivery stays ahead');
    assert.deepEqual(rig.resumes, [], 'no resumes without stalls');
    const played = rig.played();
    assert.equal(played[0].length, want.result.frames, 'continuous 24 kHz frame sequence');
    assert.ok(maxCodeDiff({channels: played}, want.result) <= 1, 'played program deviates from one-shot');
    assert.ok(maxCodeDiff(rig.tracker.result(), want.result) <= 1, 'export deviates from one-shot');
});

test('programs shorter than one second play at their actual length', () => {
    const frames = 10000;
    const short = clip(slice(0, frames));
    const rig = createRig({impulse, settings: SETTINGS});
    rig.deliver(short.channels);
    assert.ok(!rig.tracker.canPlay, 'sub-second program is not ready before completion');
    rig.finish();
    assert.ok(rig.tracker.canPlay, 'short program unlocks once fully rendered');
    const want = render(short, impulse, SETTINGS).result;
    assert.equal(rig.tracker.totalFrames, want.frames, 'actual length including pre-delay and tail');
    rig.runUntil(() => rig.isEnded());
    const played = rig.played();
    assert.equal(played[0].length, want.frames, 'played at the actual length');
    assert.ok(maxCodeDiff({channels: played}, want) <= 1);
});
