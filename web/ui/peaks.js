export function envelope(samples, columns) {
    return Array.from({length:columns}, (_,i) => {
        const start = Math.floor(i*samples.length/columns);
        const end = Math.max(start+1,Math.floor((i+1)*samples.length/columns));
        let low=0, high=0;
        for(let j=start;j<end;j++) { low=Math.min(low,samples[j]); high=Math.max(high,samples[j]); }
        return [low,high];
    });
}
