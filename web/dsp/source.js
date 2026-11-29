import {rate, maxSeconds} from './clip.js';
import {layoutFor, labelFor} from './layout.js';
import {EXTENSIBLE, PCM, FLOAT} from './wav-decode.js';

export const maxBytes = 16 * 1024 * 1024;

function checkLimits(decoded, byteLength, what) {
    if (byteLength > maxBytes) throw new Error(`Choose a ${what} under 16 MiB.`);
    if (decoded.frames > maxSeconds * rate) throw new Error(`The ${what} must be ${maxSeconds} seconds or shorter.`);
}

export function validateSource(decoded, byteLength) {
    checkLimits(decoded, byteLength, 'source');
    if (decoded.format !== EXTENSIBLE) throw new Error('Cannot render: the source must be a WAVE_FORMAT_EXTENSIBLE file.');
    if (decoded.subFormat !== PCM || decoded.bits !== 16 || decoded.validBits !== 16) throw new Error('Cannot render: the source must be 16-bit integer PCM.');
    if (decoded.sampleRate !== rate) throw new Error(`Cannot render: the source must be 24 kHz (got ${decoded.sampleRate} Hz).`);
    if (decoded.channels.length !== 6) throw new Error(`Cannot render: the source must have six channels (got ${decoded.channels.length}).`);
    const layout = layoutFor(decoded.channelMask, 6);
    return {...decoded, layout, mask: decoded.channelMask, layoutLabel: labelFor(decoded.channelMask)};
}

export function validateRoom(decoded, byteLength) {
    checkLimits(decoded, byteLength, 'room response');
    if (decoded.subFormat !== PCM && decoded.subFormat !== FLOAT) throw new Error('Cannot render: the room response must be integer or float PCM.');
    if (decoded.channels.length !== 1) throw new Error(`Cannot render: the room response must be mono (got ${decoded.channels.length} channels).`);
    if (decoded.sampleRate !== rate) throw new Error(`Cannot render: the room response must be 24 kHz (got ${decoded.sampleRate} Hz).`);
    return {channels: decoded.channels, sampleRate: decoded.sampleRate, frames: decoded.frames, name: 'room'};
}
