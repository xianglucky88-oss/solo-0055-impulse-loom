import {MAX_MONITOR_DELAY} from './recorder.js';
import {codeToFloat} from './codes.js';

// Calibrate the fixed monitoring latency once per take from one distinct dry
// onset. The same onset is located in the captured dry stream and in the
// pre-rate-conversion 24 kHz monitor stream; the frame difference is the
// monitor delay, which must not exceed 2400 frames.
export function firstOnset(samples, {threshold = 0.05, minGap = 48} = {}) {
    let lastAbove = -Infinity;
    for (let i = 1; i < samples.length; i++) {
        const magnitude = Math.abs(samples[i]);
        const rising = Math.abs(samples[i]) - Math.abs(samples[i - 1]);
        if (magnitude >= threshold && rising > 0 && i - lastAbove >= minGap) {
            return i;
        }
        if (magnitude >= threshold) lastAbove = i;
    }
    return -1;
}

export function codesToFloats(codes) {
    return Float64Array.from(codes, codeToFloat);
}

// dryFrames / monitorFrames are aligned on the common 24k axis starting at
// the take's first capture frame (program frame 0).
export function calibrateMonitorDelay(dryFrames, monitorFrames, options = {}) {
    const dryOnset = firstOnset(dryFrames, options);
    if (dryOnset < 0) throw new Error('No distinct dry onset found for calibration.');
    const mono = Float64Array.from(monitorFrames[0] ?? monitorFrames,
        value => Math.abs(value));
    const monitorOnset = firstOnset(mono, options);
    if (monitorOnset < 0) throw new Error('No monitor onset found for calibration.');
    const delay = monitorOnset - dryOnset;
    if (delay < 0 || delay > MAX_MONITOR_DELAY) {
        throw new Error(`Monitor delay ${delay} outside 0..${MAX_MONITOR_DELAY} frames.`);
    }
    return {delay, dryOnset, monitorOnset};
}

// Find an isolated reflection that arrives after the dry onset and is still
// measurable in the monitor before recording stops. Returns the strongest
// discrete peak separated from neighboring onsets, with its absolute code.
export function findIsolatedReflection(monitorFrames, {
    afterFrame = 0,
    minCode = 256,
    separation = 240,
    beforeFrame = Infinity,
} = {}) {
    const mono = monitorFrames[0] ?? monitorFrames;
    let best = -1;
    let bestMagnitude = 0;
    for (let i = Math.max(1, afterFrame); i < Math.min(mono.length, beforeFrame); i++) {
        const magnitude = Math.abs(mono[i]);
        if (magnitude < minCode) continue;
        if (magnitude <= Math.abs(mono[i - 1])) continue;
        if (magnitude < (Math.abs(mono[i + 1] ?? 0))) continue;
        if (magnitude > bestMagnitude) {
            best = i;
            bestMagnitude = magnitude;
        }
    }
    if (best < 0) return null;
    // Require separation from any larger surrounding peak (isolation check).
    for (let j = Math.max(0, best - separation); j < best + separation; j++) {
        if (j === best) continue;
        if (Math.abs(mono[j] ?? 0) > bestMagnitude * 1.05) return null;
    }
    return {frame: best, code: bestMagnitude};
}
