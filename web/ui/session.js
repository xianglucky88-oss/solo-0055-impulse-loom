import {chamber} from '../dsp/room.js';
import {strike} from '../dsp/generator.js';
import {proofTwoStrikes, proofConflict, proofConflictOnly, proofSingleStrike} from '../dsp/proof.js';

export const session={
    source:strike(),
    impulse:chamber(),
    print:undefined,     // current audible mix output
    plan:undefined,      // plan for the current mix (or the infeasible attempt)
    lastGood:undefined,  // last feasible output kept as a fallback proof
    conflict:undefined,  // conflict report when the latest attempt is infeasible
    version:0,
    proof:undefined
};

// Bumping the version makes stale worker replies irrelevant.  The last good
// mix is retained separately so an infeasible attempt never wipes it out.
export function invalidate() {
    session.version++;
    session.print = undefined;
    session.plan = undefined;
    session.conflict = undefined;
}

// Cheap content signature so a fallback proof is only reused for the same
// program material, even when a proof button hands over a fresh copy.
export function clipSignature(clip) {
    if (!clip) return 'none';
    let hash = 2166136261 >>> 0;
    const stride = Math.max(1, Math.floor(clip.frames / 4096));
    for (const channel of clip.channels) {
        for (let i = 0; i < channel.length; i += stride) {
            hash = Math.imul(hash ^ Math.round(channel[i] * 1e6), 16777619) >>> 0;
        }
    }
    return `${clip.sampleRate}:${clip.frames}:${clip.channels.length}:${hash.toString(16)}`;
}

export function inputKey(source, impulse) {
    return `${clipSignature(source)}|${clipSignature(impulse)}`;
}

export const proofCases = {
    'two-strikes': proofTwoStrikes,
    conflict: proofConflict,
    'conflict-first': () => proofConflictOnly(0),
    'conflict-second': () => proofConflictOnly(1),
    'single-strike': proofSingleStrike
};
