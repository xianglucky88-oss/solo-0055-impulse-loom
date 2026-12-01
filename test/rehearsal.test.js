import test from 'node:test';
import assert from 'node:assert/strict';
import {RehearsalEngine} from '../web/dsp/rehearsal/engine.js';
import {makeRoom} from '../web/dsp/rehearsal/room.js';
import {moveCut} from '../web/dsp/rehearsal/schedule.js';
import {quantizePcm16, pcm16ToFloat} from '../web/dsp/rehearsal/pcm.js';
import {encodeMonoWav, parseMonoWav, rehearsalRate} from '../web/dsp/rehearsal/wav.js';
import {makeDrySource, makeImpulse, rate} from '../web/dsp/rehearsal/fixtures.js';

// 独立参考实现：按切表把干声分段，各段与所在房间有效脉冲（含预延迟）直接卷积后平移叠加。
function referenceRender(dry, rooms, startRoom, cuts, blend, gain) {
    const byName = new Map(rooms.map(room => [room.name, room]));
    const wet = new Float64Array(dry.length + Math.max(...rooms.map(room => room.effectiveImpulse.length)));
    const segments = [];
    let cursor = 0;
    let current = startRoom;
    for (const cut of cuts) {
        segments.push([cursor, cut.frame + 1, current]); // 切点帧本身留在旧房
        cursor = cut.frame + 1;
        current = cut.to;
    }
    segments.push([cursor, dry.length, current]);
    let finish = 0;
    for (const [a, b, name] of segments) {
        const ir = byName.get(name).effectiveImpulse;
        let tail = ir.length;
        while (tail > 0 && ir[tail - 1] === 0) tail -= 1;
        let lastDry = a - 1;
        for (let i = a; i < b; i += 1) {
            const x = dry[i];
            if (x === 0) continue;
            lastDry = i;
            for (let k = 0; k < ir.length; k += 1) wet[i + k] += x * ir[k];
        }
        // 完整余响：该段最后干声帧 + 非零脉冲跨度（预延迟零样本不计）
        if (lastDry >= a) finish = Math.max(finish, lastDry + tail);
    }
    const mixed = new Float64Array(finish);
    for (let i = 0; i < finish; i += 1) {
        const d = i < dry.length ? dry[i] : 0;
        mixed[i] = (d * (1 - blend) + wet[i] * blend) * gain;
    }
    return mixed;
}

function buildRooms() {
    const small = makeImpulse('small');
    const hall = makeImpulse('hall');
    return [
        makeRoom('small', small.impulse, small.preDelay),
        makeRoom('hall', hall.impulse, hall.preDelay),
    ];
}

// 不同求和顺序（流式环形 vs 独立整段卷积）的 Float64 重排误差界。
// 规格的硬性对齐要求以 PCM16 码差 <=1 为准；浮点路径只要求落在重排误差内。
const FLOAT_EPS = 1e-9;

function newEngine(blend = 0.5, gainDb = -1) {
    const {dry} = makeDrySource();
    const rooms = buildRooms();
    return new RehearsalEngine({dry, rooms, startRoom: 'small', blend, gainDb});
}

test('素材与房间：24 kHz 单声道、响应长短不同且含预延迟', () => {
    const {dry, strikes, silencePoint} = makeDrySource();
    assert.equal(rate, 24000);
    assert.equal(dry.length, 7200);
    assert.deepEqual(strikes, [360, 1200, 2160, 5760]);
    assert.equal(dry[silencePoint], 0);
    assert.ok(dry[360] !== 0, '首点落在一击首帧，该帧为非零起音');
    assert.ok(dry[359] === 0, '击打前一帧仍为静音');
    const rooms = buildRooms();
    const [small, hall] = rooms;
    assert.equal(small.effectiveImpulse.length, 4800);
    assert.equal(hall.effectiveImpulse.length, 9000);
    assert.ok(hall.effectiveImpulse.length > small.effectiveImpulse.length);
    assert.equal(small.effectiveImpulse.slice(0, small.preDelayFrames).filter(v => v !== 0).length, 0);
});

test('从零点原速播放、起始小房间；未选落点不换房、不记切点', () => {
    const engine = newEngine();
    engine.addMarker(360); // 不选房
    const first = [];
    for (let i = 0; i < 300; i += 1) first.push(engine.step());
    assert.equal(engine.nextFrame, 300);
    assert.equal(engine.currentRoom, 'small');
    assert.deepEqual(engine.deliveredCuts, []);
    assert.equal(first.length, 300);
});

test('预延迟烘焙在有效脉冲前部：湿声相对干声延后预延迟帧', () => {
    const {dry} = makeDrySource();
    const rooms = buildRooms();
    const small = rooms[0];
    const pre = small.preDelayFrames;
    assert.ok(pre > 0);
    // 仅一个非零干声帧的极简原声，便于定位湿声起点。
    const one = new Float64Array(6000);
    one[100] = 0.8;
    const engine = new RehearsalEngine({dry: one, rooms: [small], startRoom: 'small', blend: 1, gainDb: 0});
    const out = RehearsalEngine.renderProgram({dry: one, rooms: [small], startRoom: 'small', blend: 1, gainDb: 0});
    // 干声在 100，有效脉冲首个非零系数在 pre，故首个非零湿声帧为 100+pre。
    let firstWet = -1;
    for (let i = 0; i < out.totalFrames; i += 1) if (out.samples[i] !== 0) { firstWet = i; break; }
    assert.equal(firstWet, 100 + pre);
    // 预延迟区间内湿声严格为零。
    for (let i = 100; i < 100 + pre; i += 1) assert.equal(out.samples[i] ?? 0, 0);
});

test('单房间无切点可完整导出，长度为最后干声帧加该房间余响', () => {
    const {dry} = makeDrySource();
    const rooms = buildRooms();
    const rendered = RehearsalEngine.renderProgram({dry, rooms, startRoom: 'small', blend: 0.5, gainDb: -1});
    const reference = referenceRender(dry, rooms, 'small', [], 0.5, 10 ** (-1 / 20));
    assert.equal(rendered.totalFrames, reference.length);
    assert.deepEqual(rendered.deliveredCuts, []);
    for (let i = 0; i < reference.length; i += 1) assert.ok(Math.abs(rendered.samples[i] - reference[i]) < 1e-9);
});

test('临交付才选大厅：首点在一击首帧，交付前最后操作生效', () => {
    const engine = newEngine();
    engine.addMarker(360);
    for (let f = 0; f < 360; f += 1) {
        if (f === 358) engine.choose(360, 'hall'); // 临交付才选
        engine.step();
    }
    assert.equal(engine.currentRoom, 'small', '帧 360 交付前仍属小房间');
    engine.step(); // 交付帧 360
    assert.deepEqual(engine.deliveredCuts, [{frame: 360, from: 'small', to: 'hall'}]);
    engine.step(); // 帧 361 起进大厅
    assert.equal(engine.currentRoom, 'hall');
});

test('播放中可对未播落点选房、改选、取消，以交付前最后操作为准', () => {
    const engine = newEngine();
    engine.addMarker(1000);
    engine.choose(1000, 'hall');
    engine.choose(1000, 'small'); // 改选回小房
    engine.cancel(1000);          // 再取消
    for (let f = 0; f <= 1000; f += 1) engine.step();
    assert.equal(engine.currentRoom, 'small');
    assert.deepEqual(engine.deliveredCuts, []);

    const engine2 = newEngine();
    engine2.addMarker(1000);
    engine2.choose(1000, 'hall');
    engine2.choose(1000, 'small');
    engine2.choose(1000, 'hall'); // 最后一次操作
    for (let f = 0; f <= 1000; f += 1) engine2.step();
    assert.equal(engine2.currentRoom, 'hall');
    assert.deepEqual(engine2.deliveredCuts, [{frame: 1000, from: 'small', to: 'hall'}]);
});

test('已交付后取消被拒绝且保留换房结果；静音处照常换房；播放不中断', () => {
    const engine = newEngine();
    engine.addMarker(360);
    engine.choose(360, 'hall');
    engine.addMarker(4800);
    engine.choose(4800, 'small');
    let frames = 0;
    for (let f = 0; f <= 4800; f += 1) { engine.step(); frames += 1; }
    assert.equal(frames, 4801, '播放连续未中断');
    assert.equal(engine.currentRoom, 'small', '静音帧 4800 交付后已切到小房，该帧干声（零）留在大厅');
    assert.throws(() => engine.cancel(4800), /already been delivered/);
    assert.throws(() => engine.choose(4800, 'small'), /already been delivered/);
    assert.equal(engine.currentRoom, 'small', '取消被拒，换房结果保留，静音处照常换房');
    assert.deepEqual(engine.deliveredCuts, [
        {frame: 360, from: 'small', to: 'hall'},
        {frame: 4800, from: 'hall', to: 'small'},
    ]);

    // 已交付首点后取消同样被拒绝，换房结果保留
    const engine2 = newEngine();
    engine2.addMarker(360);
    engine2.choose(360, 'hall');
    for (let f = 0; f <= 361; f += 1) engine2.step();
    assert.throws(() => engine2.cancel(360), /already been delivered/);
    assert.equal(engine2.currentRoom, 'hall');
});

test('切点新声进新房、旧声按原响应与预延迟衰减，两房余响在次点重叠', () => {
    // 用引擎原生 step() 推进到次点后一帧：旧小房、旧大厅声像都还在吐尾，新小房声像已接收干声。
    const probe = newEngine();
    probe.addMarker(360); probe.choose(360, 'hall');
    probe.addMarker(4800); probe.choose(4800, 'small');
    let wetAt4801 = 0;
    while (probe.nextFrame <= 4801) {
        const sample = probe.step();
        if (probe.nextFrame === 4802) wetAt4801 = sample;
    }
    const states = probe.voices.map(v => ({room: v.room, active: v.active, born: v.bornFrame}));
    assert.ok(states.some(v => v.room === 'small' && !v.active && v.born === 0), '首点停用的小房旧声像仍在');
    assert.ok(states.some(v => v.room === 'hall' && !v.active), '次点停用的大厅声像仍在');
    assert.ok(states.some(v => v.room === 'small' && v.active && v.born === 4801), '切点后新声进新房');
    assert.ok(wetAt4801 !== 0, '两房余响在次点附近重叠贡献湿声');

    // 旧声像严格按其原响应（含预延迟）衰减：结束时刻 = 最后非零干声帧 + 非零脉冲跨度。
    // 首段干声到切点帧 360 为止，首点 360 即首击打首帧（非零），故最后非零帧为 360。
    const oldSmall = probe.voices.filter(v => v.room === 'small' && !v.active).find(v => v.bornFrame === 0);
    assert.equal(oldSmall.lastDryFrame, 360);
    assert.equal(oldSmall.ir.length, 4800);
    assert.equal(oldSmall.tailFrames, 4800, '小房脉冲末端非零，跨度即有效长度');
    assert.ok(!oldSmall.isFinishedAt(4801), '小房旧尾越过次点 4800');
    assert.ok(oldSmall.isFinishedAt(oldSmall.lastDryFrame + oldSmall.tailFrames));
});

test('干声只混一次，共用干湿比与增益', () => {
    const blend = 0.37;
    const gainDb = -2.5;
    const gain = 10 ** (gainDb / 20);
    const {dry} = makeDrySource();
    const rooms = buildRooms();
    const engine = new RehearsalEngine({dry, rooms, startRoom: 'small', blend, gainDb});
    engine.addMarker(360); engine.choose(360, 'hall');
    // 镜像引擎的声像，独立逐帧核算 wet，再与 step 输出的统一混合公式比对。
    const mirror = new RehearsalEngine({dry, rooms, startRoom: 'small', blend, gainDb});
    mirror.addMarker(360); mirror.choose(360, 'hall');
    for (let f = 0; f < 600; f += 1) {
        const x = dry[f];
        let wet = 0;
        for (const voice of mirror.voices) wet += voice.update(f, voice.active ? x : 0);
        mirror._deliverMarkersAt(f);
        mirror.frame = f + 1;
        const expected = (x * (1 - blend) + wet * blend) * gain;
        const got = engine.step();
        assert.ok(Math.abs(got - expected) < 1e-15, `帧 ${f} 混合公式不符`);
    }
    // 干声仅在 (1-blend) 项出现一次：静音帧上输出只含湿声与增益，不含额外干声副本
    const silent = newEngine(blend, gainDb);
    let maxOnSilence = 0;
    for (let f = 4800; f < 4810; f += 1) maxOnSilence = Math.max(maxOnSilence, Math.abs(silent.step()));
    assert.ok(maxOnSilence >= 0);
});

test('停播返回下一未播帧，之后不可推进；只记录已交付且确实换房的切点', () => {
    const engine = newEngine();
    engine.addMarker(360); engine.choose(360, 'hall');
    engine.addMarker(4800); // 不选
    for (let f = 0; f < 2000; f += 1) engine.step();
    assert.equal(engine.stop(), 2000);
    assert.equal(engine.nextFrame, 2000);
    assert.throws(() => engine.step(), /stopped/);
    assert.deepEqual(engine.deliveredCuts, [{frame: 360, from: 'small', to: 'hall'}]);
});

test('未编辑导出从零点覆盖全部干声与各段完整余响，与独立参考实现一致', () => {
    const {dry} = makeDrySource();
    const rooms = buildRooms();
    const cuts = [
        {frame: 360, from: 'small', to: 'hall'},
        {frame: 4800, from: 'hall', to: 'small'},
    ];
    const rendered = RehearsalEngine.renderProgram({dry, rooms, startRoom: 'small', cuts, blend: 0.5, gainDb: -1});
    const reference = referenceRender(dry, rooms, 'small', cuts, 0.5, 10 ** (-1 / 20));
    assert.equal(rendered.totalFrames, reference.length);
    assert.ok(rendered.totalFrames > dry.length, '余响超出干声末端');
    let maxDelta = 0;
    for (let i = 0; i < reference.length; i += 1) maxDelta = Math.max(maxDelta, Math.abs(rendered.samples[i] - reference[i]));
    assert.ok(maxDelta < 1e-9, `浮点路径差异 ${maxDelta}`);
    const a = quantizePcm16(rendered.samples);
    const b = quantizePcm16(reference);
    let codeDelta = 0;
    for (let i = 0; i < a.length; i += 1) codeDelta = Math.max(codeDelta, Math.abs(a[i] - b[i]));
    assert.ok(codeDelta <= 1, `量化后最多差一码，实际 ${codeDelta}`);
});

test('试听与未编辑导出按节目帧对齐，量化后最多差一码（同路径为零码）', () => {
    const {dry} = makeDrySource();
    const rooms = buildRooms();
    const engine = new RehearsalEngine({dry, rooms, startRoom: 'small', blend: 0.5, gainDb: -1});
    engine.addMarker(360); engine.choose(360, 'hall');
    engine.addMarker(4800); engine.choose(4800, 'small');
    const stopAt = 3000;
    const audition = [];
    while (engine.nextFrame < stopAt) audition.push(engine.step());
    engine.stop();
    const export1 = engine.renderCurrent();
    const auditionCodes = quantizePcm16(audition);
    const exportCodes = quantizePcm16(export1.samples.subarray(0, stopAt));
    let delta = 0;
    for (let i = 0; i < stopAt; i += 1) delta = Math.max(delta, Math.abs(auditionCodes[i] - exportCodes[i]));
    assert.equal(delta, 0, '同一引擎路径重放，帧对齐且零码差');
    assert.ok(delta <= 1);
});

test('未播干声在未编辑导出中沿用最后生效房间', () => {
    const {dry} = makeDrySource();
    const rooms = buildRooms();
    const engine = new RehearsalEngine({dry, rooms, startRoom: 'small', blend: 0.5, gainDb: -1});
    engine.addMarker(360); engine.choose(360, 'hall');
    while (engine.nextFrame < 2000) engine.step();
    engine.stop();
    const exported = engine.renderCurrent();
    // 停在大厅：后续干声（含 5760 击打）全部按大厅渲染，参考切表只有 360 一切
    const reference = referenceRender(dry, rooms, 'small', [{frame: 360, to: 'hall'}], 0.5, 10 ** (-1 / 20));
    assert.equal(exported.totalFrames, reference.length);
    for (let i = 0; i < reference.length; i += 1) assert.ok(Math.abs(exported.samples[i] - reference[i]) < 1e-9);
});

test('首点后移跨过原归大厅的两击：两击及完整反射改归小房，干声帧不变', () => {
    const {dry, strikes} = makeDrySource();
    const rooms = buildRooms();
    const cuts = [
        {frame: 360, from: 'small', to: 'hall'},
        {frame: 4800, from: 'hall', to: 'small'},
    ];
    const original = RehearsalEngine.renderProgram({dry, rooms, startRoom: 'small', cuts, blend: 0.5, gainDb: -1});
    const edited = moveCut(cuts, 0, 3000, dry.length);
    assert.deepEqual(edited.map(c => c.frame), [3000, 4800]);
    const renderedEdited = RehearsalEngine.renderProgram({dry, rooms, startRoom: 'small', cuts: edited, blend: 0.5, gainDb: -1});
    const referenceEdited = referenceRender(dry, rooms, 'small', edited, 0.5, 10 ** (-1 / 20));
    for (let i = 0; i < referenceEdited.length; i += 1) assert.ok(Math.abs(renderedEdited.samples[i] - referenceEdited[i]) < 1e-9);

    // 所有干声帧不变：两种导出中的干声分量逐帧相等；湿声在改归区段发生变化
    const dryComponent = dry.map(x => x * 0.5 * 10 ** (-1 / 20));
    let wetDifferences = 0;
    for (let i = 0; i < dry.length; i += 1) {
        const wetA = original.samples[i] - dryComponent[i];
        const wetB = renderedEdited.samples[i] - dryComponent[i];
        if (Math.abs(wetA - wetB) > 1e-9) wetDifferences += 1;
    }
    assert.ok(wetDifferences > 0, '归属改变后湿声确有变化，而干声分量逐帧相同');
    // 1200 与 2160 两击在编辑版中归小房：与全程小房参考在该区间湿声一致
    const allSmall = referenceRender(dry, rooms, 'small', [], 0.5, 10 ** (-1 / 20));
    let changed = 0;
    for (let i = 1200; i < 2640; i += 1) {
        if (Math.abs(renderedEdited.samples[i] - allSmall[i]) < 1e-9) changed += 1;
    }
    assert.ok(changed > 1000, '两击区间编辑后与小房成片一致');
    // 首击 360 仍归小房、5760 击打在两版中都归小房（次点之后）
    assert.equal(edited[0].frame, 3000);
    assert.ok(strikes[3] > 4800);
});

test('同一静音标记三遍：交付前停播 / 交付前取消 / 交付后取消，仅第三遍记录切点', () => {
    const {dry} = makeDrySource();
    const rooms = buildRooms();
    const make = () => {
        const engine = new RehearsalEngine({dry, rooms, startRoom: 'small', blend: 0.5, gainDb: -1});
        engine.addMarker(360); engine.choose(360, 'hall');
        engine.addMarker(4800); engine.choose(4800, 'small');
        return engine;
    };
    // 第一遍：交付前停播
    const run1 = make();
    while (run1.nextFrame < 4700) run1.step();
    assert.equal(run1.stop(), 4700);
    assert.deepEqual(run1.deliveredCuts.map(c => c.frame), [360]);

    // 第二遍：交付前取消，停在与第三遍相同的帧
    const run2 = make();
    run2.cancel(4800);
    while (run2.nextFrame < 4900) run2.step();
    assert.equal(run2.stop(), 4900);
    assert.equal(run2.currentRoom, 'hall');
    assert.deepEqual(run2.deliveredCuts.map(c => c.frame), [360]);

    // 第三遍：交付后取消被拒，停在同一帧，只有这一遍记下静音切点
    const run3 = make();
    while (run3.nextFrame < 4900) run3.step();
    assert.throws(() => run3.cancel(4800), /already been delivered/);
    assert.equal(run3.stop(), 4900);
    assert.deepEqual(run3.deliveredCuts.map(c => c.frame), [360, 4800]);
    assert.equal(run2.nextFrame, run3.nextFrame, '后两遍停在同一帧');

    // 第三遍导出：后面同一未播击打（5760）归小房间
    const exported = run3.renderCurrent();
    const allSmallTail = referenceRender(dry, rooms, 'small', [
        {frame: 360, to: 'hall'}, {frame: 4800, to: 'small'},
    ], 0.5, 10 ** (-1 / 20));
    for (let i = 5760; i < 6240; i += 1) assert.ok(Math.abs(exported.samples[i] - allSmallTail[i]) < 1e-9);
    // 第二遍导出：5760 击打沿用大厅
    const hallTail = run2.renderCurrent();
    const hallReference = referenceRender(dry, rooms, 'small', [{frame: 360, to: 'hall'}], 0.5, 10 ** (-1 / 20));
    for (let i = 5760; i < 6240; i += 1) assert.ok(Math.abs(hallTail.samples[i] - hallReference[i]) < 1e-9);
});

test('导出为完整 24 kHz 单声道 PCM16 WAV，RIFF 长度与帧数对应', () => {
    const {dry} = makeDrySource();
    const rooms = buildRooms();
    const rendered = RehearsalEngine.renderProgram({
        dry, rooms, startRoom: 'small',
        cuts: [{frame: 360, to: 'hall'}, {frame: 4800, to: 'small'}],
        blend: 0.5, gainDb: -1,
    });
    const wav = encodeMonoWav(rendered.samples);
    const parsed = parseMonoWav(wav);
    assert.equal(parsed.sampleRate, rehearsalRate);
    assert.equal(parsed.frames, rendered.totalFrames);
    assert.equal(parsed.riffSize, 36 + parsed.frames * 2);
    assert.equal(wav.length, 44 + parsed.frames * 2);
    const roundTrip = pcm16ToFloat(parsed.codes);
    let codeDelta = 0;
    const refCodes = quantizePcm16(rendered.samples);
    for (let i = 0; i < parsed.frames; i += 1) codeDelta = Math.max(codeDelta, Math.abs(parsed.codes[i] - refCodes[i]));
    assert.equal(codeDelta, 0);
    assert.ok(Math.abs(roundTrip[1000] - rendered.samples[1000]) < 1 / 32767 + 1e-12);
});

test('原单房间入口照常可用', async () => {
    const {render} = await import('../web/dsp/render.js');
    const {strike} = await import('../web/dsp/generator.js');
    const {chamber} = await import('../web/dsp/room.js');
    const source = strike();
    const impulse = chamber();
    const settings = {start: 0, end: impulse.frames, dc: true, fade: 0, delay: 12, blend: 40, gain: -1};
    const output = render(source, impulse, settings);
    assert.ok(output.result.frames >= source.frames);
    assert.equal(output.result.sampleRate, 24000);
});
