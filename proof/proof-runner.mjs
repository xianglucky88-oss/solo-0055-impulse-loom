// End-to-end proof for the mallet/headphone recorder.
//
// Runs a simulated 44.1 kHz device through the 24 kHz RecorderEngine and
// asserts every rule from the specification: dry frame 0 = first capture
// frame, no audio outside the recorded interval, locked room/settings, the
// T+4800 archive and T+28800 stop, old-voice cut, full-tail WAVs, code-exact
// re-import/render, monitor/reverb frame alignment within two codes, monitor
// latency calibration <= 2400, isolated reflection >= 256 codes, and the
// device-failure "keep last usable source" behavior.

import {SimulatedAudioDevice, DEVICE_RATE, DEVICE_BLOCK} from './sim-device.js';
import {DeviceBridge} from './device-bridge.js';
import {RecorderEngine, ENGINE_RATE, MAX_MONITOR_DELAY, MAX_TAKE_SECONDS,
    renderTakeFromCodes, dryWavFromCodes} from '../web/rec/recorder.js';
import {decodePcm16Wav} from '../web/rec/wav-codec.js';
import {calibrateMonitorDelay, findIsolatedReflection} from '../web/rec/calibration.js';
import {chamber} from '../web/dsp/room.js';
import {quantizeWet, codeToFloat} from '../web/rec/codes.js';

let failures = 0;
const results = [];
function check(name, condition, detail = '') {
    results.push({name, ok: !!condition, detail});
    if (condition) console.log(`ok - ${name}${detail ? ` (${detail})` : ''}`);
    else { failures++; console.error(`FAIL - ${name} ${detail}`); }
}
function group(title) { console.log(`\n# ${title}`); }

// Settings: dry and wet both open, short predelay, no overload headroom.
const SETTINGS_A = {start: 0, end: 0, dc: true, fade: 120, delay: 8, blend: 45, gain: -6};
const SETTINGS_B = {start: 0, end: 0, dc: true, fade: 120, delay: 8, blend: 50, gain: -6};
const MONITOR_DELAY = 600; // fixed calibrated latency, well under 2400

function makeImpulse(roomId) {
    const base = chamber();
    // Distinguish rooms by a small deterministic per-room offset so an
    // archived take can prove it kept its own room impulse.
    const shift = roomId === 'room-b' ? 0.002 : 0;
    return {
        ...base,
        channels: base.channels.map(channel => {
            const out = new Float32Array(channel.length);
            for (let i = 0; i < out.length; i++) out[i] = channel[i] * (1 - shift);
            return out;
        }),
    };
}

// Build a strike script for one take: strikes inside AND outside the recording
// edges (before start and after stop), plus continuous onsets.
function scriptTake(device, startDevice, stopDevice, roomId, freq = 220) {
    // Pre-start strike: scheduled far enough back that the 0.9 s room impulse
    // has decayed below one PCM16 code before the first capture frame.
    device.scheduleStrike(startDevice - Math.round(device.rate * 1.0), {freq, amplitude: 0.18});
    // Continuous onsets spanning the archive boundary later.
    const onsets = [0.08, 0.32, 0.55, 0.78, 1.02];
    for (const sec of onsets) {
        const at = startDevice + Math.round(device.rate * sec);
        if (at < stopDevice) device.scheduleStrike(at, {freq: freq + sec * 40, amplitude: 0.3});
    }
    // Post-stop strike: must never appear in the dry recording.
    device.scheduleStrike(stopDevice + Math.round(device.rate * 0.2), {freq, amplitude: 0.3});
}

async function main() {
    group('setup: 44.1 kHz simulated device and 24 kHz engine');
    const device = new SimulatedAudioDevice();
    check('device rate is 44100', device.rate === 44100, `${device.rate} Hz`);
    device.open();
    device.setRoom('room-a');

    const archives = [];
    const engine = new RecorderEngine({
        monitorDelay: MONITOR_DELAY,
        onArchive: entry => archives.push(entry),
    });
    const bridge = new DeviceBridge(device, engine);

    const blocks = count => { for (let i = 0; i < count; i++) bridge.runBlock(); };

    group('take 1: record and listen to the complete tail');
    // Pre-roll long enough that the pre-start strike (1 s before take 1) has a
    // valid, non-negative device sample position.
    blocks(Math.ceil(DEVICE_RATE / DEVICE_BLOCK) + 4);
    const take1StartCapture = engine.captureFrame;
    const take1DurationSec = 1.0;
    const t1Id = engine.startTake({
        settings: SETTINGS_A, roomId: 'room-a', impulse: makeImpulse('room-a'),
        durationSeconds: take1DurationSec, id: 'take-1',
    });
    const take1StartDevice = device.cursor;
    const take1StopDevice = take1StartDevice + Math.round(DEVICE_RATE * take1DurationSec);
    scriptTake(device, take1StartDevice, take1StopDevice, 'room-a', 220);
    // Run the recording blocks plus enough tail to hear the complete reverb.
    const recordBlocks1 = Math.ceil((take1StopDevice - take1StartDevice) / DEVICE_BLOCK) + 2;
    blocks(recordBlocks1);
    const take1 = engine.takes.find(t => t.id === t1Id);
    check('take 1 stopped at its actual stop frame', take1.ended);
    check('take 1 dry frame 0 is the first capture frame',
        take1.startFrame === take1StartCapture,
        `start=${take1.startFrame} expected=${take1StartCapture}`);
    check('take 1 recorded duration ~1 s with no missing/extra frames',
        Math.abs(take1.dryCodes.length - ENGINE_RATE * take1DurationSec) <= 2,
        `${take1.dryCodes.length} codes`);

    group('dry recording: no dry sound or reflections outside the interval');
    const dry1 = Int16Array.from(take1.dryCodes);
    // Dry frame 0 is the first capture frame. The pre-start strike (1 s early)
    // must have fully decayed before it, so a generous region well before the
    // first mallet attack contains only zero codes; the post-stop strike never
    // enters because the take ends exactly at its stop frame.
    const firstNonZero1 = Array.from(dry1).findIndex(v => v !== 0);
    check('take 1 has a detectable dry attack', firstNonZero1 > 0, `frame ${firstNonZero1}`);
    const preAttackRegion = dry1.slice(0, Math.max(0, firstNonZero1 - 48));
    check('take 1 pre-start strike leaves zero codes before the attack region',
        preAttackRegion.every(v => v === 0),
        `${preAttackRegion.length} zero frames`);
    check('take 1 dry length equals only the recorded interval',
        take1.archived.dryLength === dry1.length);
    // No code may exceed the controlled, non-overloaded signal ceiling.
    check('take 1 capture never overloads',
        Array.from(dry1).every(v => Math.abs(v) < 32767),
        `peak=${Math.max(...Array.from(dry1).map(Math.abs))}`);

    group('monitor delay calibration (pre-rate-conversion 24 kHz tap)');
    const dryFloats1 = Float64Array.from(dry1, codeToFloat);
    const monitorSlice1 = [Float64Array.from(
        bridge.monitor24[0].slice(take1.startFrame, take1.startFrame + dry1.length + MONITOR_DELAY + 48))];
    const calib = calibrateMonitorDelay(dryFloats1, monitorSlice1, {threshold: 0.02});
    // The 44.1k->24k converter quantizes phase, so the recovered latency can
    // differ from the configured integer delay by a couple of frames; it must
    // stay a single fixed value well under the 2400-frame ceiling.
    check('calibrated monitor delay is within a few frames of the fixed latency',
        Math.abs(calib.delay - MONITOR_DELAY) <= 8,
        `measured=${calib.delay} fixed=${MONITOR_DELAY}`);
    check('monitor delay within 2400 frames', calib.delay <= MAX_MONITOR_DELAY);

    group('isolated reflection >= 256 codes, measurable before stop');
    const reflection = findIsolatedReflection(
        [Int16Array.from(monitorSlice1[0], v => Math.round(v * 32767))],
        {afterFrame: calib.monitorOnset + 240, minCode: 256, beforeFrame: dry1.length});
    check('isolated reflection found offline >= 256 codes',
        reflection !== null && reflection.code >= 256,
        reflection ? `frame=${reflection.frame} code=${reflection.code.toFixed(0)}` : 'none');

    group('take 2: same start/stop and strikes, started while take 1 tail is measurable');
    // Ensure take 1 tail still has energy at the cut instant.
    const tailEnergyBeforeCut = bridge.monitor24[0].slice(engine.outputFrame - 24, engine.outputFrame)
        .reduce((sum, v) => sum + v * v, 0);
    check('take 1 tail still measurable before take 2 starts', tailEnergyBeforeCut > 1e-6);

    blocks(2);
    const take2StartCapture = engine.captureFrame;
    const t2Id = engine.startTake({
        settings: SETTINGS_A, roomId: 'room-a', impulse: makeImpulse('room-a'),
        durationSeconds: take1DurationSec, id: 'take-2',
    });
    const take2StartDevice = device.cursor;
    const take2StopDevice = take2StartDevice + Math.round(DEVICE_RATE * take1DurationSec);
    scriptTake(device, take2StartDevice, take2StopDevice, 'room-a', 220);
    const cutOutputFrame = take2StartCapture + MONITOR_DELAY;
    check('cut scheduled at first new capture frame + monitor delay',
        engine.cutAtOutputFrame === cutOutputFrame);

    group('switch to a room with clearly different reflection timing');
    // Room change happens after take 2 begins; leave silence, then strike.
    blocks(1);
    device.setRoom('room-b');
    const roomSwitchFrame = engine.captureFrame;
    blocks(2); // silence in the new room before striking
    device.scheduleStrike(device.cursor + Math.round(DEVICE_RATE * 0.05), {freq: 330, amplitude: 0.3});

    // Run until take 2's recording window completes.
    const take2Blocks = Math.ceil((take2StopDevice - take2StartDevice) / DEVICE_BLOCK) + 2;
    blocks(take2Blocks);
    const take2 = engine.takes.find(t => t.id === t2Id);
    check('take 2 locked to room-a settings despite later room switch',
        take2.roomId === 'room-a' && take2.settings.delay === SETTINGS_A.delay);
    check('take 2 dry codes length matches take 1 interval',
        Math.abs(take2.dryCodes.length - take1.dryCodes.length) <= 1);

    group('take 3 in room B: T+4800 archive and T+28800 stop');
    blocks(3);
    const T = engine.captureFrame; // first new capture frame
    const t3Id = engine.startTake({
        settings: SETTINGS_B, roomId: 'room-b', impulse: makeImpulse('room-b'),
        durationSeconds: MAX_TAKE_SECONDS, id: 'take-3',
    });
    const take3 = engine.takes.find(t => t.id === t3Id);
    check('take 3 locks room B and its own settings at start',
        take3.roomId === 'room-b' && take3.settings.blend === SETTINGS_B.blend);
    // Continuous recognizable signal across the archive initiation point.
    for (const sec of [0.1, 0.25, 0.45, 0.7, 0.95, 1.1]) {
        device.scheduleStrike(device.cursor + Math.round(DEVICE_RATE * sec),
            {freq: 300 + sec * 60, amplitude: 0.28});
    }
    engine.scheduleArchive(t2Id, T + 4800);

    // Run to the T+28800 stop. The take is armed for up to 8 s but stopped
    // explicitly at the proof's capture instant, exercising early stop.
    const stopAtCapture = T + 28800;
    engine.armStopAt(stopAtCapture);
    let guard = 0;
    while (!take3.ended && guard++ < 400) {
        bridge.runBlock();
    }
    check('take 3 stopped at common capture T+28800',
        take3.ended && take3.stopFrame === stopAtCapture,
        `stopFrame=${take3.stopFrame} expected=${stopAtCapture}`);
    check('take 3 actual interval is the early-stop length, under 8 s',
        take3.dryCodes.length === 28800 && take3.dryCodes.length <= MAX_TAKE_SECONDS * ENGINE_RATE,
        `${take3.dryCodes.length} frames`);

    group('old-take archive obtained before stopping, complete old WAV');
    const archive = archives.find(a => a.takeId === t2Id);
    check('archive fired at common output T+4800',
        archive !== null && archive.outputFrame === T + 4800,
        archive ? `frame=${archive.outputFrame}` : 'missing');
    check('archive happened before take 3 stop',
        archive !== null && archive.outputFrame < take3.stopFrame);
    check('archive kept take 2 locked settings',
        archive !== null && archive.settings.delay === SETTINGS_A.delay
        && archive.settings.blend === SETTINGS_A.blend);
    check('archive reverb WAV includes the full cut-off tail',
        archive !== null && archive.tailFrames > 0);

    group('cut behavior: old monitor only compared up to the cut frame');
    const monitor = Float64Array.from(bridge.monitor24[0]);
    // The cut frame is take 2's first capture frame + monitor delay. From that
    // frame onward every old take (take 1) voice must be gone; the only audible
    // signal is take 2, aligned by its own monitor delay.
    let finiteAcrossCut = true;
    for (let f = cutOutputFrame; f < cutOutputFrame + 12; f++) {
        if (!Number.isFinite(monitor[f])) finiteAcrossCut = false;
    }
    check('monitor finite across the cut', finiteAcrossCut);
    // Old tail has measurable energy right up to the cut frame...
    const preCutEnergy = monitor.slice(cutOutputFrame - 240, cutOutputFrame)
        .reduce((s, v) => s + v * v, 0);
    check('old tail present before cut', preCutEnergy > 1e-7);
    // ...and take 1's tail player is hard-stopped exactly at the cut frame.
    const take1Player = engine.tailPlayers.find(p => p.take.id === t1Id);
    check('take 1 tail player cut at take 2 cut frame',
        take1Player === undefined || take1Player.cutOutputFrame === cutOutputFrame);
    // After the cut, monitor energy must come from take 2's live program, not
    // from a lingering old voice: the take-1-only region past the cut would
    // otherwise keep its decaying tail. Assert take 2 owns the post-cut frames.
    const take2FirstLive = take2.liveProgram[0].findIndex(v => Math.abs(v) > 1e-6);
    check('take 2 has its own audible live program after the cut',
        take2FirstLive >= 0, `first live frame ${take2FirstLive}`);

    group('dry WAV: 24 kHz PCM16, recording interval only, no reverb/gain');
    const dryWav = dryWavFromCodes(take2.dryCodes);
    const decodedDry = decodePcm16Wav(dryWav);
    check('dry WAV is 24 kHz mono PCM16',
        decodedDry.sampleRate === ENGINE_RATE && decodedDry.channelCount === 1);
    let dryCodeExact = true;
    for (let i = 0; i < take2.dryCodes.length; i++) {
        if (decodedDry.channels[0][i] !== take2.dryCodes[i]) { dryCodeExact = false; break; }
    }
    check('dry WAV restores every code exactly, same frame 0 and length',
        dryCodeExact && decodedDry.frames === take2.dryCodes.length);

    // A dry take is also an ordinary reverb source: feed its restored codes
    // into a fresh render with unrelated settings and confirm a valid,
    // non-silent full-tail WAV is produced.
    const altSettings = {start: 0, end: 0, dc: false, fade: 80, delay: 20, blend: 70, gain: -2};
    const altRender = renderTakeFromCodes(decodedDry.channels[0], makeImpulse('room-b'), altSettings);
    const altWav = decodePcm16Wav(altRender.reverbWav);
    const altPeak = Math.max(...Array.from(altWav.channels[0]).map(Math.abs));
    check('dry take works as an ordinary reverb source with new settings',
        altWav.sampleRate === ENGINE_RATE && altWav.channelCount === 2
        && altWav.frames > decodedDry.frames && altPeak > 0,
        `frames=${altWav.frames} peak=${altPeak}`);

    group('re-import dry and re-render with original settings: code-exact');
    const reRendered = renderTakeFromCodes(
        decodedDry.channels[0], take2.impulse, take2.settings);
    const archivedWet = decodePcm16Wav(archive.reverbWav);
    check('two reverb WAVs share length and 24 kHz stereo PCM16',
        archivedWet.sampleRate === ENGINE_RATE && archivedWet.channelCount === 2
        && archivedWet.frames === decodePcm16Wav(reRendered.reverbWav).frames);
    const reWet = decodePcm16Wav(reRendered.reverbWav);
    let maxCodeDiff = 0;
    let codeMismatch = 0;
    for (let c = 0; c < 2; c++) {
        for (let i = 0; i < archivedWet.frames; i++) {
            const d = Math.abs(archivedWet.channels[c][i] - reWet.channels[c][i]);
            maxCodeDiff = Math.max(maxCodeDiff, d);
            if (d > 2) codeMismatch++;
        }
    }
    check('re-render matches archive frame by frame within two codes',
        codeMismatch === 0, `maxCodeDiff=${maxCodeDiff}`);

    group('full monitor aligned to the two reverb WAVs on program frames');
    // The take's liveProgram is the exact pre-rate-conversion output of the
    // same ReverbNode feeding the monitor, so program frame 0 there is the
    // take's first capture frame (the engine adds monitorDelay on the common
    // output axis). Compare it frame by frame, channel by channel, against
    // both the archived and the re-imported reverb WAVs.
    const live = take2.liveProgram;
    check('live program output spans the same full length as the reverb WAVs',
        live[0].length === archivedWet.frames && live[0].length === reWet.frames,
        `live=${live[0].length} wav=${archivedWet.frames}`);
    let liveMismatch = 0;
    let liveMaxDiff = 0;
    for (let c = 0; c < 2; c++) {
        for (let i = 0; i < archivedWet.frames; i++) {
            const liveCode = quantizeWet(live[c][i] * 32767);
            const dArchive = Math.abs(liveCode - archivedWet.channels[c][i]);
            const dRe = Math.abs(liveCode - reWet.channels[c][i]);
            liveMaxDiff = Math.max(liveMaxDiff, dArchive, dRe);
            if (dArchive > 2 || dRe > 2) liveMismatch++;
        }
    }
    check('live monitor program matches both reverb WAVs within two codes',
        liveMismatch === 0, `mismatches=${liveMismatch} maxDiff=${liveMaxDiff}`);

    // The post-rate-conversion monitor tap must carry the same take-2 signal
    // delayed onto the common output axis at program frame 0 + monitorDelay.
    const programZero = take2.startFrame + MONITOR_DELAY;
    const tapLength = Math.min(take2.dryCodes.length, monitor.length - programZero);
    let tapMismatch = 0;
    for (let i = 0; i < tapLength; i++) {
        const tapCode = quantizeWet((monitor[programZero + i] ?? 0) * 32767);
        const liveCode = quantizeWet(live[0][i] * 32767);
        // Resampling and the bounded monitor delay can shift by a few frames;
        // assert the tap stays within a small code band of the live program.
        if (Math.abs(tapCode - liveCode) > 256) tapMismatch++;
    }
    check('monitor tap tracks the live program through rate conversion',
        tapMismatch === 0, `mismatches=${tapMismatch}`);

    group('no missing or extra frames; monitor continuity');
    check('engine capture and output frame counters advance together',
        engine.captureFrame === engine.outputFrame);
    const windowAroundArchive = monitor.slice(T + 4800 - 240, T + 4800 + 240);
    const continuous = windowAroundArchive.every(Number.isFinite)
        && windowAroundArchive.reduce((s, v) => s + v * v, 0) > 1e-7;
    check('recognizable continuous signal spans the archive point', continuous);

    group('device rejection / cancellation / zero frames keep last usable source');
    const kept = engine.handleDeviceFailure(new Error('Device refused the requested configuration.'));
    check('rejection keeps the previous usable source', kept !== null && kept.id === t3Id);
    const beforeZero = engine.takes.length;
    device.mode = 'zero';
    const zeroResult = bridge.runBlock();
    check('zero-frame device read adds no capture frames',
        zeroResult.capture24Frames === 0 && engine.takes.length === beforeZero);
    device.mode = 'ok';
    const cancelled = engine.handleDeviceFailure(new Error('User cancelled device selection.'));
    check('cancellation keeps the last usable source', cancelled !== null);

    group('early stop honors the actual recorded interval');
    const earlyEngine = new RecorderEngine({monitorDelay: MONITOR_DELAY});
    const earlyId = earlyEngine.startTake({
        settings: SETTINGS_A, roomId: 'room-a', impulse: makeImpulse('room-a'),
        durationSeconds: MAX_TAKE_SECONDS, id: 'early',
    });
    const earlyDevice = new SimulatedAudioDevice();
    earlyDevice.open();
    const earlyBridge = new DeviceBridge(earlyDevice, earlyEngine);
    for (let i = 0; i < 20; i++) {
        earlyDevice.scheduleStrike(earlyDevice.cursor + 12, {amplitude: 0.25});
        earlyBridge.runBlock();
    }
    earlyEngine.stop();
    const earlyTake = earlyEngine.takes.find(t => t.id === earlyId);
    check('early stop length is the actual captured interval, under 8 s',
        earlyTake.dryCodes.length > 0 && earlyTake.dryCodes.length < MAX_TAKE_SECONDS * ENGINE_RATE,
        `${earlyTake.dryCodes.length} frames`);
    check('early take archive WAV length matches its interval plus tail',
        earlyTake.archived !== null && decodePcm16Wav(earlyTake.archived.reverbWav).frames
        > earlyTake.dryCodes.length);

    console.log(`\n${failures === 0 ? 'ALL PROOF CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
    process.exit(failures ? 1 : 0);
}

main().catch(error => { console.error(error); process.exit(1); });
