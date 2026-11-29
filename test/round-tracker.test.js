import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRoundTracker} from '../web/ui/round-tracker.js';

const segment = (version, frames, fill = 0.5) => ({
    version, type: 'segment', start: 0,
    channels: [new Float32Array(frames).fill(fill), new Float32Array(frames).fill(-fill)],
});
const done = (version, totalFrames) => ({version, type: 'done', totalFrames, metrics: []});

test('stale segments and stale success/failure notices never leak into a new round', () => {
    const tracker = createRoundTracker();
    tracker.begin(1);
    assert.ok(tracker.accept(segment(1, 1000)));
    tracker.begin(2); // user changed material or settings: new round
    assert.ok(!tracker.accept(segment(1, 1000)), 'stale segment dropped');
    assert.ok(!tracker.accept(done(1, 1000)), 'stale completion dropped');
    assert.ok(!tracker.accept({version: 1, type: 'error', error: 'boom'}), 'stale failure dropped');
    assert.equal(tracker.frames, 0, 'new round starts empty');
    assert.ok(!tracker.canPlay && !tracker.canSave, 'new round starts locked');
    assert.ok(tracker.accept(segment(2, 500)));
    assert.ok(tracker.accept(done(2, 500)));
    assert.ok(tracker.canSave, 'current round completes on its own messages');
    assert.equal(tracker.result().frames, 500);
});

test('Save WAV stays locked until program and tail complete successfully', () => {
    const tracker = createRoundTracker();
    tracker.begin(1);
    assert.ok(!tracker.canSave, 'locked before anything arrives');
    tracker.accept(segment(1, 24000));
    assert.ok(!tracker.canSave, 'locked while streaming');
    tracker.accept({version: 1, type: 'ready', frames: 24000});
    assert.ok(tracker.canPlay, 'playback unlocks at the accurate first second');
    assert.ok(!tracker.canSave, 'still locked before the tail completes');
    tracker.accept(done(1, 30000));
    assert.ok(!tracker.canSave, 'locked when frames are missing');
    tracker.accept(segment(1, 6000));
    assert.ok(tracker.canSave, 'unlocked once program and tail arrived');
    assert.equal(tracker.result().frames, 30000);
});

test('a failed round never becomes exportable', () => {
    const tracker = createRoundTracker();
    tracker.begin(1);
    tracker.accept(segment(1, 24000));
    tracker.accept({version: 1, type: 'error', error: 'render failed'});
    assert.ok(!tracker.canPlay && !tracker.canSave, 'failure locks both actions');
    assert.throws(() => tracker.result(), /not complete/);
});

test('cancelling a round drops its progress and locks the actions', () => {
    const tracker = createRoundTracker();
    tracker.begin(1);
    tracker.accept(segment(1, 24000));
    tracker.accept({version: 1, type: 'ready', frames: 24000});
    tracker.reset();
    assert.ok(!tracker.active && !tracker.canPlay && !tracker.canSave);
    assert.ok(!tracker.accept(segment(1, 100)), 'no round accepts late segments');
    assert.ok(!tracker.accept(done(1, 24100)), 'no round accepts a late completion');
});
