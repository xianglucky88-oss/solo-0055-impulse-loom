export function envelope(samples, columns) {
    return Array.from({length:columns}, (_,i) => {
        const start = Math.floor(i*samples.length/columns);
        const end = Math.max(start+1,Math.floor((i+1)*samples.length/columns));
        let low=0, high=0;
        for(let j=start;j<end;j++) { low=Math.min(low,samples[j]); high=Math.max(high,samples[j]); }
        return [low,high];
    });
}

// 稀疏响应的包络：只遍历非零抽头，不分配逻辑全长数组。
export function sparseEnvelope({indices, values}, frames, columns) {
    const low = new Float64Array(columns);
    const high = new Float64Array(columns);
    for (let i = 0; i < indices.length; i++) {
        const column = Math.min(columns - 1, Math.floor(indices[i] * columns / frames));
        const value = values[i];
        if (value < low[column]) low[column] = value;
        if (value > high[column]) high[column] = value;
    }
    return Array.from({length: columns}, (_, i) => [low[i], high[i]]);
}
