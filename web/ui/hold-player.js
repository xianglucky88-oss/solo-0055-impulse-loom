import {audioContext} from './context.js';

// 用同一成片试听：按住时在标记区间内前向循环，松手播完当前圈，
// 随后从标记末帧的下一帧顺序播到文件结束，余响完整保留且不再激励下一圈。
let active;
let generation = 0;

export function stopLoop() {
    generation++;
    if (active) {
        active.loopNode.stop();
        if (active.tailNode) active.tailNode.stop();
        active = undefined;
    }
}

export function playHoldLoop(clip, loop, ended) {
    stopLoop();
    const id = generation;
    const context = audioContext();
    const duration = clip.frames / clip.sampleRate;
    const loopStart = loop.start / clip.sampleRate;
    const loopEnd = (loop.end + 1) / clip.sampleRate;
    const span = loopEnd - loopStart;
    const tailStart = loopEnd;
    const state = {loopNode: undefined, tailNode: undefined};

    const buffer = context.createBuffer(clip.channels.length, clip.frames, clip.sampleRate);
    clip.channels.forEach((channel, index) => buffer.copyToChannel(channel, index));

    function tailAt(when) {
        const node = context.createBufferSource();
        node.buffer = buffer;
        node.connect(context.destination);
        node.onended = () => { node.disconnect(); if (active === state) { active = undefined; ended(); } };
        node.start(when, tailStart, duration - tailStart);
        state.tailNode = node;
    }

    const loopNode = context.createBufferSource();
    loopNode.buffer = buffer;
    loopNode.loop = true;
    loopNode.loopStart = loopStart;
    loopNode.loopEnd = loopEnd;
    loopNode.connect(context.destination);
    state.loopNode = loopNode;
    active = state;
    loopNode.start(context.currentTime, 0);

    return {
        // 松手时刻可能落在圈中：让当前圈走完，在下一圈边界切入尾声。
        release() {
            if (id !== generation || active !== state) return;
            const now = context.currentTime;
            const phase = ((now - loopStart) % span + span) % span;
            const boundary = loopStart + (phase === 0 ? span : Math.ceil(phase / span) * span);
            const tailTime = Math.max(now, boundary);
            loopNode.stop(tailTime);
            tailAt(tailTime);
        }
    };
}
