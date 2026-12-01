// 编辑已记录的切点：只允许移动帧位置，房间归属不变。
// 编辑后的切表按帧排序并校验；不产生、不删除任何换房关系。
export function moveCut(cuts, index, newFrame, programLength) {
    if (!Number.isInteger(newFrame) || newFrame < 0 || newFrame >= programLength) throw new Error('Cut frame is outside the program.');
    const edited = cuts.map((cut, i) => i === index ? {...cut, frame: newFrame} : {...cut});
    if (new Set(edited.map(cut => cut.frame)).size !== edited.length) throw new Error('Two cuts cannot share a frame.');
    edited.sort((a, b) => a.frame - b.frame);
    return edited;
}
