import {createRenderRound} from '../web/dsp/render-round.js';
import {createRoundTracker} from '../web/ui/round-tracker.js';
import {createStreamPlayer} from '../web/ui/stream-player.js';

// Wires a render round to a round tracker and a stream player, driven by a
// fake real-time clock: each tick pulls tickFrames frames from the player,
// exactly like the Web Audio callback pulls from it in the browser.
export function createRig({impulse, settings, channels = 2, tickFrames = 2400}) {
    const round = createRenderRound({impulse, settings});
    const tracker = createRoundTracker();
    tracker.begin(1);
    const waits = [];
    const resumes = [];
    let ended = false;
    const player = createStreamPlayer({
        channels,
        sampleRate: 24000,
        onWait: cursor => waits.push(cursor),
        onResume: cursor => resumes.push(cursor),
        onEnd: () => { ended = true; },
    });
    const playedChunks = [];
    const apply = events => {
        for (const event of events) {
            tracker.accept({version: 1, ...event});
            if (event.type === 'segment') player.push(event.channels);
            if (event.type === 'done') player.finish(event.totalFrames);
        }
    };
    return {
        round, tracker, player, waits, resumes,
        isEnded: () => ended,
        deliver(dryChannels) { apply(round.pushDry(dryChannels)); },
        finish() { apply(round.finish()); },
        tick() {
            const dest = Array.from({length: channels}, () => new Float32Array(tickFrames));
            const got = player.read(dest, tickFrames);
            playedChunks.push(dest.map(samples => samples.subarray(0, got)));
            return got;
        },
        // Tick until predicate() holds (or the guard trips); returns nothing.
        runUntil(predicate, guard = 100000) {
            let n = 0;
            while (!predicate() && n++ < guard) this.tick();
            if (!predicate()) throw new Error('Playback made no progress.');
        },
        played() {
            const total = playedChunks.reduce((sum, chunk) => sum + chunk[0].length, 0);
            return Array.from({length: channels}, (_, c) => {
                const out = new Float32Array(total);
                let offset = 0;
                for (const chunk of playedChunks) {
                    out.set(chunk[c], offset);
                    offset += chunk[c].length;
                }
                return out;
            });
        },
    };
}
