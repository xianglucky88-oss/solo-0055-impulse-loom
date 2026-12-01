// 校样用确定性素材，全部为 24 kHz 单声道、样本级可控，不依赖外部文件。
export const rate = 24000;

// 原声：四次击打 + 一段覆盖次点的静音；干声帧在任何编辑下都不变。
// 首击打首帧位于 frame 360（=首点，切到大厅）；次点位于 frame 4800 的静音中部；静音后还有一次击打 5760。
export function makeDrySource() {
    const frames = 7200;
    const dry = new Float64Array(frames);
    const strikes = [360, 1200, 2160, 5760];
    for (const start of strikes) {
        for (let i = 0; i < 480; i += 1) {
            const t = i / rate;
            // 起音首帧即非零（约 100 帧升到满幅），衰减足够慢使整段击打保持非零。
            const attack = 0.5 + 0.5 * Math.min(1, t * 240);
            const envelope = 0.5 * attack * Math.exp(-t * 4);
            // 因子恒正（[0.35,1.65]），保证击打窗口内无零样本，窗口外仍严格为静音。
            const tone = Math.sin(2 * Math.PI * 320 * t + 0.4) + 0.3 * Math.sin(2 * Math.PI * 880 * t + 0.4);
            dry[start + i] = envelope * (1 + 0.5 * tone);
        }
    }
    return {dry, strikes, firstStrike: strikes[0], silencePoint: 4800};
}

// 短响应（小房间）：预延迟 240 帧、有效长度 4800 帧。
// 长响应（大厅）：预延迟 480 帧、有效长度 9000 帧。两者长短不同。
export function makeImpulse(kind) {
    const configs = {
        small: {preDelay: 240, length: 4560, seed: 7, decay: 7.5, reflections: [[0, 0.55], [0.02, 0.3], [0.05, -0.2], [0.09, 0.14]]},
        hall: {preDelay: 480, length: 8520, seed: 21, decay: 3.1, reflections: [[0, 0.5], [0.045, 0.33], [0.085, -0.24], [0.14, 0.18]]},
    };
    const config = configs[kind];
    const impulse = new Float64Array(config.length);
    for (const [delaySec, gain] of config.reflections) {
        const at = Math.round(delaySec * rate);
        if (at < config.length) impulse[at] = gain;
    }
    let random = config.seed;
    for (let i = Math.round(0.1 * rate); i < config.length; i += 1) {
        random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
        impulse[i] += (random / 4294967296 - 0.5) * 0.09 * Math.exp(-(i / rate - 0.1) * config.decay);
    }
    return {impulse, preDelay: config.preDelay};
}
