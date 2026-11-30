const bounds = {
    start: [0, 8000], end: [0, 8000], fade: [0, 1000], blend: [0, 100], delay: [0, 1000], gain: [-24, 12],
    sourceStart: [0, 20000], sourceEnd: [0, 20000], mixStart: [0, 20000], mixEnd: [0, 20000],
};

/** Inputs that describe the A/B selection; editing them discards a confirmation. */
export const selectionFields = ['sourceStart', 'sourceEnd', 'mixStart', 'mixEnd'];

export function readSettings(form) {
    const fields = new FormData(form);
    const settings = {dc: fields.has('dc')};
    for (const [name, [min, max]] of Object.entries(bounds)) {
        const raw = fields.get(name);
        if (raw === null) continue;
        const value = Number(raw);
        if (!Number.isFinite(value) || value < min || value > max) throw new Error(`Check ${name}.`);
        settings[name] = value;
    }
    for (const name of ['start', 'end', 'fade', 'blend', 'delay', 'gain']) {
        if (settings[name] === undefined) throw new Error(`Check ${name}.`);
    }
    return settings;
}
