import {clip} from './clip.js';
import {prepareImpulse} from './prepare.js';
import {pairs} from './routing.js';
import {convolve} from './convolve.js';
import {wetDry} from './wet-dry.js';
import {applyGain} from './gain.js';
import {measure} from './measure.js';
import {resolveWindow, matchLevels, scaleClip, deliverMatch} from './match.js';
import {selectionOf, sameSelection} from './selection.js';

export {selectionOf, sameSelection};

/**
 * Render the whole film.
 *
 * The wet/dry mix is built first and the manual output gain applied, giving
 * `manual`: the mix after manual gain but before level matching. The audition
 * measures and matches against this signal (the "mix RMS is taken after manual
 * gain, before matching" rule) and it is the manual-gain delivery fallback.
 *
 * `settings` holds the edited audition selection. `confirmed` is the selection
 * the user last confirmed. When present, `result` is the matched whole mix,
 * which is what Play mix, the peak/overrange report and the WAV export all use.
 * One scalar applied to the complete mix keeps pre-delay and the full tail, so
 * the frame count never changes and no region is cut out of the film.
 *
 * The audition previews the edited selection: the dry side is the source
 * scaled by its match gain, the wet side is the manual mix scaled by its gain.
 * When the edited selection is the confirmed one, the wet side reuses the very
 * same buffers as `result`, so switching the loop to the mix inside the
 * confirmed interval reproduces the whole film sample for sample.
 */
export function render(source, impulse, settings, confirmed) {
    if (source.sampleRate !== impulse.sampleRate) throw new Error('Sample rates must match.');
    const kernel = prepareImpulse(impulse, settings);
    const delay = Math.round(settings.delay * source.sampleRate / 1000);
    const mixed = clip(pairs(source, kernel).map(([dry, ir]) => wetDry(dry, convolve(dry, ir), settings.blend / 100, delay)), source.sampleRate);
    const manual = applyGain(mixed, settings.gain);

    const live = selectionOf(settings);
    const liveWindows = {
        dry: resolveWindow(source, live.sourceStart, live.sourceEnd),
        wet: resolveWindow(manual, live.mixStart, live.mixEnd),
    };
    const liveLevel = matchLevels(source, liveWindows.dry, manual, liveWindows.wet);

    const result = confirmed ? deliverMatch(source, manual, confirmed).result : manual;
    const auditionWet = confirmed && sameSelection(live, confirmed)
        ? result
        : scaleClip(manual, liveLevel.wetGain);

    return {
        result,
        manual,
        kernel,
        metrics: measure(result),
        level: liveLevel,
        audition: {
            dry: scaleClip(source, liveLevel.dryGain),
            wet: auditionWet,
            windows: liveWindows,
            level: liveLevel,
        },
        confirmed: !!confirmed,
        selection: live,
    };
}
