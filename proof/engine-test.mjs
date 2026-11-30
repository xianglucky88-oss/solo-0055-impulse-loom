// Focused engine tests for the cut/silence semantics and the bounded monitor
// delay, independent of the 44.1 kHz simulated device.

import {RecorderEngine, ENGINE_RATE, MAX_MONITOR_DELAY} from '../web/rec/recorder.js';
import {chamber} from '../web/dsp/room.js';
import {decodePcm16Wav} from '../web/rec/wav-codec.js';

let failures = 0;
const check = (name, condition, detail = '') => {
    if (condition) console.log(`ok - ${name}${detail ? ` (${detail})` : ''}`);
    else { failures++; console.error(`FAIL - ${name} ${detail}`); }
};

const settings = {start: 0, end: 0, dc: true, fade: 120, delay: 8, blend: 50, gain: -6};
const impulse = chamber();
const monitorDelay = 400;

function strikeFrames(frames, at, amplitude = 0.4) {
    const out = new Float64Array(frames);
    for (let i = 0; i < frames - at; i++) {
        const t = i / ENGINE_RATE;
        out[at + i] = amplitude * Math.min(1, t * 1200) * Math.exp(-t * 20)
            * Math.sin(2 * Math.PI * 240 * t);
    }
    return out;
}

// Take 1 records, then its tail keeps playing. Take 2 starts and must cut the
// old voice at firstCapture2 + monitorDelay, with silence before its own voice.
{
    const engine = new RecorderEngine({monitorDelay});
    const t1 = engine.startTake({settings, roomId: 'a', impulse, durationSeconds: 1, id: 'a'});
    // Feed take 1 with a strike, then enough frames to end it and grow a tail.
    engine.processCapture(strikeFrames(ENGINE_RATE, 200));
    const take1 = engine.takes[0];
    check('take 1 ended', take1.ended);
    check('take 1 tail player exists', engine.tailPlayers.length === 1);

    // Let the tail run for a while; it should be audible.
    let tailAudible = false;
    for (let b = 0; b < 20; b++) {
        const mon = engine.processCapture(new Float64Array(256));
        if (mon[0].some(v => v !== 0)) tailAudible = true;
    }
    check('take 1 tail audible before the cut', tailAudible);

    // Start take 2. Its cut frame is the current capture frame + delay.
    const captureAtStart2 = engine.captureFrame;
    const cutFrame = captureAtStart2 + monitorDelay;
    engine.startTake({settings, roomId: 'a', impulse, durationSeconds: 1, id: 'b'});
    check('engine cut frame equals first capture + delay',
        engine.cutAtOutputFrame === cutFrame);

    // Drive take 2 with silence first; between the cut and take 2's first
    // strike there must be no old-voice energy.
    const silentUntilStrike = 300;
    const block = new Float64Array(256);
    let sawOldEnergyAfterCut = false;
    let blocksRun = 0;
    while (engine.outputFrame < cutFrame + silentUntilStrike && blocksRun++ < 40) {
        const mon = engine.processCapture(block);
        const blockStart = engine.outputFrame - mon[0].length;
        for (let i = 0; i < mon[0].length; i++) {
            const outputFrame = blockStart + i;
            // Take 2 input is pure silence, so any nonzero post-cut sample
            // would be a leaking old voice.
            if (outputFrame >= cutFrame && (mon[0][i] !== 0 || mon[1][i] !== 0)) {
                sawOldEnergyAfterCut = true;
            }
        }
    }
    check('no old voice leaks at or after the cut while new take is silent',
        !sawOldEnergyAfterCut);

    // Now strike in take 2; its voice appears aligned to its own delay.
    engine.processCapture(strikeFrames(256, 0));
    check('take 2 is the active take after the cut', engine.takes[1].id === 'b');
}

// Monitor delay ceiling is enforced.
{
    let threw = false;
    try {
        new RecorderEngine({monitorDelay: MAX_MONITOR_DELAY + 1});
    } catch { threw = true; }
    check('monitor delay above 2400 frames is rejected', threw);

    const ok = new RecorderEngine({monitorDelay: MAX_MONITOR_DELAY});
    check('monitor delay of exactly 2400 frames is accepted',
        ok.monitorDelay === MAX_MONITOR_DELAY);
}

// Zero-frame capture does not corrupt counters or create a partial take.
{
    const engine = new RecorderEngine({monitorDelay});
    const before = engine.captureFrame;
    const mon = engine.processCapture(new Float64Array(0));
    check('zero-frame capture yields zero monitor frames and no counter drift',
        mon[0].length === 0 && engine.captureFrame === before && engine.outputFrame === before);
}

// Archived reverb WAV is 24 kHz stereo PCM16 and longer than the dry interval.
{
    const engine = new RecorderEngine({monitorDelay});
    engine.startTake({settings, roomId: 'a', impulse, durationSeconds: 1, id: 'z'});
    engine.processCapture(strikeFrames(ENGINE_RATE, 100));
    const take = engine.takes[0];
    const wav = decodePcm16Wav(take.archived.reverbWav);
    check('archived reverb is 24 kHz stereo PCM16 with full tail',
        wav.sampleRate === ENGINE_RATE && wav.channelCount === 2
        && wav.frames > take.dryCodes.length,
        `frames=${wav.frames} dry=${take.dryCodes.length}`);
}

console.log(failures === 0 ? '\nENGINE TESTS PASSED' : `\n${failures} FAILED`);
process.exit(failures ? 1 : 0);
