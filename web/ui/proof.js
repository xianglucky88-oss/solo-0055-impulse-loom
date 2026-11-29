import {decodeWav} from '../dsp/wav.js';
import {measuredSet, earResponse} from '../dsp/binaural.js';
import {parseMarks, headTrack, normalizeAngle} from '../dsp/headtrack.js';
import {renderProof} from '../dsp/proof.js';
import {measure} from '../dsp/measure.js';
import {waveform} from './waveform.js';
import {describeLevels} from './levels.js';
import {play} from './player.js';
import {download} from './download.js';

const $ = id => document.getElementById(id);

export function initProof({session, readSettings, status}) {
    let scene, proof;
    const invalidate = () => {
        proof = undefined;
        $('proof-play').disabled = $('proof-save').disabled = true;
    };
    const describe = () => {
        $('proof-scene').textContent = scene ? `${scene.rooms.length} rooms · ${scene.angles.length} measured angles` : 'no scene';
    };
    const buildScene = (rooms, measurements) => ({
        rooms,
        angles: measurements.map(entry => entry.angle),
        set: measuredSet(measurements),
    });
    async function loadDefaultScene() {
        try {
            const manifest = await (await fetch('assets/scene.json')).json();
            const decode = async file => decodeWav(await (await fetch(`assets/${encodeURIComponent(file)}`)).arrayBuffer());
            const rooms = await Promise.all(manifest.rooms.map(async entry => ({direction: entry.direction, clip: await decode(entry.file)})));
            const measurements = await Promise.all(manifest.measurements.map(async entry => {
                const clip = await decode(entry.file);
                if (clip.channels.length !== 2) throw new Error(`${entry.file} must be stereo.`);
                return {angle: entry.angle, left: clip.channels[0], right: clip.channels[1]};
            }));
            scene = buildScene(rooms, measurements);
            describe();
            status('Proof scene ready. Render the proof to listen.');
        } catch (error) { status(`Proof scene: ${error.message}`); }
    }
    $('proof-files').onchange = async event => {
        const files = [...event.target.files];
        if (!files.length) return;
        try {
            const rooms = [], measurements = [];
            for (const file of files) {
                const match = /@(-?\d+(?:\.\d+)?)\.wav$/i.exec(file.name);
                if (!match) throw new Error(`Name materials like room@45.wav or ear@-45.wav (${file.name}).`);
                const clip = decodeWav(await file.arrayBuffer());
                if (clip.channels.length === 1) rooms.push({direction: Number(match[1]), clip});
                else measurements.push({angle: Number(match[1]), left: clip.channels[0], right: clip.channels[1]});
            }
            if (!rooms.length) throw new Error('Add at least one mono room response.');
            scene = buildScene(rooms, measurements);
            invalidate();
            describe();
            status('Proof materials loaded. Render the proof to listen.');
        } catch (error) { status(error.message); }
    };
    $('proof-probe').onclick = () => {
        if (!scene) { status('Proof scene is not loaded yet.'); return; }
        try {
            const track = headTrack(parseMarks($('proof-marks').value));
            const frame = Number($('proof-frame').value);
            if (!Number.isInteger(frame) || frame < 0) throw new Error('Arrival frame must be a non-negative integer.');
            const direction = Number($('proof-dir').value);
            if (!Number.isFinite(direction)) throw new Error('Direction must be a number.');
            const heading = track(frame);
            const relative = normalizeAngle(direction - heading);
            const pair = earResponse(scene.set, relative);
            $('proof-readout').textContent = `Heading ${heading.toFixed(2)}° · relative ${relative.toFixed(2)}° · left first arrival ${pair.left.delay.toFixed(2)} frames · right first arrival ${pair.right.delay.toFixed(2)} frames`;
        } catch (error) { status(error.message); }
    };
    $('proof-render').onclick = () => {
        if (!scene) { status('Proof scene is not loaded yet.'); return; }
        try {
            const marks = parseMarks($('proof-marks').value);
            const output = renderProof(session.source, scene.rooms, scene.set, marks, readSettings());
            proof = output.result;
            waveform($('proof'), proof);
            describeLevels($('proof-levels'), measure(proof));
            $('proof-play').disabled = $('proof-save').disabled = false;
            status(`Proof ready · ${(proof.frames/proof.sampleRate).toFixed(3)} s`);
        } catch (error) { status(error.message); }
    };
    $('proof-play').onclick = () => {
        if (!proof) return;
        status('Playing proof');
        play(proof, () => status('Playback ended.')).catch(error => status(error.message));
    };
    $('proof-save').onclick = () => { if (proof) download(proof, 'headphone-proof.wav'); };
    $('proof-marks').addEventListener('input', invalidate);
    $('controls').addEventListener('input', invalidate);
    loadDefaultScene();
    return {invalidate};
}
