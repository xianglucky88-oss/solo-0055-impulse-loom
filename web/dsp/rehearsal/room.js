// 房间定义：原始脉冲 + 预延迟（帧）。有效脉冲 = 前置预延迟零 + 原始脉冲。
export function makeRoom(name, impulse, preDelayFrames = 0) {
    if (preDelayFrames < 0 || !Number.isInteger(preDelayFrames)) throw new Error('Pre-delay must be a non-negative integer of frames.');
    const effectiveImpulse = new Float64Array(impulse.length + preDelayFrames);
    effectiveImpulse.set(impulse, preDelayFrames);
    return {name, impulse: Float64Array.from(impulse), preDelayFrames, effectiveImpulse};
}
