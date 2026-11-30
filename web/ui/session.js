import {chamber} from '../dsp/room.js';
import {strike} from '../dsp/generator.js';

// source/impulse feed a new render. `master` is the post-output-gain floating
// point mix — either rendered here or reopened from a handoff WAV. Every peak
// repair starts from this exact master, never from a repaired version.
// `print` is the latest finished PCM16 version used for both audition and save.
export const session = {
    source: strike(),
    impulse: chamber(),
    master: undefined,
    kernel: undefined,
    print: undefined,
    peak: undefined,
    version: 0,
};

// A new render or a reopened handoff drops the old master and finished version.
// A failed peak repair does not call this, so the last audible print survives.
export function invalidate() {
    session.version++;
    session.print = undefined;
    session.peak = undefined;
    session.master = undefined;
    session.kernel = undefined;
}
