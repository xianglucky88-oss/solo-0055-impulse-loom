import {rate} from './clip.js';
import {prepareImpulse} from './prepare.js';
import {convolve} from './convolve.js';
import {wetDry} from './wet-dry.js';
import {measure} from './measure.js';
import {splitComplement, crossoverKernel, delayOf, cutoff} from './fir.js';
import {lfeIndex, layoutFor} from './layout.js';
import {pcm16} from './pcm16.js';

// Render a 5.1 bass-managed deliverable.
//
// Every main speaker gets the same room preparation (trim, DC removal, tail
// fade), pre-delay and wet/dry ratio. Its mixed signal is split by a
// complementary linear-phase crossover at 100 Hz: the low part is summed into
// the subwoofer (LFE channel) and the high part stays in the speaker. The LFE
// source channel bypasses the room entirely and is added to the subwoofer at
// its original frame position, subject only to the output gain.
export function renderSurround(source, room, settings) {
    if (!source?.channels?.length) throw new Error('Open a 5.1 source first.');
    if (!room?.channels?.length) throw new Error('Open a mono room response first.');
    if (source.sampleRate !== rate) throw new Error('Source must be 24 kHz.');
    if (room.sampleRate !== rate) throw new Error('Room response must be 24 kHz.');
    const order = source.layout ?? layoutFor(source.mask, source.channels.length);
    if (order.length !== source.channels.length) throw new Error('Source layout does not match its channels; cannot render.');
    const lfe = lfeIndex(order);
    const mains = order.map((_, index) => index).filter(index => index !== lfe);

    const prepared = prepareImpulse(room, settings);
    const kernel = prepared.channels[0];
    const delay = Math.round(settings.delay * rate / 1000);
    const crossover = crossoverKernel(rate);
    const crossoverDelay = delayOf(crossover);
    const blend = settings.blend / 100;
    const gain = 10 ** (settings.gain / 20);

    const sourceLength = source.channels[0].length;
    const mixedLength = sourceLength + kernel.length - 1 + delay;
    const frames = mixedLength + crossoverDelay;

    const subwoofer = new Float64Array(frames);
    const output = Array.from({length: order.length}, () => new Float64Array(frames));

    for (const index of mains) {
        const dry = source.channels[index];
        const wet = convolve(dry, kernel);
        const mix = wetDry(dry, wet, blend, delay);
        const {low, high} = splitComplement(mix, crossover);
        for (let n = 0; n < frames; n++) {
            if (n < low.length) subwoofer[n] += low[n] * gain;
            if (n < high.length) output[index][n] = high[n] * gain;
        }
    }

    // LFE passes through unprocessed at its original frame position. It is a
    // subwoofer contribution like the removed lows, so it joins the same float
    // accumulation and is only quantized once, at write time.
    const lfeSignal = source.channels[lfe];
    for (let n = 0; n < sourceLength; n++) subwoofer[n] += lfeSignal[n] * gain;
    output[lfe].set(subwoofer);

    const result = {
        channels: output,
        sampleRate: rate,
        frames,
        layout: order,
        mask: source.mask,
        layoutLabel: source.layoutLabel,
        crossover: {frequency: cutoff, delay: crossoverDelay},
    };
    const metrics = measure(result);
    const codes = output.map(channel => {
        const values = new Int16Array(frames);
        for (let n = 0; n < frames; n++) values[n] = pcm16(channel[n]);
        return values;
    });
    return {result, kernel: prepared, metrics, codes};
}
