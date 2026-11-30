// Bridges a device-rate audio callback to the 24 kHz RecorderEngine.
// Capture down-sampling and monitor up-sampling share one deterministic
// converter pair, so the pre-rate-conversion monitor tap and the captured
// frames reference identical 24k frame numbers.

import {Resampler, UpSampler} from '../web/rec/resample.js';
import {ENGINE_RATE} from '../web/rec/recorder.js';

export class DeviceBridge {
    constructor(device, engine) {
        this.device = device;
        this.deviceRate = device.rate;
        this.engine = engine;
        this.down = Resampler.to24k(device.rate);
        this.up = new UpSampler(ENGINE_RATE, device.rate);
        this.deviceCursor = 0;
        // Continuous pre-rate-conversion monitor tap, indexed by 24k output
        // frame, plus the matching capture tap for calibration/alignment.
        this.monitor24 = [[]];
        this.capture24 = [];
    }

    // Run one device callback. Scheduling/strikes live in the device; here we
    // only move samples across the rate boundary and through the engine.
    runBlock() {
        const beforeCapture = this.engine.captureFrame;
        const captureDevice = this.device.process(this._playbackBlock()).capture;
        const capture24 = this.down.process(captureDevice);
        for (const value of capture24) this.capture24.push(value);

        const monitor24 = this.engine.processCapture(capture24);
        for (let i = 0; i < monitor24[0].length; i++) {
            this.monitor24[0].push(monitor24[0][i]);
        }

        // Convert the monitor block back to device rate; zero-pad via the
        // held sample until the next 24k block arrives (normal buffering).
        this.up.feed(monitor24[0]);
        const left = this.up.take(this.device.blockFrames);
        this.up.feed(monitor24[1]);
        const right = this.up.take(this.device.blockFrames);
        this.pendingPlayback = [left, right];
        this.deviceCursor += this.device.blockFrames;
        return {
            capture24Frames: capture24.length,
            engineCaptureBefore: beforeCapture,
            engineCaptureAfter: this.engine.captureFrame,
        };
    }

    _playbackBlock() {
        const block = this.pendingPlayback;
        this.pendingPlayback = null;
        return block;
    }

    // Convert a 24k axis frame to its corresponding device sample position.
    frameToDeviceSample(frame24) {
        return Math.round(frame24 * this.deviceRate / ENGINE_RATE);
    }

    deviceSampleToFrame(sample) {
        return Math.round(sample * ENGINE_RATE / this.deviceRate);
    }
}
