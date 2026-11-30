import {validateStrikes, validateRegions} from '../dsp/pre-echo.js';

const bounds = {start:[0,8000],end:[0,8000],fade:[0,1000],blend:[0,100],delay:[0,1000],gain:[-24,12]};

export function readSettings(form, source) {
    const fields = new FormData(form);
    const settings = {dc:fields.has('dc')};
    for (const [name,[min,max]] of Object.entries(bounds)) {
        const value = Number(fields.get(name));
        if (!Number.isFinite(value) || value < min || value > max) throw new Error(`Check ${name}.`);
        settings[name] = value;
    }
    settings.strikes = readStrikes(fields, source);
    settings.regions = readRegions(fields, source?.sampleRate ?? 24000);
    return settings;
}

// Strike rows are text areas: one strike per line, `start,end,gapMin,gapMax,retain`.
// Blank lines are ignored and a lone `-` marks "no strikes".
function parseList(text) {
    return String(text ?? '').split('\n').map(line => line.trim()).filter(line => line && line !== '-');
}

export function readStrikes(fields, source) {
    const frames = source?.frames ?? Infinity;
    const list = parseList(fields.get('strikes')).map((line, index) => {
        const parts = line.split(/[, ]+/).map(Number);
        if (parts.length < 2 || parts.some(value => !Number.isFinite(value))) {
            throw new Error(`Strike line ${index + 1} should read like "start,end,gapMin,gapMax,retain".`);
        }
        const [start, end, gapMin = 0, gapMax = gapMin, retainMin = 1] = parts;
        return {start, end, gapMin, gapMax, retainMin};
    });
    return validateStrikes(list, Number.isFinite(frames) ? frames : Math.max(0, ...list.map(strike => Math.round(strike.end))));
}

// Protection rows: `start,end,ceiling` optionally followed by `on|off`.
export function readRegions(fields) {
    const list = parseList(fields.get('regions')).map((line, index) => {
        const parts = line.split(/[, ]+/);
        const start = Number(parts[0]);
        const end = Number(parts[1]);
        const ceiling = Number(parts[2]);
        const active = parts[3] !== 'off';
        if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(ceiling)) {
            throw new Error(`Protection line ${index + 1} should read like "start,end,ceiling".`);
        }
        return {start, end, ceiling, active};
    });
    return validateRegions(list);
}

// Human-readable presets used by the proof buttons.
export function formatStrikes(strikes) {
    return strikes.map(strike =>
        [strike.start, strike.end, strike.gapMin, strike.gapMax, strike.retainMin].join(',')
    ).join('\n');
}

export function formatRegions(regions) {
    return regions.map(region =>
        [region.start, region.end, region.ceiling, region.active === false ? 'off' : 'on'].join(',')
    ).join('\n');
}
