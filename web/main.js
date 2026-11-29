import {session,invalidate} from './ui/session.js';
import {waveform} from './ui/waveform.js';
import {describeLevels} from './ui/levels.js';
import {readSettings} from './ui/settings.js';
import {readSound} from './ui/import.js';
import {play,stop} from './ui/player.js';
import {download} from './ui/download.js';
import {openMixWav} from './ui/inspect.js';
import {showRecord} from './ui/record-view.js';

const $ = id => document.getElementById(id);
const worker = new Worker('./ui/worker.js',{type:'module'});
const status = text => { $('status').textContent = text; };
let openedMix;

function clearOpened() {
    openedMix = undefined;
    $('record-panel').hidden = true;
}
function redraw() {
    waveform($('source'),session.source);
    waveform($('impulse'),session.print?.kernel ?? session.impulse);
    const wet = $('wet');
    const mixClip = openedMix?.clip ?? session.print?.result;
    if(mixClip) waveform(wet,mixClip);
    else wet.getContext('2d').clearRect(0,0,wet.width,wet.height);
    describeLevels($('levels'),session.print?.metrics ?? []);
    // Saving is only unlocked by a render matching the current version;
    // an opened delivered WAV can still be auditioned on its own.
    $('download').disabled = !session.print;
    $('wet-play').disabled = !(session.print || openedMix);
}
function render() {
    invalidate(); clearOpened(); redraw();
    try {
        const settings = readSettings($('controls'));
        worker.postMessage({version:session.version, source:session.source, impulse:session.impulse, settings});
        status('Rendering…');
    } catch(error) { status(error.message); }
}
worker.onmessage = ({data}) => {
    // A late result from an older round can neither replace the current print
    // nor re-enable saving.
    if(data.version!==session.version) return;
    if(data.error) { status(data.error); return; }
    session.print = data.output;
    redraw();
    status(`Ready · ${(session.print.result.frames/session.print.result.sampleRate).toFixed(3)} s`);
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
// Any settings change immediately disables saving until a fresh render lands.
$('controls').oninput = () => { invalidate(); clearOpened(); redraw(); status('Settings changed. Render to hear the new mix.'); };
function audition(clip,label) {
    status(`Playing ${label}`);
    play(clip,() => status('Playback ended.')).catch(error => status(error.message));
}
$('dry-play').onclick=() => audition(session.source,'source');
$('wet-play').onclick=() => audition(openedMix?.clip ?? session.print.result, openedMix ? 'delivered WAV' : 'mix');
$('stop').onclick=() => { stop(); status('Playback stopped.'); };
$('download').onclick=() => download(session.print.result, session.print.record);

let mixRequest=0;
$('mix-file').onchange = async event => {
    const file=event.target.files[0];
    if(!file) return;
    const id=++mixRequest;
    try {
        const opened=await openMixWav(file);
        if(id!==mixRequest) return;
        openedMix=opened;
        $('mix-name').textContent=file.name;
        $('record-panel').hidden=false;
        showRecord($('record-view'),opened.info);
        redraw();
        status(opened.info.recordAvailable
            ? 'Delivered WAV opened with its production record.'
            : 'Delivered WAV opened. Production record unavailable.');
    } catch(error) {
        if(id===mixRequest) status(error.message);
    } finally {
        if(id===mixRequest) event.target.value='';
    }
};
render();
