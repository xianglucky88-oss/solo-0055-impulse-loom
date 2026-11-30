import {createAudition,renderBlock,selectSide,auditionFrame,pairAt} from '../dsp/loop.js';

/**
 * Realtime loop player for the A/B audition.
 *
 * The player pulls frames only when the audio device asks for them, so the
 * shared loop state's `sent` counter always equals the number of frames that
 * have actually been handed to the output. Every side switch begins at that
 * counter, which is the "continue from the next frame to deliver" rule. Pause
 * simply stops the callbacks without resetting `sent`, so resuming continues
 * from the next undelivered frame; the readout keeps working while paused
 * because it reads the shared state directly.
 */

let context;
let processor;
let state;
let onUpdate;

const sampleRate = 24000;

function loopContext() {
    context ??= new AudioContext({sampleRate});
    return context;
}

function connect() {
    const node = loopContext().createScriptProcessor(1024, state.channels, state.channels);
    node.onaudioprocess = event => {
        const count = event.outputBuffer.length;
        const block = renderBlock(state, count);
        for (let c = 0; c < event.outputBuffer.numberOfChannels; c++) {
            const target = event.outputBuffer.getChannelData(c);
            target.set(block.channels[Math.min(c, block.channels.length - 1)]);
        }
        onUpdate?.();
    };
    node.connect(loopContext().destination);
    processor = node;
}

/**
 * Start a fresh loop from two already-matched sides. `sides` is
 * {dry, wet, windows, level} from the renderer.
 */
export async function playLoop(sides, target = 'dry', update) {
    stopLoop();
    await loopContext().resume();
    state = createAudition({
        dry: sides.dry,
        dryWindow: sides.windows.dry,
        wet: sides.wet,
        wetWindow: sides.windows.wet,
        target,
    });
    onUpdate = update;
    connect();
    onUpdate?.();
}

/** Crossfade toward `target` starting at the next frame to deliver. */
export function switchTo(target) { if (state) { selectSide(state, target); onUpdate?.(); } }

export function pauseLoop() {
    if (!processor) return;
    processor.onaudioprocess = null;
    processor.disconnect();
    processor = undefined;
    onUpdate?.();
}

export function resumeLoop() {
    if (processor || !state) return;
    connect();
}

export function stopLoop() {
    if (processor) {
        processor.onaudioprocess = null;
        processor.disconnect();
        processor = undefined;
    }
    state = undefined;
    onUpdate = undefined;
}

export function isPlaying() { return !!processor; }
export function loopPosition() { return state?.sent ?? 0; }
export function loopSide() { return state?.target; }

/** Current same-frame pair and delivery weight (for the live readout/tests). */
export function loopFrame(n) {
    if (!state) return undefined;
    return {pair: pairAt(state, n), out: auditionFrame(state, n), weight: state.weight};
}
