import {trimRange} from './trim.js';
import {fadeFrames} from './taper.js';

export const RECORD_VERSION = 1;

// Build the production record that travels inside the exported WAV.
// Trim interval and fade length are expressed in frames on the resampled
// room response: zero-based, start included, end excluded.
export function buildRecord({source, impulse, settings, kernel}) {
    const range = trimRange(impulse, settings.start, settings.end);
    const coveredFade = fadeFrames(kernel, settings.fade);
    return {
        format: 'impulse-loom-record',
        version: RECORD_VERSION,
        sampleRate: kernel.sampleRate,
        source: {name: source.identity.name, id: source.identity.id},
        room: {name: impulse.identity.name, id: impulse.identity.id},
        trim: {startFrame: range.start, endFrame: range.end},
        fadeFrames: coveredFade,
        removeDC: settings.dc === true,
        preDelayMs: settings.delay,
        wetPercent: settings.blend,
        outputGainDb: settings.gain
    };
}

const isInteger = value => Number.isInteger(value);

// Validate a parsed record. Anything failing validation is treated by the
// workbench as an unavailable (corrupted) record rather than trusted blindly.
export function validateRecord(value) {
    if (!value || typeof value !== 'object') return false;
    if (value.format !== 'impulse-loom-record' || !isInteger(value.version) || value.version < 1) return false;
    if (!isInteger(value.sampleRate) || value.sampleRate <= 0) return false;
    const material = material => Boolean(material)
        && typeof material === 'object'
        && typeof material.name === 'string' && material.name.length > 0
        && typeof material.id === 'string' && material.id.length > 0;
    if (!material(value.source) || !material(value.room)) return false;
    if (!value.trim || !isInteger(value.trim.startFrame) || !isInteger(value.trim.endFrame)) return false;
    if (value.trim.startFrame < 0 || value.trim.endFrame <= value.trim.startFrame) return false;
    if (!isInteger(value.fadeFrames) || value.fadeFrames < 0) return false;
    if (typeof value.removeDC !== 'boolean') return false;
    for (const key of ['preDelayMs', 'wetPercent', 'outputGainDb']) {
        if (typeof value[key] !== 'number' || !Number.isFinite(value[key])) return false;
    }
    if (value.wetPercent < 0 || value.wetPercent > 100) return false;
    return true;
}
