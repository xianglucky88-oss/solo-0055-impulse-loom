import {session, invalidate} from './ui/session.js';
import {waveform} from './ui/waveform.js';
import {describeLevels} from './ui/levels.js';
import {readSettings} from './ui/settings.js';
import {readSound} from './ui/import.js';
import {play, stop} from './ui/player.js';
import {download, downloadPack} from './ui/download.js';
import {buildPack, loadPack, packSummary, PackBudgetError} from './ui/roompack.js';

const $ = id => document.getElementById(id);
const worker = new Worker('./ui/worker.js', {type: 'module'});
const status = text => { $('status').textContent = text; };
const report = text => { $('room-report').textContent = text; };
const warn = text => { $('pack-error').textContent = text; };
const tell = text => { $('pack-report').textContent = text; };

function waveformClip() {
    return session.room ?? session.impulse;
}

// 已加载/已生成的包内响应已冻结：修剪、去直流、淡出控件置灰，
// 预延迟、干湿比与增益仍可调。
function syncRoomControls() {
    const packed = Boolean(session.room);
    for (const name of ['start', 'end', 'fade', 'dc']) {
        const field = $('controls').elements[name];
        field.disabled = packed;
        if (packed) {
            if (field.type === 'checkbox') field.checked = false;
            else field.value = '0';
        }
    }
}

function redraw() {
    syncRoomControls();
    waveform($('source'), session.source);
    waveform($('impulse'), session.print?.kernel ?? waveformClip());
    const wet = $('wet');
    if (session.print) waveform(wet, session.print.result);
    else wet.getContext('2d').clearRect(0, 0, wet.width, wet.height);
    describeLevels($('levels'), session.print?.metrics ?? []);
    $('wet-play').disabled = $('download').disabled = !session.print;
    $('pack-save').disabled = !session.pack;
}

function render() {
    invalidate();
    redraw();
    try {
        const settings = readSettings($('controls'));
        const impulse = session.room ?? session.impulse;
        worker.postMessage({version: session.version, source: session.source, impulse, settings});
        status('Rendering…');
    } catch (error) { status(error.message); }
}

// 出包并报告实际总字节数与可保证误差上界；任一预算不达标则停止出包并指出未达标项。
function makeRoomPack() {
    warn('');
    try {
        const capacityBytes = Number($('pack-controls').elements.capacityBytes.value);
        const maxWetError = Number($('pack-controls').elements.maxWetError.value);
        if (!Number.isFinite(capacityBytes) || capacityBytes <= 0) throw new Error('Capacity must be a positive byte count.');
        if (!Number.isFinite(maxWetError) || maxWetError < 0) throw new Error('Max wet error must be zero or positive.');
        const pack = buildPack(session.room ?? session.impulse, readSettings($('controls')), {capacityBytes, maxWetError});
        const reloaded = loadPack(pack.bytes);
        session.pack = pack;
        session.room = {...reloaded, packed: true, bytes: pack.bytes};
        const summary = packSummary(pack);
        tell(`Packed ${summary.totalBytes} bytes of ${summary.capacityBytes}; guaranteed wet error ≤ ${summary.wetErrorBound.toExponential(3)} (budget ${summary.maxWetError.toExponential(3)}); ${summary.frames} frames @ ${summary.sampleRate} Hz, ${summary.channels} ch, zero ${summary.zero}.`);
        report(`Room pack loaded: ${summary.frames} frames (${summary.seconds.toFixed(3)} s), ${summary.channels} ch @ ${summary.sampleRate} Hz, zero ${summary.zero}, ${summary.totalBytes} bytes, wet error ≤ ${summary.wetErrorBound.toExponential(3)}.`);
        redraw();
        render();
    } catch (error) {
        // 没有出包：清掉可保存的包，避免把旧包当作本次结果。
        session.pack = undefined;
        redraw();
        if (error instanceof PackBudgetError) {
            tell('');
            warn(`No pack produced — ${error.failures.join('; ')}.`);
            status('Pack budget not met; pack stopped.');
        } else {
            warn(error.message);
        }
    }
}

// 重载后即可只凭包试听与保存：包自带声道数、采样率、全长与零点。
function packAsRoom(pack) {
    return {...pack, packed: true, sparse: true, bytes: pack.bytes};
}

async function openPack(file) {
    warn('');
    try {
        if (file.size > 16 * 1024 * 1024) throw new Error('Choose a room pack under 16 MiB.');
        const pack = loadPack(new Uint8Array(await file.arrayBuffer()));
        session.room = packAsRoom(pack);
        session.pack = pack;
        report(`Loaded pack: ${pack.totalBytes} bytes, ${pack.frames} frames (${(pack.frames / pack.sampleRate).toFixed(3)} s), ${pack.channelsCount} ch @ ${pack.sampleRate} Hz, zero ${pack.zero}, wet error ≤ ${pack.wetErrorBound.toExponential(3)}.`);
        status('Room pack loaded. Open a source and render.');
        redraw();
        render();
    } catch (error) { warn(error.message); }
}

worker.onmessage = ({data}) => {
    if (data.version !== session.version) return;
    if (data.error) { status(data.error); return; }
    session.print = data.output;
    redraw();
    const stats = session.print.stats;
    const seconds = frames => (frames / session.print.result.sampleRate).toFixed(3);
    status(`Ready · mix ${session.print.result.frames} frames (${seconds(session.print.result.frames)} s) · ${session.print.result.channels.length} ch`);
    if (session.pack) {
        const summary = packSummary(session.pack);
        report(`${summary.totalBytes} B pack · ${summary.wetErrorBound.toExponential(3)} wet error bound · response ${stats.responseFrames} frames, ${stats.responseBytes} B ${stats.sparse ? 'sparse' : 'dense'} (dense would be ${stats.denseResponseBytes} B) · mix ${stats.outputFrames} frames / ${stats.outputBytes} B · dry ${stats.dryBytes} B`);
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
            const rate = key === 'source' && session.room ? session.room.sampleRate : undefined;
            const clip = await readSound(file, rate);
            if (id !== request) return;
            if (key === 'impulse') {
                session.impulse = clip;
                session.room = undefined;
                session.pack = undefined;
                warn('');
                report('');
            } else {
                session.source = clip;
            }
            $(`${key}-name`).textContent = file.name;
            render();
        } catch (error) { if (id === request) status(error.message); }
    };
}

$('controls').onsubmit = event => { event.preventDefault(); render(); };
$('controls').oninput = () => { invalidate(); redraw(); status('Settings changed. Render to hear the new mix.'); };
$('pack-controls').onsubmit = event => { event.preventDefault(); makeRoomPack(); };
$('pack-save').onclick = () => {
    if (!session.pack) return;
    downloadPack(session.pack.bytes, `room-${session.pack.frames}-${session.pack.sampleRate}.rspk`);
    status('Room pack saved.');
};
$('pack-file').onchange = event => {
    const file = event.target.files[0];
    if (file) openPack(file);
};

function audition(clip, label) {
    status(`Playing ${label}`);
    play(clip, () => status('Playback ended.')).catch(error => status(error.message));
}
$('dry-play').onclick = () => audition(session.source, 'source');
$('wet-play').onclick = () => audition(session.print.result, 'mix');
$('stop').onclick = () => { stop(); status('Playback stopped.'); };
$('download').onclick = () => download(session.print.result);
render();
