// Independent feasibility checker for the gain envelope, used only by tests.
// It does not reuse the solver's min-plus construction: it computes, for each
// frame, the exact pointwise feasible interval under
//   |g[i]-g[i-1]| <= step,  minGain <= g <= 1,  |master[i]|*g <= ceiling inside,
//   g = 1 outside the union,
// and then decides whether that interval is non-empty everywhere.
//
// For a chain of difference constraints the tightest bounds are
//   lower[i] = max_j (baseLower[j] - step*|i-j|)
//   upper[i] = min_j (baseUpper[j] + step*|i-j|)
// which split into a left-to-right and a right-to-left pass computed from the
// *base* arrays and then combined (not chained through propagated values).
export function feasible(master, {regions, ceiling, minGain, maxStep}) {
    const frames = master.channels[0].length;
    const inside = new Uint8Array(frames);
    for (const [start, end] of regions) for (let i = start; i < end; i++) inside[i] = 1;

    const baseLower = new Float64Array(frames);
    const baseUpper = new Float64Array(frames);
    for (let i = 0; i < frames; i++) {
        if (!inside[i]) { baseLower[i] = 1; baseUpper[i] = 1; continue; }
        let peak = 0;
        for (const channel of master.channels) peak = Math.max(peak, Math.abs(channel[i]));
        baseLower[i] = minGain;
        baseUpper[i] = peak > 0 ? Math.min(1, ceiling / peak) : 1;
        if (baseUpper[i] < baseLower[i]) return false;
    }

    const lower = new Float64Array(frames);
    const upper = new Float64Array(frames);

    // left-to-right and right-to-left, each from the base arrays.
    const lowerL = new Float64Array(frames);
    for (let i = 0; i < frames; i++) lowerL[i] = i === 0 ? baseLower[i] : Math.max(baseLower[i], lowerL[i - 1] - maxStep);
    const lowerR = new Float64Array(frames);
    for (let i = frames - 1; i >= 0; i--) lowerR[i] = i === frames - 1 ? baseLower[i] : Math.max(baseLower[i], lowerR[i + 1] - maxStep);

    const upperL = new Float64Array(frames);
    for (let i = 0; i < frames; i++) upperL[i] = i === 0 ? baseUpper[i] : Math.min(baseUpper[i], upperL[i - 1] + maxStep);
    const upperR = new Float64Array(frames);
    for (let i = frames - 1; i >= 0; i--) upperR[i] = i === frames - 1 ? baseUpper[i] : Math.min(baseUpper[i], upperR[i + 1] + maxStep);

    for (let i = 0; i < frames; i++) {
        lower[i] = Math.max(lowerL[i], lowerR[i]);
        upper[i] = Math.min(upperL[i], upperR[i]);
        if (lower[i] > upper[i] + 1e-12) return false;
        if (lower[i] < minGain - 1e-12) return false;
    }
    return true;
}
