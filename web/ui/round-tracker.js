import {clip, rate} from '../dsp/clip.js';

// Main-thread state for the current render round. Messages from the worker
// are applied only when their version matches the round in flight, so stale
// segments and stale success/failure notices from a previous round can never
// leak into a new one. Playback unlocks at the accurate first second (or at
// completion for shorter programs); export unlocks only after the whole
// program plus reverb tail arrived successfully.
export function createRoundTracker() {
    let version = -1;
    let segments = [];
    let frames = 0;
    let ready = false;
    let done = false;
    let failed = false;
    let totalFrames = 0;
    let metrics = null;
    let kernel = null;
    let channels = 0;

    function clear(v) {
        version = v;
        segments = [];
        frames = 0;
        ready = done = failed = false;
        totalFrames = 0;
        metrics = null;
        kernel = null;
        channels = 0;
    }
    function assemble(length) {
        const assembled = Array.from({length: channels}, (_, c) => {
            const out = new Float32Array(length);
            let offset = 0;
            for (const seg of segments) {
                out.set(seg.channels[c], offset);
                offset += seg.channels[c].length;
            }
            return out;
        });
        return clip(assembled, rate);
    }

    return {
        begin(v) { clear(v); },
        reset() { clear(-1); },
        accept(message) {
            if (message.version !== version) return false;
            switch (message.type) {
                case 'kernel':
                    kernel = message.kernel;
                    return true;
                case 'segment':
                    segments.push(message);
                    frames += message.channels[0].length;
                    channels = message.channels.length;
                    return true;
                case 'ready':
                    ready = true;
                    return true;
                case 'done':
                    done = true;
                    totalFrames = message.totalFrames;
                    metrics = message.metrics;
                    return true;
                case 'error':
                    failed = true;
                    return true;
                default:
                    return false;
            }
        },
        // Assemble the frames delivered so far, in order. Used for the live
        // waveform while the round is still streaming.
        preview() {
            if (!frames) throw new Error('No mix frames have arrived yet.');
            return assemble(frames);
        },
        // The exported clip is assembled from exactly the frames that were
        // delivered for audition — never re-rendered.
        result() {
            if (!this.canSave) throw new Error('The mix is not complete yet.');
            return assemble(totalFrames);
        },
        get active() { return version !== -1; },
        get sampleRate() { return rate; },
        get kernel() { return kernel; },
        get segments() { return segments; },
        get frames() { return frames; },
        get channels() { return channels; },
        get ready() { return ready; },
        get done() { return done; },
        get failed() { return failed; },
        get totalFrames() { return totalFrames; },
        get metrics() { return metrics; },
        get canPlay() { return (ready || done) && !failed && frames > 0; },
        get canSave() { return done && !failed && frames === totalFrames && frames > 0; },
    };
}
