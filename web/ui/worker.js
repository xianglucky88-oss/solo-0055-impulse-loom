import {render} from '../dsp/render.js';

self.onmessage = event => {
    const {version, source, impulse, settings, confirmed} = event.data;
    try {
        const output = render(source, impulse, settings, confirmed);
        // Deduplicate buffers: when a confirmed selection is re-rendered the
        // audition's wet side is the very same signal as `result`.
        const buffers = new Set([
            ...output.result.channels,
            ...output.manual.channels,
            ...output.kernel.channels,
            ...output.audition.dry.channels,
            ...output.audition.wet.channels,
        ].map(channel => channel.buffer));
        self.postMessage({version, output}, [...buffers]);
    } catch (error) { self.postMessage({version, error: error.message}); }
};
