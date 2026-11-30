import {pcm16} from './pcm16.js';

export function encodeWav(clip) {
    const channels = clip.channels.length;
    const bytes = clip.frames*channels*2;
    const buffer = new ArrayBuffer(44+bytes);
    const view = new DataView(buffer);
    const ascii = (offset,value) => Array.from(value).forEach((letter,i) => view.setUint8(offset+i,letter.charCodeAt(0)));
    ascii(0,'RIFF'); view.setUint32(4,36+bytes,true); ascii(8,'WAVE');
    ascii(12,'fmt '); view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,channels,true);
    view.setUint32(24,clip.sampleRate,true); view.setUint32(28,clip.sampleRate*channels*2,true);
    view.setUint16(32,channels*2,true); view.setUint16(34,16,true);
    ascii(36,'data'); view.setUint32(40,bytes,true);
    let offset=44;
    for(let i=0;i<clip.frames;i++) for(const channel of clip.channels) { view.setInt16(offset,pcm16(channel[i]),true); offset+=2; }
    return buffer;
}

// 仅用于检查与测试：读回 PCM16 WAV 的头部与样本。
export function decodeWav(buffer) {
    const view = new DataView(buffer);
    const text = (offset, length) => Array.from({length}, (_, i) => String.fromCharCode(view.getUint8(offset + i))).join('');
    if (text(0, 4) !== 'RIFF' || text(8, 4) !== 'WAVE') throw new Error('Not a RIFF/WAVE file.');
    let offset = 12;
    let format;
    let data;
    while (offset + 8 <= view.byteLength) {
        const id = text(offset, 4);
        const size = view.getUint32(offset + 4, true);
        const body = offset + 8;
        if (id === 'fmt ') {
            format = {
                channels: view.getUint16(body + 2, true),
                sampleRate: view.getUint32(body + 4, true),
                bits: view.getUint16(body + 14, true),
            };
        } else if (id === 'data') {
            data = {offset: body, size};
            break;
        }
        offset = body + size + (size % 2);
    }
    if (!format || !data) throw new Error('WAV is missing fmt or data.');
    if (format.bits !== 16) throw new Error('Expected PCM16.');
    const frames = data.size / (format.channels * 2);
    const channels = Array.from({length: format.channels}, () => new Float32Array(frames));
    for (let i = 0; i < frames; i++) {
        for (let c = 0; c < format.channels; c++) {
            channels[c][i] = view.getInt16(data.offset + (i * format.channels + c) * 2, true) / 32768;
        }
    }
    return {channels, frames, sampleRate: format.sampleRate, bits: format.bits};
}
