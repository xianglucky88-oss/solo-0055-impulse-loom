import {chamber} from '../dsp/room.js';
import {strike} from '../dsp/generator.js';

export const session = {
    source: strike(),
    impulse: chamber(),
    print: undefined,
    room: undefined,   // 已重载/已生成关卡房间包
    pack: undefined,   // 最近一次出包结果（含 bytes 与预算）
    version: 0,
};
export function invalidate() { session.version++; session.print = undefined; }
