import {monoChamber} from '../dsp/room.js';
import {surround} from '../dsp/generator.js';

export const session = {
    source: surround(),
    room: monoChamber(),
    print: undefined,
    version: 0,
};

export function invalidate() {
    session.version++;
    session.print = undefined;
}
