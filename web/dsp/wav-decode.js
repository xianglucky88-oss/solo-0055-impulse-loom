// Minimal RIFF/WAVE reader. It keeps the channel mask that WAVE_FORMAT_EXTENSIBLE
// carries, which the browser's decodeAudioData would discard.
export const PCM = 1;
export const FLOAT = 3;
export const EXTENSIBLE = 0xfffe;

function tag(view, offset) {
    return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
}

function parseFormat(view, offset, size) {
    if (size < 16) throw new Error('WAV format chunk is too short.');
    const format = view.getUint16(offset, true);
    const channels = view.getUint16(offset + 2, true);
    const sampleRate = view.getUint32(offset + 4, true);
    const blockAlign = view.getUint16(offset + 12, true);
    const bits = view.getUint16(offset + 14, true);
    let validBits = bits, channelMask = 0, subFormat = format;
    if (format === EXTENSIBLE) {
        if (size < 40) throw new Error('WAVE_FORMAT_EXTENSIBLE needs a 22-byte extension.');
        validBits = view.getUint16(offset + 18, true) || bits;
        channelMask = view.getUint32(offset + 20, true);
        subFormat = view.getUint16(offset + 24, true);
    }
    return {format, subFormat, channels, sampleRate, blockAlign, bits, validBits, channelMask};
}

function sample(view, offset, format, subFormat, bits) {
    if (subFormat === FLOAT) return view.getFloat32(offset, true);
    const bytes = bits / 8;
    if (bits === 8) return (view.getUint8(offset) - 128) / 128;
    if (bits === 16) { const k = view.getInt16(offset, true); return k < 0 ? k / 32768 : k / 32767; }
    if (bits === 24) {
        let k = view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16);
        if (k & 0x800000) k |= ~0xffffff;
        return k < 0 ? k / 8388608 : k / 8388607;
    }
    if (bits === 32) { const k = view.getInt32(offset, true); return k < 0 ? k / 2147483648 : k / 2147483647; }
    throw new Error(`Unsupported WAV sample size of ${bits} bits.`);
}

export function decodeWav(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    if (view.byteLength < 12 || tag(view, 0) !== 'RIFF' || tag(view, 8) !== 'WAVE') throw new Error('Not a RIFF/WAVE file.');
    let format, data;
    for (let offset = 12; offset + 8 <= view.byteLength;) {
        const id = tag(view, offset);
        const size = view.getUint32(offset + 4, true);
        const body = offset + 8;
        if (id === 'fmt ' && body + size <= view.byteLength) format = parseFormat(view, body, size);
        if (id === 'data' && !data) data = {offset: body, size: Math.min(size, view.byteLength - body)};
        offset = body + size + (size & 1);
    }
    if (!format) throw new Error('WAV file is missing a format chunk.');
    if (!data) throw new Error('WAV file is missing an audio data chunk.');
    const {format: encoding, subFormat, channels, sampleRate, blockAlign, bits, validBits, channelMask} = format;
    if (blockAlign <= 0) throw new Error('WAV block alignment is invalid.');
    const frames = Math.floor(data.size / blockAlign);
    if (!frames) throw new Error('WAV file contains no audio frames.');
    const bytes = bits / 8;
    const output = Array.from({length: channels}, () => new Float32Array(frames));
    for (let i = 0; i < frames; i++) {
        const frame = data.offset + i * blockAlign;
        for (let c = 0; c < channels; c++) output[c][i] = sample(view, frame + c * bytes, encoding, subFormat, bits);
    }
    return {channels: output, sampleRate, frames, format: encoding, subFormat, bits, validBits, channelMask, blockAlign, bytes: arrayBuffer.byteLength};
}

export function readWav(file) {
    return file.arrayBuffer().then(decodeWav);
}
