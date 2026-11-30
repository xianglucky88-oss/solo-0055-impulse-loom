import {session,invalidate,confirmedEvent} from './ui/session.js';
import {waveform} from './ui/waveform.js';
import {describeLevels,describeAudition} from './ui/levels.js';
import {readSettings,selectionFields} from './ui/settings.js';
import {readSound} from './ui/import.js';
import {play,stop} from './ui/player.js';
import {download} from './ui/download.js';
import {selectionOf} from './dsp/render.js';
import {playLoop,switchTo,pauseLoop,resumeLoop,stopLoop,isPlaying,loopSide} from './ui/audition.js';

const $ = id => document.getElementById(id);
const worker = new Worker('./ui/worker.js',{type:'module'});
const status = text => { $('status').textContent = text; };

let lastSettings;
let loopStarted;

const db = v => v === 0 ? '−∞' : (20*Math.log10(v)).toFixed(1);

/** Live readout of both sides' RMS and the multiplier; works while paused. */
function loopReadout() {
    const level = session.print?.audition?.level;
    if(!level) return '';
    if(!level.matchable) return `Cannot match · source ${db(level.dryRms)} dB · mix ${db(level.wetRms)} dB · manual levels`;
    return `Source ${db(level.dryRms)} dB · Mix ${db(level.wetRms)} dB · ×${level.ratio.toFixed(2)} (${db(level.ratio)} dB)`;
}

function redraw() {
    waveform($('source'),session.source);
    waveform($('impulse'),session.print?.kernel ?? session.impulse);
    const wet = $('wet');
    if(session.print) waveform(wet,session.print.result);
    else wet.getContext('2d').clearRect(0,0,wet.width,wet.height);
    describeLevels($('levels'),session.print?.metrics ?? []);
    describeAudition($('match'),session.print?.audition?.level);
    $('loudness').textContent = loopReadout();
    $('loop-side').textContent = loopStarted ? (loopSide() === 'mix' ? 'mix' : 'source') : 'not looping';
    $('loop-pause').textContent = isPlaying() ? 'Pause' : 'Resume';
    const ready = !!session.print;
    $('wet-play').disabled = $('download').disabled = !ready;
    $('loop-play').disabled = !ready;
    $('loop-pause').disabled = !loopStarted;
    $('loop-stop').disabled = !loopStarted;
    $('confirm-match').disabled = !ready;
}

function render() {
    // A fresh render invalidates the buffers the loop is holding; stop it so
    // stale audio never plays while the new film is being computed.
    if(loopStarted) { stopLoop(); loopStarted = false; }
    invalidate(); redraw();
    try {
        lastSettings = readSettings($('controls'));
        worker.postMessage({
            version:session.version, source:session.source, impulse:session.impulse,
            settings:lastSettings, confirmed:session.confirmed,
        });
        status('Rendering…');
    } catch(error) { status(error.message); }
}

worker.onmessage = ({data}) => {
    if(data.version!==session.version) return;
    if(data.error) { status(data.error); return; }
    session.print = data.output;
    redraw();
    const seconds = (session.print.result.frames/session.print.result.sampleRate).toFixed(3);
    status(`${session.print.confirmed ? 'Matched mix' : 'Manual mix'} ready · ${seconds} s`);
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
            confirmedEvent({type:key==='source'?'source':'impulse'});
            if(key==='source') { stopLoop(); loopStarted=false; }
            render();
        } catch(error) { if(id===request) status(error.message); }
    };
}

$('controls').onsubmit = event => {event.preventDefault(); render();};
$('controls').oninput = event => {
    const name = event.target?.name;
    // Editing an interval is a new selection; other settings keep the comparison.
    confirmedEvent({type: selectionFields.includes(name) ? 'interval' : 'settings'});
    invalidate(); redraw();
    status(session.confirmed ? 'Settings changed. Render to refresh the whole film.' : 'Settings changed. Render to hear the new mix.');
};

$('confirm-match').onclick = () => {
    try { lastSettings = readSettings($('controls')); } catch(error) { status(error.message); return; }
    session.confirmed = selectionOf(lastSettings);
    confirmedEvent({type:'confirm', selection: session.confirmed});
    status('Match confirmed. Rendering the matched mix…');
    render();
};

$('clear-reference').onclick = () => {
    confirmedEvent({type:'clear'});
    stopLoop(); loopStarted = false;
    render();
    status('Reference cleared. Delivery is back at manual level.');
};

function audition(clip,label) {
    status(`Playing ${label}`);
    play(clip,() => status('Playback ended.')).catch(error => status(error.message));
}
$('dry-play').onclick=() => { if(session.source) audition(session.source,'source'); };
$('wet-play').onclick=() => { if(session.print) audition(session.print.result,'mix'); };
$('stop').onclick=() => { stop(); status('Playback stopped.'); };
$('download').onclick=() => { if(session.print) download(session.print.result); };

const tick = () => {
    $('loudness').textContent = loopReadout();
    $('loop-side').textContent = loopStarted ? (loopSide()==='mix'?'mix':'source') : 'not looping';
};

$('loop-play').onclick = async () => {
    if(!session.print) return;
    try {
        await playLoop(session.print.audition, 'dry', tick);
        loopStarted = true;
        redraw();
        status('Loop audition playing.');
    } catch(error) { status(error.message); }
};
$('loop-pause').onclick = () => {
    if(isPlaying()) { pauseLoop(); status('Loop paused · RMS and multiplier stay shown.'); }
    else { resumeLoop(); status('Loop resumed from the next frame.'); }
    redraw();
};
$('loop-source').onclick = () => { switchTo('dry'); tick(); status('Switching to source.'); };
$('loop-mix').onclick = () => { switchTo('wet'); tick(); status('Switching to mix.'); };
$('loop-stop').onclick = () => { stopLoop(); loopStarted = false; redraw(); status('Loop stopped.'); };

setInterval(() => { if(loopStarted) tick(); }, 250);

render();
