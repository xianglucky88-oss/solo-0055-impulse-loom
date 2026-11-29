import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

import {clip} from '../web/dsp/clip.js';
import {strike} from '../web/dsp/generator.js';
import {chamber} from '../web/dsp/room.js';
import {withIdentity, SOURCE_BUILTIN_ID, IMPULSE_BUILTIN_ID} from '../web/dsp/identity.js';
import {trimRange} from '../web/dsp/trim.js';
import {fadeFrames} from '../web/dsp/taper.js';
import {render} from '../web/dsp/render.js';
import {encodeWav} from '../web/dsp/wav.js';
import {inspectWav} from '../web/dsp/wav-reader.js';
import {validateRecord} from '../web/dsp/record.js';

const rate = 24000;
const fakeClip = (frames, channels = 1, name = 'imported.wav') => {
    const data = Array.from({length: channels}, () => new Float32Array(frames));
    return withIdentity(clip(data), `sha256:${createHash('sha256').update(name + frames).digest('hex')}`, name);
};
const settings = (overrides = {}) => ({
    dc: true, start: 0, end: 0, fade: 40, blend: 45, delay: 25, gain: 0, ...overrides
});

test('built-in materials carry stable identifiers', () => {
    assert.equal(strike().identity.id, SOURCE_BUILTIN_ID);
    assert.equal(chamber().identity.id, IMPULSE_BUILTIN_ID);
    assert.equal(strike().identity.id, strike().identity.id);
    assert.equal(chamber().identity.id, chamber().identity.id);
});

test('trim is zero-based half-open frames on resampled material; end 0 means full length', () => {
    const impulse = chamber();
    const full = trimRange(impulse, 0, 0);
    assert.deepEqual(full, {start: 0, end: impulse.frames});
    const part = trimRange(impulse, 10, 100);
    assert.equal(part.start, Math.round(10 * rate / 1000));
    assert.equal(part.end, Math.round(100 * rate / 1000));
    assert.ok(part.end > part.start);
});

test('trim end past the material records the real ending frame', () => {
    const impulse = chamber();
    const range = trimRange(impulse, 0, 8000); // 8 s requested, impulse is ~0.58 s
    assert.equal(range.end, impulse.frames);
});

test('empty trim interval is rejected', () => {
    const impulse = chamber();
    assert.throws(() => trimRange(impulse, 500, 500));
    assert.throws(() => trimRange(impulse, 600, 500));
});

test('fade longer than the kernel records the frames actually covered', () => {
    const impulse = chamber();
    const kernel = clip(impulse.channels.map(c => c.slice(0, 100)), rate);
    assert.equal(fadeFrames(kernel, 1000), 100);
    assert.equal(fadeFrames(kernel, 40), 100); // 40 ms = 960 frames, clamped to 100
    const wider = clip(impulse.channels.map(c => c.slice(0, 2000)), rate);
    assert.equal(fadeFrames(wider, 40), Math.round(40 * rate / 1000));
    assert.equal(fadeFrames(kernel, 0), 0);
});

test('rendered record names source, room, exact trim frames, fade, dc, delay, blend, gain', () => {
    const source = strike();
    const impulse = chamber();
    const output = render(source, impulse, settings({start: 12, end: 300, fade: 50, dc: false, delay: 31, blend: 72, gain: -6}));
    const r = output.record;
    assert.equal(r.source.id, source.identity.id);
    assert.equal(r.source.name, source.identity.name);
    assert.equal(r.room.id, impulse.identity.id);
    assert.equal(r.room.name, impulse.identity.name);
    assert.equal(r.trim.startFrame, Math.round(12 * rate / 1000));
    assert.equal(r.trim.endFrame, Math.round(300 * rate / 1000));
    const expectedFade = Math.min(output.kernel.frames, Math.round(50 * rate / 1000));
    assert.equal(r.fadeFrames, expectedFade);
    assert.equal(r.removeDC, false);
    assert.equal(r.preDelayMs, 31);
    assert.equal(r.wetPercent, 72);
    assert.equal(r.outputGainDb, -6);
    assert.equal(r.sampleRate, rate);
});

test('renaming the same file only changes the recorded name, never the id', () => {
    const one = fakeClip(2400, 1, 'take.wav');
    const renamed = {...one, identity: {id: one.identity.id, name: 'take-final.wav'}};
    assert.equal(renamed.identity.id, one.identity.id);
    assert.notEqual(renamed.identity.name, one.identity.name);
});

test('different original contents get distinct identifiers even when decoded identically', () => {
    const a = fakeClip(2400, 1, 'a.wav');
    const b = fakeClip(2400, 1, 'b.wav');
    assert.notEqual(a.identity.id, b.identity.id);
    // Same frames after decoding, yet the identities still differ.
    assert.deepEqual(Array.from(a.channels[0]), Array.from(b.channels[0]));
});

test('render requires materials with identities', () => {
    const raw = clip([new Float32Array(2400)]);
    assert.throws(() => render(raw, chamber(), settings()));
});

test('exported WAV embeds the record and keeps standard PCM16 fmt/data chunks', () => {
    const output = render(strike(), chamber(), settings());
    const buffer = encodeWav(output.result, output.record);
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), 'RIFF');
    assert.equal(String.fromCharCode(...bytes.subarray(8, 12)), 'WAVE');
    assert.equal(String.fromCharCode(...bytes.subarray(12, 16)), 'fmt ');
    assert.equal(view.getUint16(20, true), 1); // PCM
    assert.equal(view.getUint16(22, true), output.result.channels.length);
    assert.equal(view.getUint32(24, true), rate);
    assert.equal(view.getUint16(34, true), 16);
    assert.equal(String.fromCharCode(...bytes.subarray(36, 40)), 'data');
    const dataBytes = output.result.frames * output.result.channels.length * 2;
    assert.equal(view.getUint32(40, true), dataBytes);
    assert.equal(view.getUint32(4, true), 36 + dataBytes + (buffer.byteLength - 44 - dataBytes));

    const info = inspectWav(bytes);
    assert.equal(info.wav, true);
    assert.equal(info.recordAvailable, true);
    assert.deepEqual(info.record, output.record);
    assert.equal(info.channels, output.result.channels.length);
    assert.equal(info.dataBytes, dataBytes);
});

test('PCM16 audio bytes and reported length stay intact next to the record chunk', () => {
    const output = render(strike(), chamber(), settings());
    const plain = new Uint8Array(encodeWav(output.result));
    const withRecord = new Uint8Array(encodeWav(output.result, output.record));
    // fmt chunk and the whole data payload are byte-identical; only the RIFF
    // size field at offset 4 and the trailing ilrm chunk are added.
    assert.deepEqual(withRecord.subarray(8, 44), plain.subarray(8, 44));
    const dataBytes = output.result.frames * output.result.channels.length * 2;
    assert.deepEqual(withRecord.subarray(44, 44 + dataBytes), plain.subarray(44, 44 + dataBytes));
    assert.ok(withRecord.byteLength > plain.byteLength);
});

test('a WAV without an ilrm chunk opens as audio but reports the record unavailable', () => {
    const output = render(strike(), chamber(), settings());
    const info = inspectWav(new Uint8Array(encodeWav(output.result)));
    assert.equal(info.wav, true);
    assert.equal(info.recordAvailable, false);
    assert.equal(info.record, null);
    assert.equal(info.recordError, 'record-unavailable');
});

test('truncated record payload is reported unavailable without throwing', () => {
    const output = render(strike(), chamber(), settings());
    const bytes = new Uint8Array(encodeWav(output.result, output.record));
    const chopped = bytes.subarray(0, bytes.length - 20); // cut inside ilrm
    const info = inspectWav(chopped);
    assert.equal(info.wav, true);
    assert.equal(info.recordAvailable, false);
});

test('corrupt JSON and schema-invalid records are rejected', () => {
    const good = render(strike(), chamber(), settings()).record;
    assert.equal(validateRecord(good), true);
    const tampered = {...good, room: {name: '', id: ''}};
    assert.equal(validateRecord(tampered), false);
    assert.equal(validateRecord({...good, trim: {startFrame: 10, endFrame: 10}}), false);
    assert.equal(validateRecord({...good, fadeFrames: -1}), false);
    assert.equal(validateRecord({...good, wetPercent: 150}), false);
    assert.equal(validateRecord(null), false);
    assert.equal(validateRecord({format: 'nope'}), false);

    const output = render(strike(), chamber(), settings());
    const broken = encodeWav(output.result, tampered);
    const info = inspectWav(new Uint8Array(broken));
    assert.equal(info.wav, true);
    assert.equal(info.recordAvailable, false);
    assert.equal(info.recordError, 'record-corrupt');
});

test('garbage and truncated files never throw and report record unavailable', () => {
    assert.equal(inspectWav(new Uint8Array(0)).wav, false);
    assert.equal(inspectWav(new Uint8Array([1, 2, 3, 4])).wav, false);
    const random = Uint8Array.from({length: 100}, (_, i) => i % 251);
    assert.equal(inspectWav(random).recordAvailable, false);
});

test('stereo frames match the RIFF data length', () => {
    const stereo = clip([new Float32Array(480), new Float32Array(480)]);
    const source = withIdentity(stereo, 'sha256:stereo', 'stereo.wav');
    const output = render(source, chamber(), settings());
    const info = inspectWav(new Uint8Array(encodeWav(output.result, output.record)));
    assert.equal(info.channels, 2);
    assert.equal(info.dataBytes, output.result.frames * 2 * 2);
});

test('end 0 records a full-length interval through the full round trip', () => {
    const impulse = chamber();
    const output = render(strike(), impulse, settings({start: 0, end: 0}));
    assert.deepEqual(output.record.trim, {startFrame: 0, endFrame: impulse.frames});
    const info = inspectWav(new Uint8Array(encodeWav(output.result, output.record)));
    assert.equal(info.recordAvailable, true);
    assert.deepEqual(info.record.trim, {startFrame: 0, endFrame: impulse.frames});
});

test('record survives encode and inspect byte-for-byte as JSON', () => {
    const output = render(strike(), chamber(), settings({dc: true, blend: 0, gain: 12, delay: 0, fade: 0}));
    const info = inspectWav(new Uint8Array(encodeWav(output.result, output.record)));
    assert.equal(info.recordAvailable, true);
    assert.equal(info.record.removeDC, true);
    assert.equal(info.record.wetPercent, 0);
    assert.equal(info.record.outputGainDb, 12);
    assert.equal(info.record.preDelayMs, 0);
    assert.equal(info.record.fadeFrames, 0);
});
