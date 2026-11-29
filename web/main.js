import {session,invalidate} from './ui/session.js';
import {waveform} from './ui/waveform.js';
import {describeLevels} from './ui/levels.js';
import {readSettings} from './ui/settings.js';
import {readSound} from './ui/import.js';
import {play,stop} from './ui/player.js';
import {download} from './ui/download.js';
import {exportPcm, pcmLevel} from './dsp/export.js';

const $ = id => document.getElementById(id);
const worker = new Worker('./ui/worker.js',{type:'module'});
const status = text => { $('status').textContent = text; };
function redraw() {
    waveform($('source'),session.source);
    waveform($('impulse'),session.print?.kernel ?? session.impulse);
    for (const key of ['master','hall']) {
        const canvas = $(key);
        if (session.print) waveform(canvas,session.print[key].mix);
        else canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
    }
    describeLevels($('levels'),session.print ? [
        {label:'Master 48 kHz',metrics:session.print.metrics.master},
        {label:'Hall 24 kHz',metrics:session.print.metrics.hall},
    ] : []);
    for (const key of ['master-play','hall-play','download-master','download-hall']) $(key).disabled = !session.print;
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
    const {master,hall,kernel,metrics} = data.output;
    session.print = {
        master:{mix:master, pcm:exportPcm(master)},
        hall:{mix:hall, pcm:exportPcm(hall)},
        kernel, metrics,
    };
    redraw();
    status(`Ready · master ${(master.frames/master.sampleRate).toFixed(3)} s · hall ${(hall.frames/hall.sampleRate).toFixed(3)} s`);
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
$('master-play').onclick=() => audition(pcmLevel(session.print.master.pcm),'master 48 kHz');
$('hall-play').onclick=() => audition(pcmLevel(session.print.hall.pcm),'hall 24 kHz');
$('stop').onclick=() => { stop(); status('Playback stopped.'); };
$('download-master').onclick=() => download(session.print.master.pcm,'impulse-loom-master-48k.wav');
$('download-hall').onclick=() => download(session.print.hall.pcm,'impulse-loom-hall-24k.wav');
render();
