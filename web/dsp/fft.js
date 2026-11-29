import {reorder} from './bit-reverse.js';

const tables = new Map();
function twiddles(width, inverse) {
    const key = inverse ? -width : width;
    let table = tables.get(key);
    if (!table) {
        const angle = (inverse ? 2 : -2)*Math.PI/width;
        table = {cos:new Float64Array(width/2), sin:new Float64Array(width/2)};
        for (let j=0; j<width/2; j++) { table.cos[j]=Math.cos(j*angle); table.sin[j]=Math.sin(j*angle); }
        tables.set(key, table);
    }
    return table;
}

export function transform(real, imag, inverse = false) {
    reorder(real, imag);
    const n = real.length;
    for (let width = 2; width<=n; width*=2) {
        const half = width/2;
        const {cos, sin} = twiddles(width, inverse);
        for (let j=0; j<half; j++) {
            const c = cos[j], s = sin[j];
            for (let i=j; i<n; i+=width) {
                const k = i+half;
                const r = real[k]*c-imag[k]*s;
                const x = real[k]*s+imag[k]*c;
                real[k] = real[i]-r;
                imag[k] = imag[i]-x;
                real[i] += r;
                imag[i] += x;
            }
        }
    }
    if (inverse) for(let i=0;i<n;i++) { real[i]/=n; imag[i]/=n; }
}
