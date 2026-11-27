export function wetDry(dry, wet, blend, delay) {
    const output = new Float32Array(Math.max(dry.length,wet.length+delay));
    for (let i=0;i<dry.length;i++) output[i]=dry[i]*(1-blend);
    for (let i=0;i<wet.length;i++) output[i+delay]+=wet[i]*blend;
    return output;
}
