import {session,invalidate} from './ui/session.js';
import {waveform} from './ui/waveform.js';
import {describeLevels, describePeakFix} from './ui/levels.js';
import {readSettings, readFixSettings} from './ui/settings.js';
import {readSound, readHandoff} from './ui/import.js';
import {play,stop} from './ui/player.js';
import {download,downloadFloat} from './ui/download.js';
import {makeDirectPrint, makeRepairedPrint} from './ui/render-print.js';
import {parseRegionText, normalizeRegions} from './dsp/peak-fix.js';

const $ = id => document.getElementById(id);
const worker = new Worker('./ui/worker.js',{type:'module'});
const status = text => { $('status').textContent = text; };
const framesOf = master => master?.channels?.[0]?.length ?? 0;

function currentMaster() { return session.master ?? session.print?.master; }

function redraw() {
    waveform($('source'),session.source);
    waveform($('impulse'),session.print?.kernel ?? session.kernel ?? session.impulse);
    const wet = $('wet');
    const shown = session.print?.float ?? session.master;
    if(shown) waveform(wet,shown,{regions:session.peak?.regions,gains:session.peak?.gains});
    else wet.getContext('2d').clearRect(0,0,wet.width,wet.height);
    describeLevels($('levels'),session.print?.metrics ?? []);
    describePeakFix($('peak-report'),session.peak);
    const hasPrint = Boolean(session.print);
    $('wet-play').disabled = !hasPrint;
    $('download').disabled = !hasPrint;
    $('download-float').disabled = !currentMaster();
    const master = currentMaster();
    $('master-name').textContent = master
        ? `${session.handoffName ? `${session.handoffName} · ` : ''}${master.channels.length===1?'mono':'stereo'} float · ${framesOf(master)} frames`
        : 'Post-gain float mix';
}

function render() {
    invalidate();
    session.handoffName = undefined;
    redraw();
    try {
        const settings = readSettings($('controls'));
        worker.postMessage({version:session.version, source:session.source, impulse:session.impulse, settings});
        status('Rendering…');
    } catch(error) { status(error.message); }
}

worker.onmessage = ({data}) => {
    if(data.version!==session.version) return;
    if(data.error) { status(data.error); return; }
    session.master = data.master;
    session.kernel = data.kernel;
    session.peak = undefined;
    try {
        session.print = makeDirectPrint(data.master,data.kernel,data.metrics);
    } catch(error) { redraw(); status(error.message); return; }
    redraw();
    status(`Ready · ${(data.master.frames/data.master.sampleRate).toFixed(3)} s · ${data.master.frames} frames`);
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

// Reopening a handoff needs only that file: it becomes the playable float
// master and the base every later repair starts from.
$('handoff-file').onchange = async event => {
    const file=event.target.files[0];
    if(!file) return;
    try {
        const master = await readHandoff(file);
        invalidate();
        session.master = master;
        session.kernel = undefined;
        session.handoffName = file.name;
        session.print = makeDirectPrint(master,undefined);
        redraw();
        status(`Handoff open · ${master.sampleRate} Hz · ${master.channels.length===1?'mono':'stereo'} · ${framesOf(master)} frames`);
    } catch(error) { status(error.message); }
};

// A failed repair must leave the previous audible print in place.
$('fix').onsubmit = event => {
    event.preventDefault();
    const base = currentMaster();
    if(!base) { status('Render or reopen a float master before fixing peaks.'); return; }
    try {
        const options = readFixSettings($('fix'));
        const frames = framesOf(base);
        options.regions = normalizeRegions(parseRegionText(options.regions,frames),frames);
        const {peak,print} = makeRepairedPrint(base,options,session.kernel);
        session.peak = peak;
        session.print = print;
        redraw();
        status(`Peak fix applied · ${peak.regions.length} region${peak.regions.length===1?'':'s'} · print ready to audition and save`);
    } catch(error) {
        redraw();
        status(error.message);
    }
};
$('clear-fix').onclick = () => {
    const base = currentMaster();
    session.peak = undefined;
    if(base) session.print = makeDirectPrint(base,session.kernel);
    redraw();
    status('Peak regions cleared. Playback and saving use the unmodified master.');
};

// Circle a peak region by dragging across the master waveform.
$('wet').onpointerdown = event => {
    const master = currentMaster();
    if(!master || !event.isPrimary) return;
    const canvas = $('wet');
    const rect = canvas.getBoundingClientRect();
    const frames = framesOf(master);
    const toFrame = clientX => Math.max(0,Math.min(frames,Math.round((clientX-rect.left)/rect.width*frames)));
    const from = toFrame(event.clientX);
    const input = $('fix').elements.regions;
    const prefix = input.value.trim() ? `${input.value.trim()}, ` : '';
    let last = from;
    canvas.setPointerCapture?.(event.pointerId);
    const move = moveEvent => {
        if(!moveEvent.isPrimary) return;
        last = toFrame(moveEvent.clientX);
        const lo = Math.min(from,last), hi = Math.max(from,last);
        input.value = hi > lo ? `${prefix}${lo}-${hi}` : prefix.trim();
    };
    const up = () => {
        canvas.removeEventListener('pointermove',move);
        canvas.removeEventListener('pointerup',up);
        canvas.removeEventListener('pointercancel',up);
        const lo = Math.min(from,last), hi = Math.max(from,last);
        if(hi <= lo) { input.value = prefix.trim(); status('Drag across the master to circle a peak region.'); }
        else status(`Circled frames ${lo}–${hi}. Set limits and press Fix peaks.`);
    };
    canvas.addEventListener('pointermove',move);
    canvas.addEventListener('pointerup',up);
    canvas.addEventListener('pointercancel',up);
};

$('controls').onsubmit = event => {event.preventDefault(); render();};
$('controls').oninput = () => { invalidate(); redraw(); status('Settings changed. Render to hear the new mix.'); };

function audition(clip,label) {
    status(`Playing ${label}`);
    play(clip,() => status('Playback ended.')).catch(error => status(error.message));
}
$('dry-play').onclick=() => audition(session.source,'source');
$('wet-play').onclick=() => audition(session.print.result,session.peak ? 'repaired mix' : 'mix');
$('stop').onclick=() => { stop(); status('Playback stopped.'); };
$('download').onclick=() => { download(session.print); status('Saved PCM16 print (playback and file use the same samples).'); };
$('download-float').onclick=() => {
    const master = currentMaster();
    if(master) { downloadFloat(master); status('Saved 32-bit float handoff WAV.'); }
};
render();
