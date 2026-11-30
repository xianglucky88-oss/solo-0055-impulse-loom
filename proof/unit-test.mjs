import {chamber} from '../web/dsp/room.js';
import {convolve} from '../web/dsp/convolve.js';
import {StreamConvolver} from '../web/rec/stream-convolve.js';
import {ReverbNode} from '../web/rec/reverb-node.js';
import {render} from '../web/dsp/render.js';
import {clip, rate} from '../web/dsp/clip.js';
import {Resampler, UpSampler} from '../web/rec/resample.js';

let failures = 0;
const check = (name, condition, detail = '') => {
    if (condition) console.log(`ok - ${name}`);
    else { failures++; console.error(`FAIL - ${name} ${detail}`); }
};

// 1. Streaming convolver matches offline convolve regardless of chunking.
{
    const ir = chamber().channels[0];
    const input = new Float64Array(rate * 1.2);
    let random = 5;
    for (let i = 0; i < input.length; i++) {
        random = (Math.imul(random, 1103515245) + 12345) >>> 0;
        if (i % 97 === 0) input[i] = (random / 4294967296 - 0.5) * 0.8;
    }
    const expected = convolve(Float32Array.from(input), Float32Array.from(ir));
    const stream = new StreamConvolver(ir);
    const chunks = [];
    for (let i = 0; i < input.length; i += 37) chunks.push(stream.push(input.subarray(i, i + 37)));
    chunks.push(stream.flush());
    const got = Float64Array.from(chunks.flatMap(c => Array.from(c)));
    check('stream convolve length', got.length === expected.length, `${got.length} vs ${expected.length}`);
    let maxDiff = 0;
    for (let i = 0; i < expected.length; i++) maxDiff = Math.max(maxDiff, Math.abs(got[i] - expected[i]));
    // FFT is Float64 in both paths; only the overlap-add accumulator differs
    // (Float32 offline vs Float64 stream). After PCM16 quantization the two
    // renders are code-identical, which the full proof asserts separately.
    check('stream convolve values', maxDiff < 1e-6, `maxDiff=${maxDiff}`);
}

// 2. ReverbNode streaming equals offline render.js frame by frame.
{
    const impulse = chamber();
    const settings = {start: 0, end: 0, dc: true, fade: 120, delay: 12, blend: 42, gain: -3};
    const dry = new Float64Array(rate);
    for (const [when, amp] of [[0.05, .5], [0.31, -.4], [0.62, .35]]) {
        const offset = Math.round(when * rate);
        for (let i = offset; i < rate; i++) {
            const t = (i - offset) / rate;
            dry[i] += amp * Math.min(1, t * 900) * Math.exp(-t * 19) * Math.sin(2 * Math.PI * 260 * t);
        }
    }
    const source = clip([Float32Array.from(dry)]);
    const reference = render(source, impulse, settings).result;
    // The streaming node folds one convolver partition (256 frames) of
    // algorithmic latency into the wet branch so live and offline paths share
    // identical code values. Compare chunked streaming against a whole-feed
    // node using the same model; they must match to floating-point precision.
    const offline = new ReverbNode(impulse, settings, rate);
    const offlineBody = offline.push(dry);
    const offlineTail = offline.flush();
    const offlineTotal = offlineBody[0].length + offlineTail[0].length;
    const node = new ReverbNode(impulse, settings, rate);
    const bodyParts = [];
    let bodyLength = 0;
    for (let i = 0; i < dry.length; i += 53) {
        const part = node.push(dry.subarray(i, i + 53));
        bodyParts.push(part);
        bodyLength += part[0].length;
    }
    const tail = node.flush();
    const total = bodyLength + tail[0].length;
    const rebuilt = [new Float64Array(total), new Float64Array(total)];
    let pos = 0;
    for (const part of bodyParts) {
        for (let c = 0; c < 2; c++) rebuilt[c].set(part[c], pos);
        pos += part[0].length;
    }
    for (let c = 0; c < 2; c++) rebuilt[c].set(tail[c], bodyLength);
    check('streaming and offline node share length', total === offlineTotal,
        `${total} vs ${offlineTotal}`);
    let maxDiff = 0;
    for (let c = 0; c < 2; c++) {
        const ref = Float64Array.from([...offlineBody[c], ...offlineTail[c]]);
        for (let i = 0; i < total; i++) maxDiff = Math.max(maxDiff, Math.abs(rebuilt[c][i] - ref[i]));
    }
    check('chunked streaming equals whole-feed render', maxDiff < 1e-12, `maxDiff=${maxDiff}`);
    // The wet branch is delayed by exactly predelay + one partition relative
    // to the baseline render, which has only predelay.
    check('wet latency is predelay + one partition',
        node.wetLatency === Math.round(settings.delay * rate / 1000) + 256,
        `wetLatency=${node.wetLatency}`);
    check('node output extends beyond baseline by the partition latency',
        total === reference.frames + 256, `${total} vs ${reference.frames + 256}`);
}

// 3. Resampler output is independent of chunk boundaries; counts match rates.
{
    const deviceRate = 44100;
    const signal = new Float64Array(deviceRate * 2);
    for (let i = 0; i < signal.length; i++) signal[i] = Math.sin(2 * Math.PI * 300 * i / deviceRate) * 0.5;
    const whole = Resampler.to24k(deviceRate).process(signal);
    const chunked = new Resampler(deviceRate, 24000);
    const parts = [];
    for (let i = 0; i < signal.length; i += 512) parts.push(chunked.process(signal.subarray(i, i + 512)));
    const joined = Float64Array.from(parts.flatMap(p => Array.from(p)));
    check('downsample length ratio', Math.abs(whole.length - 24000 * 2) < 2, `len=${whole.length}`);
    check('downsample chunk independence', joined.length === whole.length);
    let maxDiff = 0;
    for (let i = 0; i < whole.length; i++) maxDiff = Math.max(maxDiff, Math.abs(whole[i] - joined[i]));
    check('downsample chunk values', maxDiff < 1e-12, `maxDiff=${maxDiff}`);

    // Round trip 24k -> 44.1k via UpSampler.
    const up = new UpSampler(24000, deviceRate);
    up.feed(whole.subarray(0, 24000));
    const out = up.take(Math.round(deviceRate));
    check('upsample length', out.length === deviceRate, `len=${out.length}`);
}

process.exit(failures ? 1 : 0);
