// 与基线 pcm16 完全一致的饱和量化，量化后与浮点参考最多差一码。
export function quantizePcm16(samples) {
    const codes = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i += 1) {
        const clamped = Math.max(-1, Math.min(1, samples[i]));
        codes[i] = Math.round(clamped < 0 ? clamped * 32768 : clamped * 32767);
    }
    return codes;
}

// PCM16 码转回浮点，用于对齐比较。
export function pcm16ToFloat(codes) {
    const out = new Float64Array(codes.length);
    for (let i = 0; i < codes.length; i += 1) out[i] = codes[i] < 0 ? codes[i] / 32768 : codes[i] / 32767;
    return out;
}
