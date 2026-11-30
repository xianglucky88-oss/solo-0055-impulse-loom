import {audioContext} from './context.js';

let active;
let generation = 0;
export function stop() {
    generation++;
    if (active) { active.stop(); active = undefined; }
}
// Play a clip from an optional frame offset to an optional frame count.
export function play(clip, ended, {fromFrame = 0, frames = clip.frames} = {}) {
    stop();
    const start = Math.max(0, Math.min(clip.frames, fromFrame));
    const length = Math.max(1, Math.min(clip.frames - start, frames));
    const context = audioContext();
    const id = generation;
    const buffer = context.createBuffer(clip.channels.length, length, clip.sampleRate);
    clip.channels.forEach((channel,index) => buffer.copyToChannel(channel.subarray(start,start+length),index));
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(context.destination);
    node.onended = () => { node.disconnect(); if(active === node) { active = undefined; ended(); } };
    active = node;
    context.resume().then(() => { if (id === generation) node.start(); });
}
