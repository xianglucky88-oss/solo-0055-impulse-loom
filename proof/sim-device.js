// Simulated 44.1 kHz capture/playback device. It runs block by block like a
// real audio callback: the microphone picks up a pre-scheduled mallet script
// through an acoustic room impulse, and playback returns the headphone signal
// after a fixed device output latency. Failure modes (rejected open, cancel,
// zero-frame reads) are modeled explicitly for the failure proof.

import {makeRoomImpulse, malletStrike, mixInto} from './acoustics.js';

export const DEVICE_RATE = 44100;
export const DEVICE_BLOCK = 512;
const DEVICE_OUTPUT_LATENCY_BLOCKS = 2;

export class SimulatedAudioDevice {
    constructor({rate = DEVICE_RATE, blockFrames = DEVICE_BLOCK,
                 outputLatencyFrames = DEVICE_OUTPUT_LATENCY_BLOCKS * DEVICE_BLOCK} = {}) {
        this.rate = rate;
        this.blockFrames = blockFrames;
        this.outputLatencyFrames = outputLatencyFrames;
        this.cursor = 0;                 // device samples produced
        this.script = new Float64Array(this.blockFrames * 4096);
        this.roomId = 'room-a';
        this.rooms = {
            'room-a': makeRoomImpulse(rate, {seed: 3, firstReflectionMs: 38, gain: 0.5}),
            'room-b': makeRoomImpulse(rate, {seed: 11, firstReflectionMs: 86, gain: 0.42}),
        };
        this.dryStrikes = new Float64Array(this.script.length);
        this.playbackQueue = [];         // queued device-rate stereo blocks
        this.playbackHead = 0;
        this.mode = 'ok';                // 'ok' | 'rejected' | 'cancelled' | 'zero'
        this.opened = false;
        this.captureLog = [];
    }

    open() {
        if (this.mode === 'rejected') throw new Error('Device refused the requested configuration.');
        if (this.mode === 'cancelled') throw new Error('User cancelled device selection.');
        this.opened = true;
    }

    setRoom(roomId) {
        if (!this.rooms[roomId]) throw new Error(`Unknown room ${roomId}.`);
        this.roomId = roomId;
    }

    // Schedule a raw mallet strike (dry, pre-room) at a device sample time.
    scheduleStrike(whenDeviceSample, options) {
        const {clip, offset} = malletStrike(this.rate, whenDeviceSample, options);
        mixInto(this.dryStrikes, clip, offset);
    }

    ensureCapacity(frames) {
        if (frames < this.script.length) return;
        const grow = new Float64Array(frames + this.blockFrames * 1024);
        grow.set(this.script);
        this.script = grow;
        const growDry = new Float64Array(grow.length);
        growDry.set(this.dryStrikes);
        this.dryStrikes = growDry;
    }

    // One synchronous callback: returns {capture: Float64Array(blockFrames)}
    // and accepts the stereo playback block for this same callback instant.
    process(playbackStereo) {
        if (!this.opened) throw new Error('Device is not open.');
        if (this.mode === 'cancelled') throw new Error('Capture cancelled mid-session.');
        const start = this.cursor;
        const end = start + this.blockFrames;
        this.ensureCapacity(end);
        if (playbackStereo) {
            for (const channel of playbackStereo) {
                if (channel.length !== this.blockFrames) {
                    throw new Error('Playback block must match device block size.');
                }
            }
            this.playbackQueue.push(playbackStereo.map(channel => channel.slice()));
        }
        // Acoustics: convolve the whole dry script through the current room,
        // then read the window. Room changes apply from the switch instant:
        // the script stores per-sample dry audio, and each window uses the
        // room active at its start.
        const room = this.rooms[this.roomId];
        const windowEnd = Math.min(end, this.dryStrikes.length);
        const captured = new Float64Array(this.blockFrames);
        for (let i = start; i < windowEnd; i++) {
            const dry = this.dryStrikes[i];
            if (dry === 0) continue;
            const upto = Math.min(room.length, end - i);
            for (let j = 0; j < upto; j++) captured[i - start + j] += dry * room[j];
        }
        this.captureLog.push({start, end, room: this.roomId});
        this.cursor = end;
        if (this.mode === 'zero') {
            // Zero-frame read: device delivers nothing for this callback.
            return {capture: new Float64Array(0), start, end};
        }
        return {capture: captured, start, end};
    }

    // What the headphones actually played at device sample `when`, honoring
    // the fixed output latency. Returns [left, right] device samples or zero.
    readPlayback(whenDeviceSample) {
        const adjusted = whenDeviceSample - this.outputLatencyFrames;
        if (adjusted < 0) return [0, 0];
        const blockIndex = Math.floor(adjusted / this.blockFrames);
        const block = this.playbackQueue[blockIndex];
        if (!block) return [0, 0];
        const local = adjusted - blockIndex * this.blockFrames;
        return [block[0][local], block[1][local]];
    }

    get outputLatency() { return this.outputLatencyFrames; }
    close() { this.opened = false; }
}
