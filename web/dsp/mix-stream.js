import {createConvolver} from './stream-convolver.js';

// Streaming mix engine for one render round. Dry audio arrives in batches;
// after each batch the finalized mix frames for exactly that batch are
// returned (convolution is causal, so delivered dry audio fully determines
// the mix up to the delivered point). finish() flushes the convolvers and
// emits the remaining reverb tail. Frame arithmetic mirrors the one-shot
// render path (wetDry then applyGain) so streamed output matches it to
// within one PCM16 code.
export function createMixStream({kernel, settings}) {
    const sampleRate = kernel.sampleRate;
    const delay = Math.round(settings.delay*sampleRate/1000);
    const blend = settings.blend/100;
    const dryGain = 1 - blend;
    const wetGain = blend;
    const gain = 10**(settings.gain/20);
    const kernelChannels = kernel.channels;
    let convolvers = null;       // one per output channel
    let wetTail = null;          // per output channel: wet frames kept for the pre-delay line
    let dryChannelsSeen = 0;
    let dryTotal = 0;            // dry samples delivered (== wet samples finalized)
    let wetTotal = 0;            // wet samples produced by the convolvers so far
    let emitted = 0;             // mix frames emitted so far
    let finished = false;
    let totalFrames = 0;

    // Emit frames [emitted, target). dryAt(c, i) yields dry sample i (0 past
    // the end of the program); wetChunks hold freshly produced wet frames
    // starting at wetTotal.
    function emit(target, dryAt, wetChunks) {
        const count = target - emitted;
        if (count <= 0) return null;
        const out = [];
        for (let c = 0; c < convolvers.length; c++) {
            const combined = new Float32Array(wetTail[c].length + wetChunks[c].length);
            combined.set(wetTail[c]);
            combined.set(wetChunks[c], wetTail[c].length);
            const base = wetTotal - wetTail[c].length; // absolute index of combined[0]
            const frames = new Float32Array(count);
            for (let k = 0; k < count; k++) {
                const i = emitted + k;
                frames[k] = dryAt(c, i)*dryGain;
                const wi = i - delay;
                if (wi >= 0) frames[k] = frames[k] + combined[wi - base]*wetGain;
                frames[k] = frames[k]*gain;
            }
            const keepFrom = Math.max(0, target - delay);
            wetTail[c] = combined.slice(keepFrom - base);
            out.push(frames);
        }
        emitted = target;
        return {channels: out, frames: count};
    }

    return {
        get emitted() { return emitted; },
        get totalFrames() { return totalFrames; },
        get channels() { return convolvers ? convolvers.length : 0; },
        pushDry(dryChannels) {
            if (finished) throw new Error('The mix stream is already finished.');
            if (!convolvers) {
                const count = Math.max(dryChannels.length, kernelChannels.length);
                convolvers = [];
                wetTail = [];
                for (let c = 0; c < count; c++) {
                    convolvers.push(createConvolver(kernelChannels[c] ?? kernelChannels[0]));
                    wetTail.push(new Float32Array(0));
                }
                dryChannelsSeen = dryChannels.length;
            } else if (dryChannels.length !== dryChannelsSeen) {
                throw new Error('Dry channel count changed mid-stream.');
            }
            const frames = dryChannels[0].length;
            if (!frames) return null;
            if (!dryChannels.every(channel => channel.length === frames)) {
                throw new Error('Dry batch channels must have equal length.');
            }
            const wetChunks = convolvers.map((convolver, c) => convolver.push(dryChannels[c] ?? dryChannels[0]));
            const chunk = emit(dryTotal + frames, (c, i) => dryChannels[c] ? dryChannels[c][i - dryTotal] : dryChannels[0][i - dryTotal], wetChunks);
            dryTotal += frames;
            wetTotal += frames;
            return chunk;
        },
        finish() {
            if (finished) throw new Error('The mix stream is already finished.');
            if (!convolvers) throw new Error('Cannot finish before any dry audio arrived.');
            finished = true;
            const wetFlush = convolvers.map(convolver => convolver.flush());
            const wetFinal = wetTotal + wetFlush[0].length;
            totalFrames = Math.max(dryTotal, wetFinal + delay);
            const chunk = emit(totalFrames, () => 0, wetFlush);
            wetTotal = wetFinal;
            return {chunk, totalFrames};
        },
    };
}
