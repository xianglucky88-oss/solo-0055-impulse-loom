// Spec acceptance suite for the looping A/B audition and matched delivery.
// Run with: node --test test/audition.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import {clip,rate} from '../web/dsp/clip.js';
import {render, selectionOf} from '../web/dsp/render.js';
import {resolveWindow, windowStats, matchLevels, scaleClip, deliverMatch} from '../web/dsp/match.js';
import {createAudition, renderBlock, selectSide, auditionFrame, pairAt, weightAt, fadeFrames} from '../web/dsp/loop.js';
import {nextConfirmed} from '../web/dsp/selection.js';
import {measure} from '../web/dsp/measure.js';
import {encodeWav} from '../web/dsp/wav.js';
import {pcm16} from '../web/dsp/pcm16.js';

const S = 24000;

function sourceClip(frames = S, amp = 0.5) {
    const a = new Float32Array(frames), b = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
        a[i] = Math.sin(2 * Math.PI * 440 * i / S) * amp;
        b[i] = Math.sin(2 * Math.PI * 660 * i / S) * amp * 0.5;
    }
    return clip([a, b]);
}
const impulseTiny = () => clip([new Float32Array([1])]);
const peakOf = arr => { let p = 0; for (const v of arr) p = Math.max(p, Math.abs(v)); return p; };
const channelPeak = c => peakOf(c.channels.flatMap(ch => Array.from(ch)));

// ---------------------------------------------------------------- intervals

test('interval is half-open and end 0 means full length', () => {
    assert.deepEqual(resolveWindow(clip([new Float32Array(10)]), 0, 0), {start: 0, end: 10, frames: 10});
    const part = resolveWindow(clip([new Float32Array(200)]), 2, 5); // 2..5 ms @24k
    assert.equal(part.start, 48);
    assert.equal(part.end, 120);
});

test('interval excludes its end frame', () => {
    const c = clip([new Float32Array([1, 2, 3, 4, 5])]);
    const stats = windowStats(c, {start: 1, end: 4});
    assert.equal(stats.frames, 3);
    assert.equal(stats.peak, 4);
});

test('RMS spans every frame and every channel', () => {
    const c = clip([new Float32Array([.6, .6]), new Float32Array([.2, .2])]);
    const stats = windowStats(c, {start: 0, end: 2});
    assert.ok(Math.abs(stats.rms - Math.sqrt(0.2)) < 1e-6);
});

// ---------------------------------------------------------------- matching

test('short side is zero padded to the longer length for RMS', () => {
    const level = matchLevels(
        clip([new Float32Array([.5, .5, .5, .5])]), {start: 0, end: 4},
        clip([new Float32Array([.5, .5])]), {start: 0, end: 2});
    assert.ok(Math.abs(level.dryRms - 0.5) < 1e-6);
    assert.ok(Math.abs(level.wetRms - Math.sqrt(0.5 / 4)) < 1e-6);
});

test('only the louder side is scaled down, to the quieter RMS', () => {
    const level = matchLevels(
        clip([new Float32Array([1, 1, 1, 1])]), {start: 0, end: 4},
        clip([new Float32Array([.25, .25, .25, .25])]), {start: 0, end: 4});
    assert.equal(level.wetGain, 1);
    assert.equal(level.dryGain, 0.25);
    assert.equal(level.ratio, 0.25);
    assert.ok(Math.abs(level.dryRms * level.dryGain - level.wetRms * level.wetGain) < 1e-6);
});

test('attenuation is one scalar, preserving waveform shape', () => {
    const level = matchLevels(
        clip([new Float32Array([0.1, 0.9, -0.4, 0.2])]), {start: 0, end: 4},
        clip([new Float32Array([0.05, 0.05, 0.05, 0.05])]), {start: 0, end: 4});
    const scaled = scaleClip(clip([new Float32Array([0.1, 0.9, -0.4, 0.2])]), level.dryGain);
    assert.ok(Math.abs(scaled.channels[0][1] / 0.9 - scaled.channels[0][0] / 0.1) < 1e-5);
});

test('a silent side means no match; both sides keep manual level', () => {
    for (const [dry, wet, silent] of [
        [clip([new Float32Array([1, 1, 1, 1])]), clip([new Float32Array(4)]), 'mix'],
        [clip([new Float32Array(4)]), clip([new Float32Array([1, 1, 1, 1])]), 'source'],
        [clip([new Float32Array(4)]), clip([new Float32Array(4)]), 'source'],
    ]) {
        const level = matchLevels(dry, {start: 0, end: 4}, wet, {start: 0, end: 4});
        assert.equal(level.matchable, false);
        assert.equal(level.dryGain, 1);
        assert.equal(level.wetGain, 1);
        assert.equal(level.silent, silent);
    }
});

test('mix RMS is measured after manual gain, before matching', () => {
    const gain = 10 ** (6 / 20);
    const dry = sourceClip(200, 0.2);
    const wet = clip([dry.channels[0].map(v => v * gain)]);
    const dryMono = clip([dry.channels[0]]);
    const level = matchLevels(dryMono, {start: 0, end: 200}, wet, {start: 0, end: 200});
    assert.ok(Math.abs(level.wetRms / level.dryRms - gain) < 1e-6);
    assert.equal(level.dryGain, 1);
    assert.ok(Math.abs(level.wetGain - 1 / gain) < 1e-6);
});

test('delivery applies the match gain to the whole mix', () => {
    const dry = clip([new Float32Array([0.2, 0.2, 0, 0])]);
    const wet = clip([new Float32Array([1, 0.5, -1, 0.25])]); // clearly louder
    const out = deliverMatch(dry, wet, {sourceStart: 0, sourceEnd: 4, mixStart: 0, mixEnd: 4});
    assert.ok(out.level.wetGain < 1);
    for (let i = 0; i < 4; i++) assert.ok(Math.abs(out.result.channels[0][i] - wet.channels[0][i] * out.level.wetGain) < 1e-6);
    // after scaling, both sides share one RMS
    assert.ok(Math.abs(out.level.dryRms - out.level.wetRms * out.level.wetGain) < 1e-6);
});

test('lighter mix and single silent side deliver at manual gain', () => {
    const dry = clip([new Float32Array([1, 1, 1, 1])]);
    const quiet = clip([new Float32Array([0.1, 0.1, 0.1, 0.1])]);
    const quietOut = deliverMatch(dry, quiet, {sourceStart: 0, sourceEnd: 4, mixStart: 0, mixEnd: 4});
    assert.equal(quietOut.level.wetGain, 1);
    for (let i = 0; i < 4; i++) assert.equal(quietOut.result.channels[0][i], quiet.channels[0][i]);
    const silent = clip([new Float32Array(4)]);
    const silentOut = deliverMatch(dry, silent, {sourceStart: 0, sourceEnd: 4, mixStart: 0, mixEnd: 4});
    assert.equal(silentOut.level.matchable, false);
    for (let i = 0; i < 4; i++) assert.equal(silentOut.result.channels[0][i], 0);
});

test('out-of-bounds interval frames are padded with zeros, not dropped', () => {
    const dry = clip([new Float32Array([1, 1])]);
    const wet = clip([new Float32Array([1, 1])]);
    const level = matchLevels(dry, {start: 0, end: 8}, wet, {start: 0, end: 8});
    assert.ok(Math.abs(level.dryRms - Math.sqrt(2 / 8)) < 1e-6);
});

// ---------------------------------------------------------------- loop

test('zero points align: audition frame 0 is each interval head', () => {
    const st = createAudition({
        dry: clip([new Float32Array([9, 9, 1, 2, 3])]), dryWindow: {start: 2, end: 5},
        wet: clip([new Float32Array([9, 9, 10, 20, 30])]), wetWindow: {start: 2, end: 5}});
    assert.deepEqual(pairAt(st, 0), {dry: [1], wet: [10]});
    assert.deepEqual(pairAt(st, 1), {dry: [2], wet: [20]});
    assert.deepEqual(pairAt(st, 3), {dry: [1], wet: [10]}); // wrap to head
});

test('shorter side is zero padded to the longer period and both restart at head', () => {
    const st = createAudition({
        dry: clip([new Float32Array([1, 2, 3, 4])]), dryWindow: {start: 0, end: 4},
        wet: clip([new Float32Array([10, 20])]), wetWindow: {start: 0, end: 2}});
    assert.equal(st.period, 4);
    assert.deepEqual(pairAt(st, 2).wet, [0]);
    assert.deepEqual(pairAt(st, 3).wet, [0]);
    assert.deepEqual(pairAt(st, 4).wet, [10]);
    assert.deepEqual(pairAt(st, 4).dry, [1]);
});

test('loop runs at the original 24 kHz rate', () => {
    const st = createAudition({dry: sourceClip(10), dryWindow: {start: 0, end: 10}, wet: sourceClip(10), wetWindow: {start: 0, end: 10}});
    assert.equal(st.sampleRate, rate);
    const block = renderBlock(st, 5);
    assert.equal(block.sampleRate, rate);
    assert.equal(block.frames, 5);
});

// ---------------------------------------------------------------- switching

const fixture = (n = 4) => createAudition({
    dry: clip([new Float32Array([1, 2, 3, 4].slice(0, n))]), dryWindow: {start: 0, end: n},
    wet: clip([new Float32Array([10, 20, 30, 40].slice(0, n))]), wetWindow: {start: 0, end: n}, target: 'dry'});

test('switch starts at the next frame to deliver and continues phase', () => {
    const st = fixture();
    renderBlock(st, 2);
    assert.equal(st.sent, 2);
    selectSide(st, 'wet');
    assert.equal(st.fade.start, 2);
    assert.deepEqual(auditionFrame(st, 2), [3]); // continuous with dry frame 1
});

test('the 480th frame after a switch is exactly the target same-phase sample', () => {
    const st = fixture();
    renderBlock(st, 6);            // sent=6 (period 4 -> unit 2)
    selectSide(st, 'wet');
    const last = st.fade.start + fadeFrames - 1;
    assert.equal(last, 6 + 479);
    const target = pairAt(st, last).wet;
    assert.deepEqual(auditionFrame(st, last), target);
    assert.notEqual(last % 4, 0);                // landed on a non-head frame
    assert.equal(target[0], [10, 20, 30, 40][last % 4]); // the same-phase sample
    assert.notDeepEqual(auditionFrame(st, last - 1), target); // still blending just before
});

test('crossfade weights are monotone from the last delivered weight to target', () => {
    const st = fixture();
    selectSide(st, 'wet');
    let prev = 1;
    for (let off = 0; off < fadeFrames; off++) {
        const w = weightAt(st, st.fade.start + off);
        assert.ok(w <= prev + 1e-12);
        prev = w;
    }
    assert.equal(weightAt(st, st.fade.start + fadeFrames - 1), 0);
});

test('switching across a loop wrap keeps the phase', () => {
    const st = createAudition({
        dry: clip([new Float32Array([1, 2, 3])]), dryWindow: {start: 0, end: 3},
        wet: clip([new Float32Array([10, 20, 30])]), wetWindow: {start: 0, end: 3}});
    renderBlock(st, 3);            // exactly one period
    selectSide(st, 'wet');
    const last = st.fade.start + fadeFrames - 1;
    assert.deepEqual(pairAt(st, last).wet, [((last % 3) === 0) ? 10 : ((last % 3) === 1 ? 20 : 30)]);
    assert.deepEqual(auditionFrame(st, last), pairAt(st, last).wet); // interval head replay is audible
});

test('re-switch before settling continues from the current weight', () => {
    const st = fixture();
    selectSide(st, 'wet');
    renderBlock(st, 100);
    const before = weightAt(st, 99);
    selectSide(st, 'dry');
    assert.ok(Math.abs(st.fade.from - before) < 1e-12);
    assert.ok(Math.abs(weightAt(st, st.fade.start - 1) - before) < 1e-12);
});

test('crossfade peaks never exceed P and jumps stay within max same-frame jump + P/128', () => {
    const n = 4000;
    const dry = new Float32Array(n), wet = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        dry[i] = Math.sin(i * 0.7) * (i % 97 === 0 ? 1 : 0.3);
        wet[i] = Math.sin(i * 1.3 + 0.5) * (i % 89 === 0 ? 0.9 : 0.2);
    }
    const st = createAudition({dry: clip([dry]), dryWindow: {start: 0, end: n}, wet: clip([wet]), wetWindow: {start: 0, end: n}});
    const P = Math.max(peakOf(dry), peakOf(wet));
    // Largest jump between same-frame pairs, including the loop wrap.
    let maxJump = 0;
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        maxJump = Math.max(maxJump, Math.abs(dry[j] - dry[i]), Math.abs(wet[j] - wet[i]));
    }

    let seed = 20261129;
    const rand = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
    let output = [];
    for (let k = 0; k < 80; k++) {
        if (rand() < 0.5) selectSide(st, k % 2 ? 'dry' : 'wet');
        const block = renderBlock(st, 37).channels[0];
        output.push(...block);
    }
    for (const v of output) assert.ok(Math.abs(v) <= P + 1e-6, `peak ${v} > P ${P}`);
    for (let i = 1; i < output.length; i++) {
        assert.ok(Math.abs(output[i] - output[i - 1]) <= maxJump + P / 128 + 1e-6);
    }
});

test('over-range pre-match proof: wrap, non-head switch, and settled head replay', () => {
    // The raw (pre-match) mix overflows >1. Matching scales it below P. The loop
    // must respect P and the jump bound across a wrap and a re-switch before
    // settling, and the settled sample must reveal the interval-head replay.
    const n = 613;
    const base = i => Math.sin(2 * Math.PI * 7 * i / n);
    const dry = new Float32Array(n), wet = new Float32Array(n);
    for (let i = 0; i < n; i++) { dry[i] = base(i); wet[i] = 2.3 * base(i) + 0.01; }

    const level = matchLevels(clip([dry]), {start: 0, end: n}, clip([wet]), {start: 0, end: n});
    assert.ok(level.wetGain < 1);                 // over-range mix gets attenuated
    assert.ok(level.P < 1.01);                    // matched peak is back near the source peak
    const matchedWet = new Float32Array(scaleClip(clip([wet]), level.wetGain).channels[0]);
    const dryPeak = peakOf(dry), wetPeak = peakOf(matchedWet);
    const P = Math.max(dryPeak, wetPeak);
    let maxJump = 0;
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        maxJump = Math.max(maxJump, Math.abs(dry[j] - dry[i]), Math.abs(matchedWet[j] - matchedWet[i]));
    }

    const st = createAudition({
        dry: clip([dry]), dryWindow: {start: 0, end: n},
        wet: clip([matchedWet]), wetWindow: {start: 0, end: n}, target: 'dry'});
    renderBlock(st, 200);              // sent = 200: a non-head position
    selectSide(st, 'wet');            // 200 .. 679 crosses the wrap at 613
    renderBlock(st, 100);             // sent = 300, still mid-ramp before the wrap
    selectSide(st, 'dry');            // re-switch before settling
    let prev;
    for (let k = 0; k < 40; k++) {
        const block = renderBlock(st, 97).channels[0]; // several blocks cross the wrap
        for (const v of block) assert.ok(Math.abs(v) <= P + 1e-6);
        if (prev !== undefined) assert.ok(Math.abs(block[0] - prev) <= maxJump + P / 128 + 1e-6);
        for (let i = 1; i < block.length; i++) assert.ok(Math.abs(block[i] - block[i - 1]) <= maxJump + P / 128 + 1e-6);
        prev = block[block.length - 1];
    }

    // Settled sample after a switch that crosses the wrap: choose a start so the
    // 480th delivered frame lands exactly on the interval head, and that head is
    // distinguishable from the next phase sample.
    const st2 = createAudition({
        dry: clip([dry]), dryWindow: {start: 0, end: n},
        wet: clip([matchedWet]), wetWindow: {start: 0, end: n}, target: 'dry'});
    const start = n - fadeFrames + 1;     // start + (fadeFrames-1) = n -> head
    renderBlock(st2, start);
    assert.notEqual(start, 0);            // a non-head switch position
    selectSide(st2, 'wet');
    const settled = st2.fade.start + fadeFrames - 1; // the 480th delivered frame
    assert.equal(settled, n);                        // crossed the wrap
    const unit = settled % n;
    assert.equal(unit, 0);                           // landed on the interval head
    assert.equal(auditionFrame(st2, settled)[0], matchedWet[unit]);
    assert.notEqual(matchedWet[unit], matchedWet[unit + 1]); // head replay is distinguishable
});

// ---------------------------------------------------------------- confirmation delivery

function settingsWithDelay(delay) {
    return {start: 0, end: 0, fade: 0, blend: 50, delay, gain: 0, dc: false,
        sourceStart: 0, sourceEnd: 200, mixStart: 0, mixEnd: 400};
}

test('confirmed match scales the whole mix but keeps frame count and pre-delay', () => {
    const source = sourceClip(400);
    const impulse = clip([new Float32Array([1, .5])]);
    const settings = settingsWithDelay(10);
    const manual = render(source, impulse, settings, undefined);
    const confirmed = nextConfirmed(undefined, {type: 'confirm', selection: selectionOf(settings)});
    const matched = render(source, impulse, settings, confirmed);
    assert.equal(matched.result.frames, manual.manual.frames);
    const k = matched.level.wetGain;
    for (const [ch, m] of matched.result.channels.entries()) {
        for (let i = 0; i < m.length; i++) assert.ok(Math.abs(m[i] - manual.manual.channels[ch][i] * k) < 1e-5);
    }
    assert.equal(matched.metrics.map(m => m.over).join(), measure(matched.result).map(m => m.over).join());
});

test('inside the confirmed interval, the loop mix equals the whole film at the same frame', () => {
    const source = sourceClip(400);
    const impulse = clip([new Float32Array([1, .5])]);
    const settings = {start: 0, end: 0, fade: 0, blend: 50, delay: 10, gain: 0, dc: false,
        sourceStart: 50, sourceEnd: 250, mixStart: 50, mixEnd: 350};
    const confirmed = nextConfirmed(undefined, {type: 'confirm', selection: selectionOf(settings)});
    const matched = render(source, impulse, settings, confirmed);
    const st = createAudition({
        dry: matched.audition.dry, dryWindow: {start: settings.sourceStart, end: settings.sourceEnd},
        wet: matched.audition.wet, wetWindow: {start: settings.mixStart, end: settings.mixEnd}, target: 'wet'});
    const wetPeriod = settings.mixEnd - settings.mixStart;
    for (let k = 0; k < wetPeriod; k += 5) {
        const frame = auditionFrame(st, k);
        assert.equal(frame[0], matched.result.channels[0][settings.mixStart + k]);
        assert.equal(frame[1], matched.result.channels[1][settings.mixStart + k]);
    }
});

test('ordinary source playback stays at the original level', () => {
    const source = sourceClip(200, 0.2);
    const loud = sourceClip(200, 0.8); // mix louder
    const level = matchLevels(source, {start: 0, end: 200}, loud, {start: 0, end: 200});
    assert.equal(level.dryGain, 1);            // quieter side untouched
    const auditionDry = scaleClip(source, level.dryGain);
    for (const [ch, c] of auditionDry.channels.entries()) {
        for (let i = 0; i < c.length; i++) assert.equal(c[i], source.channels[ch][i]);
    }
});

// ---------------------------------------------------------------- re-render rules

test('same source with a new impulse keeps the confirmed interval', () => {
    const source = sourceClip(300);
    const impulse2 = clip([new Float32Array([1, .6, .2])]);
    const settings = {start: 0, end: 0, fade: 0, blend: 60, delay: 20, gain: 0, dc: false,
        sourceStart: 0, sourceEnd: 300, mixStart: 0, mixEnd: 500}; // mix window past the tail
    const confirmed = nextConfirmed(undefined, {type: 'confirm', selection: selectionOf(settings)});
    assert.deepEqual(nextConfirmed(confirmed, {type: 'impulse'}), confirmed);
    const out = render(source, impulse2, settings, confirmed);
    assert.ok(out.confirmed);
    assert.equal(out.result.frames, out.manual.frames);        // out-of-range padded, not extended
    assert.ok(Number.isFinite(out.level.wetGain));
});

test('changing render settings keeps confirmation; changing the interval drops it', () => {
    const confirmed = {sourceStart: 0, sourceEnd: 100, mixStart: 0, mixEnd: 100};
    assert.deepEqual(nextConfirmed(confirmed, {type: 'settings'}), confirmed);
    assert.deepEqual(nextConfirmed(confirmed, {type: 'impulse'}), confirmed);
    assert.equal(nextConfirmed(confirmed, {type: 'interval'}), undefined);
});

test('clearing the reference or replacing the source restores manual levels', () => {
    const confirmed = {sourceStart: 0, sourceEnd: 100, mixStart: 0, mixEnd: 100};
    assert.equal(nextConfirmed(confirmed, {type: 'clear'}), undefined);
    assert.equal(nextConfirmed(confirmed, {type: 'source'}), undefined);
    const out = render(sourceClip(100), impulseTiny(), {start:0,end:0,fade:0,blend:40,delay:0,gain:0,dc:false,sourceStart:0,sourceEnd:0,mixStart:0,mixEnd:0}, undefined);
    assert.equal(out.confirmed, false);
});

// ---------------------------------------------------------------- WAV + code values

test('WAV uses the matched mix: frame count and RIFF data length agree', () => {
    const source = sourceClip(100);
    const impulse = clip([new Float32Array([1, .5, .2])]);
    const settings = {start: 0, end: 0, fade: 0, blend: 40, delay: 30, gain: 0, dc: false,
        sourceStart: 0, sourceEnd: 100, mixStart: 0, mixEnd: 100};
    const confirmed = nextConfirmed(undefined, {type: 'confirm', selection: selectionOf(settings)});
    const out = render(source, impulse, settings, confirmed);
    const wav = encodeWav(out.result);
    const view = new DataView(wav);
    assert.equal(view.getUint32(40, true), out.result.frames * 2 * 2);
    assert.equal(wav.byteLength, 44 + out.result.frames * 2 * 2);
});

test('changing pre-delay changes attenuation; wet-tail codes distinguish matched from manual', () => {
    // Sustained tone from frame 100. A short mix window covering the onset plus
    // pre-delay shifts energy into/out of the window, so the measured mix RMS
    // (and therefore the attenuation) changes with the pre-delay.
    const src = new Float32Array(2000);
    for (let i = 100; i < 2000; i++) src[i] = Math.sin(2 * Math.PI * 300 * i / S) * 0.4;
    const source = clip([src, src.map(v => v * 0.5)]);
    const impulse = clip([new Float32Array([1, .5, .3, .2, .1])]);
    const base = {start: 0, end: 0, fade: 0, blend: 100, gain: 0, dc: false,
        sourceStart: 0, sourceEnd: 0, mixStart: 0, mixEnd: 48};
    const early = {...base, delay: 0}, late = {...base, delay: 10};

    const confEarly = nextConfirmed(undefined, {type: 'confirm', selection: selectionOf(early)});
    const confLate = nextConfirmed(undefined, {type: 'confirm', selection: selectionOf(late)});
    const outEarly = render(source, impulse, early, confEarly);
    const outLate = render(source, impulse, late, confLate);

    assert.ok(outEarly.level.wetGain < 1 && outLate.level.wetGain < 1); // mix louder -> attenuated
    assert.notEqual(outEarly.level.wetGain, outLate.level.wetGain);     // pre-delay changes the amount

    // Both versions: whole-film delivery (Play mix), peak/overrange report,
    // and the WAV geometry must all follow the matched mix.
    for (const out of [outEarly, outLate]) {
        assert.equal(out.confirmed, true);
        assert.equal(out.result.frames, out.manual.frames);            // full length, tail intact
        // The result is exactly the manual mix scaled by the match gain.
        for (let i = 0; i < out.result.frames; i++) {
            assert.ok(Math.abs(out.result.channels[0][i] - out.manual.channels[0][i] * out.level.wetGain) < 1e-5);
        }
        assert.deepEqual(out.metrics.map(m => m.over), measure(out.result).map(m => m.over));
        const wav = encodeWav(out.result);
        assert.equal(new DataView(wav).getUint32(40, true), out.result.frames * 2 * 2);
    }

    const firstNonZero = c => c.findIndex(v => v !== 0);
    assert.ok(firstNonZero(outLate.result.channels[0]) > firstNonZero(outEarly.result.channels[0]));
    assert.equal(firstNonZero(outLate.result.channels[0]) - firstNonZero(outEarly.result.channels[0]),
        Math.round(10 * S / 1000)); // the 10 ms pre-delay shift, in 24 kHz frames

    // Non-zero wet tail outside the [0,300) source interval: matched vs manual
    // code values differ, and the matched code is the manual code scaled by the
    // match gain.
    const manualLate = outLate.manual;
    let idx = -1;
    for (let i = 300; i < outLate.result.frames; i++) {
        if (Math.abs(manualLate.channels[0][i]) > 0.5) { idx = i; break; }
    }
    assert.ok(idx >= 0, 'expected a strong non-zero wet tail');
    assert.notEqual(pcm16(outLate.result.channels[0][idx]), pcm16(manualLate.channels[0][idx] * 1));
    assert.equal(pcm16(outLate.result.channels[0][idx]), pcm16(manualLate.channels[0][idx] * outLate.level.wetGain));
});

test('confirming a single-silent-side interval delivers at manual gain', () => {
    const source = clip([new Float32Array(100), new Float32Array(100)]); // silent reference
    const impulse = clip([new Float32Array([1, .2])]);
    const settings = {start: 0, end: 0, fade: 0, blend: 60, delay: 5, gain: 0, dc: false,
        sourceStart: 0, sourceEnd: 100, mixStart: 0, mixEnd: 110};
    const confirmed = nextConfirmed(undefined, {type: 'confirm', selection: selectionOf(settings)});
    const out = render(source, impulse, settings, confirmed);
    assert.equal(out.level.matchable, false);
    for (const [ch, c] of out.result.channels.entries()) {
        for (let i = 0; i < c.length; i++) assert.equal(c[i], out.manual.channels[ch][i]);
    }
});
