// 导出按住循环、松手收尾的机关成片：24 kHz PCM16 WAV，含标准前向循环标记。
import {mkdir, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildMechanismPrint} from '../web/dsp/mechanism-build.js';
import {encodeWav} from '../web/dsp/wav.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(root, 'exports');
const outFile = join(outDir, 'hold-loop-mechanism.wav');

const built = buildMechanismPrint();
const bytes = encodeWav(built.result, {loops: [built.loop]});
await mkdir(outDir, {recursive: true});
await writeFile(outFile, Buffer.from(bytes));

const ms = frame => (frame / built.result.sampleRate * 1000).toFixed(3);
console.log(JSON.stringify({
    file: outFile,
    sampleRate: built.result.sampleRate,
    frames: built.result.frames,
    channels: built.result.channels.length,
    loop: built.loop,
    loopStartMs: Number(ms(built.loop.start)),
    loopEndInclusiveMs: Number(ms(built.loop.end)),
    cycleFrames: built.loop.end - built.loop.start + 1,
    bytes: bytes.byteLength
}, null, 2));
