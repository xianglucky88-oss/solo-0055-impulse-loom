import {chamber} from '../dsp/room.js';
import {strike} from '../dsp/generator.js';
import {nextConfirmed} from '../dsp/selection.js';

/**
 * Session state.
 *
 * `source` and `impulse` are the current materials. `print` is the latest
 * render (its `result` is what Play mix, the levels and the WAV all use).
 * `confirmed` is the confirmed audition selection; `undefined` means delivery
 * is at manual level.
 */
export const session = {
    source: strike(),
    impulse: chamber(),
    print: undefined,
    confirmed: undefined,
    version: 0,
};

export function invalidate() { session.version++; session.print = undefined; }

/** Apply a confirmation event ('confirm' | 'clear' | 'source' | 'interval' | 'impulse' | 'settings'). */
export function confirmedEvent(event) {
    session.confirmed = nextConfirmed(session.confirmed, event);
}
