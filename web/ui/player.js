import {audioContext} from './context.js';
import {fromPcm16} from '../dsp/pcm16.js';

let active;
let generation = 0;
export function stop() {
    generation++;
    if (active) { active.stop(); active = undefined; }
}
export async function play(clip, ended) {
    stop();
    const id = generation;
    const context = audioContext();
    await context.resume();
    if (id !== generation) return;
    const buffer = context.createBuffer(clip.channels.length, clip.frames, clip.sampleRate);
    clip.channels.forEach((channel, index) => {
        const samples = new Float32Array(channel.length);
        for (let n = 0; n < channel.length; n++) samples[n] = channel[n];
        buffer.copyToChannel(samples, index);
    });
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(context.destination);
    node.onended = () => { node.disconnect(); if (active === node) { active = undefined; ended(); } };
    active = node;
    node.start();
}

// Solo a single speaker by replaying exactly the PCM codes that a save would
// write. The other speakers stay silent, and the selected code is dequantized
// with the inverse of the writer's rule so no extra rounding sneaks in.
export function playSolo(codes, index, sampleRate, ended) {
    const channels = codes.map((channel, c) => {
        const samples = new Float32Array(channel.length);
        if (c === index) for (let n = 0; n < channel.length; n++) samples[n] = fromPcm16(channel[n]);
        return samples;
    });
    return play({channels, frames: codes[0].length, sampleRate}, ended);
}
