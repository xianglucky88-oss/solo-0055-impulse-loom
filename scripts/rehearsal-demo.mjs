// 排练工作台的命令行演示与端到端冒烟：不依赖浏览器，直接产出两份 WAV。
// 用法：node scripts/rehearsal-demo.mjs [输出目录]
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {RehearsalEngine} from '../web/dsp/rehearsal/engine.js';
import {makeRoom} from '../web/dsp/rehearsal/room.js';
import {moveCut} from '../web/dsp/rehearsal/schedule.js';
import {encodeMonoWav, parseMonoWav, rehearsalRate} from '../web/dsp/rehearsal/wav.js';
import {makeDrySource, makeImpulse} from '../web/dsp/rehearsal/fixtures.js';

const outDir = process.argv[2] || 'out';
mkdirSync(outDir, {recursive: true});
const {dry, strikes, silencePoint} = makeDrySource();
const small = makeImpulse('small');
const hall = makeImpulse('hall');
const rooms = [
    makeRoom('small', small.impulse, small.preDelay),
    makeRoom('hall', hall.impulse, hall.preDelay),
];
const firstCut = strikes[0]; // 首点在一击首帧

function freshSession() {
    const engine = new RehearsalEngine({dry, rooms, startRoom: 'small', blend: 0.5, gainDb: -1});
    engine.addMarker(firstCut);
    engine.addMarker(silencePoint);
    return engine;
}

// 第一遍：临到首点交付才选大厅，静音点选回小房；中途停播。
const live = freshSession();
live.choose(firstCut, 'hall');
live.choose(silencePoint, 'small');
while (live.nextFrame < 2000) live.step();
const stoppedAt = live.stop();

// 完整安排的未编辑导出（首点大厅、静音点回小房，含两段完整余响）。
const fullCuts = [
    {frame: firstCut, from: 'small', to: 'hall'},
    {frame: silencePoint, from: 'hall', to: 'small'},
];
const unedited = RehearsalEngine.renderProgram({dry, rooms, startRoom: 'small', cuts: fullCuts, blend: 0.5, gainDb: -1});
const wavOriginal = encodeMonoWav(unedited.samples);
writeFileSync(join(outDir, 'rehearsal-original.wav'), wavOriginal);

// 编辑：把首点后移到 3000，跨过原归大厅的两击；静音切点不变。
const editedCuts = moveCut(fullCuts, 0, 3000, dry.length);
const edited = RehearsalEngine.renderProgram({
    dry, rooms, startRoom: 'small', cuts: editedCuts, blend: 0.5, gainDb: -1,
});
const wavEdited = encodeMonoWav(edited.samples);
writeFileSync(join(outDir, 'rehearsal-edited.wav'), wavEdited);

// 三遍校样：交付前停播 / 交付前取消 / 交付后取消。
const runs = [];
const r1 = freshSession(); r1.choose(firstCut, 'hall'); r1.choose(silencePoint, 'small');
while (r1.nextFrame < silencePoint - 100) r1.step();
r1.stop();
runs.push(['交付前停播', r1]);

const r2 = freshSession(); r2.choose(firstCut, 'hall'); r2.choose(silencePoint, 'small');
r2.cancel(silencePoint);
while (r2.nextFrame < silencePoint + 100) r2.step();
r2.stop();
runs.push(['交付前取消', r2]);

const r3 = freshSession(); r3.choose(firstCut, 'hall'); r3.choose(silencePoint, 'small');
while (r3.nextFrame < silencePoint + 100) r3.step();
let postCancelRejected = false;
try { r3.cancel(silencePoint); } catch { postCancelRejected = true; }
r3.stop();
runs.push(['交付后取消', r3]);

const check = parseMonoWav(wavOriginal);
console.log(JSON.stringify({
    sampleRate: rehearsalRate,
    dryFrames: dry.length,
    strikes,
    firstCut,
    silencePoint,
    stoppedAt,
    recordedCuts: fullCuts,
    liveCutsAtStop: live.deliveredCuts,
    editedCuts,
    originalFrames: unedited.totalFrames,
    editedFrames: edited.totalFrames,
    wav: {
        frames: check.frames,
        riffSize: check.riffSize,
        bytes: wavOriginal.length,
        mono: parseMonoWav(wavEdited).frames === edited.totalFrames,
    },
    runs: runs.map(([label, e]) => ({label, nextFrame: e.nextFrame, cuts: e.deliveredCuts.map(c => c.frame)})),
    postCancelRejected,
}, null, 2));
