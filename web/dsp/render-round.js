import {prepareImpulse} from './prepare.js';
import {createMixStream} from './mix-stream.js';

// One render round: prepares the kernel from the current room settings, then
// turns dry batches into finalized mix segments. pushDry()/finish() return
// event lists ({segment|ready|done}) for the worker to forward. The first
// accurate second of mix (or the whole program when shorter) gates playback;
// only a fully delivered program plus reverb tail gates export.
export function createRenderRound({impulse, settings}) {
    const kernel = prepareImpulse(impulse, settings);
    const stream = createMixStream({kernel, settings});
    const firstSecond = kernel.sampleRate; // frames that make up the accurate first second
    let emitted = 0;
    let ready = false;
    let done = false;
    let levels = null; // per-channel incremental peak/RMS/over accumulators

    function account(chunk) {
        levels ??= chunk.channels.map(() => ({peak: 0, square: 0, over: 0}));
        chunk.channels.forEach((samples, c) => {
            for (const value of samples) {
                const magnitude = Math.abs(value);
                if (magnitude > levels[c].peak) levels[c].peak = magnitude;
                levels[c].square += value*value;
                if (magnitude > 1) levels[c].over++;
            }
        });
    }
    function segmentEvents(chunk, events) {
        if (!chunk) return;
        account(chunk);
        events.push({type: 'segment', start: emitted, channels: chunk.channels});
        emitted += chunk.frames;
    }
    function readyEvent(events) {
        if (ready || emitted < firstSecond) return;
        ready = true;
        events.push({type: 'ready', frames: emitted});
    }

    return {
        kernel,
        get frames() { return emitted; },
        get done() { return done; },
        pushDry(channels) {
            if (done) throw new Error('The render round is already finished.');
            if (![1, 2].includes(channels.length) || !channels[0]?.length) {
                throw new Error('Expected a non-empty mono or stereo dry batch.');
            }
            const events = [];
            segmentEvents(stream.pushDry(channels), events);
            readyEvent(events);
            return events;
        },
        finish() {
            if (done) throw new Error('The render round is already finished.');
            done = true;
            const events = [];
            const {chunk, totalFrames} = stream.finish();
            segmentEvents(chunk, events);
            if (emitted !== totalFrames) throw new Error('Mix stream accounting mismatch.');
            if (!ready) { ready = true; events.push({type: 'ready', frames: emitted}); }
            const metrics = (levels ?? []).map(({peak, square, over}) => ({peak, rms: Math.sqrt(square/totalFrames), over}));
            events.push({type: 'done', totalFrames, metrics});
            return events;
        },
    };
}
