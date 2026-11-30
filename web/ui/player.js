import {audioContext} from './context.js';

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
    const buffer = context.createBuffer(clip.channels.length, clip.frames ?? clip.channels[0].length, clip.sampleRate);
    clip.channels.forEach((channel,index) => buffer.copyToChannel(channel,index));
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(context.destination);
    node.onended = () => { node.disconnect(); if(active === node) { active = undefined; ended(); } };
    active = node;
    node.start();
}
