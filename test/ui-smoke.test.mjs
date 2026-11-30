import {test} from 'node:test';
import assert from 'node:assert/strict';

// Minimal DOM/Worker stubs so main.js's wiring can be exercised under Node.
// Not a browser emulator: it only covers the elements and calls main.js uses.

class FakeCanvas {
    constructor() { this.width = 620; this.height = 120; this.listeners = {}; }
    getContext() {
        return {
            clearRect() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
            set fillStyle(value) {}, set strokeStyle(value) {}, set lineWidth(value) {},
        };
    }
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
    removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] ?? []).filter(f => f !== fn); }
    setPointerCapture() {}
    getBoundingClientRect() { return {left: 0, width: 620}; }
}

class FakeElement {
    constructor(id) { this.id = id; this.textContent = ''; this.value = ''; this.disabled = false; this.files = []; }
    getContext() { return undefined; }
}

class FakeForm extends FakeElement {
    constructor(id, fields) {
        super(id);
        this.fields = fields;
        this.elements = {regions: {value: ''}};
    }
    get regionsValue() { return this.fields.get('regions'); }
}

function fieldStore(values, override = {}) {
    return {
        get(name) { return Object.hasOwn(override, name) ? override[name]() : (Object.hasOwn(values, name) ? String(values[name]) : null); },
        has(name) { return Object.hasOwn(values, name); },
    };
}

function installDom() {
    const controls = new FakeForm('controls', fieldStore({start: 0, end: 0, fade: 40, blend: 45, delay: 25, gain: 12}));
    const fixValues = {regions: '', ceiling: 0.9, minGain: 0.2, maxStep: 0.002};
    const fix = new FakeForm('fix', fieldStore(fixValues, {regions: () => fix.elements.regions.value}));
    const elements = new Map();
    for (const id of ['status','levels','peak-report','source-name','impulse-name','master-name','wet-play','download','download-float','dry-play','stop','clear-fix']) {
        elements.set(id, new FakeElement(id));
    }
    for (const id of ['source-file','impulse-file','handoff-file']) elements.set(id, new FakeElement(id));
    for (const id of ['source','impulse','wet']) elements.set(id, new FakeCanvas(id));
    elements.set('controls', controls);
    elements.set('fix', fix);
    const workers = [];
    class FakeWorker {
        constructor() { this.posted = []; workers.push(this); }
        postMessage(message) { this.posted.push(message); }
    }
    globalThis.document = {
        getElementById: id => elements.get(id),
        createElement: () => {
            const link = new FakeElement('a');
            link.click = () => { link.clicked = true; };
            return link;
        },
    };
    globalThis.Worker = FakeWorker;
    globalThis.FormData = class {
        constructor(form) { return {get: form.fields.get.bind(form.fields), has: form.fields.has.bind(form.fields)}; }
    };
    globalThis.URL = {createObjectURL: () => 'blob:stub', revokeObjectURL() {}};
    globalThis.Blob = class { constructor(parts) { this.parts = parts; } };
    return {elements, controls, fix, workers};
}

test('main.js wires render, handoff reopen, repair failure and success', async () => {
    const dom = installDom();
    await import('../web/main.js');
    const worker = dom.workers.at(0);
    assert.ok(worker.posted.length >= 1, 'initial render posted to worker');
    assert.match(dom.elements.get('status').textContent, /Rendering/);

    const {render} = await import('../web/dsp/render.js');
    const {strike} = await import('../web/dsp/generator.js');
    const {chamber} = await import('../web/dsp/room.js');
    const master = render(strike(), chamber(), {start: 0, end: 0, fade: 40, blend: 45, delay: 25, gain: 12, dc: false}).result;

    // Worker reply: master in, direct print built, transport enabled.
    worker.onmessage({data: {version: worker.posted.at(-1).version, master, kernel: undefined, metrics: undefined}});
    assert.equal(dom.elements.get('download').disabled, false);
    assert.equal(dom.elements.get('wet-play').disabled, false);
    assert.match(dom.elements.get('master-name').textContent, /frames/);

    // Locate the loudest frame; a one-frame region there cannot ramp in time.
    let hot = 0, best = 0;
    for (let i = 0; i < master.frames; i++) {
        for (const channel of master.channels) {
            if (Math.abs(channel[i]) > best) { best = Math.abs(channel[i]); hot = i; }
        }
    }
    dom.fix.elements.regions.value = `${hot}-${hot + 1}`;
    dom.fix.onsubmit({preventDefault() {}});
    assert.match(dom.elements.get('status').textContent, /Cannot produce a finished output/);
    assert.equal(dom.elements.get('download').disabled, false, 'previous print stays audible');

    // Successful repair: cover the whole overrange span with a wide region.
    let first = master.frames, last = 0;
    for (let i = 0; i < master.frames; i++) {
        for (const channel of master.channels) {
            if (Math.abs(channel[i]) > 0.9) { first = Math.min(first, i); last = Math.max(last, i); }
        }
    }
    dom.fix.elements.regions.value = `${Math.max(0, first - 3000)}-${Math.min(master.frames, last + 3000)}`;
    dom.fix.onsubmit({preventDefault() {}});
    assert.match(dom.elements.get('status').textContent, /Peak fix applied/);
    assert.match(dom.elements.get('peak-report').textContent, /ceiling/);
    assert.equal(dom.elements.get('download').disabled, false);

    // Clear regions restores the direct master print.
    dom.elements.get('clear-fix').onclick();
    assert.match(dom.elements.get('status').textContent, /cleared/);
    assert.equal(dom.elements.get('peak-report').textContent, '');

    // Reopen a handoff WAV: the file alone restores master, print and transport.
    const {encodeFloatWav} = await import('../web/dsp/wav.js');
    const {clip} = await import('../web/dsp/clip.js');
    const frames = 24000 * 9 + 11;
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) { left[i] = Math.sin(i / 21) * 1.4; right[i] = -Math.cos(i / 13) * 1.4; }
    const wav = encodeFloatWav(clip([left, right]));
    const handoff = dom.elements.get('handoff-file');
    handoff.files = [{name: 'handoff.wav', size: wav.byteLength, arrayBuffer: async () => wav}];
    await handoff.onchange({target: {files: handoff.files}});
    assert.match(dom.elements.get('status').textContent, /Handoff open · 24000 Hz · stereo/);
    assert.match(dom.elements.get('master-name').textContent, /^handoff\.wav · stereo float · 216011 frames$/);
    assert.equal(dom.elements.get('download').disabled, false);
    assert.equal(dom.elements.get('download-float').disabled, false);

    // Saving float uses the reopened master without re-render.
    dom.elements.get('download-float').onclick();
    assert.match(dom.elements.get('status').textContent, /float handoff WAV/);
});
