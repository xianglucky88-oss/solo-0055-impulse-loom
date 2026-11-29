import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createStreamPlayer} from '../web/ui/stream-player.js';

function makePlayer(events, channels = 1) {
    return createStreamPlayer({
        channels,
        sampleRate: 24000,
        onWait: cursor => events.push(['wait', cursor]),
        onResume: cursor => events.push(['resume', cursor]),
        onEnd: () => events.push(['end']),
    });
}
const chunk = (frames, value) => [new Float32Array(frames).fill(value)];

test('ready segments play at normal sample intervals', () => {
    const events = [];
    const player = makePlayer(events);
    player.push(chunk(3000, 0.25));
    const dest = [new Float32Array(1000)];
    for (let k = 0; k < 3; k++) assert.equal(player.read(dest, 1000), 1000, 'full ticks while frames are ready');
    assert.deepEqual(events, [], 'no waits while frames are ready');
    assert.equal(player.cursor, 3000);
    assert.ok(dest[0].every(v => v === 0.25), 'frames delivered in order');
});

test('a missing next frame freezes the cursor and resumes from that frame', () => {
    const events = [];
    const player = makePlayer(events);
    player.push(chunk(1500, 0.5));
    const dest = [new Float32Array(1000)];
    assert.equal(player.read(dest, 1000), 1000);
    assert.equal(player.read(dest, 1000), 500, 'partial tick up to the last ready frame');
    assert.deepEqual(events, [['wait', 1500]], 'waiting reported once at the frozen cursor');
    assert.equal(player.read(dest, 1000), 0, 'cursor frozen while starved');
    assert.deepEqual(events, [['wait', 1500]], 'no duplicate waiting notice');
    player.push(chunk(500, -0.5));
    assert.deepEqual(events, [['wait', 1500], ['resume', 1500]], 'resumes from the frozen frame');
    assert.equal(player.read(dest, 1000), 500);
    assert.ok(dest[0][0] === -0.5 && dest[0][499] === -0.5, 'continued with the newly arrived frames');
});

test('finish marks the end and the end notice fires exactly once', () => {
    const events = [];
    const player = makePlayer(events);
    player.push(chunk(1200, 1));
    player.finish(1200);
    const dest = [new Float32Array(1000)];
    assert.equal(player.read(dest, 1000), 1000);
    assert.deepEqual(events, [], 'no end notice before the cursor arrives');
    assert.equal(player.read(dest, 1000), 200);
    assert.deepEqual(events, [['end']], 'end notice as the cursor reaches the total');
    assert.equal(player.read(dest, 1000), 0);
    assert.deepEqual(events, [['end']], 'end notice fires once');
});

test('a stream waiting past the delivered frames keeps waiting until the rest arrives', () => {
    const events = [];
    const player = makePlayer(events);
    player.push(chunk(100, 1));
    player.finish(300); // total known, segments still in flight
    const dest = [new Float32Array(100)];
    assert.equal(player.read(dest, 100), 100);
    assert.equal(player.read(dest, 100), 0);
    assert.deepEqual(events, [['wait', 100]]);
    player.push(chunk(200, 1));
    assert.deepEqual(events, [['wait', 100], ['resume', 100]]);
    assert.equal(player.read(dest, 100), 100);
    assert.equal(player.read(dest, 100), 100);
    assert.equal(player.read(dest, 100), 0);
    assert.deepEqual(events, [['wait', 100], ['resume', 100], ['end']]);
});

test('stop halts the stream immediately and silently', () => {
    const events = [];
    const player = makePlayer(events);
    player.push(chunk(1000, 1));
    const dest = [new Float32Array(100)];
    assert.equal(player.read(dest, 100), 100);
    player.stop();
    assert.equal(player.read(dest, 100), 0, 'stopped player produces nothing');
    player.push(chunk(1000, 1));
    player.finish(2000);
    assert.equal(player.read(dest, 100), 0);
    assert.deepEqual(events, [], 'no notices after stop');
});

test('channel mismatches are rejected', () => {
    const player = makePlayer([], 2);
    assert.throws(() => player.push([new Float32Array(10)]), /channel count/i);
});
