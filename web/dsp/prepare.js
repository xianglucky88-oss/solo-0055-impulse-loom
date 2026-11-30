import {trimImpulse} from './trim.js';
import {taperImpulse} from './taper.js';
import {removeDC} from './dc.js';

// 包内响应已按工作台设置处理好并冻结：重载后不再修剪、去直流或淡出，
// 以保留采样率、左右顺序、零点与逻辑全长。预延迟、干湿比与增益在渲染阶段照常施加。
export function prepareImpulse(impulse, settings) {
    if (impulse?.packed) return impulse;
    let window = trimImpulse(impulse, settings.start ?? 0, settings.end ?? 0);
    if (settings.dc) window = removeDC(window);
    return taperImpulse(window, settings.fade ?? 0);
}
