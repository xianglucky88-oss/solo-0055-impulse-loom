export const rate = 24000;
export const maxSeconds = 8;

// 统一的音频片段：等长声道、采样率与零点。
// zero 表示响应第 0 帧在原始全长中的帧下标；普通音频为零。
export function clip(channels, sampleRate = rate, zero = 0) {
    if (![1, 2].includes(channels.length) || !channels[0]?.length || channels.some(c => c.length !== channels[0].length)) throw new Error('Expected equal-length mono or stereo channels.');
    return {channels, sampleRate, frames: channels[0].length, zero};
}
