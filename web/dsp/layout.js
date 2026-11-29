// WAVE_FORMAT_EXTENSIBLE channel-mask helpers for the 5.1 deliverable.
export const FL = 0x1, FR = 0x2, FC = 0x4, LFE = 0x8, BL = 0x10, BR = 0x20, SL = 0x200, SR = 0x400;
export const rearMask = FL | FR | FC | LFE | BL | BR;
export const sideMask = FL | FR | FC | LFE | SL | SR;

const SPEAKERS = [
    [FL, 'FL', 'Front left'],
    [FR, 'FR', 'Front right'],
    [FC, 'FC', 'Front center'],
    [LFE, 'LFE', 'Low frequency effects'],
    [BL, 'BL', 'Back left'],
    [BR, 'BR', 'Back right'],
    [SL, 'SL', 'Side left'],
    [SR, 'SR', 'Side right'],
];

export function speakerName(id) {
    return SPEAKERS.find(([, key]) => key === id)?.[2] ?? id;
}

// File channel order follows ascending speaker-mask bit, which for both
// accepted 5.1 masks is FL, FR, FC, LFE, then the surround pair.
export function layoutFor(mask, channelCount = 6) {
    if (mask !== rearMask && mask !== sideMask) throw new Error('Source needs front L/R, center, LFE and a side or rear pair. Labels are missing or the layout is not 5.1; cannot render this file.');
    const ids = SPEAKERS.filter(([bit]) => mask & bit).map(([, key]) => key);
    if (ids.length !== channelCount) throw new Error(`Source channel mask ${mask} does not match ${channelCount} channels; cannot render.`);
    return ids;
}

export function labelFor(mask) {
    if (mask === sideMask) return '5.1 side';
    if (mask === rearMask) return '5.1 rear';
    return 'unlabeled';
}

export function lfeIndex(layout) {
    const index = layout.indexOf('LFE');
    if (index < 0) throw new Error('Source is missing the LFE channel; cannot render.');
    return index;
}
