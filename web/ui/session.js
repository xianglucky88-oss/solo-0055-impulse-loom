import {chamber} from '../dsp/room.js';
import {strike} from '../dsp/generator.js';

export const session = {source: strike(), impulse: chamber(), version: 0};
export function invalidate() { session.version++; }
