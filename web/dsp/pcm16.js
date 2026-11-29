export function pcm16(sample) {
    const clamped = Math.max(-1, Math.min(1, sample));
    return Math.round(clamped < 0 ? clamped * 32768 : clamped * 32767);
}

// Inverse of pcm16, used when auditioning the exact PCM that will be written.
export function fromPcm16(code) {
    return code < 0 ? code / 32768 : code / 32767;
}
