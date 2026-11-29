// Stable identities for sound materials.
// Built-in materials keep fixed identifiers; imported materials are identified
// by a hash of the original file bytes, so renaming a file never changes the
// identifier while different original contents always get distinct ones.

export const SOURCE_BUILTIN_ID = 'builtin:mallet-phrase';
export const IMPULSE_BUILTIN_ID = 'builtin:stereo-chamber';

export const BUILTIN_SOURCE_NAME = 'Mallet phrase';
export const BUILTIN_IMPULSE_NAME = 'Stereo chamber';

export function withIdentity(clip, id, name) {
    return {...clip, identity: {id, name}};
}
