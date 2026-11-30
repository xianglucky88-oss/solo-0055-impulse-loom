// 24 kHz PCM16 WAV encoding where every stored sample is an explicit integer
// code, plus a matching decoder. Dry archives store quantized capture codes
// verbatim; re-importing one restores the same codes one by one.

export const WAV_RATE = 24000;

function ascii(view, offset, value) {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
}

export function encodePcm16Wav(channels, sampleRate = WAV_RATE) {
    const frameCount = channels[0].length;
    const channelCount = channels.length;
    if (![1, 2].includes(channelCount) || channels.some(c => c.length !== frameCount)) {
        throw new Error('Expected equal-length mono or stereo code channels.');
    }
    const bytes = frameCount * channelCount * 2;
    const buffer = new ArrayBuffer(44 + bytes);
    const view = new DataView(buffer);
    ascii(view, 0, 'RIFF'); view.setUint32(4, 36 + bytes, true); ascii(view, 8, 'WAVE');
    ascii(view, 12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, channelCount, true);
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * channelCount * 2, true);
    view.setUint16(32, channelCount * 2, true); view.setUint16(34, 16, true);
    ascii(view, 36, 'data'); view.setUint32(40, bytes, true);
    let offset = 44;
    for (let i = 0; i < frameCount; i++) {
        for (const channel of channels) {
            view.setInt16(offset, channel[i], true);
            offset += 2;
        }
    }
    return buffer;
}

export function decodePcm16Wav(buffer) {
    const view = new DataView(buffer);
    const read = (offset, count) => Array.from({ length: count }, (_, i) =>
        String.fromCharCode(view.getUint8(offset + i))).join('');
    if (read(0, 4) !== 'RIFF' || read(8, 4) !== 'WAVE' || read(12, 4) !== 'fmt ') {
        throw new Error('Not a RIFF/WAVE file.');
    }
    const audioFormat = view.getUint16(20, true);
    const channelCount = view.getUint16(22, true);
    const sampleRate = view.getUint32(24, true);
    const bits = view.getUint16(34, true);
    if (audioFormat !== 1 || bits !== 16 || ![1, 2].includes(channelCount)) {
        throw new Error('Only mono or stereo PCM16 WAV is supported.');
    }
    let chunk = 12;
    let dataOffset = 0;
    let dataBytes = 0;
    while (chunk + 8 <= buffer.byteLength) {
        const id = read(chunk, 4);
        const size = view.getUint32(chunk + 4, true);
        if (id === 'data') { dataOffset = chunk + 8; dataBytes = size; break; }
        chunk += 8 + size + (size % 2);
    }
    if (!dataBytes) throw new Error('WAV has no data chunk.');
    const frames = Math.floor(dataBytes / (channelCount * 2));
    const channels = Array.from({ length: channelCount }, () => new Int16Array(frames));
    let offset = dataOffset;
    for (let i = 0; i < frames; i++) {
        for (let c = 0; c < channelCount; c++) {
            channels[c][i] = view.getInt16(offset, true);
            offset += 2;
        }
    }
    return { channels, frames, sampleRate, channelCount };
}
