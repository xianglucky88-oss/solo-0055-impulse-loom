export const rate = 48000;
export const hallRate = 24000;
export const maxSeconds = 8;
export function clip(channels, sampleRate = rate) {
    if (![1, 2].includes(channels.length) || !channels[0]?.length || channels.some(c => c.length !== channels[0].length)) throw new Error('Expected equal-length mono or stereo channels.');
    return {channels, sampleRate, frames: channels[0].length};
}
