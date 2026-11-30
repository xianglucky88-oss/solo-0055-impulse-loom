import {makePack, readPack, describePack, PackBudgetError} from '../dsp/pack.js';
import {prepareImpulse} from '../dsp/prepare.js';

export const PACK_CAPACITY = 1220;
export const PACK_WET_ERROR = 1 / 2048;

// 由工作台处理好的房间生成包。默认设置下不修剪、不去直流、不淡出包内响应，
// 而是以房间当前 采样率、左右顺序、零点与逻辑全长原样入包。
// room 为未打包的原始房间时按当前设置处理一次；已打包（已冻结）时原样重出。
export function buildPack(room, settings = {start: 0, end: 0, dc: false, fade: 0}, {capacityBytes = PACK_CAPACITY, maxWetError = PACK_WET_ERROR} = {}) {
    const processed = room.packed ? room : prepareImpulse(room, settings);
    return makePack(processed, {capacityBytes, maxWetError});
}

// 重开只凭包：readPack 还原响应与全部头部信息。
export function loadPack(bytes) {
    return readPack(bytes);
}

export function packSummary(pack) {
    return describePack(pack);
}

export {PackBudgetError};
