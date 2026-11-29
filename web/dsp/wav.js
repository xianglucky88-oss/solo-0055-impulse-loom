import {clip} from './clip.js';

const tag = (view, offset) => String.fromCharCode(view.getUint8(offset), view.getUint8(offset+1), view.getUint8(offset+2), view.getUint8(offset+3));

// pcm: {channels: Int16Array[], sampleRate, frames} — the exact samples that ship.
export function encodeWav(pcm) {
    const channels = pcm.channels.length;
    const bytes = pcm.frames*channels*2;
    const buffer = new ArrayBuffer(44+bytes);
    const view = new DataView(buffer);
    const ascii = (offset,value) => Array.from(value).forEach((letter,i) => view.setUint8(offset+i,letter.charCodeAt(0)));
    ascii(0,'RIFF'); view.setUint32(4,36+bytes,true); ascii(8,'WAVE');
    ascii(12,'fmt '); view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,channels,true);
    view.setUint32(24,pcm.sampleRate,true); view.setUint32(28,pcm.sampleRate*channels*2,true);
    view.setUint16(32,channels*2,true); view.setUint16(34,16,true);
    ascii(36,'data'); view.setUint32(40,bytes,true);
    let offset=44;
    for(let i=0;i<pcm.frames;i++) for(const channel of pcm.channels) { view.setInt16(offset,channel[i],true); offset+=2; }
    return buffer;
}

// Decodes mono/stereo PCM16 WAV of any rate; import rate limits live in inbound.js.
export function decodeWav(buffer) {
    const view = new DataView(buffer);
    if (buffer.byteLength < 12 || tag(view,0) !== 'RIFF' || tag(view,8) !== 'WAVE') throw new Error('Choose a PCM16 WAV file.');
    let fmt, data, dataSize = 0;
    for (let offset = 12; offset+8 <= buffer.byteLength;) {
        const id = tag(view,offset), size = view.getUint32(offset+4,true);
        if (id === 'fmt ') fmt = offset+8;
        if (id === 'data') { data = offset+8; dataSize = size; }
        offset += 8+size+(size&1);
    }
    if (fmt === undefined || data === undefined) throw new Error('Choose a PCM16 WAV file.');
    if (view.getUint16(fmt,true) !== 1 || view.getUint16(fmt+14,true) !== 16) throw new Error('Use uncompressed PCM16 WAV audio.');
    const channels = view.getUint16(fmt+2,true);
    if (![1,2].includes(channels)) throw new Error('Use mono or stereo audio.');
    const sampleRate = view.getUint32(fmt+4,true);
    if (view.getUint16(fmt+12,true) !== channels*2) throw new Error('Choose a PCM16 WAV file.');
    const frames = Math.floor(Math.min(dataSize, buffer.byteLength-data)/(channels*2));
    const result = Array.from({length:channels}, () => new Float32Array(frames));
    for (let i=0;i<frames;i++) for (let c=0;c<channels;c++) result[c][i] = view.getInt16(data+(i*channels+c)*2,true)/32768;
    return clip(result, sampleRate);
}
