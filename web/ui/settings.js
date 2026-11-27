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
