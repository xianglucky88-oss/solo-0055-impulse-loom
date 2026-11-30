import {pcm16} from './pcm16.js';

// 标准前向循环标记写在 smpl 块中，循环含末帧、恰好一圈；无标记时与原导出完全一致。
function smplChunk(loops) {
    const dataBytes = 36 + 24 * loops.length;
    const buffer = new ArrayBuffer(8 + dataBytes);
    const view = new DataView(buffer);
    const ascii = (offset, value) => Array.from(value).forEach((letter, i) => view.setUint8(offset + i, letter.charCodeAt(0)));
    ascii(0, 'smpl');
    view.setUint32(4, dataBytes, true);
    view.setUint32(8, 0, true);            // dwManufacturer
    view.setUint32(12, 0, true);           // dwProduct
    view.setUint32(16, 0, true);           // dwSamplePeriod
    view.setUint32(20, 60, true);          // dwMIDIUnityNote
    view.setUint32(24, 0, true);           // dwMIDIPitchFraction
    view.setUint32(28, 0, true);           // dwSMPTEFormat
    view.setUint32(32, 0, true);           // dwSMPTEOffset
    view.setUint32(36, loops.length, true); // dwNumSampleLoops
    view.setUint32(40, 0, true);           // dwSamplerData
    loops.forEach((loop, index) => {
        const base = 44 + index * 24;
        view.setUint32(base, index, true);                 // dwIdentifier
        view.setUint32(base + 4, 0, true);                 // dwType: 0 = 前向循环
        view.setUint32(base + 8, loop.start, true);        // dwStart
        view.setUint32(base + 12, loop.end, true);         // dwEnd（含末帧）
        view.setUint32(base + 16, 0, true);                // dwFraction
        view.setUint32(base + 20, 0, true);                // dwPlayCount（0 = 无限）
    });
    return new Uint8Array(buffer);
}

export function encodeWav(clip, options = {}) {
    const loops = options.loops ?? [];
    const channels = clip.channels.length;
    const bytes = clip.frames * channels * 2;
    const smpl = loops.length ? smplChunk(loops) : new Uint8Array(0);
    const buffer = new ArrayBuffer(44 + smpl.byteLength + bytes);
    const view = new DataView(buffer);
    const ascii = (offset,value) => Array.from(value).forEach((letter,i) => view.setUint8(offset+i,letter.charCodeAt(0)));
    ascii(0,'RIFF'); view.setUint32(4,36+smpl.byteLength+bytes,true); ascii(8,'WAVE');
    ascii(12,'fmt '); view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,channels,true);
    view.setUint32(24,clip.sampleRate,true); view.setUint32(28,clip.sampleRate*channels*2,true);
    view.setUint16(32,channels*2,true); view.setUint16(34,16,true);
    let cursor = 36;
    if (smpl.byteLength) {
        new Uint8Array(buffer, cursor, smpl.byteLength).set(smpl);
        cursor += smpl.byteLength;
    }
    ascii(cursor,'data'); view.setUint32(cursor+4,bytes,true);
    let offset = cursor + 8;
    for(let i=0;i<clip.frames;i++) for(const channel of clip.channels) { view.setInt16(offset,pcm16(channel[i]),true); offset+=2; }
    return buffer;
}
