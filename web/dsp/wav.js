import {pcm16} from './pcm16.js';
import {clip, rate} from './clip.js';

export function decodeWav(buffer) {
    const view = new DataView(buffer);
    const text = (offset, length) => String.fromCharCode(...new Uint8Array(buffer, offset, length));
    if (view.byteLength < 12 || text(0, 4) !== 'RIFF' || text(8, 4) !== 'WAVE') throw new Error('Expected a WAVE file.');
    let format, data = -1;
    for (let offset = 12; offset + 8 <= view.byteLength; offset += 8 + view.getUint32(offset+4, true) + (view.getUint32(offset+4, true) % 2)) {
        const id = text(offset, 4);
        if (id === 'fmt ') format = {audio: view.getUint16(offset+8, true), channels: view.getUint16(offset+10, true), sampleRate: view.getUint32(offset+12, true), bits: view.getUint16(offset+22, true)};
        if (id === 'data') data = offset+8;
    }
    if (!format || data < 0) throw new Error('The WAVE file is missing its fmt or data chunk.');
    if (format.audio !== 1 || format.bits !== 16) throw new Error('Use PCM16 WAVE files.');
    if (format.sampleRate !== rate) throw new Error(`Use ${rate} Hz WAVE files.`);
    if (![1, 2].includes(format.channels)) throw new Error('Use mono or stereo WAVE files.');
    const frames = Math.floor((view.byteLength-data)/(format.channels*2));
    const channels = Array.from({length: format.channels}, () => new Float32Array(frames));
    for (let i = 0; i < frames; i++) for (let c = 0; c < format.channels; c++) channels[c][i] = view.getInt16(data+(i*format.channels+c)*2, true)/32768;
    return clip(channels, format.sampleRate);
}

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
