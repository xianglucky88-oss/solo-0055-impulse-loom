export function measure(clip) {
    return clip.channels.map(channel => {
        let peak=0, square=0, over=0;
        for (const value of channel) {
            const magnitude=Math.abs(value);
            peak=Math.max(peak,magnitude);
            square+=value*value;
            if (magnitude>1) over++;
        }
        return {peak,rms:Math.sqrt(square/channel.length),over};
    });
}
