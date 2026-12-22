// 時間軸拖曳吸附：拖動中的邊緣（開始、結束、音效打點）靠近吸附點就對齊。
// 播放頭優先，其次切點、背景音樂的拍點，最後是其他項目；同一優先順序取最近的。純函式，編輯台和測試共用。

export type SnapKind = 'playhead' | 'cut' | 'beat' | 'item';

export interface SnapPoint {
  frame: number;
  kind: SnapKind;
}

export interface SnapResult {
  /** 要再位移幾格才對齊（沒吸附就是 0） */
  delta: number;
  point: SnapPoint | null;
}

/** 拍點和切點同一級（取最近的）：有背景音樂時，項目會優先對齊拍子 */
const PRIORITY: Record<SnapKind, number> = { playhead: 0, cut: 1, beat: 1, item: 2 };

/**
 * edges：拖動中各邊緣目前的影格（可以有小數）；threshold：吸附距離（影格）。
 * 任一邊緣和吸附點的距離在 threshold 內就吸過去。
 */
export function snapEdges(edges: readonly number[], points: readonly SnapPoint[], threshold: number): SnapResult {
  let best: { delta: number; dist: number; point: SnapPoint } | null = null;
  for (const point of points) {
    for (const e of edges) {
      const delta = point.frame - e;
      const dist = Math.abs(delta);
      if (dist > threshold) continue;
      const better =
        !best || PRIORITY[point.kind] < PRIORITY[best.point.kind] || (PRIORITY[point.kind] === PRIORITY[best.point.kind] && dist < best.dist);
      if (better) best = { delta, dist, point };
    }
  }
  return best ? { delta: best.delta, point: best.point } : { delta: 0, point: null };
}

/**
 * 移動一個項目：raw 是滑鼠位置換算的新開始影格，length 是長度，hit 是音效打點離開始幾格。
 * 回傳對齊後的開始影格（整數）和吸附到的點。
 */
export function snapMove(
  raw: number,
  length: number,
  points: readonly SnapPoint[],
  threshold: number,
  hit?: number,
): { start: number; point: SnapPoint | null } {
  const edges = [raw, raw + length, ...(hit ? [raw + hit] : [])];
  const r = snapEdges(edges, points, threshold);
  return { start: Math.max(0, Math.round(raw + r.delta)), point: r.point };
}

/** 拖右邊緣改長度：rawEnd 是新的結束影格，不會短於 1 格 */
export function snapResize(start: number, rawEnd: number, points: readonly SnapPoint[], threshold: number): { end: number; point: SnapPoint | null } {
  const r = snapEdges(
    [rawEnd],
    points.filter((p) => p.frame > start),
    threshold,
  );
  return { end: Math.max(start + 1, Math.round(rawEnd + r.delta)), point: r.point };
}

// ── 畫面上拖曳字卡 ───────────────────────────────────────────

export interface Zone {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * 字卡中心點 (x, y)（畫面比例）、半寬半高 → 吸附後的位置與參考線：
 * 水平吸中線、左右安全區邊緣；垂直吸中線、上下安全區邊緣。中心點限制在畫面內。
 */
export function snapTextPos(
  x: number,
  y: number,
  halfW: number,
  halfH: number,
  zone: Zone | undefined,
  threshold: number,
): { x: number; y: number; guideX?: number; guideY?: number } {
  const pick = (v: number, cands: { at: number; guide: number }[]) => {
    let best: { at: number; guide: number; d: number } | null = null;
    for (const c of cands) {
      const d = Math.abs(c.at - v);
      if (d <= threshold && (!best || d < best.d)) best = { ...c, d };
    }
    return best;
  };
  const xs = [{ at: 0.5, guide: 0.5 }];
  const ys = [{ at: 0.5, guide: 0.5 }];
  if (zone) {
    xs.push({ at: zone.left + halfW, guide: zone.left }, { at: 1 - zone.right - halfW, guide: 1 - zone.right });
    ys.push({ at: zone.top + halfH, guide: zone.top }, { at: 1 - zone.bottom - halfH, guide: 1 - zone.bottom });
  }
  const sx = pick(x, xs);
  const sy = pick(y, ys);
  const clamp = (v: number) => Math.min(0.98, Math.max(0.02, v));
  return { x: clamp(sx?.at ?? x), y: clamp(sy?.at ?? y), ...(sx && { guideX: sx.guide }), ...(sy && { guideY: sy.guide }) };
}
