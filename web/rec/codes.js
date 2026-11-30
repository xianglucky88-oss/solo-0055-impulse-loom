// PCM16 integer code values are the single shared representation of a dry
// recording. Capture, headphone monitoring, archiving and re-import all move
// these exact codes around; no rendering path keeps a separate float copy.

export function quantizeCode(sample) {
    const clamped = Math.max(-1, Math.min(1, sample));
    return clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
}

export function codeToFloat(code) {
    return code < 0 ? code / 32768 : code / 32767;
}

export function quantizeWet(sample) {
    const clamped = Math.max(-32768, Math.min(32767, Math.round(sample)));
    return clamped;
}
