import {clip} from './clip.js';

// 找机关循环标记：从声源循环相位原点起，按整圈格点枚举，找最早一圈，
// 存在任意后续整圈与其在预延迟后湿声上逐帧逐声道相同。
// 标记含末帧，跨度恰好一圈，用含首不含尾的半开区间描述。
export function findLoopMark(wet, cycleFrames, origin = 0, tolerance = 1e-7) {
    const frames = wet.frames;
    const cycles = Math.floor((frames - origin) / cycleFrames);
    if (cycles < 2) throw new Error('Need at least two full cycles to place a loop mark.');
    const at = (cycle, offset) => origin + cycle * cycleFrames + offset;
    const wetHasSignal = first => wet.channels.some(channel => {
        for (let offset = 0; offset < cycleFrames; offset++) {
            if (Math.abs(channel[at(first, offset)]) > tolerance) return true;
        }
        return false;
    });
    const identicalCycle = (first, later) => wet.channels.every(channel => {
        for (let offset = 0; offset < cycleFrames; offset++) {
            if (Math.abs(channel[at(first, offset)] - channel[at(later, offset)]) > tolerance) return false;
        }
        return true;
    });
    // 跳过湿声静默圈，找到第一个在湿声上拥有同相位后续整圈的发声圈；
    // 圈长与相位网格由声源（干声）的周期决定。
    for (let first = 0; first + 1 < cycles; first++) {
        if (!wetHasSignal(first)) continue;
        for (let later = first + 1; later < cycles; later++) {
            if (identicalCycle(first, later)) {
                const start = at(first, 0);
                return {start, end: start + cycleFrames - 1, cycleFrames};
            }
        }
    }
    throw new Error('No periodic loop mark found in the wet branch.');
}

// 把声源从选区结束帧起按圈内相位做稳态延拓，铺满 extraFrames 个分析帧。
// 选区之后的干声静默只属于最终成片；标记分析需要持续激励才能找到同相位后续整圈。
export function extendPeriodic(source, cycleFrames, selectionEnd, phaseAt, extraFrames) {
    const frames = Math.max(source.frames, selectionEnd) + extraFrames;
    return clip(source.channels.map((channel, channelIndex) => {
        const output = new Float32Array(frames);
        output.set(channel.subarray(0, Math.min(selectionEnd, channel.length)));
        for (let i = selectionEnd; i < frames; i++) output[i] = phaseAt(i, channelIndex);
        return output;
    }), source.sampleRate);
}
