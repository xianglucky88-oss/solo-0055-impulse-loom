import {clip} from './clip.js';
import {prepareImpulse} from './prepare.js';
import {convolve} from './convolve.js';
import {applyGain} from './gain.js';
import {headTrack, normalizeAngle} from './headtrack.js';
import {earResponse} from './binaural.js';

export function monoOf(source) {
    if (source.channels.length === 1) return source.channels[0];
    const [left, right] = source.channels;
    const mono = new Float32Array(left.length);
    for (let i = 0; i < left.length; i++) mono[i] = (left[i] + right[i])/2;
    return mono;
}

export function renderRoomProof(mono, room, set, track, delayFrames, settings) {
    const kernel = prepareImpulse(room.clip, settings);
    if (kernel.channels.length !== 1) throw new Error('Room responses must be mono.');
    const wet = convolve(mono, kernel.channels[0]);
    let left = new Float32Array(1024), right = new Float32Array(1024), capacity = 1024, frames = 0;
    const ensure = needed => {
        if (needed <= capacity) return;
        while (capacity < needed) capacity *= 2;
        const widerLeft = new Float32Array(capacity), widerRight = new Float32Array(capacity);
        widerLeft.set(left); widerRight.set(right);
        left = widerLeft; right = widerRight;
    };
    let heldAngle = NaN, heldPair;
    for (let n = 0; n < wet.length; n++) {
        const value = wet[n];
        if (value === 0) continue;
        const frame = n + delayFrames;
        const relative = normalizeAngle(room.direction - track(frame));
        if (relative !== heldAngle) { heldPair = earResponse(set, relative); heldAngle = relative; }
        const pair = heldPair;
        const leftResponse = pair.left.response, rightResponse = pair.right.response;
        const end = frame + Math.max(leftResponse.length, rightResponse.length);
        ensure(end);
        if (end > frames) frames = end;
        for (let k = 0; k < leftResponse.length; k++) left[frame+k] += value*leftResponse[k];
        for (let k = 0; k < rightResponse.length; k++) right[frame+k] += value*rightResponse[k];
    }
    return {left: left.slice(0, frames), right: right.slice(0, frames), frames, direction: room.direction};
}

export function renderProof(source, rooms, set, marks, settings) {
    if (!rooms.length) throw new Error('The proof needs at least one room response.');
    if (rooms.some(room => room.clip.sampleRate !== source.sampleRate)) throw new Error('Sample rates must match.');
    const track = headTrack(marks);
    const delayFrames = Math.round(settings.delay*source.sampleRate/1000);
    const mono = monoOf(source);
    const proofs = rooms.map(room => renderRoomProof(mono, room, set, track, delayFrames, settings));
    const frames = Math.max(1, ...proofs.map(proof => proof.frames));
    const left = new Float32Array(frames), right = new Float32Array(frames);
    for (const proof of proofs) {
        for (let i = 0; i < proof.frames; i++) { left[i] += proof.left[i]; right[i] += proof.right[i]; }
    }
    const preGain = clip([left, right], source.sampleRate);
    return {result: applyGain(preGain, settings.gain), preGain, rooms: proofs};
}
