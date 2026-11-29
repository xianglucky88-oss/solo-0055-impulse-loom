import {createRenderRound} from '../dsp/render-round.js';

// Streaming render protocol. 'start' begins a round from the current impulse
// and settings; 'dry' delivers one batch of source audio (each batch is
// delivered once and may be recycled by the sender afterwards); 'finish'
// flushes the reverb tail; 'cancel' aborts whatever round is in flight.
// Every reply carries the round version so the main thread can drop stale
// segments and stale success/failure notices.
let version = 0;
let round = null;

const buffersOf = channels => channels.map(channel => channel.buffer);
function post(message, transfers = []) {
    self.postMessage({version, ...message}, transfers);
}
function emit(events) {
    for (const event of events) {
        post(event, event.channels ? buffersOf(event.channels) : []);
    }
}

self.onmessage = ({data}) => {
    if (data.type === 'cancel') { round = null; return; }
    if (data.type === 'start') {
        version = data.version;
        round = null;
        try {
            round = createRenderRound({impulse: data.impulse, settings: data.settings});
            // Cloned, not transferred: the round builds its convolvers from
            // this kernel when the first dry batch arrives.
            post({type: 'kernel', kernel: round.kernel});
        } catch (error) {
            round = null;
            post({type: 'error', error: error.message});
        }
        return;
    }
    if (!round || data.version !== version) return;
    try {
        if (data.type === 'dry') {
            emit(round.pushDry(data.channels));
        } else if (data.type === 'finish') {
            const events = round.finish();
            round = null;
            emit(events);
        }
    } catch (error) {
        round = null;
        post({type: 'error', error: error.message});
    }
};
