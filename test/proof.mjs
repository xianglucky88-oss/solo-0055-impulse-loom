// 校样：同一混响的 48 kHz 母版与 24 kHz 展厅版。
// 运行：npm test
import {clip, rate, hallRate, maxSeconds} from '../web/dsp/clip.js';
import {encodeWav, decodeWav} from '../web/dsp/wav.js';
import {inbound, maxBytes} from '../web/dsp/inbound.js';
import {render} from '../web/dsp/render.js';
import {exportPcm} from '../web/dsp/export.js';
import {pcm16} from '../web/dsp/pcm16.js';

let failures = 0;
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures++;
}
const db = value => 20*Math.log10(value);
const wavOf = (channels, sampleRate) => encodeWav({channels, sampleRate, frames: channels[0].length});
const quantize = floats => { const ints = new Int16Array(floats.length); for (let i=0;i<floats.length;i++) ints[i] = pcm16(floats[i]); return ints; };

// 用正余弦分量测峰值：把样本投影到指定频率的正余弦上取幅值。
function component(samples, sampleRate, freq) {
    let c = 0, s = 0;
    for (let i = 0; i < samples.length; i++) {
        const phase = 2*Math.PI*freq*i/sampleRate;
        c += samples[i]*Math.cos(phase);
        s += samples[i]*Math.sin(phase);
    }
    return 2*Math.hypot(c, s)/samples.length;
}
const windowOf = (ints, from, length) => Array.from(ints.subarray(from, from+length), v => v/32768);

// ---------- 校样一：44.1 kHz 双音源 × 48 kHz 立体声房间 ----------
// 已知幅相的 3 与 17 kHz 正弦叠加为 44.1 kHz PCM16 源。
const srcRate = 44100;
const drySeconds = 2.5;
const srcFrames = Math.round(srcRate*drySeconds);
const tones = [
    [[3000, 0.30, 0.0], [17000, 0.25, 0.7]],
    [[3000, 0.26, 1.1], [17000, 0.22, 2.3]],
];
const srcWav = wavOf(tones.map(spec => {
    const floats = new Float32Array(srcFrames);
    for (let i = 0; i < srcFrames; i++)
        for (const [f, a, p] of spec) floats[i] += a*Math.sin(2*Math.PI*f*i/srcRate + p);
    return quantize(floats);
}), srcRate);

// 48 kHz 立体声房间：错开的反射加末端余响。
function stereoRoom() {
    const frames = Math.round(rate*1.0);
    const channels = [new Float32Array(frames), new Float32Array(frames)];
    for (const [tl, gl, tr, gr] of [
        [0.0000,  0.50, 0.0013,  0.42],
        [0.0310,  0.30, 0.0337, -0.24],
        [0.0570, -0.18, 0.0551,  0.19],
        [0.0910,  0.12, 0.0946,  0.11],
    ]) {
        channels[0][Math.round(tl*rate)] += gl;
        channels[1][Math.round(tr*rate)] += gr;
    }
    let random = 12345;
    for (let c = 0; c < 2; c++)
        for (let i = Math.round(0.12*rate); i < frames; i++) {
            random = (Math.imul(random, 1664525)+1013904223) >>> 0;
            channels[c][i] += (random/4294967296-.5)*0.05*Math.exp(-(i/rate-0.12)*10);
        }
    return clip(channels, rate);
}

// 开启修剪和预延迟，干湿均开且不过载。
const settings = {start: 5, end: 900, fade: 60, dc: true, blend: 35, delay: 25, gain: 1.5};
const source = inbound(srcWav);
const impulse = stereoRoom();
const {master, hall} = render(source, impulse, settings);
const masterPcm = exportPcm(master), hallPcm = exportPcm(hall);
const masterWav = encodeWav(masterPcm), hallWav = encodeWav(hallPcm);

// WAV 标头的采样率和数据长度与成品一致；展厅版覆盖母版时长内所有 24 kHz 采样时刻。
function dataBytes(buffer) {
    const view = new DataView(buffer);
    for (let offset = 12; offset+8 <= buffer.byteLength;) {
        const id = String.fromCharCode(view.getUint8(offset), view.getUint8(offset+1), view.getUint8(offset+2), view.getUint8(offset+3));
        const size = view.getUint32(offset+4, true);
        if (id === 'data') return size;
        offset += 8+size+(size&1);
    }
    return -1;
}
const masterBack = decodeWav(masterWav), hallBack = decodeWav(hallWav);
check('母版 WAV 标头 48 kHz 且帧数一致', masterBack.sampleRate === 48000 && masterBack.frames === master.frames,
    `header ${masterBack.sampleRate} Hz · ${masterBack.frames} 帧 · 成品 ${master.frames} 帧`);
check('展厅版 WAV 标头 24 kHz 且帧数一致', hallBack.sampleRate === 24000 && hallBack.frames === hall.frames,
    `header ${hallBack.sampleRate} Hz · ${hallBack.frames} 帧 · 成品 ${hall.frames} 帧`);
check('母版数据长度与成品一致', dataBytes(masterWav) === master.frames*master.channels.length*2,
    `data ${dataBytes(masterWav)} 字节`);
check('展厅版数据长度与成品一致', dataBytes(hallWav) === hall.frames*hall.channels.length*2,
    `data ${dataBytes(hallWav)} 字节`);
check('展厅版覆盖母版时长内所有 24 kHz 采样时刻', hall.frames === Math.ceil(master.frames*hallRate/rate),
    `母版 ${master.frames} 帧 → 展厅版 ${hall.frames} 帧`);

// 独立参考：同一零点、相同原声时长，直接以 48 kHz 取两音；
// 响应按相同修剪、去直流和淡出独立准备；线性卷积；计入预延迟、干湿比和增益；留量化前结果。
const kernelRef = (channels => {
    const start = Math.round(settings.start*rate/1000);
    const end = settings.end === 0 ? channels[0].length : Math.min(channels[0].length, Math.round(settings.end*rate/1000));
    let out = channels.map(c => Float64Array.from(c.slice(start, end)));
    if (settings.dc) out = out.map(c => {
        let total = 0;
        for (const x of c) total += x;
        const mean = total/c.length;
        return c.map(x => x-mean);
    });
    const fade = Math.min(out[0].length, Math.round(settings.fade*rate/1000));
    return out.map(c => {
        const r = Float64Array.from(c);
        for (let i = 0; i < fade; i++) r[r.length-fade+i] *= fade === 1 ? 0 : .5+.5*Math.cos(Math.PI*i/(fade-1));
        return r;
    });
})(impulse.channels);
const dryFrames48 = Math.round(rate*drySeconds);
const refDry = tones.map(spec => {
    const d = new Float64Array(dryFrames48);
    for (let i = 0; i < dryFrames48; i++)
        for (const [f, a, p] of spec) d[i] += a*Math.sin(2*Math.PI*f*i/rate + p);
    return d;
});
const blend = settings.blend/100, gain = 10**(settings.gain/20);
const delayFrames = Math.round(settings.delay*rate/1000);
// 响应已稳、原声未完的节目位置：湿声在 0.92 s 后充分建立，原声 2.5 s 才结束。
const winStart = Math.round(rate*1.5), winLen = Math.round(rate*0.1);
const refMix = [0, 1].map(c => {
    const k = kernelRef[c], dry = refDry[c];
    const out = new Float64Array(winLen);
    for (let o = winStart; o < winStart+winLen; o++) {
        const s = o-delayFrames;
        let wet = 0;
        for (let i = Math.max(0, s-k.length+1); i <= Math.min(dry.length-1, s); i++) wet += dry[i]*k[s-i];
        out[o-winStart] = ((1-blend)*dry[o] + blend*wet)*gain;
    }
    return out;
});

const hallWinStart = winStart*hallRate/rate, hallWinLen = winLen*hallRate/rate;
const masterWin = [0, 1].map(c => windowOf(masterPcm.channels[c], winStart, winLen));
const hallWin = [0, 1].map(c => windowOf(hallPcm.channels[c], hallWinStart, hallWinLen));
const ref3 = [0, 1].map(c => component(refMix[c], rate, 3000));
const ref17 = [0, 1].map(c => component(refMix[c], rate, 17000));
const master3 = [0, 1].map(c => component(masterWin[c], rate, 3000));
const master17 = [0, 1].map(c => component(masterWin[c], rate, 17000));
const hall3 = [0, 1].map(c => component(hallWin[c], hallRate, 3000));
const hall7 = [0, 1].map(c => component(hallWin[c], hallRate, 7000));
for (const c of [0, 1]) {
    check(`参考 ch${c+1} 3 kHz 峰值 ≥ 满幅 1/16`, ref3[c] >= 1/16, `${ref3[c].toFixed(4)}`);
    check(`参考 ch${c+1} 17 kHz 峰值 ≥ 满幅 1/16`, ref17[c] >= 1/16, `${ref17[c].toFixed(4)}`);
    check(`母版 17 kHz 对参考 ≤ 0.5 dB (ch${c+1})`, Math.abs(db(master17[c]/ref17[c])) <= 0.5,
        `${db(master17[c]/ref17[c]).toFixed(3)} dB`);
    check(`展厅版 3 kHz 对母版 ≤ 0.5 dB (ch${c+1})`, Math.abs(db(hall3[c]/master3[c])) <= 0.5,
        `${db(hall3[c]/master3[c]).toFixed(3)} dB`);
    check(`展厅版折入 7 kHz 比母版 17 kHz 低 ≥ 50 dB (ch${c+1})`, db(hall7[c]/master17[c]) <= -50,
        `${db(hall7[c]/master17[c]).toFixed(1)} dB`);
}

// ---------- 校样二：分离低频短音查晚反射与末段余响 ----------
const burstFrames = Math.round(rate*1.4);
const burstSrc = [new Float32Array(burstFrames), new Float32Array(burstFrames)];
for (const t0 of [0.10, 1.20]) {
    const start = Math.round(t0*rate), length = Math.round(rate*0.03);
    for (let i = 0; i < length; i++) {
        const w = .5-.5*Math.cos(2*Math.PI*i/(length-1));
        burstSrc[0][start+i] += 0.5*w*Math.sin(2*Math.PI*250*i/rate);
        burstSrc[1][start+i] += 0.4*w*Math.sin(2*Math.PI*250*i/rate);
    }
}
function lateRoom() {
    const frames = Math.round(rate*1.0);
    const channels = [new Float32Array(frames), new Float32Array(frames)];
    channels[0][Math.round(0.40*rate)] = 0.40; channels[1][Math.round(0.40*rate)] = 0.36;
    channels[0][Math.round(0.75*rate)] = 0.25; channels[1][Math.round(0.75*rate)] = 0.22;
    let random = 777;
    for (let c = 0; c < 2; c++)
        for (let i = Math.round(0.05*rate); i < frames; i++) {
            random = (Math.imul(random, 1664525)+1013904223) >>> 0;
            channels[c][i] += (random/4294967296-.5)*0.03*Math.exp(-(i/rate-0.05)*8);
        }
    return clip(channels, rate);
}
const burstRender = render(inbound(wavOf(burstSrc.map(quantize), rate)), lateRoom(),
    {start: 0, end: 0, fade: 40, dc: true, blend: 50, delay: 30, gain: 0});
const burstMaster = exportPcm(burstRender.master), burstHall = exportPcm(burstRender.hall);
function argmaxAbs(ints, from, to) {
    let best = from, value = -1;
    for (let i = from; i < to; i++) {
        const v = Math.abs(ints[i]);
        if (v > value) { value = v; best = i; }
    }
    return best;
}
// 晚反射：0.10 s 短音经 30 ms 预延迟后在 0.40 s 反射附近；末段余响：1.20 s 短音在 0.75 s 反射附近。
for (const [name, region] of [['晚反射', [0.505, 0.560]], ['末段余响', [1.940, 2.020]]]) {
    const tm = argmaxAbs(burstMaster.channels[0], Math.round(region[0]*rate), Math.round(region[1]*rate))/rate;
    const th = argmaxAbs(burstHall.channels[0], Math.round(region[0]*hallRate), Math.round(region[1]*hallRate))/hallRate;
    check(`${name}主峰相差 ≤ 一个 24 kHz 帧`, Math.abs(tm-th) <= 1/hallRate + 1e-9,
        `母版 ${tm.toFixed(6)} s · 展厅版 ${th.toFixed(6)} s · 差 ${(Math.abs(tm-th)*1000).toFixed(3)} ms`);
}

// ---------- 校样三：过载 ----------
// 至少一秒的 48 kHz 干声，逐帧交替满幅的 +0.75、−0.25，零湿声、+6 dB。
const altFrames = Math.round(rate*1.5);
const alt = new Int16Array(altFrames);
for (let i = 0; i < altFrames; i++) alt[i] = i%2 === 0 ? pcm16(0.75) : pcm16(-0.25);
const altRender = render(inbound(wavOf([alt], rate)), stereoRoom(),
    {start: 0, end: 0, fade: 0, dc: false, blend: 0, delay: 0, gain: 6});
const altMaster = exportPcm(altRender.master), altHall = exportPcm(altRender.hall);
let top = -32768;
for (const v of altMaster.channels[0]) top = Math.max(top, v);
check('母版正峰达 PCM16 正满幅', top === 32767, `正峰 ${top}`);
// 兼容版电平以未裁峰的混合为准：+1.5/−0.5 的 24 kHz 交替超出承载，留下均值 +0.5。
const altFrom = Math.round(0.70*hallRate), altTo = Math.round(0.80*hallRate);
let lo = 1, hi = -1, steady = true;
for (let i = altFrom; i < altTo; i++) {
    const v = altHall.channels[0][i]/32768;
    lo = Math.min(lo, v); hi = Math.max(hi, v);
    if (v < 0.49 || v > 0.51) steady = false;
}
check('展厅版稳段中央同位置 100 毫秒逐帧为满幅的 +0.49～+0.51', steady, `min ${lo.toFixed(4)} · max ${hi.toFixed(4)}`);

// ---------- 导入上限与格式 ----------
let threw = false;
try { inbound(wavOf([new Int16Array(Math.round(rate*(maxSeconds+0.5)))], rate)); } catch { threw = true; }
check('沿用时长上限', threw);
threw = false;
try { inbound(new ArrayBuffer(100), maxBytes+1); } catch { threw = true; }
check('沿用导入大小上限', threw);
threw = false;
try { inbound(wavOf([new Int16Array(4800)], 32000)); } catch { threw = true; }
check('拒绝 44.1/48 kHz 以外的采样率', threw);

console.log(failures ? `\n${failures} 项未通过` : '\n全部通过');
process.exit(failures ? 1 : 0);
