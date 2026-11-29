import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clip} from '../web/dsp/clip.js';
import {render} from '../web/dsp/render.js';
import {createRoundTracker} from '../web/ui/round-tracker.js';
import {makeSource, makeImpulse, SETTINGS, maxCodeDiff} from './fixtures.js';

// Simulate the Web Worker global scope around the real worker module,
// including transfer semantics: the receiver gets a clone while the sender's
// transferred buffers are detached.
const posted = [];
globalThis.self = {
    postMessage: (message, transfers) => {
        const copy = structuredClone(message);
        for (const buffer of transfers ?? []) buffer.transfer();
        posted.push(copy);
    },
};
await import('../web/ui/worker.js');
const send = data => self.onmessage({data});
const drain = () => posted.splice(0, posted.length);

const impulse = clip([new Float32Array(960).map((_, i) => (i === 0 ? 0.7 : 0.01*Math.sin(i)))]); // 40 ms
const settings = {start: 0, end: 0, fade: 0, blend: 50, delay: 10, gain: 0, dc: false};
const dry = (frames, value = 0.5) => [new Float32Array(frames).fill(value)];

test('worker streams a full round and tags every message with the round version', () => {
    send({version: 1, type: 'start', impulse, settings});
    send({version: 1, type: 'dry', channels: dry(24000)});
    send({version: 1, type: 'finish'});
    const messages = drain();
    assert.ok(messages.every(message => message.version === 1), 'every message carries the round version');
    assert.equal(messages[0].type, 'kernel', 'prepared kernel comes first');
    const segments = messages.filter(message => message.type === 'segment');
    assert.ok(segments.length >= 2, 'program and tail arrive as segments');
    const delivered = segments.reduce((sum, segment) => sum + segment.channels[0].length, 0);
    const done = messages.find(message => message.type === 'done');
    assert.ok(messages.some(message => message.type === 'ready'), 'first-second readiness reported');
    assert.equal(delivered, done.totalFrames, 'segments add up to the announced total');
    assert.equal(done.totalFrames, 24000 + impulse.frames - 1 + Math.round(settings.delay*24));
});

test('worker ignores stale batches, and cancel stops a round mid-flight', () => {
    drain();
    send({version: 2, type: 'start', impulse, settings});
    send({version: 2, type: 'dry', channels: dry(2400)});
    send({version: 99, type: 'dry', channels: dry(2400)}); // stale: no such round
    send({version: 2, type: 'cancel'});                   // user cancelled
    send({version: 2, type: 'dry', channels: dry(2400)}); // late batch after cancel
    send({version: 2, type: 'finish'});                   // late finish after cancel
    const messages = drain();
    assert.equal(messages.filter(message => message.type === 'segment').length, 1, 'only the live batch produced a segment');
    assert.ok(!messages.some(message => message.type === 'done'), 'cancelled round never completes');
    // A new round starts cleanly afterwards.
    send({version: 3, type: 'start', impulse, settings});
    send({version: 3, type: 'dry', channels: dry(2400)});
    send({version: 3, type: 'finish'});
    const next = drain();
    assert.ok(next.every(message => message.version === 3));
    assert.ok(next.some(message => message.type === 'done'), 'new round completes after a cancelled one');
});

test('worker reports settings errors for the current round only', () => {
    drain();
    send({version: 4, type: 'start', impulse, settings: {...settings, start: 5000, end: 10}}); // empty trim
    const messages = drain();
    assert.equal(messages.length, 1);
    assert.equal(messages[0].type, 'error');
    assert.equal(messages[0].version, 4);
    send({version: 4, type: 'dry', channels: dry(2400)}); // round is dead
    assert.deepEqual(drain(), [], 'failed round accepts no batches');
});

test('end to end: the app delivery pattern exports the one-shot mix', () => {
    drain();
    const source = makeSource();
    const room = makeImpulse();
    const tracker = createRoundTracker();
    tracker.begin(5);
    send({version: 5, type: 'start', impulse: room, settings: SETTINGS});
    // The app delivers the source once, in 100 ms batches, then finishes.
    for (let offset = 0; offset < source.frames; offset += 2400)
        send({version: 5, type: 'dry', channels: source.channels.map(channel => channel.slice(offset, Math.min(offset + 2400, source.frames)))});
    send({version: 5, type: 'finish'});
    for (const message of drain()) assert.ok(tracker.accept(message), `message of type ${message.type} applies`);
    assert.ok(tracker.canPlay && tracker.canSave, 'round unlocked playback and export');
    const want = render(source, room, SETTINGS).result;
    const exported = tracker.result();
    assert.equal(exported.frames, want.frames);
    assert.ok(maxCodeDiff(exported, want) <= 1, 'app-pattern export deviates from one-shot render');
});
