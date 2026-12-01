import {RoomVoice} from './room-voice.js';

// 落点操作类型：undefined/取消 => 无换房；否则为目标房间名。
// 语义约定（帧级）：
//   一帧实际交付前播放端收到的最后一条操作决定该落点；在交付帧 r 上调用的操作仍算“交付前”。
//   换房在交付帧 r 生效：干声 r 仍进旧房，自 r+1 帧起进新房（切点起的新声进新房，已发声留在旧房）。
//   已交付后的取消不回滚：换房结果保留。
//   静音帧照常换房；未选或取消则沿用当前房间。
export class RehearsalEngine {
    constructor({dry, rooms, startRoom, blend = 0.5, gainDb = 0}) {
        if (!Array.isArray(rooms) || rooms.length < 1) throw new Error('At least one room is required.');
        this.dry = Float64Array.from(dry);
        this.rooms = new Map(rooms.map(room => [room.name, room]));
        if (!this.rooms.has(startRoom)) throw new Error(`Unknown start room: ${startRoom}`);
        this.startRoom = startRoom;
        this.blend = blend;
        this.gain = 10 ** (gainDb / 20);
        this.markers = new Map(); // frame => {frame, choice, delivered, from, to}
        this.voices = [];
        this.currentRoom = startRoom;
        this.frame = 0;          // 下一未播帧
        this.deliveredCuts = []; // 实际交付且确实换房的切点
        this._spawnVoice(startRoom, 0);
        this.stopped = false;
    }

    // 每次实际换房都创建全新声像：回到同名房间也不沿用旧历史，旧声像自行衰减。
    _spawnVoice(name, bornFrame) {
        const voice = new RoomVoice(this.rooms.get(name), bornFrame);
        this.voices.push(voice);
        return voice;
    }

    addMarker(frame) {
        if (frame < 0 || !Number.isInteger(frame) || frame >= this.dry.length) throw new Error('Marker frame is outside the program.');
        if (frame < this.frame) throw new Error('That frame has already been delivered.');
        if (!this.markers.has(frame)) this.markers.set(frame, {frame, choice: null, delivered: false, from: null, to: null});
        return this.markers.get(frame);
    }

    // 对尚未播放的落点选房或改选。
    choose(frame, roomName) {
        const marker = this.markers.get(frame);
        if (!marker) throw new Error('No marker at that frame.');
        if (marker.delivered) throw new Error('The marker has already been delivered.');
        if (!this.rooms.has(roomName)) throw new Error(`Unknown room: ${roomName}`);
        marker.choice = roomName;
    }

    // 对尚未播放的落点取消选房；已交付落点不可取消（换房结果保留）。
    cancel(frame) {
        const marker = this.markers.get(frame);
        if (!marker) throw new Error('No marker at that frame.');
        if (marker.delivered) throw new Error('The marker has already been delivered.');
        marker.choice = null;
    }

    _deliverMarkersAt(frame) {
        const due = [...this.markers.values()].filter(marker => marker.frame === frame && !marker.delivered);
        for (const marker of due) {
            marker.delivered = true;
            marker.from = this.currentRoom;
            const target = marker.choice;
            if (target && target !== this.currentRoom) {
                marker.to = target;
                this.deliveredCuts.push({frame, from: this.currentRoom, to: target});
                for (const voice of this.voices) if (voice.active) voice.deactivate();
                this.currentRoom = target;
                this._spawnVoice(target, frame + 1);
            } else {
                marker.to = this.currentRoom;
            }
        }
    }

    // 推进一帧，返回量化前的浮点混合样本（试听与导出走完全相同的路径）。
    step() {
        if (this.stopped) throw new Error('Playback has stopped.');
        const frame = this.frame;
        // 先按当前房间送干声与卷积：切点帧本身的干声留在旧房。
        const dry = frame < this.dry.length ? this.dry[frame] : 0;
        let wet = 0;
        for (const voice of this.voices) {
            const fed = voice.active ? dry : 0;
            wet += voice.update(frame, fed);
        }
        const mixed = (dry * (1 - this.blend) + wet * this.blend) * this.gain;
        // 再交付本帧落点：换房自下一帧生效。
        this._deliverMarkersAt(frame);
        this.frame += 1;
        return mixed;
    }

    get nextFrame() {
        return this.frame;
    }

    get pendingMarkers() {
        return [...this.markers.values()].filter(marker => !marker.delivered);
    }

    // 停播：返回下一未播帧；停止后不再推进，余响不再继续。
    stop() {
        if (this.stopped) return this.frame;
        this.stopped = true;
        for (const voice of this.voices) voice.deactivate();
        return this.frame;
    }

    // 按给定切表离线渲染完整成片。切表按帧升序；仅实际换房的切点产生新声像。
    // 输出覆盖全部干声及每段按所在房间与预延迟产生的完整余响。
    static renderProgram({dry, rooms, startRoom, cuts = [], blend = 0.5, gainDb = 0}) {
        const engine = new RehearsalEngine({dry, rooms, startRoom, blend, gainDb});
        for (const cut of cuts) engine.addMarker(cut.frame);
        for (const cut of cuts) engine.choose(cut.frame, cut.to);
        const output = [];
        const hardCap = engine.dry.length + Math.max(...rooms.map(room => room.effectiveImpulse.length));
        while (!engine._programDone() && engine.frame < hardCap) output.push(engine.step());
        return {
            samples: Float64Array.from(output),
            deliveredCuts: engine.deliveredCuts.map(cut => ({...cut})),
            totalFrames: output.length,
        };
    }

    // 实时会话按最后生效安排导出（未播干声沿用当前房间，未选/取消不产生切点）。
    renderCurrent() {
        return RehearsalEngine.renderProgram({
            dry: this.dry,
            rooms: [...this.rooms.values()],
            startRoom: this.startRoom,
            cuts: this.deliveredCuts,
            blend: this.blend,
            gainDb: 20 * Math.log10(this.gain),
        });
    }

    _programDone() {
        if (this.frame < this.dry.length) return false;
        // 干声已全部送完：活动声像不会再收到样本，按其最后干声帧与非零脉冲跨度判定。
        return this.voices.every(voice => {
            const lastDry = voice.lastDryFrame;
            if (lastDry < 0) return true;
            return this.frame >= lastDry + voice.tailFrames;
        });
    }
}
