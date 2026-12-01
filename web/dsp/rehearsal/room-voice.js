// 单个房间声像的流式卷积器（FIR，环形缓冲）。
// 预延迟直接烘焙为有效脉冲前部的零样本，卷积本身即含预延迟。
// 切点之后旧声像不再接收新干声，但保留环形历史继续衰减直至完整余响吐尽。
//
// 槽位约定：声像出生帧 bornFrame 写入槽 0，其后帧 frame 写入槽 (frame-bornFrame) mod L。
// 输出帧 frame 上，源帧 i 的干声与 ir[frame-i] 配对，延迟 k=frame-i。
export class RoomVoice {
    constructor(room, bornFrame) {
        this.room = room.name;
        this.ir = room.effectiveImpulse;
        this.length = this.ir.length;
        this.history = new Float64Array(this.length);
        this.bornFrame = bornFrame;
        this.lastFedRel = -1;     // 最后实际写入帧相对出生帧的位置
        this.lastDryFrame = -1;
        this.active = true;
        // 有效脉冲的非零跨度：最后一个非零系数之后无需再吐帧（前置零是预延迟）。
        let lastNonZero = 0;
        for (let i = this.ir.length - 1; i >= 0; i -= 1) {
            if (this.ir[i] !== 0) { lastNonZero = i; break; }
        }
        this.tailFrames = lastNonZero + 1;
    }

    deactivate() {
        this.active = false;
    }

    // frame 为节目帧号；dry 为本帧分给该房间的干声（停送后恒为 0）。
    update(frame, dry) {
        const rel = frame - this.bornFrame;
        if (rel < 0) return 0;
        if (this.active) {
            // 活跃期每帧都写入（静音零同样占位），槽位与帧严格对齐。
            this.history[rel % this.length] = dry;
            this.lastFedRel = rel;
            if (dry !== 0) this.lastDryFrame = frame;
        }
        // 停用后冻结缓冲：当前帧及以后没有新干声，最小延迟跳过这些从未写入的帧。
        const minK = this.active ? 0 : rel - this.lastFedRel;
        const maxK = Math.min(rel, this.length - 1);
        let wet = 0;
        for (let k = minK; k <= maxK; k += 1) {
            const slot = (rel - k) % this.length;
            wet += this.history[slot] * this.ir[k];
        }
        return wet;
    }

    // 最后一个实际干声样本之后，再吐 tailFrames 帧即完整结束（预延迟零样本不计）。
    isFinishedAt(frame) {
        if (this.active) return false;
        if (this.lastDryFrame < 0) return true;
        return frame >= this.lastDryFrame + this.tailFrames;
    }
}
