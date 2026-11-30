import {buildMechanismPrint} from '../dsp/mechanism-build.js';
import {encodeWav} from '../dsp/wav.js';

// 机关成片及其循环标记是同一份成品：试听与保存都基于同一编码字节。
export const mechanism = {print: undefined, bytes: undefined, holder: undefined};

export function buildMechanism() {
    const print = buildMechanismPrint();
    const bytes = encodeWav(print.result, {loops: [print.loop]});
    mechanism.print = print;
    mechanism.bytes = bytes;
    return mechanism;
}

export async function decodeMechanism(audioContext) {
    const response = await audioContext.decodeAudioData(mechanism.bytes.slice(0));
    return {
        channels: Array.from({length: response.numberOfChannels}, (_, index) => response.getChannelData(index)),
        sampleRate: response.sampleRate,
        frames: response.length
    };
}
