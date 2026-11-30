import {envelope} from './peaks.js';

// Draw a clip.  When a plan is supplied the canvas spans the whole program
// window (which may begin at a negative source frame because of reverse
// pre-echo): protection regions are shaded, each strike's pre-echo span is
// outlined, and its actual empty-frame count and retention multiplier are
// labelled.  Clip frames are drawn at their source positions, so leading
// pre-echo space is left empty rather than stretched over the sample data.
export function waveform(canvas,clip,plan) {
    const context=canvas.getContext('2d');
    const {width,height}=canvas;
    context.clearRect(0,0,width,height);
    const lane=height/clip.channels.length;
    const offset = plan?.startFrame ?? 0;
    const total = plan ? plan.frames : clip.frames;
    const x = frame => (frame - offset) / total * width;

    if (plan) {
        for (const region of plan.regions) {
            const left = x(region.start);
            const right = x(region.end);
            context.fillStyle = region.active ? 'rgba(244,166,129,.16)' : 'rgba(120,140,150,.10)';
            context.fillRect(left,0,Math.max(1,right-left),height);
        }
        for (const segment of plan.segments) {
            const left = x(segment.preEchoStart);
            const right = x(segment.preEchoEnd);
            context.fillStyle = 'rgba(191,237,240,.12)';
            context.fillRect(left,0,Math.max(1,right-left),height);
            context.strokeStyle = 'rgba(191,237,240,.55)';
            context.beginPath();
            context.moveTo(left,0); context.lineTo(left,height);
            context.moveTo(right,0); context.lineTo(right,height);
            context.stroke();
        }
    }

    // Map the clip's own frames onto the program axis (identity when no plan).
    const frameSpan = plan ? plan.frames : clip.frames;
    const clipLeft = x(0);
    const clipWidth = clip.frames / frameSpan * width;

    clip.channels.forEach((samples,index) => {
        const axis=lane*(index+.5);
        context.fillStyle='#49515c';
        context.fillRect(Math.max(0,clipLeft),Math.round(axis),Math.min(width,clipWidth),1);
        envelope(samples,width).forEach(([low,high],column) => {
            const start=Math.min(1,high), end=Math.max(-1,low);
            context.fillStyle=high>1 || low< -1 ? '#f4a681' : '#bfedf0';
            context.fillRect(clipLeft+column*(clipWidth/width),axis-start*lane*.46,1,Math.max(1,(start-end)*lane*.46));
        });
    });

    if (plan?.segments?.length) {
        context.font = '11px ui-monospace,monospace';
        context.textBaseline = 'top';
        plan.segments.forEach((segment, index) => {
            const label = `#${index + 1} gap ${segment.gap} · ×${segment.retain.toFixed(3)}`;
            const left = Math.max(2, Math.min(width - 120, x(segment.preEchoStart)));
            const top = 4 + index * 14;
            context.fillStyle = 'rgba(16,21,27,.72)';
            context.fillRect(left, top - 1, 116, 13);
            context.fillStyle = '#bfedf0';
            context.fillText(label, left + 2, top);
        });
    }
}
