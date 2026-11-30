/**
 * Continuous looping A/B audition shared by the source and the mix.
 *
 * Both sides play from one common time origin: audition frame 0 is each side's
 * selected interval head, so the two zero points stay aligned and every frame
 * has a same-frame pair to compare. The loop period `L` is the longer of the
 * two intervals; the shorter side is zero-padded to `L` and both sides restart
 * at their own heads every `L` frames, at the original 24 kHz rate.
 *
 * Frame `n` of the output is a blend of the two sides' same-phase frame `n`:
 *
 *     out(n) = w(n) * dry(n) + (1 - w(n)) * wet(n)
 *
 * `w` is 1 while the source side is selected and 0 while the mix side is
 * selected. Selecting a side begins a 480-frame ramp at the next frame to
 * deliver (`sent`), starting from the weight that produced the last delivered
 * frame, and reaches the target weight at the 480th delivered frame, which is
 * therefore exactly the target side's same-phase sample. `sent` counts frames
 * already handed to the player; every switch starts at `sent`, so frames are
 * never repeated or skipped. Re-switching before the ramp settles continues
 * from the weight currently being heard.
 */

export const fadeFrames = 480;
export const sampleRate = 24000;

/**
 * Weight of the source (dry) side for absolute frame `n`. `fade.start` is the
 * first frame delivered after the switch and `fade.from` is the weight of the
 * frame delivered just before it. The ramp spans `fadeFrames - 1` intervals so
 * frame `start + fadeFrames - 1` (the 480th delivered frame) is exactly
 * `fade.to`.
 */
export function weightAt(state, n) {
    const fade = state.fade;
    if (!fade) return state.weight;
    if (n < fade.start) return fade.from;
    const offset = n - fade.start;
    if (offset >= fadeFrames - 1) return fade.to;
    return fade.from + (fade.to - fade.from) * offset / (fadeFrames - 1);
}

function wrap(value, period) {
    return ((value % period) + period) % period;
}

/**
 * One side's samples for loop position `unit` (0 <= unit < its period). Padded
 * frames and frames outside the clip read as zero. Channels pair by original
 * channel; a mono side feeds every output channel, matching the renderer's
 * routing.
 */
export function sideSamples(side, window, period, unit, channels) {
    const values = new Array(channels);
    for (let c = 0; c < channels; c++) {
        if (unit >= period) { values[c] = 0; continue; }
        const channel = side.channels[Math.min(c, side.channels.length - 1)];
        const index = window.start + unit;
        values[c] = index >= 0 && index < channel.length ? channel[index] : 0;
    }
    return values;
}

/** The same-phase pair of both sides at absolute frame `n`. */
export function pairAt(state, n) {
    const unit = wrap(n, state.period);
    return {
        dry: sideSamples(state.dry, state.dryWindow, state.dryPeriod, unit, state.channels),
        wet: sideSamples(state.wet, state.wetWindow, state.wetPeriod, unit, state.channels),
    };
}

/** Create audition state for two already level-matched sides. */
export function createAudition({dry, dryWindow, wet, wetWindow, target = 'dry'}) {
    const dryPeriod = dryWindow.end - dryWindow.start;
    const wetPeriod = wetWindow.end - wetWindow.start;
    if (!(dryPeriod > 0) || !(wetPeriod > 0)) throw new Error('Loop intervals must contain at least one frame.');
    return {
        dry, wet, dryWindow, wetWindow,
        dryPeriod, wetPeriod,
        period: Math.max(dryPeriod, wetPeriod),
        channels: Math.max(dry.channels.length, wet.channels.length),
        sampleRate: dry.sampleRate,
        sent: 0,
        target,
        weight: target === 'dry' ? 1 : 0,
        fade: undefined,
    };
}

/** Samples that leave the audition for absolute frame `n`. */
export function auditionFrame(state, n) {
    const unit = wrap(n, state.period);
    const w = weightAt(state, n);
    const dry = sideSamples(state.dry, state.dryWindow, state.dryPeriod, unit, state.channels);
    if (w === 1) return dry;
    const wet = sideSamples(state.wet, state.wetWindow, state.wetPeriod, unit, state.channels);
    if (w === 0) return wet;
    return dry.map((value, c) => value * w + wet[c] * (1 - w));
}

/**
 * Switch toward `target` ('dry' or 'wet'). The crossfade begins at the next
 * frame to deliver and starts from the weight that produced the last delivered
 * frame, so re-switching before settling continues from the sound currently
 * heard rather than jumping.
 */
export function selectSide(state, target) {
    const to = target === 'dry' ? 1 : 0;
    if (state.fade ? state.fade.to === to : state.weight === to) { state.target = target; return state; }
    const from = weightAt(state, state.sent - 1);
    state.fade = {start: state.sent, from, to};
    state.weight = to;
    state.target = target;
    return state;
}

/**
 * Generate (and consume) the next `count` frames starting at the next frame to
 * deliver, then advance the counter. This is exactly the stream the player
 * schedules.
 */
export function renderBlock(state, count = fadeFrames) {
    const start = state.sent;
    const channels = Array.from({length: state.channels}, () => new Float32Array(count));
    for (let offset = 0; offset < count; offset++) {
        const values = auditionFrame(state, start + offset);
        for (let c = 0; c < state.channels; c++) channels[c][offset] = values[c];
    }
    state.sent += count;
    if (state.fade && state.sent - state.fade.start >= fadeFrames) state.fade = undefined;
    return {channels, sampleRate: state.sampleRate, frames: count, start};
}
