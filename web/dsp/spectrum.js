import {transform} from './fft.js';

export function spectrum(input, size) {
    const real=new Float64Array(size), imag=new Float64Array(size);
    real.set(input);
    transform(real,imag);
    return {real,imag};
}
export function multiply(left,right) {
    for(let i=0;i<left.real.length;i++) {
        const a=left.real[i], b=left.imag[i], c=right.real[i], d=right.imag[i];
        left.real[i]=a*c-b*d;
        left.imag[i]=a*d+b*c;
    }
}
