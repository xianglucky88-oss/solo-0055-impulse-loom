import {pcm16} from './pcm16.js';

const PCM_GUID = [0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71];

// Encode PCM16. A clip carrying a speaker mask is written as
// WAVE_FORMAT_EXTENSIBLE so the 5.1 layout survives; otherwise the classic
// 16-byte PCM header is used. In both cases the data chunk is
// frames * channels * 2 bytes.
export function encodeWav(clip) {
    const channels = clip.channels.length;
    const frames = clip.frames;
    const bytes = frames * channels * 2;
    const mask = clip.mask;
    const extensible = mask !== undefined && channels > 2;
    const header = extensible ? 68 : 44;
    const buffer = new ArrayBuffer(header + bytes);
    const view = new DataView(buffer);
    const ascii = (offset, value) => Array.from(value).forEach((letter, i) => view.setUint8(offset + i, letter.charCodeAt(0)));
    ascii(0, 'RIFF'); view.setUint32(4, header - 8 + bytes, true); ascii(8, 'WAVE');
    ascii(12, 'fmt ');
    if (extensible) {
        view.setUint32(16, 40, true);
        view.setUint16(20, 0xfffe, true);
    } else {
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
    }
    view.setUint16(22, channels, true);
    view.setUint32(24, clip.sampleRate, true);
    view.setUint32(28, clip.sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    if (extensible) {
        view.setUint16(36, 22, true);
        view.setUint16(38, 16, true);
        view.setUint32(40, mask, true);
        PCM_GUID.forEach((byte, i) => view.setUint8(44 + i, byte));
    }
    ascii(header - 8, 'data'); view.setUint32(header - 4, bytes, true);
    let offset = header;
    for (let i = 0; i < frames; i++) {
        for (const channel of clip.channels) { view.setInt16(offset, pcm16(channel[i]), true); offset += 2; }
    }
    return buffer;
}

// Encode already-quantized codes without re-rounding, used when auditioning
// and writing must be bit-identical.
export function encodeCodes(codes, sampleRate, mask) {
    const channels = codes.length;
    const frames = codes[0].length;
    const bytes = frames * channels * 2;
    const extensible = mask !== undefined && channels > 2;
    const header = extensible ? 68 : 44;
    const buffer = new ArrayBuffer(header + bytes);
    const view = new DataView(buffer);
    const ascii = (offset, value) => Array.from(value).forEach((letter, i) => view.setUint8(offset + i, letter.charCodeAt(0)));
    ascii(0, 'RIFF'); view.setUint32(4, header - 8 + bytes, true); ascii(8, 'WAVE');
    ascii(12, 'fmt ');
    view.setUint32(16, extensible ? 40 : 16, true);
    view.setUint16(20, extensible ? 0xfffe : 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    if (extensible) {
        view.setUint16(36, 22, true);
        view.setUint16(38, 16, true);
        view.setUint32(40, mask, true);
        PCM_GUID.forEach((byte, i) => view.setUint8(44 + i, byte));
    }
    ascii(header - 8, 'data'); view.setUint32(header - 4, bytes, true);
    let offset = header;
    for (let i = 0; i < frames; i++) {
        for (const channel of codes) { view.setInt16(offset, channel[i], true); offset += 2; }
    }
    return buffer;
}
