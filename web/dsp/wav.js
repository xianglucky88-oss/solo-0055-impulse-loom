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
