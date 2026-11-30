// Snap a program window to the original strike positions.
//
// A rendered program may start before the original source's frame 0 because of
// reverse pre-echo.  Two frame axes are in play:
//   * source frames  — the original performance; 0 is the program zero mark and
//                      frames can be negative where pre-echo leads in;
//   * file frames    — the exported WAV, starting at 0 = plan.startFrame.
// The file carries a standard cue point at `plan.cueFrame` (the file frame of
// source frame 0).  Snapping a cut to that cue must leave every strike on its
// original source frame and must not clip the complete pre-echo.

export function sourceToFile(plan, sourceFrame) {
    return sourceFrame - plan.startFrame;
}

export function fileToSource(plan, fileFrame) {
    return fileFrame + plan.startFrame;
}

// Snap a cut made at a file frame to the cue; the result is a source frame.
export function snapToProgram(cueFrame, cutFrame) {
    return cutFrame - cueFrame;
}

// The cue frame as a fraction of the file, useful for waveform overlays.
export function cueFraction(plan) {
    if (!plan || plan.frames <= 0) return 0;
    return plan.cueFrame / plan.frames;
}

// After snapping a cut to the cue, every strike must land on its original
// source frame.
export function strikePositionsMatch(plan) {
    return plan.segments.every(segment =>
        snapToProgram(plan.cueFrame, sourceToFile(plan, segment.start)) === segment.start);
}

// A cut at source frame `cutSourceFrame` keeps the complete pre-echo only when it
// does not fall after the earliest pre-echo start.
export function keepsCompletePreEcho(plan, cutSourceFrame) {
    return cutSourceFrame <= plan.startFrame;
}
