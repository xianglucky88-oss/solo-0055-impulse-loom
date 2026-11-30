import {session,invalidate} from './ui/session.js';
import {waveform} from './ui/waveform.js';
import {describeLevels} from './ui/levels.js';
import {readSettings} from './ui/settings.js';
import {readSound} from './ui/import.js';
import {play,stop} from './ui/player.js';
import {download} from './ui/download.js';
import {buildMechanism, decodeMechanism, mechanism} from './ui/mechanism-session.js';
import {playHoldLoop, stopLoop} from './ui/hold-player.js';
import {audioContext} from './ui/context.js';

const $ = id => document.getElementById(id);
const worker = new Worker('./ui/worker.js',{type:'module'});
const status = text => { $('status').textContent = text; };
function redraw() {
    waveform($('source'),session.source);
    waveform($('impulse'),session.print?.kernel ?? session.impulse);
    const wet = $('wet');
    if(session.print) waveform(wet,session.print.result);
    else wet.getContext('2d').clearRect(0,0,wet.width,wet.height);
    describeLevels($('levels'),session.print?.metrics ?? []);
    $('wet-play').disabled = $('download').disabled = !session.print;
}
function render() {
    invalidate(); redraw();
    try {
        const settings = readSettings($('controls'));
        worker.postMessage({version:session.version, source:session.source, impulse:session.impulse, settings});
        status('Rendering…');
    } catch(error) { status(error.message); }
}
worker.onmessage = ({data}) => {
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
$('controls').oninput = () => { invalidate(); redraw(); status('Settings changed. Render to hear the new mix.'); };
function audition(clip,label) {
    status(`Playing ${label}`);
    play(clip,() => status('Playback ended.')).catch(error => status(error.message));
}
$('dry-play').onclick=() => audition(session.source,'source');
$('wet-play').onclick=() => audition(session.print.result,'mix');
$('stop').onclick=() => { stop(); stopLoop(); status('Playback stopped.'); };
$('download').onclick=() => download(session.print.result);

const mechanismStatus = text => { $('mechanism-status').textContent = text; };
$('mechanism-build').onclick = () => {
    try {
        const built = buildMechanism();
        const loop = built.print.loop;
        $('mechanism-hold').disabled = $('mechanism-save').disabled = false;
        mechanismStatus(`Loop ${loop.start}–${loop.end} (${(loop.start/built.print.result.sampleRate*1000).toFixed(0)}–${((loop.end+1)/built.print.result.sampleRate*1000).toFixed(0)} ms) · ${built.print.result.frames} frames`);
    } catch(error) { mechanismStatus(error.message); }
};
$('mechanism-save').onclick = () => {
    const url = URL.createObjectURL(new Blob([mechanism.bytes], {type:'audio/wav'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'hold-loop-mechanism.wav';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
};
const holdButton = $('mechanism-hold');
const releaseHold = () => {
    if (!mechanism.holder) return;
    mechanism.holder.release();
    mechanism.holder = undefined;
    holdButton.textContent = 'Hold to loop';
    mechanismStatus('Released: finishing the current loop, then tail to end.');
};
holdButton.addEventListener('pointerdown', async event => {
    event.preventDefault();
    stop();
    const clip = await decodeMechanism(audioContext());
    mechanism.holder = playHoldLoop(clip, mechanism.print.loop, () => mechanismStatus('Playback ended.'));
    holdButton.textContent = 'Release to finish';
    mechanismStatus('Held: looping the marked cycle.');
});
holdButton.addEventListener('pointerup', releaseHold);
holdButton.addEventListener('pointercancel', releaseHold);
holdButton.addEventListener('pointerleave', releaseHold);
render();
