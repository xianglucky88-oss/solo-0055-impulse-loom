import {nextPowerOfTwo} from './power.js';
import {spectrum,multiply} from './spectrum.js';
import {transform} from './fft.js';

// Linear convolution via overlap-add. Output is float64 so the bass-management
// sum stays at full precision until the single PCM16 quantization at write.
export function convolve(input,impulse) {
    const output = new Float64Array(input.length+impulse.length-1);
    const size = nextPowerOfTwo(Math.max(256, impulse.length*2));
    const stride = size-impulse.length+1;
    const kernel = spectrum(impulse,size);
    for (let offset=0;offset<input.length;offset+=stride) {
        const block = input.subarray(offset,offset+stride);
        const product = spectrum(block,size);
        multiply(product,kernel);
        transform(product.real,product.imag,true);
        for (let i=0;i<block.length+impulse.length-1;i++) output[offset+i]+=product.real[i];
    }
    return output;
}
