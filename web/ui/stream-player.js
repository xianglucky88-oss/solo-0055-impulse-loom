// Pull-based streaming playback core. The host (Web Audio adapter or test
// harness) pulls frames through read(); finalized mix segments arrive through
// push(). While frames are available they are produced in order at the
// caller's cadence; when the next frame is missing the cursor freezes and a
// single waiting notification fires per stall, then playback resumes from
// exactly that frame once data arrives. No browser dependencies.
export function createStreamPlayer({channels, sampleRate, onWait, onResume, onEnd}) {
    const segments = [];         // {channels, start, frames}, contiguous from 0
    let available = 0;           // frames appended so far
    let cursor = 0;              // next frame to play
    let total = undefined;       // program + tail length, set by finish()
    let waiting = false;
    let ended = false;           // end notification already fired
    let stopped = false;
    let head = 0;                // first not-fully-consumed segment

    function push(segChannels) {
        if (stopped) return;
        const frames = segChannels[0]?.length ?? 0;
        if (!frames) return;
        if (segChannels.length !== channels) throw new Error('Segment channel count mismatch.');
        segments.push({channels: segChannels, start: available, frames});
        available += frames;
        if (waiting && cursor < available) {
            waiting = false;
            onResume?.(cursor);
        }
    }
    function finish(totalFrames) {
        if (stopped) return;
        total = totalFrames;
    }
    function read(dest, count) {
        if (stopped) return 0;
        let produced = 0;
        while (produced < count) {
            if (cursor < available) {
                let take = Math.min(count - produced, available - cursor);
                while (take > 0) {
                    const seg = segments[head];
                    const offset = cursor - seg.start;
                    const part = Math.min(take, seg.frames - offset);
                    for (let c = 0; c < channels; c++) {
                        dest[c].set(seg.channels[c].subarray(offset, offset + part), produced);
                    }
                    cursor += part;
                    produced += part;
                    take -= part;
                    if (cursor >= seg.start + seg.frames) head++;
                }
            } else if (total !== undefined && cursor >= total) {
                if (!ended) { ended = true; onEnd?.(); }
                break;
            } else {
                if (!waiting) { waiting = true; onWait?.(cursor); }
                break;
            }
        }
        return produced;
    }
    function stop() { stopped = true; }

    return {
        channels, sampleRate, push, finish, read, stop,
        get cursor() { return cursor; },
        get available() { return available; },
        get totalFrames() { return total; },
        get waiting() { return waiting; },
        get ended() { return ended; },
        get stopped() { return stopped; },
    };
}
