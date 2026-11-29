import {nextPowerOfTwo} from './power.js';
import {multiply} from './spectrum.js';
import {transform} from './fft.js';

const PARTITION = 4096;  // impulse partition length in samples
const MAXPIECE = 4096;   // largest input piece transformed at once

// Streaming causal convolver. The impulse is partitioned once up front; each
// pushed chunk is convolved against every partition and overlap-added into a
// rolling tail window. Because convolution is causal, the finalized output
// after a push covers exactly the delivered input — frames once emitted never
// change, reverb tails carry across pushes, and the work per push depends only
// on the push and impulse lengths, never on how much audio arrived before.
// Pushes are consumed synchronously, so callers may recycle each delivered
// buffer as soon as push() returns.
export function createConvolver(impulse) {
    if (!impulse?.length) throw new Error('Impulse must not be empty.');
    const size = nextPowerOfTwo(Math.max(256, PARTITION + MAXPIECE));
    const partitions = [];
    for (let offset = 0; offset < impulse.length; offset += PARTITION) {
        const slice = impulse.subarray(offset, Math.min(offset + PARTITION, impulse.length));
        partitions.push({length: slice.length, offset, ...spectrumOf(slice, size)});
    }
    const window = new Float64Array(MAXPIECE + impulse.length - 1); // overlap-add tail, anchored at the frontier
    const xr = new Float64Array(size), xi = new Float64Array(size); // piece transform scratch
    const pr = new Float64Array(size), pi = new Float64Array(size); // product scratch
    let frontier = 0;    // absolute stream index of window[0]; also samples finalized so far
    let valid = 0;       // window holds accumulated samples in [0, valid)
    let highWater = 0;   // furthest window index ever written (stale data beyond valid must stay zeroed)
    let work = 0;        // transform-size work counter, proves appends cost O(push + impulse)
    let flushed = false;

    function spectrumOf(input, n) {
        const real = new Float64Array(n), imag = new Float64Array(n);
        real.set(input);
        transform(real, imag);
        return {real, imag};
    }
    function processPiece(piece) {
        xr.fill(0); xi.fill(0);
        xr.set(piece);
        transform(xr, xi);
        work += size;
        for (const part of partitions) {
            pr.set(xr); pi.set(xi);
            const product = {real: pr, imag: pi};
            multiply(product, part);
            transform(pr, pi, true);
            work += 2*size;
            const n = piece.length + part.length - 1;
            const at = part.offset;
            for (let i = 0; i < n; i++) window[at + i] += pr[i];
        }
        valid = piece.length + impulse.length - 1;
        if (valid > highWater) highWater = valid;
    }
    function emit(count, out, outPos) {
        for (let i = 0; i < count; i++) out[outPos + i] = window[i];
        window.copyWithin(0, count, valid);
        valid -= count;
        window.fill(0, valid, highWater);
        frontier += count;
    }
    return {
        get finalized() { return frontier; },
        get work() { return work; },
        push(chunk) {
            if (flushed) throw new Error('Cannot push after flush.');
            const out = new Float32Array(chunk.length);
            let outPos = 0;
            for (let offset = 0; offset < chunk.length; offset += MAXPIECE) {
                const piece = chunk.subarray(offset, Math.min(offset + MAXPIECE, chunk.length));
                processPiece(piece);
                emit(piece.length, out, outPos);
                outPos += piece.length;
            }
            return out;
        },
        flush() {
            if (flushed) throw new Error('Already flushed.');
            flushed = true;
            const tail = new Float32Array(impulse.length - 1);
            for (let i = 0; i < tail.length; i++) tail[i] = window[i];
            window.fill(0);
            valid = highWater = 0;
            return tail;
        },
    };
}
