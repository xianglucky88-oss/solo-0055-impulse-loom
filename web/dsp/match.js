import {clip} from './clip.js';

/**
 * Resolve a half-open interval ([start,end)) given in milliseconds against an
 * audio clip. An end of 0 means "to the end of the clip". A start or end
 * beyond the clip is deliberately allowed: those frames are treated as zeros
 * by `windowStats` and by the loop sampler (the "out-of-bounds frames are
 * padded with zeros" rule).
 */
export function resolveWindow(audio, startMs, endMs) {
    const start = Math.round(Number(startMs) * audio.sampleRate / 1000);
    const rawEnd = Number(endMs) === 0 ? audio.frames : Math.round(Number(endMs) * audio.sampleRate / 1000);
    // "end 0" means full length. If a re-render shortened the film below the
    // interval start, keep a one-frame all-zero window so out-of-bounds frames
    // are padded rather than crashing; such a window has RMS 0 (no match).
    const end = Math.max(rawEnd, start + 1);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0) throw new Error('Loop interval needs a non-negative start.');
    if (Number(endMs) !== 0 && rawEnd <= start) throw new Error('Loop interval must contain at least one frame.');
    return {start, end, frames: end - start};
}

/**
 * RMS and peak of a half-open interval.
 *
 * Squares are accumulated over every frame and every channel of the interval;
 * frames outside the clip contribute zeros. `frames` is the equalized length
 * the interval is measured against: when two sides have different lengths the
 * shorter side is zero-padded to the longer one's length ("短侧补零至等长"),
 * so both RMS values share one denominator. The peak only considers frames
 * actually inside the interval (padding only lowers the RMS).
 */
export function windowStats(audio, window, frames = window.end - window.start) {
    const span = window.end - window.start;
    const channels = audio.channels.length;
    let squares = 0;
    let peak = 0;
    for (const channel of audio.channels) {
        for (let i = 0; i < span; i++) {
            const index = window.start + i;
            const value = index >= 0 && index < channel.length ? channel[index] : 0;
            squares += value * value;
            const magnitude = Math.abs(value);
            if (magnitude > peak) peak = magnitude;
        }
    }
    const rms = frames > 0 && channels > 0 ? Math.sqrt(squares / (frames * channels)) : 0;
    return {frames, rms, peak};
}

/** Multiply an entire clip by one scalar, preserving frames and channels. */
export function scaleClip(audio, gain) {
    return clip(audio.channels.map(channel => {
        const output = new Float32Array(channel.length);
        for (let i = 0; i < channel.length; i++) output[i] = channel[i] * gain;
        return output;
    }), audio.sampleRate);
}

/**
 * Equal-RMS audition levels.
 *
 * Each side's RMS is measured over its own half-open interval, across every
 * frame and every channel, with the shorter side padded with zeros to the
 * longer side's length so both share a denominator. The side with the larger
 * RMS ("the louder side") is attenuated by a single scalar so both sides share
 * the quieter RMS; the quieter side keeps its manual level. When either side
 * is entirely silent no match is possible and both sides stay at their
 * original level.
 *
 * `dry` is the source at its manual level. `wet` is the rendered mix after the
 * manual output gain and before any matching, as floating-point samples.
 * `P` is the larger of the two sides' interval peaks after matching; the
 * crossfade between them never exceeds it.
 */
export function matchLevels(dry, dryWindow, wet, wetWindow) {
    const frames = Math.max(dryWindow.end - dryWindow.start, wetWindow.end - wetWindow.start);
    const dryStats = windowStats(dry, dryWindow, frames);
    const wetStats = windowStats(wet, wetWindow, frames);
    let dryGain = 1;
    let wetGain = 1;
    let matchable = false;
    let ratio = 1;
    if (dryStats.rms > 0 && wetStats.rms > 0) {
        matchable = true;
        if (dryStats.rms > wetStats.rms) {
            dryGain = wetStats.rms / dryStats.rms;
            ratio = dryGain;
        } else if (wetStats.rms > dryStats.rms) {
            wetGain = dryStats.rms / wetStats.rms;
            ratio = wetGain;
        }
    }
    const dryPeak = dryStats.peak * dryGain;
    const wetPeak = wetStats.peak * wetGain;
    return {
        windows: {dry: {...dryWindow}, wet: {...wetWindow}},
        frames,
        dryStats, wetStats,
        dryRms: dryStats.rms,
        wetRms: wetStats.rms,
        dryGain,
        wetGain,
        matchable,
        ratio,
        P: Math.max(dryPeak, wetPeak),
        louder: dryStats.rms > wetStats.rms ? 'source' : wetStats.rms > dryStats.rms ? 'mix' : 'none',
        silent: dryStats.rms === 0 ? 'source' : wetStats.rms === 0 ? 'mix' : undefined,
    };
}

/**
 * The whole-film mix for a confirmed selection.
 *
 * The source is only a reference here, so it keeps its manual level; the mix
 * is attenuated by its match gain. That gain is 1 when the mix is already the
 * quieter side, when the source is louder, or when one side is silent, which
 * is exactly the "deliver at manual gain" fallback. One scalar applied to the
 * complete mix preserves pre-delay, the full tail and the frame count.
 */
export function deliverMatch(source, manual, selection) {
    const dryWindow = resolveWindow(source, selection.sourceStart ?? 0, selection.sourceEnd ?? 0);
    const wetWindow = resolveWindow(manual, selection.mixStart ?? 0, selection.mixEnd ?? 0);
    const level = matchLevels(source, dryWindow, manual, wetWindow);
    return {result: scaleClip(manual, level.wetGain), level};
}
