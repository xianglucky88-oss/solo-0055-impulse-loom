import {clip, rate, maxSeconds} from './clip.js';

export function fromAudioBuffer(buffer, targetRate = rate) {
    const length = Math.max(1, Math.round(buffer.length * targetRate / buffer.sampleRate));
    if (length > maxSeconds*rate) throw new Error(`Audio must be ${maxSeconds} seconds or shorter.`);
    const channels = [];
    if (buffer.numberOfChannels > 2) throw new Error('Use mono or stereo audio.');
    for (let c=0; c<buffer.numberOfChannels; c++) {
        const input = buffer.getChannelData(c);
        const result = new Float32Array(length);
        for (let i=0; i<length; i++) {
            const position = i*buffer.sampleRate/targetRate;
            const index = Math.min(input.length-1, Math.floor(position));
            const next = Math.min(index+1, input.length-1);
            result[i] = input[index] + (input[next]-input[index])*(position-index);
        }
        channels.push(result);
    }
    return clip(channels, targetRate);
}

// 把已标准化的片段重采样到目标采样率（用于只凭包重开时把新干声配到包的采样率）。
export function resampleClip(input, targetRate) {
    if (input.sampleRate === targetRate) return input;
    const length = Math.max(1, Math.round(input.frames * targetRate / input.sampleRate));
    const channels = input.channels.map(source => {
        const result = new Float32Array(length);
        for (let i = 0; i < length; i++) {
            const position = i * input.sampleRate / targetRate;
            const index = Math.min(source.length - 1, Math.floor(position));
            const next = Math.min(index + 1, source.length - 1);
            result[i] = source[index] + (source[next] - source[index]) * (position - index);
        }
        return result;
    });
    return clip(channels, targetRate, input.zero ?? 0);
}
