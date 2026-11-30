import {session,invalidate,proofCases,inputKey} from './ui/session.js';
import {waveform} from './ui/waveform.js';
import {describeLevels} from './ui/levels.js';
import {readSettings,formatStrikes,formatRegions} from './ui/settings.js';
import {readSound} from './ui/import.js';
import {play,stop} from './ui/player.js';
import {download} from './ui/download.js';

const $ = id => document.getElementById(id);
const worker = new Worker('./ui/worker.js',{type:'module'});
const status = text => { $('status').textContent = text; };

function redraw() {
    const plan = session.plan;
    waveform($('source'),session.source,plan);
    waveform($('impulse'),session.print?.kernel ?? session.impulse);
    const wet = $('wet');
    if(session.print?.result) waveform(wet,session.print.result);
    else wet.getContext('2d').clearRect(0,0,wet.width,wet.height);
    describeLevels($('levels'),session.print?.metrics ?? [],plan);
    const ready = !!session.print?.result;
    $('wet-play').disabled = $('download').disabled = !ready;
    $('proof-status').textContent = session.proof ?? '';
}

function fillControls(settings) {
    const form = $('controls');
    for (const [name,value] of Object.entries(settings)) {
        const field = form.elements.namedItem(name);
        if (!field) continue;
        if (name === 'strikes') field.value = formatStrikes(value);
        else if (name === 'regions') field.value = formatRegions(value);
        else if (field.type === 'checkbox') field.checked = !!value;
        else field.value = value;
    }
}

function render() {
    invalidate(); redraw();
    try {
        const settings = readSettings($('controls'), session.source);
        session.key = inputKey(session.source, session.impulse);
        worker.postMessage({version:session.version, source:session.source, impulse:session.impulse, settings});
        status('Rendering…');
    } catch(error) { status(error.message); }
}

worker.onmessage = ({data}) => {
    if(data.version!==session.version) return;
    if(data.error) { status(data.error); return; }
    if (data.output.infeasible) {
        session.conflict = data.output.plan;
        // Restore the last audible mix only when it belongs to this same
        // program material; a fresh input has no earlier proof to keep.
        const kept = data.output.plan.conflict.map(index => index + 1).join(', ');
        const fallback = session.lastGood && session.lastGoodKey === session.key ? session.lastGood : undefined;
        session.print = fallback;
        session.plan = fallback?.plan;
        status(`No compliant landing. Regions ${kept} cannot be honoured together; ${fallback ? 'the previous mix is kept.' : 'no earlier mix exists.'}`);
        session.proof = `Conflict: protection regions ${kept} block every empty-frame and multiplier choice.`;
        redraw();
        return;
    }
    session.print = data.output;
    session.lastGood = data.output;
    session.lastGoodKey = session.key;
    session.plan = data.output.plan;
    const seconds = (session.print.result.frames/session.print.result.sampleRate).toFixed(3);
    status(`Ready · ${seconds} s · cue at file frame ${session.plan.cueFrame}`);
    session.proof = `Cue at file frame ${session.plan.cueFrame}; program runs ${session.plan.startFrame}…${session.plan.endFrame} on the source axis.`;
    redraw();
};
worker.onerror = () => status('The render worker stopped unexpectedly. Reload to try again.');

for(const key of ['source','impulse']) {
    let request=0;
    $(`${key}-file`).onchange = async event => {
        const file=event.target.files[0];
        if(!file) return;
        const id=++request;
        try {
            const clip=await readSound(file);
            if(id!==request) return;
            session[key]=clip;
            $(`${key}-name`).textContent=file.name;
            render();
        } catch(error) { if(id===request) status(error.message); }
    };
}
$('controls').onsubmit = event => {event.preventDefault(); render();};
$('controls').oninput = () => { invalidate(); redraw(); status('Settings changed. Render to hear the new mix.');};

function audition(clip,label,plan) {
    status(`Playing ${label}`);
    // The rendered program already spans the earlier of zero and the earliest
    // complete pre-echo start through the original sound's final frame.
    play(clip,() => status('Playback ended.'),{fromFrame:0,frames:plan?.frames ?? clip.frames}).catch(error => status(error.message));
}
$('dry-play').onclick=() => audition(session.source,'source');
$('wet-play').onclick=() => audition(session.print?.result,'mix',session.plan);
$('stop').onclick=() => { stop(); status('Playback stopped.'); };
$('download').onclick=() => download(session.print.result,{cueFrame:session.plan?.cueFrame,filename:'impulse-loom.wav'});

function loadProof(name) {
    const make = proofCases[name];
    if (!make) return;
    const caseData = make();
    session.source = caseData.source;
    session.impulse = caseData.impulse;
    $('source-name').textContent = caseData.title;
    $('impulse-name').textContent = caseData.impulse.frames === 5 ? 'Five-frame response' : 'Two-frame response';
    fillControls({...caseData.settings, strikes: caseData.settings.strikes, regions: caseData.settings.regions});
    session.proof = caseData.title;
    render();
}
for (const name of Object.keys(proofCases)) {
    const button = document.getElementById(`proof-${name}`);
    if (button) button.onclick = () => loadProof(name);
}

render();
