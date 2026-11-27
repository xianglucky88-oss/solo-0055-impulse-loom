let context;
export function audioContext() {
    context ??= new AudioContext();
    return context;
}
