import {normalizeAngle} from './headtrack.js';

export function firstNonzero(samples) {
    for (let i = 0; i < samples.length; i++) if (samples[i] !== 0) return i;
    return -1;
}

function sumOfSquares(samples) {
    let total = 0;
    for (const value of samples) total += value*value;
    return total;
}

export function measuredSet(entries) {
    if (!Array.isArray(entries) || entries.length < 3) throw new Error('Need at least three measured angles to cover the circle.');
    const nodes = entries.map(({angle, left, right}) => ({
        angle: normalizeAngle(angle),
        ears: [left, right].map(channel => {
            const delay = firstNonzero(channel);
            if (delay < 0) throw new Error('Measured ear responses must not be silent.');
            const body = channel.slice(delay);
            return {delay, body, energy: sumOfSquares(body)};
        }),
    }));
    nodes.sort((a, b) => a.angle - b.angle);
    for (let i = 0; i < nodes.length; i++) {
        const gap = (nodes[(i+1) % nodes.length].angle - nodes[i].angle + 360) % 360;
        if (gap < 1e-9) throw new Error('Measured angles must be distinct.');
        if (gap >= 180) throw new Error('Adjacent measured angles must stay under a half circle apart.');
    }
    for (let ear = 0; ear < 2; ear++) {
        const polarity = Math.sign(nodes[0].ears[ear].body[0]);
        if (nodes.some(node => Math.sign(node.ears[ear].body[0]) !== polarity)) throw new Error('Measured first arrivals must share polarity in each ear.');
    }
    return nodes;
}

function segment(nodes, angle) {
    const target = normalizeAngle(angle);
    for (let i = 0; i < nodes.length; i++) {
        const next = (i+1) % nodes.length;
        const gap = (nodes[next].angle - nodes[i].angle + 360) % 360;
        const offset = (target - nodes[i].angle + 360) % 360;
        if (offset <= gap) return {from: nodes[i], to: nodes[next], weight: gap === 0 ? 0 : offset/gap};
    }
    return {from: nodes[nodes.length-1], to: nodes[0], weight: 0};
}

function exactEar(node) {
    const response = new Float32Array(node.delay + node.body.length);
    response.set(node.body, node.delay);
    return {delay: node.delay, response};
}

function blendEar(from, to, weight) {
    if (weight === 0) return exactEar(from);
    if (weight === 1) return exactEar(to);
    let delay = (1-weight)*from.delay + weight*to.delay;
    const snapped = Math.round(delay);
    if (Math.abs(delay - snapped) < 1e-9) delay = snapped;
    const length = Math.max(from.body.length, to.body.length);
    const body = new Float64Array(length);
    for (let i = 0; i < length; i++) body[i] = (1-weight)*(from.body[i] ?? 0) + weight*(to.body[i] ?? 0);
    const energy = (1-weight)*from.energy + weight*to.energy;
    const base = Math.floor(delay);
    const fraction = delay - base;
    const placed = new Float64Array(base + length + (fraction > 0 ? 1 : 0));
    for (let i = 0; i < length; i++) {
        placed[base+i] += (1-fraction)*body[i];
        if (fraction > 0) placed[base+i+1] += fraction*body[i];
    }
    const scale = Math.sqrt(energy/sumOfSquares(placed));
    const response = new Float32Array(placed.length);
    for (let i = 0; i < placed.length; i++) response[i] = placed[i]*scale;
    return {delay, response};
}

export function earResponse(nodes, angle) {
    const {from, to, weight} = segment(nodes, angle);
    return {
        angle: normalizeAngle(angle),
        left: blendEar(from.ears[0], to.ears[0], weight),
        right: blendEar(from.ears[1], to.ears[1], weight),
    };
}
