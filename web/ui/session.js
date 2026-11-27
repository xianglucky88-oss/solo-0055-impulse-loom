import {chamber} from '../dsp/room.js';
import {strike} from '../dsp/generator.js';

export const session={source:strike(),impulse:chamber(),print:undefined,version:0};
export function invalidate() { session.version++; session.print = undefined; }
