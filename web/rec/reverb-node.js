import {prepareImpulse} from '../dsp/prepare.js';
import {StreamConvolver} from './stream-convolve.js';

// One streaming reverb render of a mono dry source. The same class drives the
// live headphone path (one device block at a time) and offline archiving (the
// whole take at once), and it mirrors render.js/wet-dry.js arithmetic, so the
// two outputs agree frame by frame after PCM16 quantization.
//
// Absolute index model (matches wet-dry.js, plus one streaming term):
//   dry branch: dry sample d is audible at program frame d
//   wet branch: wet index d (convolution of dry frame d) is audible at
//               program frame d + predelay + partitionLatency
//
// The partitioned convolver cannot emit wet index d until dry frame
// d + partition has been fed, an unavoidable one-partition algorithmic
// latency. We fold partitionLatency into the wet branch placement for BOTH
// the live and offline paths, so the monitor and the archived WAV use the
// same code values at the same program frames; the engine counts this latency
// inside its calibrated, bounded (<= 2400 frame) monitor delay. Wet samples
// are keyed by absolute wet index, keeping alignment correct for any chunking.
export class ReverbNode {
    constructor(impulse, settings, sampleRate, partition = 256) {
        this.sampleRate = sampleRate;
        this.kernel = prepareImpulse(impulse, settings);
        this.partition = partition;
        this.predelay = Math.round(settings.delay * sampleRate / 1000);
        this.wetLatency = this.predelay + this.partition;
        this.blend = settings.blend / 100;
        this.gain = 10 ** (settings.gain / 20);
        this.dryLevel = 1 - this.blend;
        this.convolvers = this.kernel.channels.map(channel => new StreamConvolver(channel, partition));
        this.wet = this.convolvers.map(() => new Map()); // absolute wet index -> value
        this.frame = 0;     // next program frame to emit
        this.flushed = false;
    }

    frameAt(dryValue, wetValue) {
        return (dryValue * this.dryLevel + wetValue * this.blend) * this.gain;
    }

    wetSample(channel, wetIndex) {
        return this.wet[channel].get(wetIndex) ?? 0;
    }

    // Feed one dry block; place emitted wet samples at their absolute indices.
    appendWet(dryInput) {
        for (let c = 0; c < this.convolvers.length; c++) {
            const convolver = this.convolvers[c];
            const base = convolver.wetEmitted; // absolute index of part[0]
            const part = convolver.push(dryInput);
            const map = this.wet[c];
            for (let i = 0; i < part.length; i++) map.set(base + i, part[i]);
        }
    }

    // dryInput: Float64Array of dequantized dry codes (mono), one per frame.
    push(dryInput) {
        this.appendWet(dryInput);
        const frames = dryInput.length;
        const output = [new Float64Array(frames), new Float64Array(frames)];
        for (let i = 0; i < frames; i++) {
            const programFrame = this.frame + i;
            const wetIndex = programFrame - this.wetLatency;
            for (let c = 0; c < this.convolvers.length; c++) {
                output[c][i] = this.frameAt(dryInput[i], this.wetSample(c, wetIndex));
            }
        }
        this.frame += frames;
        return output;
    }

    // Back-fill every remaining wet index and emit program frames after the
    // last dry frame through the final wet reflection. Dry is zero in tail.
    flush() {
        if (this.flushed) return [new Float64Array(0), new Float64Array(0)];
        this.flushed = true;
        let lastWetIndex = -1;
        for (let c = 0; c < this.convolvers.length; c++) {
            const convolver = this.convolvers[c];
            const base = convolver.wetEmitted;
            const part = convolver.flush();
            const map = this.wet[c];
            for (let i = 0; i < part.length; i++) map.set(base + i, part[i]);
            lastWetIndex = Math.max(lastWetIndex, convolver.wetEmitted - 1);
        }
        if (lastWetIndex < 0) return [new Float64Array(0), new Float64Array(0)];
        const lastProgramFrame = lastWetIndex + this.wetLatency;
        const total = Math.max(0, lastProgramFrame - this.frame + 1);
        const output = [new Float64Array(total), new Float64Array(total)];
        for (let i = 0; i < total; i++) {
            const programFrame = this.frame + i;
            const wetIndex = programFrame - this.wetLatency;
            for (let c = 0; c < this.convolvers.length; c++) {
                output[c][i] = this.frameAt(0, this.wetSample(c, wetIndex));
            }
        }
        this.frame += total;
        return output;
    }

    totalFrames() {
        return this.frame;
    }
}
