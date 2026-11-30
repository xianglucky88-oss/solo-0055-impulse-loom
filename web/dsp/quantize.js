import {pcm16} from './pcm16.js';

// Quantize a floating-point master to the PCM16 values used by the WAV writer.
// Keeping the Int16 samples around lets playback and saving share byte-identical audio.
export function quantize(clip) {
    const channels = clip.channels.map(channel => {
        const output = new Int16Array(channel.length);
        for (let i = 0; i < channel.length; i++) output[i] = pcm16(channel[i]);
        return output;
    });
    return {channels, sampleRate: clip.sampleRate, frames: clip.frames ?? channels[0].length};
}

// WAV PCM16 integers are played back as n/32768 by Web Audio.
export function pcmToFloat(pcm) {
    const channels = pcm.channels.map(channel => {
        const output = new Float32Array(channel.length);
        for (let i = 0; i < channel.length; i++) output[i] = channel[i] / 32768;
        return output;
    });
    return {channels, sampleRate: pcm.sampleRate, frames: pcm.frames ?? channels[0].length};
}
