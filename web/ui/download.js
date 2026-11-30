import {encodeWav} from '../dsp/wav.js';

function save(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function download(clip) {
    save(new Blob([encodeWav(clip)], {type: 'audio/wav'}), 'impulse-loom.wav');
}

export function downloadPack(bytes, name = 'room.rspk') {
    save(new Blob([bytes], {type: 'application/octet-stream'}), name);
}
