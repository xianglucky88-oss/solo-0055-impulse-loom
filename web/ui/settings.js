const bounds = {start:[0,8000],end:[0,8000],fade:[0,1000],blend:[0,100],delay:[0,1000],gain:[-24,12]};
export function readSettings(form) {
    const fields = new FormData(form);
    const settings = {dc:fields.has('dc')};
    for (const [name,[min,max]] of Object.entries(bounds)) {
        const value = Number(fields.get(name));
        if (!Number.isFinite(value) || value < min || value > max) throw new Error(`Check ${name}.`);
        settings[name] = value;
    }
    return settings;
}

// Peak-repair settings from the second form. The ceiling is a fraction of full
// scale; minimum gain and the per-frame change limit are plain multipliers.
export function readFixSettings(form) {
    const fields = new FormData(form);
    const number = name => {
        const raw = fields.get(name);
        const value = Number(raw);
        if (raw === null || raw === '' || !Number.isFinite(value)) throw new Error(`Check ${name}.`);
        return value;
    };
    const regions = String(fields.get('regions') ?? '').trim();
    if (!regions) throw new Error('Circle at least one peak region (start-end frame pairs).');
    const ceiling = number('ceiling');
    if (ceiling <= 0 || ceiling > 1) throw new Error('Peak ceiling must be greater than 0 and at most 1 (fraction of full scale).');
    const minGain = number('minGain');
    if (minGain <= 0 || minGain > 1) throw new Error('Minimum gain must be greater than 0 and at most 1.');
    const maxStep = number('maxStep');
    if (maxStep <= 0 || maxStep > 1) throw new Error('Max gain change per frame must be greater than 0 and at most 1.');
    return {regions, ceiling, minGain, maxStep};
}
