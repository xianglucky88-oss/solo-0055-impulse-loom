import {nextPowerOfTwo} from '../dsp/power.js';
import {spectrum,multiply} from '../dsp/spectrum.js';
import {transform} from '../dsp/fft.js';

// Uniformly partitioned overlap-add convolver (UPOLS).
//
// Both the impulse and the input stream are split into fixed partitions of N
// frames and zero-padded to FFT size 2N. Each time an input partition fills,
// one FFT gives its spectrum; the wet block is the sum over impulse partition
// p of (current-or-past input spectrum p positions back) * (impulse spectrum
// p), inverse transformed, whose first N frames are emitted immediately. This
// bounds real-time latency to one partition while reproducing direct
// convolution exactly once the tail has been flushed.
export class StreamConvolver {
    constructor(impulse, partition = 256) {
        this.impulse = Float64Array.from(impulse);
        this.partition = partition;
        this.fftSize = nextPowerOfTwo(partition * 2);
        this.partitionCount = Math.ceil(this.impulse.length / partition);
        this.kernels = [];
        for (let p = 0; p < this.partitionCount; p++) {
            const block = new Float64Array(this.fftSize);
            const start = p * partition;
            const take = Math.min(partition, this.impulse.length - start);
            for (let i = 0; i < take; i++) block[i] = this.impulse[start + i];
            this.kernels.push(spectrum(block, this.fftSize));
        }
        // Input spectra, index 0 = most recent partition.
        this.inputSpectra = [];
        // Overlap-save carry: IFFT result frames N..2N-1 of one partition
        // belong to the next partition's output and are added there.
        this.delayLine = new Float64Array(partition);
        this.accumulator = new Float64Array(partition);
        this.accumulated = 0;
        this.inputLength = 0;
        this.wetEmitted = 0;
        this.flushed = false;
    }

    spectrumOf(partitionFrames) {
        const block = new Float64Array(this.fftSize);
        block.set(partitionFrames, 0);
        return spectrum(block, this.fftSize);
    }

    processPartition(frames) {
        const current = this.spectrumOf(frames);
        this.inputSpectra.unshift(current);
        const real = new Float64Array(this.fftSize);
        const imag = new Float64Array(this.fftSize);
        for (let p = 0; p < this.partitionCount; p++) {
            const source = this.inputSpectra[p];
            if (!source) break;
            const kernel = this.kernels[p];
            for (let i = 0; i < this.fftSize; i++) {
                const a = source.real[i], b = source.imag[i];
                const c = kernel.real[i], d = kernel.imag[i];
                real[i] += a * c - b * d;
                imag[i] += a * d + b * c;
            }
        }
        if (this.inputSpectra.length > this.partitionCount) {
            this.inputSpectra.length = this.partitionCount;
        }
        transform(real, imag, true);
        // Frames 0..N-1 plus the previous partition's carry form this block's
        // output; frames N..2N-1 are saved as the carry for the next block.
        const output = new Float64Array(this.partition);
        for (let i = 0; i < this.partition; i++) output[i] = real[i] + this.delayLine[i];
        this.delayLine = Float64Array.from(real.subarray(this.partition, this.fftSize));
        return output;
    }

    // One wet frame per input frame once a partition completes; frames inside
    // the still-filling partition are not due yet (the engine feeds fixed
    // blocks that align to partitions, so this streams with bounded latency).
    push(input) {
        this.inputLength += input.length;
        const out = [];
        let offset = 0;
        while (offset < input.length) {
            const room = this.partition - this.accumulated;
            const take = Math.min(room, input.length - offset);
            this.accumulator.set(input.subarray(offset, offset + take), this.accumulated);
            this.accumulated += take;
            offset += take;
            if (this.accumulated === this.partition) {
                out.push(this.processPartition(this.accumulator.slice()));
                this.accumulator = new Float64Array(this.partition);
                this.accumulated = 0;
            }
        }
        const result = out.length ? Float64Array.from(out.flatMap(chunk => Array.from(chunk))) : new Float64Array(0);
        this.wetEmitted += result.length;
        return result;
    }

    // Process the final partial partition (if any), then feed zero partitions
    // until every impulse partition has overlapped the last real input,
    // collecting both block outputs and the final delay-line residue.
    flush() {
        if (this.flushed) return new Float64Array(0);
        this.flushed = true;
        const chunks = [];
        if (this.accumulated > 0) {
            chunks.push(this.processPartition(this.accumulator.slice()));
            this.accumulator = new Float64Array(this.partition);
            this.accumulated = 0;
        }
        for (let p = 0; p < this.partitionCount - 1; p++) {
            chunks.push(this.processPartition(new Float64Array(this.partition)));
        }
        const expected = this.inputLength + this.impulse.length - 1;
        let joined = Float64Array.from(chunks.flatMap(chunk => Array.from(chunk)));
        // After the last zero partition, any nonzero delay-line residue is
        // the final impulse tail that has no following block to fold into.
        const residue = this.delayLine.some(v => v !== 0) ? this.delayLine.slice() : new Float64Array(0);
        this.delayLine = new Float64Array(this.partition);
        joined = Float64Array.from([...joined, ...residue]);
        const result = joined.subarray(0, Math.min(joined.length, expected - this.wetEmitted));
        this.wetEmitted += result.length;
        return result;
    }
}
