// Deterministic streaming sample-rate conversion around the 24 kHz frame axis.
// Capture and the headphone feed that crosses the device-rate boundary share
// one pair of converters, so both views land on the same 24k frame numbers.
// Linear interpolation with a persistent phase accumulator: output depends
// only on the sample stream, never on how it is split into device blocks.

// Generic stream: inputRate -> outputRate.
export class Resampler {
    constructor(inputRate, outputRate) {
        this.step = inputRate / outputRate;
        this.phase = 0;          // position of next output, relative to chunk start
        this.previous = null;    // last sample of the previous chunk
    }

    static to24k(inputRate) {
        return new Resampler(inputRate, 24000);
    }

    static from24k(outputRate) {
        return new Resampler(24000, outputRate);
    }

    process(input) {
        const out = [];
        let cursor = 0;
        let phase = this.phase;
        const sample = i => {
            if (i < 0) return this.previous ?? input[0];
            if (i >= input.length) return input[input.length - 1];
            return input[i];
        };
        while (cursor + phase <= input.length - 1) {
            const position = cursor + phase;
            const base = Math.floor(position);
            const fraction = position - base;
            const current = sample(base);
            const next = sample(base + 1);
            out.push(current + (next - current) * fraction);
            // Advance to the next output position; whole-sample steps move
            // the cursor so phase always stays in [0, 1).
            phase += this.step;
            while (phase >= 1) { cursor += 1; phase -= 1; }
        }
        // Next chunk's sample 0 sits at absolute position `input.length`;
        // carry the residual phase so output frame numbering stays continuous.
        this.phase = cursor + phase - input.length;
        this.previous = input[input.length - 1];
        return Float64Array.from(out);
    }
}

// Upsampling helper for the monitor return path. The caller asks for exactly
// `outputFrames` device samples; the held previous sample covers any position
// past the current chunk until more 24k frames arrive.
export class UpSampler {
    constructor(inputRate, outputRate) {
        this.inner = new Resampler(inputRate, outputRate);
        this.buffer = [];
        this.bufferHead = 0;
    }

    feed(input) {
        for (const value of this.inner.process(input)) this.buffer.push(value);
    }

    take(outputFrames) {
        const out = new Float64Array(outputFrames);
        for (let i = 0; i < outputFrames; i++) {
            if (this.bufferHead < this.buffer.length) out[i] = this.buffer[this.bufferHead++];
            else out[i] = this.inner.previous ?? 0;
        }
        if (this.bufferHead > 4096) {
            this.buffer = this.buffer.slice(this.bufferHead);
            this.bufferHead = 0;
        }
        return out;
    }
}
