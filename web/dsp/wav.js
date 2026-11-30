import {pcm16} from './pcm16.js';

const FLOAT = 3;

function ascii(view, offset, value) {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
}

function tag(view, offset) {
    return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
}

function bytesOf(source) {
    if (source instanceof DataView) return source;
    if (ArrayBuffer.isView(source)) return new DataView(source.buffer, source.byteOffset, source.byteLength);
    if (source instanceof ArrayBuffer) return new DataView(source);
    if (source && typeof source === 'object' && Number.isInteger(source.byteLength)) {
        return new DataView(source.buffer ?? source, source.byteOffset ?? 0, source.byteLength);
    }
    throw new Error('Expected WAV bytes.');
}

function checkedClip(clip, width) {
    const channels = clip.channels;
    if (![1, 2].includes(channels.length)) throw new Error('WAV output supports mono or stereo.');
    if (!channels[0]?.length || channels.some(channel => channel.length !== channels[0].length)) {
        throw new Error('WAV output needs equal-length channels.');
    }
    if (!Number.isInteger(clip.sampleRate) || clip.sampleRate <= 0) throw new Error('WAV output needs a valid sample rate.');
    const frames = channels[0].length;
    const bytes = frames * channels.length * width;
    if (bytes > 0xffffffff - 36) throw new Error('WAV output is too large.');
    return {channels, frames, bytes, sampleRate: clip.sampleRate};
}

function header(channels, sampleRate, bytes, width, format) {
    const buffer = new ArrayBuffer(44 + bytes);
    const view = new DataView(buffer);
    ascii(view, 0, 'RIFF'); view.setUint32(4, 36 + bytes, true); ascii(view, 8, 'WAVE');
    ascii(view, 12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, format, true);
    view.setUint16(22, channels, true); view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * channels * width, true);
    view.setUint16(32, channels * width, true); view.setUint16(34, width * 8, true);
    ascii(view, 36, 'data'); view.setUint32(40, bytes, true);
    return {buffer, view};
}

// PCM16 output used by the original workbench. The float master is quantized by
// pcm16() before it is written, so playback should use those same integers.
export function encodeWav(clip) {
    const {channels, frames, bytes, sampleRate} = checkedClip(clip, 2);
    const {buffer, view} = header(channels.length, sampleRate, bytes, 2, 1);
    let offset = 44;
    for (let i = 0; i < frames; i++) {
        for (const channel of channels) {
            view.setInt16(offset, pcm16(channel[i]), true);
            offset += 2;
        }
    }
    return buffer;
}

// Write already-quantized PCM16 samples without quantizing a second time.
export function encodePcm16Wav(pcm) {
    const channels = pcm.channels;
    const frames = pcm.frames ?? channels[0]?.length ?? 0;
    if (![1, 2].includes(channels.length) || channels.some(channel => channel.length !== frames)) {
        throw new Error('PCM16 WAV output needs equal-length mono or stereo channels.');
    }
    if (!(channels[0] instanceof Int16Array)) throw new Error('PCM16 WAV output needs Int16Array channels.');
    const bytes = frames * channels.length * 2;
    const {buffer, view} = header(channels.length, pcm.sampleRate, bytes, 2, 1);
    let offset = 44;
    for (let i = 0; i < frames; i++) {
        for (const channel of channels) {
            view.setInt16(offset, channel[i], true);
            offset += 2;
        }
    }
    return buffer;
}

// 24 kHz (or any rate) mono/stereo IEEE-float WAV. Every Float32 sample is
// stored verbatim, including values outside [-1, 1] and tails longer than 8 s.
export function encodeFloatWav(clip) {
    const {channels, frames, bytes, sampleRate} = checkedClip(clip, 4);
    const {buffer, view} = header(channels.length, sampleRate, bytes, 4, FLOAT);
    let offset = 44;
    for (let i = 0; i < frames; i++) {
        for (const channel of channels) {
            view.setFloat32(offset, channel[i], true);
            offset += 4;
        }
    }
    return buffer;
}

export const encodeWavFloat = encodeFloatWav;

export function wavInfo(source) {
    const view = bytesOf(source);
    if (view.byteLength < 12 || tag(view, 0) !== 'RIFF' || tag(view, 8) !== 'WAVE') return undefined;
    let offset = 12;
    let info;
    while (offset + 8 <= view.byteLength) {
        const id = tag(view, offset);
        const size = view.getUint32(offset + 4, true);
        const start = offset + 8;
        if (start + size > view.byteLength) break;
        if (id === 'fmt ' && size >= 16) {
            let format = view.getUint16(start, true);
            let bits = view.getUint16(start + 14, true);
            if (format === 0xfffe && size >= 40) {
                bits = view.getUint16(start + 18, true) || bits;
                format = view.getUint16(start + 24, true);
            }
            info = {
                format,
                float: format === FLOAT && bits === 32,
                channels: view.getUint16(start + 2, true),
                sampleRate: view.getUint32(start + 4, true),
                blockAlign: view.getUint16(start + 12, true),
                bits,
            };
            break;
        }
        offset = start + size + (size & 1);
    }
    return info;
}

export function isFloatWav(source) {
    try { return wavInfo(source)?.float === true; } catch { return false; }
}

// Parse a 32-bit IEEE-float WAV without a browser decoder so sample values,
// channel order and frame count survive a save/reopen round trip exactly.
export function decodeFloatWav(source) {
    const view = bytesOf(source);
    if (view.byteLength < 12 || tag(view, 0) !== 'RIFF' || tag(view, 8) !== 'WAVE') throw new Error('Not a RIFF WAVE file.');
    let format;
    let data;
    let offset = 12;
    while (offset + 8 <= view.byteLength) {
        const id = tag(view, offset);
        const size = view.getUint32(offset + 4, true);
        const start = offset + 8;
        if (start + size > view.byteLength) throw new Error('WAV chunk extends past the end of the file.');
        if (id === 'fmt ' && size >= 16) {
            let code = view.getUint16(start, true);
            let bits = view.getUint16(start + 14, true);
            if (code === 0xfffe) {
                if (size < 40) throw new Error('WAVE_FORMAT_EXTENSIBLE chunk is too short.');
                bits = view.getUint16(start + 18, true) || bits;
                code = view.getUint16(start + 24, true);
            }
            format = {
                code,
                channels: view.getUint16(start + 2, true),
                sampleRate: view.getUint32(start + 4, true),
                blockAlign: view.getUint16(start + 12, true),
                bits,
            };
        } else if (id === 'data') {
            data = {start, size};
        }
        offset = start + size + (size & 1);
    }
    if (!format) throw new Error('WAV file has no fmt chunk.');
    if (format.code !== FLOAT || format.bits !== 32) throw new Error('Handoff WAV must be 32-bit IEEE float.');
    if (![1, 2].includes(format.channels)) throw new Error('Handoff WAV must be mono or stereo.');
    if (!format.sampleRate) throw new Error('WAV file has an invalid sample rate.');
    if (!data) throw new Error('WAV file has no data chunk.');
    const blockAlign = format.blockAlign || format.channels * 4;
    if (blockAlign !== format.channels * 4) throw new Error('WAV data is not 32-bit float.');
    if (data.size % blockAlign) throw new Error('WAV data does not contain whole frames.');
    const frames = data.size / blockAlign;
    const channels = Array.from({length: format.channels}, () => new Float32Array(frames));
    let cursor = data.start;
    for (let i = 0; i < frames; i++) {
        for (let c = 0; c < format.channels; c++) {
            channels[c][i] = view.getFloat32(cursor, true);
            cursor += 4;
        }
    }
    return {channels, frames, sampleRate: format.sampleRate};
}

export const decodeWavFloat = decodeFloatWav;
