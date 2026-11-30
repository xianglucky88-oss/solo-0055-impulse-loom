import {rate} from '../dsp/clip.js';
import {quantizeCode, codeToFloat, quantizeWet} from './codes.js';
import {ReverbNode} from './reverb-node.js';
import {encodePcm16Wav} from './wav-codec.js';

export const ENGINE_RATE = rate;            // 24 kHz shared frame axis
export const MAX_MONITOR_DELAY = 2400;      // <= 2400 frames (~100 ms)
export const MAX_TAKE_SECONDS = 8;

// One in-progress or finished take. Dry frame 0 is the first captured frame;
// nothing outside the recorded interval is ever fed as dry or reflection
// input for this take.
export class Take {
    constructor(id, settings, roomId, impulse, startFrame, durationFrames) {
        this.id = id;
        this.settings = structuredClone(settings);
        this.roomId = roomId;
        this.impulse = impulse;
        this.startFrame = startFrame;    // engine capture frame of dry frame 0
        this.durationFrames = durationFrames;
        this.dryCodes = [];              // Int16 codes, appended as captured
        this.reverb = new ReverbNode(impulse, settings, ENGINE_RATE);
        // Complete pre-rate-conversion program output of THIS take only,
        // recorded live from the same node that feeds the monitor. Used to
        // prove the monitor, archive and re-render share one set of codes.
        this.liveProgram = [[], []];
        this.ended = false;
        this.stopFrame = null;           // capture frame just past last dry frame
        this.archived = null;
    }

    pushDry(codes) {
        for (const code of codes) this.dryCodes.push(code);
        const stereo = this.reverb.push(Float64Array.from(codes, codeToFloat));
        for (let c = 0; c < 2; c++) for (const value of stereo[c]) this.liveProgram[c].push(value);
        return stereo;
    }

    finish(stopFrame) {
        this.ended = true;
        this.stopFrame = stopFrame;
        const tail = this.reverb.flush();
        for (let c = 0; c < 2; c++) for (const value of tail[c]) this.liveProgram[c].push(value);
        return tail;
    }
}

// Offline render from exact dry codes through the same ReverbNode arithmetic.
// Re-importing a dry WAV and calling this restores the original render.
export function renderTakeFromCodes(dryCodes, impulse, settings) {
    const node = new ReverbNode(impulse, settings, ENGINE_RATE);
    const body = node.push(Float64Array.from(dryCodes, codeToFloat));
    const tail = node.flush();
    const total = dryCodes.length + tail[0].length;
    const channels = [new Float64Array(total), new Float64Array(total)];
    for (let c = 0; c < 2; c++) {
        channels[c].set(body[c], 0);
        channels[c].set(tail[c], dryCodes.length);
    }
    // Reverb channels are normalized floats in roughly [-1, 1]; scale to the
    // PCM16 code range before integer quantization.
    const wet = channels.map(channel =>
        Int16Array.from(channel, sample => quantizeWet(sample * 32767)));
    return {channels, reverbWav: encodePcm16Wav(wet, ENGINE_RATE)};
}

export function dryWavFromCodes(dryCodes) {
    return encodePcm16Wav([Int16Array.from(dryCodes)], ENGINE_RATE);
}

// A finished take's reverb tail, played from an absolute output frame and
// hard-silenced at a newer take's cut frame.
class TailPlayer {
    constructor(take, tail, beginOutputFrame, cutOutputFrame) {
        this.take = take;
        this.tail = tail;
        this.beginOutputFrame = beginOutputFrame;
        this.cutOutputFrame = cutOutputFrame;
        this.played = 0;
    }

    // Write this tail's contribution for output frames [blockStart, +count).
    mixInto(monitor, blockStart, count) {
        for (let i = 0; i < count; i++) {
            const outputFrame = blockStart + i;
            if (outputFrame < this.beginOutputFrame || outputFrame >= this.cutOutputFrame) continue;
            const local = outputFrame - this.beginOutputFrame;
            if (local < 0 || local >= this.tail[0].length) continue;
            monitor[0][i] += this.tail[0][local];
            monitor[1][i] += this.tail[1][local];
            this.played = Math.max(this.played, local + 1);
        }
    }

    get exhausted() { return this.played >= this.tail[0].length; }
}

export class RecorderEngine {
    // monitorDelay: fixed headphone latency on the 24k axis, calibrated once
    // per take from a distinct dry onset (see calibration.js). Capture frame
    // f becomes audible at common output frame f + monitorDelay.
    constructor({monitorDelay = 0, onArchive = null} = {}) {
        if (monitorDelay > MAX_MONITOR_DELAY) {
            throw new Error(`Monitor delay must be at most ${MAX_MONITOR_DELAY} frames.`);
        }
        this.monitorDelay = monitorDelay;
        this.onArchive = onArchive;
        this.captureFrame = 0;
        this.outputFrame = 0;
        this.active = null;
        this.takes = [];
        this.tailPlayers = [];
        this.cutAtOutputFrame = null;
        this.pendingArchive = null;
        this.availableSource = null;
        this.events = [];
        // Optional hard stop: when captureFrame reaches this value the active
        // take ends immediately, even mid device block ("stop early").
        this.stopAtCaptureFrame = null;
        // Delay line: sparse map from absolute capture frame to a stereo
        // frame. Frame f is released at output frame f + monitorDelay.
        this.delayLine = new Map();
    }

    get currentTakeId() { return this.active?.id ?? null; }

    startTake({settings, roomId, impulse, durationSeconds = MAX_TAKE_SECONDS, id = null}) {
        if (this.active) throw new Error('A take is already recording.');
        const durationFrames = Math.min(
            Math.max(1, Math.round(durationSeconds * ENGINE_RATE)),
            MAX_TAKE_SECONDS * ENGINE_RATE);
        const take = new Take(
            id ?? `take-${this.takes.length + 1}`,
            settings, roomId, impulse, this.captureFrame, durationFrames);
        this.active = take;
        this.takes.push(take);
        this.cutAtOutputFrame = take.startFrame + this.monitorDelay;
        // A new take cuts every still-audible old tail at this same frame.
        for (const player of this.tailPlayers) player.cutOutputFrame = this.cutAtOutputFrame;
        this.events.push({type: 'start', take: take.id, frame: this.captureFrame,
            cutOutputFrame: this.cutAtOutputFrame});
        return take.id;
    }

    scheduleArchive(takeId, atOutputFrame) {
        this.pendingArchive = {outputFrame: atOutputFrame, takeId};
    }

    // Arm an early stop at an exact common capture frame (the actual stop
    // frame). The take records through the preceding frame and no further.
    armStopAt(captureFrame) {
        this.stopAtCaptureFrame = captureFrame;
    }

    // Place a stereo frame onto the delay line at its absolute capture frame.
    placeLive(frame, left, right, cutFrame) {
        const outputFrame = frame + this.monitorDelay;
        if (cutFrame !== null && outputFrame < cutFrame) return; // pre-cut: muted
        const entry = this.delayLine.get(frame) ?? [0, 0];
        entry[0] += left;
        entry[1] += right;
        this.delayLine.set(frame, entry);
    }

    processCapture(captureFrames) {
        const count = captureFrames.length;
        const blockStart = this.captureFrame;
        const monitor = [new Float64Array(count), new Float64Array(count)];

        if (this.active) {
            const take = this.active;
            let frameBudget = take.durationFrames - take.dryCodes.length;
            if (this.stopAtCaptureFrame !== null) {
                frameBudget = Math.min(frameBudget, this.stopAtCaptureFrame - this.captureFrame);
            }
            const takeFrames = Math.max(0, Math.min(count, frameBudget));
            const codes = new Int16Array(takeFrames);
            for (let i = 0; i < takeFrames; i++) codes[i] = quantizeCode(captureFrames[i]);
            if (takeFrames) {
                const stereo = take.pushDry(codes);
                for (let i = 0; i < takeFrames; i++) {
                    this.placeLive(blockStart + i, stereo[0][i], stereo[1][i],
                        this.cutAtOutputFrame);
                }
            }
            this.captureFrame += count;
            const reachedDuration = take.dryCodes.length >= take.durationFrames;
            const reachedHardStop = this.stopAtCaptureFrame !== null
                && this.captureFrame >= this.stopAtCaptureFrame;
            if (reachedDuration || reachedHardStop) {
                this.stopAtCaptureFrame = null;
                this._stopTake();
            }
        } else {
            this.captureFrame += count;
        }

        // Release the delay line for the output frames of this block. A frame
        // captured at (outputFrame - monitorDelay) is due now.
        for (let i = 0; i < count; i++) {
            const outputFrame = this.outputFrame + i;
            const sourceCaptureFrame = outputFrame - this.monitorDelay;
            const entry = this.delayLine.get(sourceCaptureFrame);
            if (entry) {
                monitor[0][i] += entry[0];
                monitor[1][i] += entry[1];
                this.delayLine.delete(sourceCaptureFrame);
            }
        }

        // Old tails, each silenced at a newer take's cut frame. A tail whose
        // cut frame is still in the future (or unbounded, Infinity) keeps
        // playing until it naturally exhausts.
        for (const player of this.tailPlayers) {
            player.mixInto(monitor, this.outputFrame, count);
        }
        this.tailPlayers = this.tailPlayers.filter(player =>
            !player.exhausted && player.cutOutputFrame > this.outputFrame);

        this.outputFrame += count;
        this._fireDueArchives();
        return monitor;
    }

    _stopTake() {
        const take = this.active;
        if (!take || take.ended) return;
        // The actual stop frame is exactly one past the last captured dry
        // frame, independent of the device block that contained the stop.
        const stopFrame = take.startFrame + take.dryCodes.length;
        const tail = take.finish(stopFrame);
        const offline = renderTakeFromCodes(Int16Array.from(take.dryCodes),
            take.impulse, take.settings);
        take.archived = {
            dryWav: dryWavFromCodes(take.dryCodes),
            reverbWav: offline.reverbWav,
            tailFrames: tail[0].length,
            dryLength: take.dryCodes.length,
        };
        // Tail begins at the output frame after the last captured dry frame.
        // It plays unbounded until a newer take assigns a cut frame.
        const tailBegin = take.stopFrame + this.monitorDelay;
        this.tailPlayers.push(new TailPlayer(
            take, tail, tailBegin,
            this.cutAtOutputFrame !== null && this.cutAtOutputFrame > tailBegin
                ? this.cutAtOutputFrame
                : Number.POSITIVE_INFINITY));
        this.availableSource = take;
        this.events.push({type: 'stop', take: take.id, frame: this.captureFrame,
            stopFrame: take.stopFrame});
        this.active = null;
    }

    stop() {
        if (!this.active) return;
        this.active.durationFrames = this.active.dryCodes.length;
        this._stopTake();
    }

    _fireDueArchives() {
        if (!this.pendingArchive) return;
        if (this.outputFrame <= this.pendingArchive.outputFrame) return;
        const {takeId, outputFrame} = this.pendingArchive;
        this.pendingArchive = null;
        const target = this.takes.find(t => t.id === takeId);
        if (!target?.archived) return;
        this.events.push({type: 'archive', take: takeId, frame: outputFrame});
        this.onArchive?.({
            takeId, outputFrame,
            settings: target.settings, roomId: target.roomId,
            dryWav: target.archived.dryWav,
            reverbWav: target.archived.reverbWav,
            tailFrames: target.archived.tailFrames,
            dryLength: target.archived.dryLength,
        });
    }

    handleDeviceFailure(error) {
        this.events.push({type: 'device-failure',
            frame: this.captureFrame, error: String(error?.message ?? error)});
        if (this.active && this.active.dryCodes.length === 0) {
            const index = this.takes.indexOf(this.active);
            if (index >= 0) this.takes.splice(index, 1);
            this.active = null;
            this.cutAtOutputFrame = null;
        } else if (this.active) {
            this.stop();
        }
        return this.availableSource;
    }
}
