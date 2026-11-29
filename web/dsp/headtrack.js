export function normalizeAngle(degrees) {
    if (!Number.isFinite(degrees)) throw new Error('Angles must be finite numbers.');
    const wrapped = ((degrees + 180) % 360 + 360) % 360 - 180;
    return wrapped === -180 ? 180 : wrapped;
}

export function shortArcDelta(from, to) {
    return normalizeAngle(to - from);
}

function checkMarks(marks) {
    if (!Array.isArray(marks) || marks.length === 0) throw new Error('Heading marks must be a non-empty list.');
    let previous = -1;
    for (const mark of marks) {
        if (!mark || !Number.isInteger(mark.frame) || mark.frame < 0 || !Number.isFinite(mark.angle)) throw new Error('Heading marks need non-negative integer frames and finite angles.');
        if (mark.frame <= previous) throw new Error('Heading marks must be ordered by increasing frame.');
        previous = mark.frame;
    }
    if (marks[0].frame !== 0) throw new Error('The first heading mark must sit on frame 0.');
    return marks;
}

export function orientationAt(marks, frame) {
    if (frame <= marks[0].frame) return normalizeAngle(marks[0].angle);
    for (let i = 1; i < marks.length; i++) {
        if (frame <= marks[i].frame) {
            const head = marks[i-1], target = marks[i];
            const progress = (frame - head.frame)/(target.frame - head.frame);
            return normalizeAngle(head.angle + progress*shortArcDelta(head.angle, target.angle));
        }
    }
    return normalizeAngle(marks[marks.length-1].angle);
}

export function headTrack(marks) {
    const checked = checkMarks(marks);
    return frame => orientationAt(checked, frame);
}

export function parseMarks(text) {
    const marks = String(text).trim().split(/[,\s]+/).filter(Boolean).map(token => {
        const match = /^(\d+):(-?\d+(?:\.\d+)?)$/.exec(token);
        if (!match) throw new Error(`Cannot read heading mark "${token}"; use frame:angle pairs.`);
        return {frame: Number(match[1]), angle: Number(match[2])};
    });
    return checkMarks(marks);
}
