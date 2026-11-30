import {render} from '../dsp/render.js';

self.onmessage = event => {
    const {version, source, impulse, settings} = event.data;
    try {
        const output = render(source, impulse, settings, {allowResample: true});
        // 只转移新生成的成片声道；响应（可能是主线程持有的包）以复制方式回传，
        // 避免把已加载的房间数组从主线程分离。
        const buffers = output.result.channels.map(channel => channel.buffer);
        self.postMessage({version, output}, buffers);
    } catch (error) { self.postMessage({version, error: error.message}); }
};
