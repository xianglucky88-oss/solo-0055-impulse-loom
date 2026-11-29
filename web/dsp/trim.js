import {clip} from './clip.js';

// Frames are counted from zero on the resampled material. The interval is
// half-open: start is included, end is excluded. An end of zero means "to the
// full length"; an end past the material collapses to the real last frame + 1.
export function trimRange(impulse, startMs, endMs) {
    const start = Math.round(startMs * impulse.sampleRate / 1000);
    const end = endMs === 0
        ? impulse.frames
        : Math.min(impulse.frames, Math.round(endMs * impulse.sampleRate / 1000));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
        throw new Error('Impulse trim needs a non-empty interval.');
    }
    return {start, end};
}

export function trimImpulse(impulse, startMs, endMs) {
    const {start, end} = trimRange(impulse, startMs, endMs);
    return clip(impulse.channels.map(c => c.slice(start, end)), impulse.sampleRate);
}
