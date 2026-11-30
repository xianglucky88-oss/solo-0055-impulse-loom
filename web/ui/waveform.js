import {envelope, sparseEnvelope} from './peaks.js';

function laneValues(channel, frames, width) {
    if (channel?.indices) return {pairs: sparseEnvelope(channel, frames, width)};
    return {pairs: envelope(channel, width)};
}

export function waveform(canvas, clip) {
    const context = canvas.getContext('2d');
    const {width, height} = canvas;
    context.clearRect(0, 0, width, height);
    if (!clip?.channels?.length) return;
    const lane = height / clip.channels.length;
    clip.channels.forEach((channel, index) => {
        const axis = lane * (index + .5);
        context.fillStyle = '#49515c';
        context.fillRect(0, Math.round(axis), width, 1);
        const {pairs} = laneValues(channel, clip.frames, width);
        pairs.forEach(([low, high], x) => {
            const start = Math.min(1, high), end = Math.max(-1, low);
            context.fillStyle = high > 1 || low < -1 ? '#f4a681' : '#bfedf0';
            context.fillRect(x, axis - start * lane * .46, 1, Math.max(1, (start - end) * lane * .46));
        });
    });
}
