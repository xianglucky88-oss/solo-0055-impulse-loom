import {validateRecord} from './record.js';

const fourCC = (bytes, offset) => String.fromCharCode(bytes[offset], bytes[offset+1], bytes[offset+2], bytes[offset+3]);

// Parse a RIFF/WAVE container. Audio decoding is left to the browser; here we
// only describe the container and try to recover the production record.
// A missing, truncated or corrupted record never throws: it comes back as
// recordAvailable === false and the audio can still be opened.
export function inspectWav(bytes) {
    const result = {
        wav: false,
        formatTag: 0,
        channels: 0,
        sampleRate: 0,
        dataBytes: 0,
        dataOffset: 0,
        recordAvailable: false,
        record: null,
        recordError: 'record-unavailable'
    };
    try {
        if (!(bytes instanceof Uint8Array) || bytes.byteLength < 44) return result;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (fourCC(bytes, 0) !== 'RIFF' || fourCC(bytes, 8) !== 'WAVE') return result;
        const riffSize = view.getUint32(4, true);
        const fileEnd = Math.min(bytes.byteLength, 8 + riffSize);        let offset = 12;
        let recordPayload = null;
        while (offset + 8 <= fileEnd) {
            const id = fourCC(bytes, offset);
            const size = view.getUint32(offset + 4, true);
            const body = offset + 8;
            if (body + size > fileEnd) break; // truncated chunk: stop cleanly
            if (id === 'fmt ' && size >= 16) {
                result.formatTag = view.getUint16(body, true);
                result.channels = view.getUint16(body + 2, true);
                result.sampleRate = view.getUint32(body + 4, true);
            } else if (id === 'data') {
                result.dataBytes = size;
                result.dataOffset = body;
            } else if (id === 'ilrm') {
                recordPayload = bytes.subarray(body, body + size);
            }
            offset = body + size + (size % 2);
        }
        result.wav = result.channels > 0 && result.dataBytes > 0 && result.sampleRate > 0;
        if (recordPayload) decodeRecord(recordPayload, result);
        return result;
    } catch {
        result.recordAvailable = false;
        result.record = null;
        result.recordError = 'record-corrupt';
        return result;
    }
}

function decodeRecord(payload, result) {
    try {
        const text = new TextDecoder('utf-8', {fatal: true}).decode(payload);
        const parsed = JSON.parse(text);
        if (!validateRecord(parsed)) {
            result.recordError = 'record-corrupt';
            return;
        }
        result.record = parsed;
        result.recordAvailable = true;
        result.recordError = null;
    } catch {
        result.recordError = 'record-corrupt';
    }
}
