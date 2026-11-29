import {mkdir, writeFile} from 'node:fs/promises';
import {clip} from '../web/dsp/clip.js';
import {encodeWav} from '../web/dsp/wav.js';
import {strike} from '../web/dsp/generator.js';

const rate = 24000;
const assets = new URL('../web/assets/', import.meta.url);

const save = (name, value) => writeFile(new URL(name, assets), Buffer.from(encodeWav(value)));

const lcg = seed => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0)/4294967296;

function body(amp, decay, freq, phase, length) {
    const samples = new Float32Array(length);
    for (let i = 0; i < length; i++) samples[i] = amp*Math.exp(-i/decay)*Math.cos(freq*i + phase);
    return samples;
}

// Binaural measurement bodies: near ear louder, far ear softer; all first taps positive.
const nearFront = body(.84, 9, .5, 0, 30);
const farFront = body(.52, 10, .42, .3, 34);
const nearRear = body(.78, 8, .6, .1, 28);
const farRear = body(.47, 11, .5, .2, 32);

function measurement(leftDelay, leftBody, rightDelay, rightBody) {
    const frames = Math.max(leftDelay + leftBody.length, rightDelay + rightBody.length);
    const left = new Float32Array(frames), right = new Float32Array(frames);
    left.set(leftBody, leftDelay);
    right.set(rightBody, rightDelay);
    return clip([left, right]);
}

function room(seconds, taps, seed) {
    const samples = new Float32Array(Math.round(seconds*rate));
    const random = lcg(seed);
    for (const [frame, gain] of taps) {
        samples[frame] += gain;
        const tail = Math.min(samples.length, frame + Math.round(.35*rate));
        for (let i = frame+1; i < tail; i++) samples[i] += gain*.06*(random() - .5)*Math.exp(-(i - frame)/2600);
    }
    return clip([samples]);
}

await mkdir(assets, {recursive: true});
await save('source.wav', strike());
await save('room@0.wav', room(1.2, [[3000, .65]], 11));
await save('room@45.wav', room(4.2, [[6000, .7], [84000, .55]], 23));
await save('room@135.wav', room(4.2, [[84000, .6]], 37));
await save('ear@45.wav', measurement(12, nearFront, 16, farFront));
await save('ear@-45.wav', measurement(16, farFront, 12, nearFront));
await save('ear@135.wav', measurement(14, nearRear, 18, farRear));
await save('ear@-135.wav', measurement(18, farRear, 14, nearRear));

const scene = {
    source: 'source.wav',
    rooms: [
        {file: 'room@0.wav', direction: 0},
        {file: 'room@45.wav', direction: 45},
        {file: 'room@135.wav', direction: 135},
    ],
    measurements: [
        {file: 'ear@-135.wav', angle: -135},
        {file: 'ear@-45.wav', angle: -45},
        {file: 'ear@45.wav', angle: 45},
        {file: 'ear@135.wav', angle: 135},
    ],
};
await writeFile(new URL('scene.json', assets), JSON.stringify(scene, null, 2) + '\n');
console.log('Proof materials written to web/assets/.');
