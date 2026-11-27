export function reorder(real, imag) {
    for (let i=1,j=0; i<real.length; i++) {
        let bit = real.length >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i >= j) continue;
        [real[i],real[j]] = [real[j],real[i]];
        [imag[i],imag[j]] = [imag[j],imag[i]];
    }
}
