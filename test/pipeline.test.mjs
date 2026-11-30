// End-to-end pipeline check: worker-style render + confirmation lifecycle +
// loop playback state, exercised exactly as the browser modules do it.
import test from 'node:test';
import assert from 'node:assert/strict';

import {render, selectionOf} from '../web/dsp/render.js';
import {nextConfirmed} from '../web/dsp/selection.js';
import {createAudition, renderBlock, selectSide, auditionFrame, pairAt, fadeFrames} from '../web/dsp/loop.js';
import {strike} from '../web/dsp/generator.js';
import {chamber} from '../web/dsp/room.js';
import {measure} from '../web/dsp/measure.js';
import {encodeWav} from '../web/dsp/wav.js';

const baseSettings = () => ({start:0,end:0,fade:40,blend:45,delay:25,gain:0,dc:false,
  sourceStart:0,sourceEnd:0,mixStart:0,mixEnd:0});

function pipeline(source, impulse, settings, confirmed) {
    return render(source, impulse, settings, confirmed);
}

test('default render is manual and reports levels', () => {
    const out = pipeline(strike(), chamber(), baseSettings(), undefined);
    assert.equal(out.confirmed, false);
    assert.equal(out.result, out.manual);
    assert.equal(out.metrics.length, 2);
});

test('confirm -> matched mix; clearing -> manual; changing interval -> must reconfirm', () => {
    const source = strike(), impulse = chamber();
    const settings = baseSettings();
    let confirmed = undefined;
    let out = pipeline(source, impulse, settings, confirmed);
    const manualFrames = out.result.frames;

    // Confirm the full intervals.
    confirmed = nextConfirmed(confirmed, {type:'confirm', selection: selectionOf(settings)});
    out = pipeline(source, impulse, settings, confirmed);
    assert.equal(out.confirmed, true);
    assert.equal(out.result.frames, manualFrames);      // frame count preserved
    assert.ok(out.level.wetGain <= 1);

    // Editing the interval requires re-confirmation.
    confirmed = nextConfirmed(confirmed, {type:'interval'});
    out = pipeline(source, impulse, {...settings, mixStart:100}, confirmed);
    assert.equal(out.confirmed, false);
    assert.equal(out.result, out.manual);

    // Clearing the reference keeps manual delivery.
    confirmed = nextConfirmed(confirmed, {type:'clear'});
    out = pipeline(source, impulse, settings, confirmed);
    assert.equal(out.confirmed, false);
});

test('changing the room keeps the confirmed selection; the recalculation pads with zeros', () => {
    const source = strike();
    const settings = baseSettings();
    const confirmed = nextConfirmed(undefined, {type:'confirm', selection: selectionOf(settings)});
    const first = pipeline(source, chamber(), settings, confirmed);
    assert.equal(first.confirmed, true);
    // A different, longer impulse recomputes against the same selection; the
    // selection's mix window may now reach into the longer tail or past it,
    // which must be handled by zero padding rather than failing.
    const longer = chamber();
    const extended = {channels: longer.channels.map(c => {
        const out = new Float32Array(c.length + 4800); out.set(c); return out;
    }), sampleRate: 24000, frames: longer.frames + 4800};
    const tailSelection = {...selectionOf(settings), mixEnd: 100000}; // far past the clip
    const out = pipeline(source, extended, settings, nextConfirmed(undefined, {type:'confirm', selection: tailSelection}));
    assert.equal(out.confirmed, true);
    assert.equal(out.result.frames, out.manual.frames);
    assert.ok(out.level.wetGain > 0 && out.level.wetGain <= 1);
});

test('the loop state delivers identical frames to the confirmed film inside the interval', () => {
    const source = strike(), impulse = chamber();
    const settings = {...baseSettings(), sourceStart:0, sourceEnd:0,
        mixStart: 120, mixEnd: 360};
    const confirmed = nextConfirmed(undefined, {type:'confirm', selection: selectionOf(settings)});
    const out = pipeline(source, impulse, settings, confirmed);
    const st = createAudition({
        dry: out.audition.dry, dryWindow: {start: settings.sourceStart, end: source.frames},
        wet: out.audition.wet, wetWindow: {start: settings.mixStart, end: settings.mixEnd},
        target: 'wet'});
    const period = settings.mixEnd - settings.mixStart;
    for (let n = 0; n < period; n++) {
        const frame = auditionFrame(st, n);
        assert.equal(frame[0], out.result.channels[0][settings.mixStart + n]);
    }
});

test('loop switch lands exactly on the target same-phase frame after 480 frames', () => {
    const source = strike(), impulse = chamber();
    const settings = {...baseSettings(), sourceStart:0, sourceEnd:0, mixStart:0, mixEnd:300};
    const confirmed = nextConfirmed(undefined, {type:'confirm', selection: selectionOf(settings)});
    const out = pipeline(source, impulse, settings, confirmed);
    const st = createAudition({
        dry: out.audition.dry, dryWindow: {start:0,end:source.frames},
        wet: out.audition.wet, wetWindow: {start:0,end:300}, target:'dry'});
    // deliver some frames, switch, and check the settled frame is the mix's.
    const start = st.sent;
    selectSide(st, 'wet');
    const settled = auditionFrame(st, start + fadeFrames - 1);
    assert.deepEqual(settled, pairAt(st, start + fadeFrames - 1).wet);
});

test('WAV of the delivered mix has consistent geometry', () => {
    const source = strike(), impulse = chamber();
    const settings = baseSettings();
    const confirmed = nextConfirmed(undefined, {type:'confirm', selection: selectionOf(settings)});
    const out = pipeline(source, impulse, settings, confirmed);
    const wav = encodeWav(out.result);
    const view = new DataView(wav);
    assert.equal(view.getUint32(40, true), out.result.frames * out.result.channels.length * 2);
});
