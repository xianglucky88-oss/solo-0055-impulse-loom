/**
 * Audition selection (the intervals being compared) and its confirmation.
 *
 * A selection is the half-open interval chosen on each side:
 *   {sourceStart, sourceEnd, mixStart, mixEnd}  (milliseconds; end 0 = full)
 *
 * Confirmation rules:
 *   - "Use this match" stores the current selection. Matched delivery then
 *     applies to Play mix, the peak/overrange report and the WAV export.
 *   - Changing either interval (a new selection) drops the confirmation; the
 *     user must confirm again before matched delivery resumes.
 *   - Clearing the reference, or successfully replacing the source, drops the
 *     confirmation and restores manual levels.
 *   - Replacing the room/impulse or changing other render settings with the
 *     same source keeps the confirmation, so the whole film is recomputed
 *     against the original selection (out-of-bounds frames padded with zeros).
 */

export const selectionOf = settings => ({
    sourceStart: Number(settings.sourceStart ?? 0),
    sourceEnd: Number(settings.sourceEnd ?? 0),
    mixStart: Number(settings.mixStart ?? 0),
    mixEnd: Number(settings.mixEnd ?? 0),
});

export const sameSelection = (a, b) =>
    !!a && !!b &&
    a.sourceStart === b.sourceStart && a.sourceEnd === b.sourceEnd &&
    a.mixStart === b.mixStart && a.mixEnd === b.mixEnd;

/**
 * Apply an event to the confirmed selection and return the new one (or
 * undefined). Events:
 *   'confirm'  {selection} — store the selection.
 *   'clear'                — reference cleared; forget it.
 *   'source'               — source replaced; forget it.
 *   'interval'             — intervals edited; forget it (confirm again).
 *   'impulse' | 'settings'  — same comparison; keep it.
 */
export function nextConfirmed(confirmed, event) {
    switch (event?.type) {
        case 'confirm': return {...event.selection};
        case 'clear': return undefined;
        case 'source': return undefined;
        case 'interval': return undefined;
        case 'impulse':
        case 'settings': return confirmed;
        default: return confirmed;
    }
}
