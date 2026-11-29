import {readFile} from 'node:fs/promises';
import {clip} from '../web/dsp/clip.js';
import {encodeWav, decodeWav} from '../web/dsp/wav.js';
import {pcm16} from '../web/dsp/pcm16.js';
import {strike} from '../web/dsp/generator.js';
import {chamber} from '../web/dsp/room.js';
import {render} from '../web/dsp/render.js';
import {convolve} from '../web/dsp/convolve.js';
import {prepareImpulse} from '../web/dsp/prepare.js';
import {trimImpulse} from '../web/dsp/trim.js';
import {wetDry} from '../web/dsp/wet-dry.js';
import {applyGain} from '../web/dsp/gain.js';
import {measure} from '../web/dsp/measure.js';
import {firstNonzero, measuredSet, earResponse} from '../web/dsp/binaural.js';
import {normalizeAngle, shortArcDelta, orientationAt, headTrack, parseMarks} from '../web/dsp/headtrack.js';
import {renderProof, monoOf} from '../web/dsp/proof.js';

let failures = 0;
const check = (name, condition, detail = '') => {
    console.log(`${condition ? 'ok  ' : 'FAIL'} · ${name}${condition ? '' : ' ' + detail}`);
    if (!condition) failures++;
};
const throws = fn => { try { fn(); return false; } catch { return true; } };
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const energy = samples => { let total = 0; for (const v of samples) total += v*v; return total; };
const peak = samples => { let p = 0; for (const v of samples) p = Math.max(p, Math.abs(v)); return p; };

const load = async file => {
    const buffer = await readFile(new URL(`../web/assets/${file}`, import.meta.url));
    return decodeWav(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
};

// ---------- Materials ----------
const source = await load('source.wav');
check('mono source material at 24 kHz', source.channels.length === 1 && source.sampleRate === 24000);
const rooms = [
    {direction: 0, clip: await load('room@0.wav')},
    {direction: 45, clip: await load('room@45.wav')},
    {direction: 135, clip: await load('room@135.wav')},
];
check('room responses are mono 24 kHz', rooms.every(room => room.clip.channels.length === 1 && room.clip.sampleRate === 24000));
const ears = {};
for (const angle of [-135, -45, 45, 135]) ears[angle] = await load(`ear@${angle}.wav`);
const measurements = [-135, -45, 45, 135].map(angle => ({angle, left: ears[angle].channels[0], right: ears[angle].channels[1]}));
check('±45° measurements are left-right swaps',
    same(ears[-45].channels[0], ears[45].channels[1]) && same(ears[-45].channels[1], ears[45].channels[0]));
const near = firstNonzero(ears[45].channels[0]), far = firstNonzero(ears[45].channels[1]);
check('near ear four frames earlier at ±45°',
    far - near === 4 && firstNonzero(ears[-45].channels[0]) - firstNonzero(ears[-45].channels[1]) === 4);
check('near ear louder at ±45°',
    energy(ears[45].channels[0]) > energy(ears[45].channels[1]) && energy(ears[-45].channels[1]) > energy(ears[-45].channels[0]));

const set = measuredSet(measurements);
check('at least three measured angles around the circle', set.length >= 3);
check('measured set validation: two angles rejected', throws(() => measuredSet(measurements.slice(0, 2))));
check('measured set validation: duplicate angles rejected',
    throws(() => measuredSet([...measurements.slice(0, 2), {...measurements[2], angle: measurements[1].angle}, ...measurements.slice(3)])));
check('measured set validation: half-circle gaps rejected',
    throws(() => measuredSet([0, 90, 180].map(angle => ({angle, left: ears[45].channels[0], right: ears[45].channels[1]})))));
check('measured set validation: polarity enforced',
    throws(() => measuredSet(measurements.map((m, i) => i === 0 ? {...m, left: m.left.map(v => -v)} : m))));

// ---------- Heading track ----------
check('constant speed along the short arc',
    orientationAt(parseMarks('0:0, 100:90'), 50) === 45 && orientationAt(parseMarks('0:0, 100:90'), 25) === 22.5);
check('short arc wraps the seam', orientationAt(parseMarks('0:170, 100:-170'), 50) === 180);
check('exact half circle goes left',
    orientationAt(parseMarks('0:0, 100:180'), 50) === 90 && orientationAt(parseMarks('0:-90, 100:90'), 50) === 0);
check('heading holds after the last mark', orientationAt(parseMarks('0:0, 100:90'), 5000) === 90);
check('first mark must sit on frame 0', throws(() => parseMarks('5:0')) && !throws(() => parseMarks('0:0')));
check('marks must increase', throws(() => parseMarks('0:0, 50:10, 50:20')));
check('angles normalize to (-180, 180]', normalizeAngle(-180) === 180 && normalizeAngle(180) === 180 && normalizeAngle(540) === 180 && shortArcDelta(0, 190) === -170);

// ---------- Measured-angle exactness ----------
for (const {angle, left, right} of measurements) {
    const pair = earResponse(set, angle);
    check(`measured ${angle}° reproduced sample by sample`, same(pair.left.response, left) && same(pair.right.response, right));
    check(`measured ${angle}° first-arrival frames match`,
        pair.left.delay === firstNonzero(left) && pair.right.delay === firstNonzero(right));
}

// ---------- Interpolation between measured angles ----------
{
    let readingsOk = true, itdOk = true, energyOk = true;
    for (let i = 0; i < set.length; i++) {
        const from = set[i], to = set[(i+1) % set.length];
        const gap = (to.angle - from.angle + 360) % 360;
        for (let step = 0; step <= 200; step++) {
            const w = step/200;
            const pair = earResponse(set, from.angle + w*gap);
            for (const [ear, key] of [[0, 'left'], [1, 'right']]) {
                const d = pair[key].delay, fn = firstNonzero(pair[key].response);
                if (!(fn === Math.floor(d) || fn === Math.ceil(d))) readingsOk = false;
                if (Math.abs(d - Math.round(d)) < 1e-9 && fn !== Math.round(d)) readingsOk = false;
                const e1 = from.ears[ear].energy, e2 = to.ears[ear].energy;
                const actual = energy(pair[key].response);
                if (actual < Math.min(e1, e2)*(1 - 1e-4) || actual > Math.max(e1, e2)*(1 + 1e-4)) energyOk = false;
            }
            const itd = pair.right.delay - pair.left.delay;
            const itd1 = from.ears[1].delay - from.ears[0].delay, itd2 = to.ears[1].delay - to.ears[0].delay;
            if (itd < Math.min(itd1, itd2) - 1e-9 || itd > Math.max(itd1, itd2) + 1e-9) itdOk = false;
        }
    }
    check('first nonzero sample neighbours the fractional reading, integer readings hit', readingsOk);
    check('interaural first-arrival difference stays between endpoint measurements', itdOk);
    check('per-ear pre-quantization energy stays between endpoint measurements', energyOk);
}
{
    let maxStep = 0;
    let previous = earResponse(set, -180);
    for (let k = 1; k <= 18000; k++) {
        const current = earResponse(set, -180 + k*0.02);
        for (const key of ['left', 'right']) {
            const a = previous[key].response, b = current[key].response;
            for (let i = 0; i < Math.max(a.length, b.length); i++) maxStep = Math.max(maxStep, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
        }
        previous = current;
    }
    check(`ear response is sample-continuous in angle (max step ${maxStep.toExponential(2)} over 0.02°)`, maxStep < 0.02);
    check('±180° seam maps to one consistent response', same(earResponse(set, 180).left.response, earResponse(set, -180).left.response));
    const seamStep = Math.max(
        ...['left', 'right'].flatMap(key => {
            const a = earResponse(set, 179.995)[key].response, b = earResponse(set, -179.995)[key].response;
            return Array.from({length: Math.max(a.length, b.length)}, (_, i) => Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
        }));
    check('response is continuous across the ±180° seam', seamStep < 0.02, `got ${seamStep}`);
}

// ---------- Facing-forward symmetry ----------
{
    const marks = parseMarks('0:0, 12000:0, 84000:90, 96000:90');
    const track = headTrack(marks);
    const arrival = 1920 + 3000 + Math.round(0.025*24000);
    const relative = normalizeAngle(0 - track(arrival));
    const pair = earResponse(set, relative);
    check('facing forward, frontal reflection readings differ by at most one frame',
        Math.abs(pair.left.delay - pair.right.delay) <= 1, `got ${pair.left.delay} vs ${pair.right.delay}`);
    const db = Math.abs(10*Math.log10(energy(pair.left.response)/energy(pair.right.response)));
    check('facing forward, ear energies differ by at most 0.5 dB', db <= 0.5, `got ${db} dB`);
}

// ---------- Per-arrival frozen responses on a clean two-echo path ----------
{
    const settings = {start: 0, end: 0, dc: false, fade: 0, blend: 0, delay: 25, gain: 0};
    const click = clip([new Float32Array([1])]);
    const echoRoom = new Float32Array(84601);
    echoRoom[6000] = .7; echoRoom[84000] = .55;
    const scene = [{direction: 45, clip: clip([echoRoom])}];
    const turning = renderProof(click, scene, set, parseMarks('0:0, 6600:0, 12000:90, 84000:90'), settings);
    const staying = renderProof(click, scene, set, parseMarks('0:0, 1000:0'), settings);
    const wet = convolve(monoOf(click), echoRoom);
    const delay = Math.round(settings.delay*24000/1000);
    const first = 6000 + delay, second = 84000 + delay;
    const at45 = earResponse(set, 45), atMinus45 = earResponse(set, -45);
    const noise = 1e-9; // FFT convolution leaves a ~1e-17 numerical floor
    const segmentOk = (output, start, gainValue, pair) => ['left', 'right'].every((key, c) =>
        pair[key].response.every((v, k) => Math.abs(output.result.channels[c][start+k] - Math.fround(gainValue*v)) < noise));
    const sliceClose = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < noise);
    check('first echo reproduces the +45° measurement with its full tail', segmentOk(turning, first, wet[6000], at45));
    check('second echo reproduces the -45° measurement with its full tail', segmentOk(turning, second, wet[84000], atMinus45));
    check('turning the head later does not change the first tail',
        sliceClose(turning.result.channels[0].slice(first, first + at45.left.response.length), staying.result.channels[0].slice(first, first + at45.left.response.length)) &&
        sliceClose(turning.result.channels[1].slice(first, first + at45.right.response.length), staying.result.channels[1].slice(first, first + at45.right.response.length)));
    const firstNonzeroIn = (channel, from, to) => { for (let i = from; i < to; i++) if (Math.abs(channel[i]) > noise) return i; return -1; };
    const swap1 = firstNonzeroIn(turning.result.channels[0], first, second) === first + 12 && firstNonzeroIn(turning.result.channels[1], first, second) === first + 16;
    const swap2 = firstNonzeroIn(turning.result.channels[0], second, turning.result.frames) === second + 16 && firstNonzeroIn(turning.result.channels[1], second, turning.result.frames) === second + 12;
    check('earlier ear swaps between the two echoes', swap1 && swap2);
    const louder1 = peak(turning.result.channels[0].slice(first, first + 64)) > peak(turning.result.channels[1].slice(first, first + 64));
    const louder2 = peak(turning.result.channels[1].slice(second, second + 64)) > peak(turning.result.channels[0].slice(second, second + 64));
    check('louder ear swaps between the two echoes', louder1 && louder2);
    check('both tails survive the head turn', turning.result.frames >= second + atMinus45.left.response.length && turning.result.frames >= first + at45.left.response.length);
}

// ---------- Default scene: linearity, same-frame arrival, extent ----------
{
    const settings = {start: 0, end: 0, dc: false, fade: 40, blend: 45, delay: 25, gain: 0};
    const marks = parseMarks('0:0, 12000:0, 84000:90, 96000:90');
    const full = renderProof(source, rooms, set, marks, settings);
    const singles = rooms.map(room => renderProof(source, [room], set, marks, settings));
    const sumLeft = new Float32Array(full.preGain.frames), sumRight = new Float32Array(full.preGain.frames);
    for (const single of singles) for (let i = 0; i < single.preGain.frames; i++) {
        sumLeft[i] += single.preGain.channels[0][i];
        sumRight[i] += single.preGain.channels[1][i];
    }
    check('combined proof equals the sum of the single-path proofs before quantization',
        same(sumLeft, full.preGain.channels[0]) && same(sumRight, full.preGain.channels[1]));
    check('zero gain leaves the pre-quantization mix untouched',
        same(full.result.channels[0], full.preGain.channels[0]) && same(full.result.channels[1], full.preGain.channels[1]));
    const shared = 1920 + 84000 + Math.round(settings.delay*24000/1000);
    const active = (channel, from, to) => { for (let i = from; i < to; i++) if (Math.abs(channel[i]) > 0.01) return true; return false; };
    check('two paths arrive on the same frame',
        active(singles[1].preGain.channels[0], shared, shared + 60) && active(singles[2].preGain.channels[0], shared, shared + 60));
    {
        const echo1 = 1921 + 6000 + Math.round(settings.delay*24000/1000), echo2 = 1921 + 84000 + Math.round(settings.delay*24000/1000);
        const firstLoud = (channel, from) => { for (let i = from; i < channel.length; i++) if (Math.abs(channel[i]) > 0.02) return i; return -1; };
        const windowEnergy = (channel, from) => { let e = 0; for (let i = from; i < from + 240; i++) e += channel[i]*channel[i]; return e; };
        const path = singles[1].preGain.channels;
        check('default scene: earlier ear swaps between the two echoes',
            firstLoud(path[0], echo1) < firstLoud(path[1], echo1) && firstLoud(path[1], echo2) < firstLoud(path[0], echo2));
        check('default scene: louder ear swaps between the two echoes',
            windowEnergy(path[0], echo1) > windowEnergy(path[1], echo1) && windowEnergy(path[1], echo2) > windowEnergy(path[0], echo2));
    }
    const gained = renderProof(source, rooms, set, marks, {...settings, gain: -6});
    const expectedGain = applyGain(full.preGain, -6);
    check('output gain applies to the accumulated wet mix before quantization',
        same(gained.result.channels[0], expectedGain.channels[0]) && same(gained.result.channels[1], expectedGain.channels[1]));
    check('output spans from zero to the complete ear-response end',
        full.result.frames === Math.max(...full.rooms.map(proof => proof.frames)) && full.result.frames === full.preGain.frames);
    const track = headTrack(marks);
    const delay = Math.round(settings.delay*24000/1000);
    const extentOk = rooms.every((room, index) => {
        const wet = convolve(monoOf(source), prepareImpulse(room.clip, settings).channels[0]);
        let last = -1;
        for (let i = wet.length - 1; i >= 0; i--) if (wet[i] !== 0) { last = i; break; }
        const pair = earResponse(set, normalizeAngle(room.direction - track(last + delay)));
        return full.rooms[index].frames === last + delay + Math.max(pair.left.response.length, pair.right.response.length);
    });
    check('each room proof ends exactly at its last full ear response', extentOk);
    const firstWet = convolve(monoOf(source), prepareImpulse(rooms[0].clip, settings).channels[0]);
    let firstSignal = firstWet.length - 1;
    for (let i = 0; i < firstWet.length; i++) if (Math.abs(firstWet[i]) > 1e-9) { firstSignal = i; break; }
    const firstTap = firstSignal + delay + 14; // interpolated frontal delay is exactly 14 frames
    const silentBefore = full.result.channels.every(channel => channel.slice(0, firstTap).every(v => Math.abs(v) < 1e-9));
    check('mix starts at zero and the frontal reflection lands on the interpolated delay',
        silentBefore && Math.abs(full.result.channels[0][firstTap]) > 1e-6 && Math.abs(full.result.channels[1][firstTap]) > 1e-6);
    const wav = encodeWav(full.result);
    const back = decodeWav(wav);
    check('saved proof WAV is 24 kHz stereo with matching data length',
        back.sampleRate === 24000 && back.channels.length === 2 && back.frames === full.result.frames && wav.byteLength === 44 + full.result.frames*4);
    const quantizedOk = back.channels.every((channel, c) => channel.every((v, i) => v === Math.fround(pcm16(full.result.channels[c][i])/32768)));
    check('saved WAV holds the quantized form of the auditioned mix', quantizedOk);
}

// ---------- Original workbench still works ----------
{
    const settings = {start: 0, end: 0, dc: false, fade: 40, blend: 45, delay: 25, gain: 0};
    const sourceClip = strike(), chamberClip = chamber();
    const output = render(sourceClip, chamberClip, settings);
    const kernel = prepareImpulse(chamberClip, settings);
    const delay = Math.round(settings.delay*sourceClip.sampleRate/1000);
    const reference = [0, 1].map(c => {
        const dry = sourceClip.channels[Math.min(c, sourceClip.channels.length - 1)];
        const ir = kernel.channels[Math.min(c, kernel.channels.length - 1)];
        return wetDry(dry, convolve(dry, ir), settings.blend/100, delay);
    });
    const gained = applyGain(clip(reference, sourceClip.sampleRate), settings.gain);
    check('mono source on the stereo chamber matches the reference mix',
        output.result.channels.every((channel, c) => same(channel, gained.channels[c])));
    check('level metrics come from the float mix',
        output.metrics.every((m, c) => m.peak === peak(output.result.channels[c])));
    check('empty trim still fails', throws(() => trimImpulse(chamberClip, 5, 5)));
    check('overrange samples are countable from levels', measure(clip([new Float32Array([2, .5])]))[0].over === 1);
}

console.log(failures === 0 ? '\nAll proof checks passed.' : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
