import {quantizePcm16} from './pcm.js';

export const rehearsalRate = 24000;

// 单声道 24 kHz PCM16 WAV，从零点覆盖完整节目（含全部余响）。
export function encodeMonoWav(samples, sampleRate = rehearsalRate) {
    const codes = quantizePcm16(samples);
    const bytes = codes.length * 2;
    const buffer = new ArrayBuffer(44 + bytes);
    const view = new DataView(buffer);
    const ascii = (offset, value) => Array.from(value).forEach((letter, i) => view.setUint8(offset + i, letter.charCodeAt(0)));
    ascii(0, 'RIFF'); view.setUint32(4, 36 + bytes, true); ascii(8, 'WAVE');
    ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    ascii(36, 'data'); view.setUint32(40, bytes, true);
    for (let i = 0; i < codes.length; i += 1) view.setInt16(44 + i * 2, codes[i], true);
    return new Uint8Array(buffer);
}

// 最小 WAV 解析器，供校样校验帧对齐与 RIFF 长度。
export function parseMonoWav(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const read = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));
    if (read(0) !== 'RIFF' || read(8) !== 'WAVE' || read(12) !== 'fmt ' || read(36) !== 'data') throw new Error('Not a supported WAV file.');
    const channels = view.getUint16(22, true);
    const sampleRate = view.getUint32(24, true);
    const bits = view.getUint16(34, true);
    if (channels !== 1 || bits !== 16) throw new Error('Only mono PCM16 WAV is supported by the rehearsal parser.');
    const dataBytes = view.getUint32(40, true);
    const frames = dataBytes / 2;
    const codes = new Int16Array(frames);
    for (let i = 0; i < frames; i += 1) codes[i] = view.getInt16(44 + i * 2, true);
    return {sampleRate, frames, codes, riffSize: view.getUint32(4, true)};
}
