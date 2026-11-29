import {inbound, maxBytes} from '../dsp/inbound.js';

export async function readSound(file) {
    if (file.size > maxBytes) throw new Error('Choose an audio file under 16 MiB.');
    return inbound(await file.arrayBuffer(), file.size);
}
