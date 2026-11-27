import {trimImpulse} from './trim.js';
import {taperImpulse} from './taper.js';
import {removeDC} from './dc.js';

export function prepareImpulse(impulse, settings) {
    let window = trimImpulse(impulse, settings.start, settings.end);
    if (settings.dc) window = removeDC(window);
    return taperImpulse(window, settings.fade);
}
