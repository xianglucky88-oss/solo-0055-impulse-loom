import {reorder} from './bit-reverse.js';

export function transform(real, imag, inverse = false) {
    reorder(real, imag);
    const n = real.length;
    for (let width = 2; width<=n; width*=2) {
        const half = width/2;
        const angle = (inverse ? 2 : -2)*Math.PI/width;
        for (let j=0; j<half; j++) {
            const cos = Math.cos(j*angle), sin = Math.sin(j*angle);
            for (let i=j; i<n; i+=width) {
                const k = i+half;
                const r = real[k]*cos-imag[k]*sin;
                const x = real[k]*sin+imag[k]*cos;
                real[k] = real[i]-r;
                imag[k] = imag[i]-x;
                real[i] += r;
                imag[i] += x;
            }
        }
    }
    if (inverse) for(let i=0;i<n;i++) { real[i]/=n; imag[i]/=n; }
}
