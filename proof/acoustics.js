// Acoustic room model used by the simulated 44.1 kHz device. A mallet strike
// is convolved with the room impulse, so the mono microphone captures direct
// sound plus discrete, room-specific reflections. Switching rooms shifts the
// reflection arrival times clearly, as the proof requires.

export function makeRoomImpulse(deviceRate, {seed = 1, firstReflectionMs = 38, gain = 0.5} = {}) {
    const length = Math.round(deviceRate * 0.9);
    const impulse = new Float64Array(length);
    impulse[0] = 0.8;
    const reflections = [
        [firstReflectionMs, gain],
        [firstReflectionMs * 1.7, -gain * 0.6],
        [firstReflectionMs * 2.6, gain * 0.35],
    ];
    for (const [ms, value] of reflections) {
        impulse[Math.round(deviceRate * ms / 1000)] = value;
    }
    let random = seed * 7919 + 13;
    const diffuseStart = Math.round(deviceRate * 0.12);
    for (let i = diffuseStart; i < length; i++) {
        random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
        impulse[i] += (random / 4294967296 - 0.5) * 0.05
            * Math.exp(-(i / deviceRate - 0.12) * 7);
    }
    return impulse;
}

// Direct-sum convolver sized for the short proof clips; keeps the simulator
// independent of the engine's streaming FFT path.
export function convolveDirect(input, impulse) {
    const output = new Float64Array(input.length + impulse.length - 1);
    for (let i = 0; i < input.length; i++) {
        if (input[i] === 0) continue;
        for (let j = 0; j < impulse.length; j++) {
            output[i + j] += input[i] * impulse[j];
        }
    }
    return output;
}

// A mallet strike: short decaying tonal burst with a sharp, distinguishable
// onset. Amplitude stays well below clipping even with reflections summed.
export function malletStrike(deviceRate, whenSample, {freq = 220, amplitude = 0.32} = {}) {
    const clip = new Float64Array(Math.round(deviceRate * 0.45));
    const offset = Math.round(whenSample);
    for (let i = 0; i < clip.length; i++) {
        const t = i / deviceRate;
        const attack = Math.min(1, t * 1200);
        clip[i] = amplitude * attack * Math.exp(-t * 22)
            * (Math.sin(2 * Math.PI * freq * t) + 0.25 * Math.sin(2 * Math.PI * freq * 2.7 * t));
    }
    return {clip, offset};
}

export function mixInto(target, clip, offset) {
    for (let i = 0; i < clip.length && offset + i < target.length; i++) {
        target[offset + i] += clip[i];
    }
}
