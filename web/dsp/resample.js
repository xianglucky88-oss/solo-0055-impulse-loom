import {clip, rate, maxSeconds} from './clip.js';

export function fromAudioBuffer(buffer) {
    const length = Math.max(1, Math.round(buffer.length * rate / buffer.sampleRate));
    if (length > maxSeconds*rate) throw new Error(`Audio must be ${maxSeconds} seconds or shorter.`);
    const channels = [];
    if (buffer.numberOfChannels > 2) throw new Error('Use mono or stereo audio.');
    for (let c=0; c<buffer.numberOfChannels; c++) {
        const input = buffer.getChannelData(c);
        const result = new Float32Array(length);
        for (let i=0; i<length; i++) {
            const position = i*buffer.sampleRate/rate;
            const index = Math.min(input.length-1, Math.floor(position));
            const next = Math.min(index+1, input.length-1);
            result[i] = input[index] + (input[next]-input[index])*(position-index);
        }
        channels.push(result);
    }
    return clip(channels);
}
