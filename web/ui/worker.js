import {renderSurround} from '../dsp/surround.js';

self.onmessage = event => {
    const {version, source, room, settings} = event.data;
    try {
        const output = renderSurround(source, room, settings);
        const buffers = [
            ...output.result.channels.map(channel => channel.buffer),
            ...output.kernel.channels.map(channel => channel.buffer),
            ...output.codes.map(channel => channel.buffer),
        ];
        self.postMessage({version, output}, buffers);
    } catch (error) { self.postMessage({version, error:error.message}); }
};
