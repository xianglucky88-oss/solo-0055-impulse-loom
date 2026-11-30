import {pcm16} from './pcm16.js';

// Standard RIFF/WAVE PCM16 writer.  A single standard `cue ` point is emitted
// when `cueFrame` is supplied, carrying the program-zero position in file
// frames.  The data chunk starts at frame 0 of the file, so the cue's sample
// offset (specified relative to the data chunk) equals the file frame.
export function encodeWav(clip, {cueFrame} = {}) {
    const channels = clip.channels.length;
    const bytes = clip.frames*channels*2;
    const hasCue = Number.isInteger(cueFrame) && cueFrame >= 0 && cueFrame <= clip.frames;
    const cueChunkBytes = hasCue ? 8 + 4 + 24 : 0; // header + count + one point
    const headerBytes = 12 + 24 + 8;                // RIFF/WAVE + fmt + data header
    const total = headerBytes + cueChunkBytes + bytes;

    const buffer = new ArrayBuffer(total);
    const view = new DataView(buffer);
    const ascii = (offset,value) => Array.from(value).forEach((letter,i) => view.setUint8(offset+i,letter.charCodeAt(0)));

    ascii(0,'RIFF'); view.setUint32(4, total - 8, true); ascii(8,'WAVE');
    ascii(12,'fmt '); view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,channels,true);
    view.setUint32(24,clip.sampleRate,true); view.setUint32(28,clip.sampleRate*channels*2,true);
    view.setUint16(32,channels*2,true); view.setUint16(34,16,true);

    let offset = 36;
    if (hasCue) {
        ascii(offset,'cue ');
        view.setUint32(offset+4, 4+24, true);      // payload size: count + one point
        view.setUint32(offset+8, 1, true);         // one cue point
        view.setUint32(offset+12, 1, true);        // cue id
        view.setUint32(offset+16, 0, true);        // play-order position
        ascii(offset+20,'data');                   // associated data chunk
        view.setUint32(offset+24, 0, true);        // data chunk start
        view.setUint32(offset+28, 0, true);        // block start
        view.setUint32(offset+32, cueFrame, true); // sample offset from data start
        offset += cueChunkBytes;
    }

    ascii(offset,'data'); view.setUint32(offset+4, bytes, true);
    offset += 8;
    for(let i=0;i<clip.frames;i++) for(const channel of clip.channels) { view.setInt16(offset,pcm16(channel[i]),true); offset+=2; }
    return buffer;
}
