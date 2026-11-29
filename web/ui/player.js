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
    const buffer = context.createBuffer(clip.channels.length, clip.frames, clip.sampleRate);
    clip.channels.forEach((channel,index) => buffer.copyToChannel(channel,index));
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(context.destination);
    node.onended = () => { node.disconnect(); if(active === node) { active = undefined; ended(); } };
    active = node;
    node.start();
}

// Streams a render round through the audio context, pulling finalized frames
// from the player core. Ready audio keeps normal sample spacing; when the
// core runs dry the output goes silent with the program cursor frozen (the
// core reports the stall and the resume) instead of skipping frames. Output
// samples are resampled from the program rate when the context rate differs;
// the 24 kHz program stream feeding the converter stays continuous.
export async function playStream(core) {
    stop();
    const id = generation;
    const context = audioContext();
    await context.resume();
    if (id !== generation) return;
    const channels = core.channels;
    const node = context.createScriptProcessor(4096, 0, channels);
    const ratio = core.sampleRate/context.sampleRate;
    let stash = Array.from({length: channels}, () => new Float32Array(0));
    let stashStart = 0;      // absolute program frame of stash[][0]
    let position = 0;        // next program position to emit (fractional)
    const pull = () => {     // top up the stash from the core; false when stalled
        const chunk = stash.map(() => new Float32Array(2048));
        const got = core.read(chunk, 2048);
        if (!got) return false;
        stash = stash.map((held, c) => {
            const merged = new Float32Array(held.length + got);
            merged.set(held);
            merged.set(chunk[c].subarray(0, got), held.length);
            return merged;
        });
        return true;
    };
    node.onaudioprocess = event => {
        if (id !== generation) return;
        const out = event.outputBuffer;
        const count = out.length;
        const dest = Array.from({length: channels}, (_, c) => out.getChannelData(c));
        for (let k = 0; k < count; k++) {
            const index = Math.floor(position);
            while (stashStart + stash[0].length < index + 2) {
                if (!pull()) break;
            }
            if (stashStart + stash[0].length <= index) {
                for (let c = 0; c < channels; c++) dest[c].fill(0, k);
                if (core.ended) { node.onaudioprocess = null; node.disconnect(); if (active?.node === node) active = undefined; }
                return; // starved: freeze the program position, wait for more frames
            }
            const frac = position - index;
            const at = index - stashStart;
            for (let c = 0; c < channels; c++) {
                const held = stash[c];
                const next = at + 1 < held.length ? held[at + 1] : held[at];
                dest[c][k] = held[at] + (next - held[at])*frac;
            }
            position += ratio;
            if (at > 8192) {
                stash = stash.map(held => held.subarray(at - 1024));
                stashStart += at - 1024;
            }
        }
    };
    node.connect(context.destination);
    active = {node, stop: () => { node.onaudioprocess = null; node.disconnect(); core.stop(); }};
}
