// Small, fully determined proof cases for the reverse pre-echo stage.
//
// Every fixture is exact: the response has only a handful of non-zero frames,
// so the expected reverse pre-echo can be written down by hand and compared
// against the DSP output frame by frame.

import {clip} from './clip.js';
import {planPreEcho, renderPreEchoProgram} from './pre-echo.js';

export function proofKernelFive() {
    return clip([Float32Array.from([0.5, 0, 0.25, 0, 0.125])]);
}

export function proofKernelTwo() {
    return clip([Float32Array.from([0.5, 0.5])]);
}

// Six frames. Two half-amplitude single-frame strikes sit on frames 1 and 5.
export function proofSourceTwoStrikes() {
    const samples = new Float32Array(6);
    samples[1] = 0.5;
    samples[5] = 0.5;
    return clip([samples]);
}

// Seven frames. One half-amplitude single-frame strike on frame 6.
export function proofSourceOneStrike() {
    const samples = new Float32Array(7);
    samples[6] = 0.5;
    return clip([samples]);
}

export const proofBaseSettings = {
    start: 0,
    end: 0,
    fade: 0,
    blend: 50,
    delay: 0,
    gain: 0,
    dc: false
};

// First proof: strike one lands with no empty frames at original level; strike
// two may leave 0–2 empty frames and keeps at least 3/4; frame 4 is protected
// at 0.11 of full scale.
export function proofTwoStrikes() {
    return {
        id: 'two-strikes',
        title: 'Two strikes · protected dialogue frame',
        source: proofSourceTwoStrikes(),
        impulse: proofKernelFive(),
        settings: {
            ...proofBaseSettings,
            strikes: [
                {start: 1, end: 2, gapMin: 0, gapMax: 0, retainMin: 1},
                {start: 5, end: 6, gapMin: 0, gapMax: 2, retainMin: 0.75}
            ],
            regions: [{start: 4, end: 5, ceiling: 0.11, active: true}],
            expectations: {
                strikeOneWet: [[-4, 1 / 32], [-2, 1 / 16], [0, 1 / 8]],
                protectedFrame: 4,
                ceiling: 0.11,
                retainMin: 0.75,
                gapRange: [0, 2]
            }
        }
    };
}

// Second proof: one strike at frame 6; the response has two equal half frames.
// Frame 3 and frame 5 are each protected at 0.11. Keeping either region alone is
// deliverable, but keeping both has no compliant landing.
export function proofConflict() {
    return {
        id: 'conflict',
        title: 'Single strike · opposing protection regions',
        source: proofSourceOneStrike(),
        impulse: proofKernelTwo(),
        settings: {
            ...proofBaseSettings,
            strikes: [{start: 6, end: 7, gapMin: 0, gapMax: 1, retainMin: 1}],
            regions: [
                {start: 3, end: 4, ceiling: 0.11, active: true},
                {start: 5, end: 6, ceiling: 0.11, active: true}
            ],
            expectations: {
                conflict: true
            }
        }
    };
}

// Single-strike version of the two-frame proof with no protection regions: the
// strike may leave zero or one empty frame at original level.
export function proofSingleStrike() {
    return {
        id: 'single-strike',
        title: 'Single strike · two-frame response',
        source: proofSourceOneStrike(),
        impulse: proofKernelTwo(),
        settings: {
            ...proofBaseSettings,
            strikes: [{start: 6, end: 7, gapMin: 0, gapMax: 1, retainMin: 1}],
            regions: [],
            expectations: {retain: 1, gapRange: [0, 1]}
        }
    };
}

export function proofs() {
    return [proofTwoStrikes(), proofConflict(), proofSingleStrike()];
}

// Conflict case with just one of the protection regions active.
export function proofConflictOnly(keep) {
    const base = proofConflict();
    return {
        ...base,
        id: `conflict-${keep}`,
        title: `Single strike · keep protection region ${keep + 1}`,
        settings: {
            ...base.settings,
            regions: base.settings.regions.map((region, index) => ({...region, active: index === keep}))
        }
    };
}

function near(actual, expected, tolerance = 1e-9) {
    return Math.abs(actual - expected) <= tolerance;
}

function render(caseData, overrides = {}) {
    const settings = {...caseData.settings, ...overrides};
    const plan = planPreEcho(caseData.source, caseData.impulse, {
        strikes: settings.strikes,
        regions: settings.regions,
        blend: settings.blend,
        gain: settings.gain,
        delay: settings.delay
    });
    return {plan, result: plan.feasible ? renderPreEchoProgram(caseData.source, caseData.impulse, plan) : null};
}

// Machine-checkable verification of the two documented proofs and the
// standalone single-strike case.  Returns a list of {name, ok, detail}.
export function checkProofs() {
    const checks = [];
    const record = (name, ok, detail) => checks.push({name, ok, detail});

    const two = proofTwoStrikes();
    const {plan: planTwo, result: resultTwo} = render(two);
    record('two-strikes feasible', planTwo.feasible, planTwo.feasible ? 'ok' : 'no landing found');

    const first = planTwo.segments[0];
    record('first strike empty frames = 0', first.gap === 0, `gap ${first.gap}`);
    record('first strike original level', near(first.retain, 1), `retain ${first.retain}`);

    if (resultTwo) {
        const expectations = two.settings.expectations.strikeOneWet;
        for (const [frame, expected] of expectations) {
            // The first strike's own pre-echo contribution, before any overlap.
            const raw = planTwo._reverseStrikes[0][0];
            const offset = frame - first.preEchoStart;
            const value = offset >= 0 && offset < raw.length ? raw[offset] * planTwo.wetScale * first.retain : 0;
            record(`first strike wet @${frame} = ${expected}`, near(value, expected), `${value}`);
        }
        record('render frame count', resultTwo.frames === planTwo.frames, `${resultTwo.frames}/${planTwo.frames}`);
    }

    const second = planTwo.segments[1];
    record('second strike gap inside range', second.gap >= 0 && second.gap <= 2, `gap ${second.gap}`);
    record('second strike retains >= 3/4', second.retain >= 0.75 - 1e-9, `retain ${second.retain}`);
    const region = planTwo.regions[0];
    record('protected frame 4 peak <= 0.11', region.peak <= 0.11 + 1e-6, `peak ${region.peak} @ frame ${region.peakFrame}`);

    const conflict = proofConflict();
    const rendered = render(conflict);
    record('conflict case infeasible', rendered.plan.feasible === false, rendered.plan.feasible ? 'feasible' : 'ok');
    record('conflict names both regions', Array.isArray(rendered.plan.conflict) && rendered.plan.conflict.length === 2,
        JSON.stringify(rendered.plan.conflict));
    for (const keep of [0, 1]) {
        const regions = conflict.settings.regions.map((entry, index) => ({...entry, active: index === keep}));
        const single = render(conflict, {regions});
        record(`conflict: region ${keep} alone deliverable`, single.plan.feasible, single.plan.feasible ? 'ok' : 'blocked');
    }

    const single = proofSingleStrike();
    const renderedSingle = render(single);
    record('single strike feasible', renderedSingle.plan.feasible, renderedSingle.plan.feasible ? 'ok' : 'blocked');
    record('single strike original level', near(renderedSingle.plan.segments[0].retain, 1), `${renderedSingle.plan.segments[0].retain}`);
    record('single strike gap 0 or 1', [0, 1].includes(renderedSingle.plan.segments[0].gap), `gap ${renderedSingle.plan.segments[0].gap}`);

    return checks;
}

// `node web/dsp/proof.js` runs the numeric self-check for the documented
// proofs and exits non-zero if any expectation drifts.
if (typeof process !== 'undefined' && import.meta.url === `file://${process.argv[1]}`) {
    const checks = checkProofs();
    for (const check of checks) {
        console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name} · ${check.detail}`);
    }
    const failures = checks.filter(check => !check.ok).length;
    console.log(failures === 0 ? `\nAll ${checks.length} checks passed.` : `\n${failures} check(s) failed.`);
    process.exitCode = failures === 0 ? 0 : 1;
}
