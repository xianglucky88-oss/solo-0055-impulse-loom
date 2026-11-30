import {prepareImpulse} from './prepare.js';
import {convolve} from './convolve.js';
import {clip} from './clip.js';
import {findLoopMark, extendPeriodic} from './loop-finder.js';
import {render} from './render.js';
import {loopFrames, halfLoop, phaseSample, mechanismSource, mechanismImpulse, mechanismSettings} from './mechanism.js';

// 量化前的湿声分支：先卷积，再施加与湿声分支相同的预延迟，保持浮点不混合、不增益。
function delayedWet(source, kernel, settings) {
    const delay = Math.round(settings.delay * source.sampleRate / 1000);
    const wet = convolve(source.channels[0], kernel.channels[0]);
    const branch = new Float32Array(wet.length + delay);
    branch.set(wet, delay);
    return clip([branch], source.sampleRate);
}

export function buildMechanismPrint(options = {}) {
    const settings = options.settings ?? mechanismSettings();
    const source = options.source ?? mechanismSource();
    const impulse = options.impulse ?? mechanismImpulse();
    const kernel = prepareImpulse(impulse, settings);

    // 标记取自干湿混合、增益及量化前的湿声：从选区结束起做稳态延拓，
    // 在预延迟后的湿声上找最早与任意后续整圈逐帧逐声道相同的一圈。
    const selectionEnd = halfLoop + loopFrames;
    const extended = extendPeriodic(source, loopFrames, selectionEnd,
        frame => phaseSample(frame - halfLoop), options.extraFrames ?? 6 * loopFrames);
    const wet = delayedWet(extended, kernel, settings);
    const mark = findLoopMark(wet, loopFrames, halfLoop);

    // 成片本身仍走工作台的标准渲染、混合、增益与量化前浮点链。
    const print = render(source, impulse, settings);
    return {
        ...print,
        source,
        kernel,
        settings,
        loop: {start: mark.start, end: mark.end},
        analysisFrames: wet.frames
    };
}
