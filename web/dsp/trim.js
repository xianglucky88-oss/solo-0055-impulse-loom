import {clip} from './clip.js';

export function trimImpulse(impulse, startMs, endMs) {
    const start = Math.round(startMs * impulse.sampleRate / 1000);
    const end = endMs === 0 ? impulse.frames : Math.min(impulse.frames, Math.round(endMs * impulse.sampleRate / 1000));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw new Error('Impulse trim needs a non-empty interval.');
    return clip(impulse.channels.map(c => c.slice(start, end)), impulse.sampleRate, (impulse.zero ?? 0) - start);
}
