import {envelope} from './peaks.js';

export function waveform(canvas,clip) {
    const context=canvas.getContext('2d');
    const {width,height}=canvas;
    context.clearRect(0,0,width,height);
    const lane=height/clip.channels.length;
    clip.channels.forEach((samples,index) => {
        const axis=lane*(index+.5);
        context.fillStyle='#49515c';
        context.fillRect(0,Math.round(axis),width,1);
        envelope(samples,width).forEach(([low,high],x) => {
            const start=Math.min(1,high), end=Math.max(-1,low);
            context.fillStyle=high>1 || low< -1 ? '#f4a681' : '#bfedf0';
            context.fillRect(x,axis-start*lane*.46,1,Math.max(1,(start-end)*lane*.46));
        });
    });
}
