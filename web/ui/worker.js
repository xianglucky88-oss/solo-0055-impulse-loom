import {render} from '../dsp/render.js';
self.onmessage = event => {
    const {version, source, impulse, settings} = event.data;
    try {
        const output=render(source,impulse,settings);
        const buffers=[...output.result?.channels ?? [],...output.kernel.channels].map(channel => channel.buffer);
        self.postMessage({version,output},buffers);
    } catch (error) { self.postMessage({version,error:error.message}); }
};
