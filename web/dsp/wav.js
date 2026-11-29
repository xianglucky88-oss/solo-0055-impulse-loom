import {pcm16} from './pcm16.js';

const ascii = (view, offset, value) => Array.from(value)
    .forEach((letter, i) => view.setUint8(offset + i, letter.charCodeAt(0)));

// Chunk id "ilrm" carries the production record as UTF-8 JSON. It is a normal
// RIFF chunk after the data chunk, so editors that only understand fmt/data
// still open the PCM16 audio unchanged.
export function recordChunk(record) {
    if (!record) return new Uint8Array(0);
    const json = new TextEncoder().encode(JSON.stringify(record));
    const padding = json.length % 2;
    const chunk = new Uint8Array(8 + json.length + padding);
    const view = new DataView(chunk.buffer);
    ascii(view, 0, 'ilrm');
    view.setUint32(4, json.length, true);
    chunk.set(json, 8);
    return chunk;
}

export function encodeWav(clip, record) {
    const channels = clip.channels.length;
    const bytes = clip.frames*channels*2;
    const extra = recordChunk(record);
    const buffer = new ArrayBuffer(44+bytes+extra.length);
    const view = new DataView(buffer);
    ascii(view,0,'RIFF'); view.setUint32(4,36+bytes+extra.length,true); ascii(view,8,'WAVE');
    ascii(view,12,'fmt '); view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,channels,true);
    view.setUint32(24,clip.sampleRate,true); view.setUint32(28,clip.sampleRate*channels*2,true);
    view.setUint16(32,channels*2,true); view.setUint16(34,16,true);
    ascii(view,36,'data'); view.setUint32(40,bytes,true);
    let offset=44;
    for(let i=0;i<clip.frames;i++) for(const channel of clip.channels) { view.setInt16(offset,pcm16(channel[i]),true); offset+=2; }
    new Uint8Array(buffer).set(extra, offset);
    return buffer;
}
