import {session, invalidate} from './ui/session.js';
import {waveform} from './ui/waveform.js';
import {describeLevels} from './ui/levels.js';
import {readSettings} from './ui/settings.js';
import {readSound} from './ui/import.js';
import {play, playStream, stop} from './ui/player.js';
import {download} from './ui/download.js';
import {createStreamPlayer} from './ui/stream-player.js';
import {createRoundTracker} from './ui/round-tracker.js';

const $ = id => document.getElementById(id);
const worker = new Worker('./ui/worker.js', {type: 'module'});
const status = text => { $('status').textContent = text; };
const tracker = createRoundTracker();
let player = null; // stream player core of the current audition, if any

function redraw() {
    waveform($('source'), session.source);
    waveform($('impulse'), tracker.kernel ?? session.impulse);
    const wet = $('wet');
    if (tracker.frames) waveform(wet, tracker.preview());
    else wet.getContext('2d').clearRect(0, 0, wet.width, wet.height);
    describeLevels($('levels'), tracker.metrics ?? []);
    $('wet-play').disabled = !tracker.canPlay;
    $('download').disabled = !tracker.canSave;
}
function haltPlayback() {
    player = null;
    stop();
}
function haltRound() {
    haltPlayback();
    worker.postMessage({type: 'cancel'});
    tracker.reset();
}
function render() {
    let settings;
    try { settings = readSettings($('controls')); }
    catch (error) { status(error.message); return; }
    haltRound();
    invalidate();
    tracker.begin(session.version);
    redraw();
    worker.postMessage({version: session.version, type: 'start', impulse: session.impulse, settings});
    // Deliver the source once, in 100 ms batches; each batch is transferred
    // once and may be recycled by the main thread right after posting.
    const slice = 2400;
    for (let offset = 0; offset < session.source.frames; offset += slice) {
        const batch = session.source.channels.map(channel => channel.slice(offset, Math.min(offset + slice, session.source.frames)));
        worker.postMessage({version: session.version, type: 'dry', channels: batch}, batch.map(channel => channel.buffer));
    }
    worker.postMessage({version: session.version, type: 'finish'});
    status('Rendering…');
}
worker.onmessage = ({data}) => {
    if (!tracker.accept(data)) return; // stale round: drop segments and notices
    if (data.type === 'kernel') { redraw(); return; }
    if (data.type === 'error') { redraw(); status(data.error); return; }
    if (data.type === 'segment') {
        player?.push(data.channels);
        redraw();
        status(`Rendering… ${(tracker.frames/tracker.sampleRate).toFixed(1)} s`);
        return;
    }
    if (data.type === 'ready') { redraw(); status('First second ready · press Play mix'); return; }
    if (data.type === 'done') {
        player?.finish(data.totalFrames);
        redraw();
        status(`Ready · ${(data.totalFrames/tracker.sampleRate).toFixed(3)} s`);
    }
};
worker.onerror = () => status('The render worker stopped unexpectedly. Reload to try again.');
for (const key of ['source', 'impulse']) {
    let request = 0;
    $(`${key}-file`).onchange = async event => {
        const file = event.target.files[0];
        if (!file) return;
        const id = ++request;
        try {
            const clip = await readSound(file);
            if (id !== request) return;
            session[key] = clip;
            $(`${key}-name`).textContent = file.name;
            render();
        } catch (error) { if (id === request) status(error.message); }
    };
}
$('controls').onsubmit = event => { event.preventDefault(); render(); };
$('controls').oninput = () => {
    haltRound();
    invalidate();
    redraw();
    status('Settings changed. Render to hear the new mix.');
};
$('dry-play').onclick = () => {
    haltPlayback();
    status('Playing source');
    play(session.source, () => status('Playback ended.')).catch(error => status(error.message));
};
$('wet-play').onclick = () => {
    if (!tracker.canPlay) return;
    haltPlayback();
    player = createStreamPlayer({
        channels: tracker.channels,
        sampleRate: tracker.sampleRate,
        onWait: () => status('Waiting for audio…'),
        onResume: () => status('Playing mix'),
        onEnd: () => status('Playback ended.'),
    });
    for (const seg of tracker.segments) player.push(seg.channels);
    if (tracker.done) player.finish(tracker.totalFrames);
    status('Playing mix');
    playStream(player).catch(error => status(error.message));
};
$('stop').onclick = () => {
    haltPlayback();
    if (tracker.active && !tracker.done) {
        haltRound();
        redraw();
        status('Render cancelled.');
    } else status('Playback stopped.');
};
$('download').onclick = () => { if (tracker.canSave) download(tracker.result()); };
render();
