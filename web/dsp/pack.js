// 关卡房间包（Room Pack）：把工作台处理好的单／双声道房间响应存成可重载的紧凑包。
//
// 包内包含恢复房间所需的全部信息：声道数、响应采样率、逻辑全长、零点、
// 量化步长、误差预算、每声道预测器与逐样本编码。整包字节数即实际容量占用。
//
// * 静音（段间或末尾）以零游程表示，包体不随静音帧数线性增长。
// * 读取只保留非零抽头（稀疏表示），加载后的额外响应内存与静音长度无关。
// * 湿声误差按「干湿混合、增益、PCM16 量化之前」的逐帧逐声道差计：
//       |(h*x)[n] - (h'*x)[n]| <= sum_k |h[k]-h'[k]| * max|x|
//   对逐样本绝对值至多满幅 1 的干声，最坏情况（各处误差同帧同向累加）为
//   sum_k |h[k]-h'[k]|。包里存的就是这个可保证上界。

export const CODE = 1 / 32768; // 一码 = 满幅 / 32768
export const FULL_SCALE = 1;

const MAGIC = [0x52, 0x53, 0x50, 0x4b]; // 'RSPK'
const VERSION = 2;
const HEADER_BYTES = 44;
const CHANNEL_ENTRY_BYTES = 5; // predictor (u8) + payload length (u32)
const PREDICTOR_NAMES = ['zero', 'previous', 'other', 'other/2', 'linear'];
const MAX_PREDICTOR = 4;

export class PackBudgetError extends Error {
    constructor(failures, detail = {}) {
        super(`Room pack budgets not met: ${failures.join('; ')}. No pack produced.`);
        this.name = 'PackBudgetError';
        this.failures = failures;
        this.detail = detail;
    }
}

function isSparseChannel(channel) {
    return Boolean(channel?.indices && channel?.values && channel.indices.length === channel.values.length);
}

function checkImpulse(impulse) {
    if (!impulse || !Array.isArray(impulse.channels)) throw new Error('Room response is missing channels.');
    const {channels} = impulse;
    if (![1, 2].includes(channels.length)) throw new Error('Room pack needs one or two channels.');
    const sparse = channels.every(isSparseChannel);
    if (!sparse && !channels.every(channel => channel?.length)) throw new Error('Room pack channels are malformed.');
    const frames = sparse ? impulse.frames : channels[0].length;
    if (!frames || (!sparse && channels.some(c => c.length !== frames))) {
        throw new Error('Room pack channels must be equal-length and non-empty.');
    }
    const sampleRate = impulse.sampleRate;
    if (!Number.isInteger(sampleRate) || sampleRate <= 0) throw new Error('Room response sample rate must be a positive integer.');
    const zero = impulse.zero ?? 0;
    if (!Number.isInteger(zero)) throw new Error('Room response zero point must be an integer frame.');
    return {channels, frames, sampleRate, zero, sparse};
}

function finite(value, name) {
    if (!Number.isFinite(value)) throw new Error(`${name} must be a finite number.`);
    return value;
}

function zigzag(value) {
    return value >= 0 ? value * 2 : -value * 2 - 1;
}
function unzigzag(value) {
    return (value & 1) ? -((value + 1) / 2) : value / 2;
}
function pushVarint(out, value) {
    let v = value;
    while (v >= 128) {
        out.push((v % 128) | 128);
        v = Math.floor(v / 128);
    }
    out.push(v);
}
function varintBytes(value) {
    let bytes = 1;
    let v = Math.floor(value / 128);
    while (v > 0) { bytes++; v = Math.floor(v / 128); }
    return bytes;
}

// otherValue 是同一帧「另一个声道」的量化/解码值（没有则为 null）。
function predict(predictor, n, previous, previous2, otherValue) {
    switch (predictor) {
        case 1: return n === 0 ? 0 : previous;
        case 2: return otherValue === null ? 0 : otherValue;
        case 3: return otherValue === null ? 0 : Math.round(otherValue / 2);
        case 4: return n === 0 ? 0 : n === 1 ? previous : 2 * previous - previous2;
        default: return 0;
    }
}

function residualsOf(q, otherQ, predictor) {
    const out = new Int32Array(q.length);
    for (let n = 0; n < q.length; n++) {
        const previous = n === 0 ? 0 : q[n - 1];
        const previous2 = n < 2 ? 0 : q[n - 2];
        const otherValue = otherQ ? otherQ[n] : null;
        out[n] = q[n] - predict(predictor, n, previous, previous2, otherValue);
    }
    return out;
}

// 把稀疏量化值展开为含逻辑全长的稠密数组，仅编码阶段使用（内存随全长）。
function densifySparse(qSparse, frames) {
    const dense = new Int32Array(frames);
    const {indices, q} = qSparse;
    for (let i = 0; i < indices.length; i++) dense[indices[i]] = q[i];
    return dense;
}

// 预测 + 零游程 + zigzag 变长。残差为零的帧并入零游程，
// 因此静音无论多长都只占一个游程标签的字节数。
function encodeResiduals(residual) {
    const out = [];
    let n = 0;
    while (n < residual.length) {
        let end = n;
        if (residual[n] === 0) {
            while (end < residual.length && residual[end] === 0) end++;
            pushVarint(out, (end - n) * 2);
        } else {
            while (end < residual.length && residual[end] !== 0) end++;
            pushVarint(out, (end - n) * 2 + 1);
            for (let i = n; i < end; i++) pushVarint(out, zigzag(residual[i]));
        }
        n = end;
    }
    return Uint8Array.from(out);
}

function streamCost(residual) {
    let bytes = 0;
    let n = 0;
    while (n < residual.length) {
        let end = n;
        if (residual[n] === 0) {
            while (end < residual.length && residual[end] === 0) end++;
            bytes += varintBytes((end - n) * 2);
        } else {
            while (end < residual.length && residual[end] !== 0) end++;
            bytes += varintBytes((end - n) * 2 + 1);
            for (let i = n; i < end; i++) bytes += varintBytes(zigzag(residual[i]));
        }
        n = end;
    }
    return bytes;
}

function choosePredictor(q, otherQ, candidates) {
    let best = 0;
    let bestCost = Infinity;
    for (const p of candidates) {
        const cost = streamCost(residualsOf(q, otherQ, p));
        if (cost < bestCost) { bestCost = cost; best = p; }
    }
    return best;
}

// 统一成稀疏视图：稠密响应也先转成非零抽头，量化与误差只遍历抽头。
function sparseOf(channels) {
    if (channels[0]?.indices) return channels;
    return channels.map(channel => {
        const indices = [];
        const values = [];
        for (let i = 0; i < channel.length; i++) if (channel[i] !== 0) { indices.push(i); values.push(channel[i]); }
        return {indices, values};
    });
}

function quantizeSparse({indices, values}, quantum) {
    const q = new Int32Array(indices.length);
    for (let i = 0; i < values.length; i++) q[i] = Math.round(values[i] / quantum);
    return {indices, q, count: indices.length};
}

// 可保证的湿声误差上界：sum |h - dequant(h)|，对满幅干声取最坏同向累加。
// 零抽头误差为零，因此只累加非零抽头。
function wetErrorBoundSparse({values}, {q}, quantum) {
    let total = 0;
    for (let i = 0; i < values.length; i++) total += Math.abs(values[i] - Math.fround(q[i] * quantum));
    return total;
}

function buildStreams(qChannels, frames) {
    const streams = [];
    let total = HEADER_BYTES + CHANNEL_ENTRY_BYTES * qChannels.length;
    const dense = qChannels.map(q => densifySparse(q, frames));
    for (let c = 0; c < dense.length; c++) {
        const otherQ = c > 0 ? dense[c - 1] : null;
        const candidates = otherQ ? [0, 1, 4, 2, 3] : [0, 1, 4];
        const predictor = choosePredictor(dense[c], otherQ, candidates);
        const residual = residualsOf(dense[c], otherQ, predictor);
        const payload = encodeResiduals(residual);
        streams.push({predictor, payload});
        total += payload.length;
    }
    return {streams, total};
}

export function makePack(impulse, {capacityBytes, maxWetError} = {}) {
    const {channels, frames, sampleRate, zero} = checkImpulse(impulse);
    finite(capacityBytes, 'capacityBytes');
    finite(maxWetError, 'maxWetError');
    if (capacityBytes < 0 || capacityBytes > 0xFFFFFFFF) throw new Error('capacityBytes must fit an unsigned 32-bit byte count.');
    if (!Number.isInteger(capacityBytes)) throw new Error('capacityBytes must be a whole number of bytes.');
    if (maxWetError < 0) throw new Error('maxWetError must not be negative.');

    // 量化包无法承诺零误差（浮点与量化残差非零）：直接指出并停止。
    const taps = sparseOf(channels);
    if (maxWetError === 0) {
        const probeQ = taps.map(tap => quantizeSparse(tap, CODE));
        const probe = buildStreams(probeQ, frames);
        const failures = ['zero wet error budget cannot be guaranteed by a quantized room pack'];
        if (probe.total > capacityBytes) failures.push(`capacity ${probe.total} bytes > ${capacityBytes} bytes`);
        throw new PackBudgetError(failures, {
            wetErrorBound: null, maxWetError, capacityBytes, totalBytes: probe.total,
        });
    }

    let peak = 0;
    for (const {indices, values} of taps) for (const x of values) peak = Math.max(peak, Math.abs(x));
    if (!(peak > 0)) throw new Error('Room response is silent; nothing to pack.');

    // 从最粗到最细挑「仍满足湿声误差预算」的量化步长：越粗包越小，
    // 全部候选都超预算则按误差预算失败。
    let chosen = null;
    let finest = null;
    for (let m = 12; m >= -10; m--) {
        const quantum = CODE * 2 ** m;
        const qChannels = taps.map(tap => quantizeSparse(tap, quantum));
        const bounds = qChannels.map((q, c) => wetErrorBoundSparse(taps[c], q, quantum));
        const bound = Math.max(...bounds);
        const candidate = {m, quantum, qChannels, bounds, bound};
        finest = candidate;
        if (bound <= maxWetError) { chosen = candidate; break; }
    }

    if (!chosen) {
        // 量化包无法达到最细步长仍超预算的错误水平：如实报出错误项，
        // 并按最细量化探测容量，避免只报一半。
        const probe = buildStreams(finest.qChannels, frames);
        const failures = [];
        if (maxWetError === 0) failures.push('zero wet error budget cannot be guaranteed by a quantized room pack');
        else failures.push(`wet error bound ${finest.bound} > ${maxWetError}`);
        if (probe.total > capacityBytes) failures.push(`capacity ${probe.total} bytes > ${capacityBytes} bytes`);
        throw new PackBudgetError(failures, {
            wetErrorBound: finest.bound, maxWetError, capacityBytes, totalBytes: probe.total,
        });
    }

    const {streams, total} = buildStreams(chosen.qChannels, frames);
    // 数值余量：稀疏卷积以 float64 累加，每样本相对舍入约 2^-53；
    // 以响应绝对值之和为尺度留 1e-12 的余量，覆盖浮点累加噪声。
    let sumAbs = 0;
    for (const {values} of taps) for (const x of values) sumAbs += Math.abs(x);
    const numericSlack = 1e-12 * (sumAbs + 1);
    const declared = chosen.bound + numericSlack;
    const failures = [];
    if (total > capacityBytes) failures.push(`capacity ${total} bytes > ${capacityBytes} bytes`);
    if (declared > maxWetError) failures.push(`wet error bound ${declared} > ${maxWetError}`);
    if (failures.length) {
        throw new PackBudgetError(failures, {
            totalBytes: total, capacityBytes, wetErrorBound: declared, maxWetError, quantum: chosen.quantum,
        });
    }

    const bytes = new Uint8Array(total);
    const view = new DataView(bytes.buffer);
    MAGIC.forEach((v, i) => view.setUint8(i, v));
    view.setUint8(4, VERSION);
    view.setUint8(5, channels.length);
    view.setUint16(6, 0, true);
    view.setUint32(8, frames, true);
    view.setUint32(12, sampleRate, true);
    view.setInt32(16, zero, true);
    view.setFloat32(20, chosen.quantum, true);
    view.setFloat64(24, declared, true);
    view.setUint32(32, total, true);
    view.setUint32(36, capacityBytes, true);
    view.setFloat32(40, maxWetError, true);
    let offset = HEADER_BYTES;
    for (const {predictor, payload} of streams) {
        view.setUint8(offset, predictor);
        view.setUint32(offset + 1, payload.length, true);
        offset += CHANNEL_ENTRY_BYTES;
    }
    for (const {payload} of streams) {
        bytes.set(payload, offset);
        offset += payload.length;
    }
    return {
        bytes,
        totalBytes: total,
        capacityBytes,
        maxWetError,
        wetErrorBound: declared,
        channelBounds: chosen.bounds,
        quantum: chosen.quantum,
        quantumCodes: 2 ** chosen.m,
        frames,
        channels: channels.length,
        sampleRate,
        zero,
        payloadBytes: total - HEADER_BYTES - CHANNEL_ENTRY_BYTES * channels.length,
        predictors: streams.map(stream => PREDICTOR_NAMES[stream.predictor]),
        sparse: true,
        packed: true,
    };
}

function readVarint(bytes, state) {
    let value = 0;
    let shift = 1;
    for (;;) {
        if (state.offset >= state.end) throw new Error('Room pack payload truncated.');
        const byte = bytes[state.offset++];
        value += (byte & 127) * shift;
        if (byte < 128) return value;
        shift *= 128;
        if (shift > 2 ** 52) throw new Error('Room pack varint overflow.');
    }
}

function runReader(bytes, start, length) {
    const state = {offset: start, end: start + length};
    let remaining = 0;
    let zero = true;
    return () => {
        if (remaining === 0) {
            if (state.offset >= state.end) throw new Error('Room pack channel stream ended early.');
            const tag = readVarint(bytes, state);
            zero = (tag & 1) === 0;
            remaining = Math.floor(tag / 2);
            if (remaining <= 0) throw new Error('Room pack contains an empty run.');
        }
        remaining--;
        if (zero) return 0;
        return unzigzag(readVarint(bytes, state));
    };
}

// 只保留非零抽头：额外响应内存与逻辑全长（含静音）无关。
export function readPack(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (bytes.length < HEADER_BYTES) throw new Error('Room pack truncated: missing header.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint16(6, true) !== 0) throw new Error('Room pack header has no room for extensions yet.');
    for (let i = 0; i < MAGIC.length; i++) if (view.getUint8(i) !== MAGIC[i]) throw new Error('Not a room pack.');
    if (view.getUint8(4) !== VERSION) throw new Error(`Unsupported room pack version ${view.getUint8(4)}.`);
    const channelCount = view.getUint8(5);
    if (![1, 2].includes(channelCount)) throw new Error('Room pack channel count must be 1 or 2.');
    const frames = view.getUint32(8, true);
    const sampleRate = view.getUint32(12, true);
    const zero = view.getInt32(16, true);
    const quantum = view.getFloat32(20, true);
    const wetErrorBound = view.getFloat64(24, true);
    const totalBytes = view.getUint32(32, true);
    const capacityBytes = view.getUint32(36, true);
    const maxWetError = view.getFloat32(40, true);
    if (!frames || !sampleRate) throw new Error('Room pack header has an empty response.');
    if (totalBytes !== bytes.length) throw new Error('Room pack byte length does not match header.');
    if (!(quantum > 0)) throw new Error('Room pack quantum must be positive.');

    const entries = [];
    let offset = HEADER_BYTES;
    for (let c = 0; c < channelCount; c++) {
        if (offset + CHANNEL_ENTRY_BYTES > bytes.length) throw new Error('Room pack channel table truncated.');
        const predictor = view.getUint8(offset);
        const length = view.getUint32(offset + 1, true);
        if (predictor > MAX_PREDICTOR) throw new Error('Room pack has an unknown predictor.');
        if (c === 0 && (predictor === 2 || predictor === 3)) throw new Error('Room pack left channel cannot use a cross-channel predictor.');
        entries.push({predictor, length});
        offset += CHANNEL_ENTRY_BYTES;
    }
    const readers = entries.map(entry => {
        if (offset + entry.length > bytes.length) throw new Error('Room pack payload truncated.');
        const reader = runReader(bytes, offset, entry.length);
        offset += entry.length;
        return reader;
    });
    if (offset !== bytes.length) throw new Error('Room pack has trailing bytes.');

    const channels = entries.map(() => ({indices: [], values: []}));
    const previous = new Array(channelCount).fill(0);
    const previous2 = new Array(channelCount).fill(0);
    const current = new Array(channelCount).fill(0);
    for (let n = 0; n < frames; n++) {
        for (let c = 0; c < channelCount; c++) {
            const prediction = predict(entries[c].predictor, n, previous[c], previous2[c], c > 0 ? current[c - 1] : null);
            const value = prediction + readers[c]();
            previous2[c] = previous[c];
            previous[c] = value;
            current[c] = value;
            if (value !== 0) {
                channels[c].indices.push(n);
                channels[c].values.push(Math.fround(value * quantum));
            }
        }
    }
    let responseBytes = 0;
    for (let c = 0; c < channelCount; c++) {
        channels[c].indices = Int32Array.from(channels[c].indices);
        channels[c].values = Float32Array.from(channels[c].values);
        responseBytes += channels[c].indices.byteLength + channels[c].values.byteLength;
    }
    return {
        channels,
        frames,
        sampleRate,
        zero,
        quantum,
        wetErrorBound,
        totalBytes,
        channelsCount: channelCount,
        bytes,
        packed: true,
        sparse: true,
        taps: channels.reduce((sum, channel) => sum + channel.indices.length, 0),
        responseBytes,
        predictors: entries.map(entry => PREDICTOR_NAMES[entry.predictor]),
        maxWetError: Number.isFinite(maxWetError) && maxWetError > 0 ? maxWetError : wetErrorBound,
        capacityBytes: capacityBytes || totalBytes,
        channelBounds: channels.map((_, c) => wetErrorBound),
    };
}

// 给定包，返回它对任意 |x| <= 满幅 干声的可保证湿声误差上界（满幅单位）。
export function wetBound(pack) {
    return pack.wetErrorBound;
}

// 面向界面的摘要：实际总字节数、容量、可保证误差上界与误差预算。
export function describePack(pack) {
    const totalBytes = pack.totalBytes;
    const capacityBytes = pack.capacityBytes ?? totalBytes;
    const maxWetError = pack.maxWetError ?? pack.wetErrorBound;
    const wetErrorBound = pack.wetErrorBound;
    return {
        totalBytes,
        capacityBytes,
        bytesHeadroom: capacityBytes - totalBytes,
        wetErrorBound,
        maxWetError,
        errorHeadroom: maxWetError - wetErrorBound,
        frames: pack.frames,
        seconds: pack.frames / pack.sampleRate,
        channels: pack.channels ?? pack.channelsCount,
        sampleRate: pack.sampleRate,
        zero: pack.zero,
        quantum: pack.quantum,
        quantumCodes: pack.quantumCodes ?? null,
        predictors: pack.predictors,
        withinCapacity: totalBytes <= capacityBytes,
        withinError: wetErrorBound <= maxWetError,
        text: `${totalBytes} bytes used of ${capacityBytes}; guaranteed wet error <= ${wetErrorBound} (budget ${maxWetError}) of full scale`,
    };
}
