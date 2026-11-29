import {session, invalidate} from './ui/session.js';
import {waveform} from './ui/waveform.js';
import {describeLevels} from './ui/levels.js';
import {readSettings} from './ui/settings.js';
import {readSource, readRoom} from './ui/import.js';
import {play, playSolo, stop} from './ui/player.js';
import {download} from './ui/download.js';
import {describeLayout, describeSolo} from './ui/labels.js';
import {speakerName} from './dsp/layout.js';

const $ = id => document.getElementById(id);
const worker = new Worker('./ui/worker.js', {type: 'module'});
const status = text => { $('status').textContent = text; };

function redraw() {
    waveform($('source'), session.source);
    waveform($('room'), session.room);
    const wet = $('wet');
    if (session.print) {
        waveform(wet, session.print.result);
        describeLayout(session.print.result, $('source-layout'));
        describeSolo($('solo'), session.print.result, index => {
            status(`Solo ${speakerName(session.print.result.layout[index])} · PCM as written`);
            playSolo(session.print.codes, index, session.print.result.sampleRate, () => status('Solo ended.'))
                .catch(error => status(error.message));
        });
    } else {
        wet.getContext('2d').clearRect(0, 0, wet.width, wet.height);
        $('source-layout').textContent = '';
        $('solo').replaceChildren();
    }
    describeLevels($('levels'), session.print?.metrics ?? [], session.print?.result.layout ?? []);
    $('wet-play').disabled = $('download').disabled = !session.print;
}

function render() {
    invalidate();
    redraw();
    try {
        const settings = readSettings($('controls'));
        worker.postMessage({version: session.version, source: session.source, room: session.room, settings});
        if (!session.print || session.print.version !== session.version) status('Rendering 5.1…');
    } catch (error) { status(error.message); }
}

worker.onmessage = ({data}) => {
    if (data.version !== session.version) return;
    if (data.error) { status(data.error); return; }
    session.print = {...data.output, version: session.version};
    redraw();
    const seconds = (session.print.result.frames / session.print.result.sampleRate).toFixed(3);
    status(`Ready · ${session.print.result.layoutLabel} · ${seconds} s`);
};
worker.onerror = () => status('The render worker stopped unexpectedly. Reload to try again.');

$('source-file').onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
        session.source = await readSource(file);
        $('source-name').textContent = file.name;
        render();
    } catch (error) { status(error.message); }
};

$('room-file').onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
        session.room = await readRoom(file);
        $('room-name').textContent = file.name;
        render();
    } catch (error) { status(error.message); }
};

$('controls').onsubmit = event => { event.preventDefault(); render(); };
$('controls').oninput = () => { invalidate(); redraw(); status('Settings changed. Render to hear the new mix.'); };
$('wet-play').onclick = () => {
    status('Playing 5.1 mix');
    play(session.print.result, () => status('Playback ended.')).catch(error => status(error.message));
};
$('stop').onclick = () => { stop(); status('Playback stopped.'); };
$('download').onclick = () => download(session.print, `impulse-loom-${session.print.result.layoutLabel.replace(/\s+/g, '-')}.wav`);
render();
