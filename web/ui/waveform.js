import {envelope} from './peaks.js';

// Draw one waveform. Optional `regions` highlight the circled [start, end)
// frame union and `gains` traces the per-frame repair envelope over it.
export function waveform(canvas, clip, options = {}) {
    const context=canvas.getContext('2d');
    const {width,height}=canvas;
    context.clearRect(0,0,width,height);
    const lane=height/clip.channels.length;
    const frames=clip.frames ?? clip.channels[0].length;

    if (options.regions?.length) {
        for (const {start,end} of options.regions) {
            const x0 = start/frames*width;
            const x1 = end/frames*width;
            context.fillStyle='#2d4a3a';
            context.fillRect(x0,0,Math.max(1,x1-x0),height);
            context.fillStyle='#8fd7a8';
            context.fillRect(x0,0,1,height);
            context.fillRect(Math.max(x0,x1-1),0,1,height);
        }
    }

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

    if (options.gains?.length) {
        context.strokeStyle='#ffd479';
        context.lineWidth=1;
        context.beginPath();
        for (let x=0;x<width;x++) {
            const frame=Math.min(frames-1,Math.floor((x+.5)*frames/width));
            const y=height-1-options.gains[frame]*(height-2);
            if (x===0) context.moveTo(x,y); else context.lineTo(x,y);
        }
        context.stroke();
    }
}
