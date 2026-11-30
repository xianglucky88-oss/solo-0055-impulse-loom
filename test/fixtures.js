// 测试夹具：按场景生成 4 秒 / 8 秒、24 kHz、双声道房间响应。
// 幅度以「码」计，1 码 = 满幅 / 32768。

export const RATE = 24000;
export const CODE = 1 / 32768;

// 左侧早反射码值：128、136、…、960（步长 8），共 105 个，循环铺满每段 128 帧。
export const EARLY_CODES = Array.from({length: (960 - 128) / 8 + 1}, (_, i) => 128 + 8 * i);

function makeRoom(seconds) {
    const frames = Math.round(seconds * RATE);
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    const truth = {early: [], late: {left: [], right: []}, weak: {left: [], right: []}, frames};

    // 四处早反射，每处 128 帧，段间静音。
    // 左侧按 128..960 码步长 8 循环；右侧同帧为左侧半幅（向下取整），
    // 只有第一处的前 8 帧比左侧半幅多一码。
    const earlyStarts = [500, 2600, 4700, 6900];
    earlyStarts.forEach((start, s) => {
        const values = [];
        for (let i = 0; i < 128; i++) {
            const l = EARLY_CODES[i % EARLY_CODES.length];
            const half = l / 2; // 128..960 步长 8 全为偶数，半幅是整数码
            const bump = s === 0 && i < 8 ? 1 : 0;
            left[start + i] = l * CODE;
            right[start + i] = (half + bump) * CODE;
            values.push({l, r: half + bump});
        }
        truth.early.push({start, values});
    });

    // 两侧各有起点不同的独有 8 帧晚反射（连续 8 帧），每帧幅值至少 1024 码。
    const lateLeftStart = 12800;
    const lateRightStart = 14300;
    for (let i = 0; i < 8; i++) {
        const l = 1024 * (i + 1);
        const r = 1024 * (8 - i);
        left[lateLeftStart + i] += l * CODE;
        right[lateRightStart + i] += r * CODE;
        truth.late.left.push({frame: lateLeftStart + i, code: l});
        truth.late.right.push({frame: lateRightStart + i, code: r});
    }
    truth.lateStarts = {left: lateLeftStart, right: lateRightStart};

    // 其余位置每侧 12 个分散的一码弱点，尾部留静音。
    const weakLeft = [17000, 18250, 19500, 20750, 22000, 23250, 24500, 25750, 27000, 28250, 29500, 30750];
    const weakRight = [17500, 18750, 20000, 21250, 22500, 23750, 25000, 26250, 27500, 28750, 30000, 31250];
    weakLeft.forEach(f => { left[f] += CODE; truth.weak.left.push(f); });
    weakRight.forEach(f => { right[f] += CODE; truth.weak.right.push(f); });

    truth.lastNonZero = Math.max(...weakRight, ...weakLeft, lateLeftStart + 7, lateRightStart + 7);
    for (const early of truth.early) truth.lastNonZero = Math.max(truth.lastNonZero, early.start + 127);
    truth.tailSilenceStart = truth.lastNonZero + 1;
    truth.tailSilenceFrames = frames - truth.tailSilenceStart;
    return {room: {channels: [left, right], sampleRate: RATE, zero: 0}, truth};
}

export function buildStereoRoom() {
    return makeRoom(4);
}

// 末尾延长到总计八秒：原有内容与位置不变，尾部补静音。
export function buildExtendedRoom() {
    const base = makeRoom(8);
    return {room: base.room, truth: {...base.truth, extended: true}};
}

export function nonZeroFrames(samples) {
    const out = [];
    for (let i = 0; i < samples.length; i++) if (samples[i] !== 0) out.push(i);
    return out;
}
