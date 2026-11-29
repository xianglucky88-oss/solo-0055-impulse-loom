import {readWav, decodeWav} from '../dsp/wav-decode.js';
import {validateSource, validateRoom, maxBytes} from '../dsp/source.js';

export async function readSource(file) {
    if (file.size > maxBytes) throw new Error('Choose a source under 16 MiB.');
    const decoded = decodeWav(await file.arrayBuffer());
    return validateSource(decoded, file.size);
}

export async function readRoom(file) {
    if (file.size > maxBytes) throw new Error('Choose a room response under 16 MiB.');
    const decoded = decodeWav(await file.arrayBuffer());
    return validateRoom(decoded, file.size);
}
