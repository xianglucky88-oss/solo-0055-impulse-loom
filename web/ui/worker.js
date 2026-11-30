import {render} from '../dsp/render.js';

// The worker only renders the post-output-gain floating-point master. Peak
// repair, quantization and WAV writing happen where the finished version and
// its previous audible copy are kept, so an infeasible region never destroys
// the result the operator can still hear.
self.onmessage = event => {
    const {version, source, impulse, settings} = event.data;
    try {
        const output = render(source, impulse, settings);
        const buffers = [
            ...output.result.channels,
            ...(output.kernel?.channels ?? []),
        ].map(channel => channel.buffer);
        self.postMessage({version, master: output.result, kernel: output.kernel, metrics: output.metrics}, buffers);
    } catch (error) { self.postMessage({version, error: error.message}); }
};
