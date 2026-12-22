// 時間軸操作：全部是純函式，輸入專案、回傳新專案與變更摘要。
import type { Author, Clip, PlacedClip, Project, Range } from './types.ts';

export interface OpResult {
  project: Project;
  summary: string;
  changed: boolean;
}

export class OpError extends Error {}

/** 片段在時間軸上佔幾格：素材長度 ÷ 速度 */
export function clipFrames(c: Clip): number {
  return Math.max(1, Math.round((c.out - c.in) / (c.speed ?? 1)));
}

export function layout(p: Project): PlacedClip[] {
  let t = 0;
  return p.tracks.V1.map((c, index) => {
    const start = t;
    t += clipFrames(c);
    return { ...c, index, start, end: t };
  });
}

export function timelineDuration(p: Project): number {
  return p.tracks.V1.reduce((sum, c) => sum + clipFrames(c), 0);
}

/** 片段內：素材影格 → 時間軸影格（考慮速度） */
export function srcToTl(c: PlacedClip, srcFrame: number): number {
  return c.start + Math.round((srcFrame - c.in) / (c.speed ?? 1));
}

/** 片段內：時間軸影格 → 素材影格（考慮速度） */
export function tlToSrc(c: PlacedClip, frame: number): number {
  return Math.min(c.out - 1, c.in + Math.floor((frame - c.start) * (c.speed ?? 1)));
}

export function timelineToSource(p: Project, frame: number): { clip: PlacedClip; frame: number } | null {
  for (const clip of layout(p)) {
    if (frame >= clip.start && frame < clip.end) return { clip, frame: tlToSrc(clip, frame) };
  }
  return null;
}

export function sourceToTimeline(p: Project, media: string, frame: number): number | null {
  for (const clip of layout(p)) {
    if (clip.media === media && frame >= clip.in && frame < clip.out) return Math.min(clip.end - 1, srcToTl(clip, frame));
  }
  return null;
}

/** 排序並合併重疊或相鄰的範圍，丟掉空範圍 */
export function mergeRanges(ranges: readonly Range[]): Range[] {
  const sorted = ranges.filter(([a, b]) => b > a).toSorted((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of sorted) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** [a, b) 扣掉 cuts 後剩下的範圍；cuts 必須已合併 */
function subtractFrom(a: number, b: number, cuts: readonly Range[]): Range[] {
  const pieces: Range[] = [];
  let cursor = a;
  for (const [ca, cb] of cuts) {
    if (cb <= cursor || ca >= b) continue;
    if (ca > cursor) pieces.push([cursor, ca]);
    cursor = Math.max(cursor, cb);
    if (cursor >= b) break;
  }
  if (cursor < b) pieces.push([cursor, b]);
  return pieces;
}

/** 某素材的 [a, b) 有多少比例在主軌上 */
export function coverage(p: Project, media: string, range: Range): number {
  const [a, b] = range;
  if (b <= a) return 0;
  const covered = mergeRanges(p.tracks.V1.filter((c) => c.media === media).map((c) => [c.in, c.out] as Range));
  let sum = 0;
  for (const [ca, cb] of covered) sum += Math.max(0, Math.min(b, cb) - Math.max(a, ca));
  return sum / (b - a);
}

function draft(p: Project): Project {
  return structuredClone(p);
}

function newClipId(p: Project): string {
  p.counters.clip += 1;
  return `c${p.counters.clip}`;
}

function findClip(p: Project, clipId: string): { clip: Clip; index: number } {
  const index = p.tracks.V1.findIndex((c) => c.id === clipId);
  const clip = p.tracks.V1[index];
  if (!clip) {
    const ids = p.tracks.V1.map((c) => c.id);
    throw new OpError(`找不到片段 ${clipId}。目前的片段：${ids.slice(0, 20).join(', ')}${ids.length > 20 ? ' …' : ''}`);
  }
  return { clip, index };
}

function guardLocked(clip: Clip, by: Author) {
  if (clip.locked && by !== 'you') throw new OpError(`片段 ${clip.id} 已被使用者鎖定，請先詢問使用者`);
}

const seconds = (frames: number, fps: number) => (frames / fps).toFixed(1);

/** 從某素材移除影格範圍；跨到片段時會自動分割。Claude 的操作會略過鎖定片段。 */
export function subtractRanges(p: Project, media: string, ranges: readonly Range[], by: Author): OpResult {
  const cuts = mergeRanges(ranges);
  const next = draft(p);
  const v1: Clip[] = [];
  let removed = 0;
  let touched = 0;
  const skippedLocked: string[] = [];
  for (const clip of next.tracks.V1) {
    if (clip.media !== media) {
      v1.push(clip);
      continue;
    }
    const pieces = subtractFrom(clip.in, clip.out, cuts);
    const kept = pieces.reduce((s, [a, b]) => s + (b - a), 0);
    if (kept === clip.out - clip.in) {
      v1.push(clip);
      continue;
    }
    if (clip.locked && by !== 'you') {
      skippedLocked.push(clip.id);
      v1.push(clip);
      continue;
    }
    removed += clip.out - clip.in - kept;
    touched += 1;
    pieces.forEach(([a, b], i) => {
      v1.push({ ...clip, id: i === 0 ? clip.id : newClipId(next), in: a, out: b, by });
    });
  }
  next.tracks.V1 = v1;
  const parts = [`移除 ${removed} 影格（${seconds(removed, p.fps)} 秒），影響 ${touched} 個片段`];
  if (skippedLocked.length) parts.push(`略過鎖定片段：${skippedLocked.join(', ')}`);
  return { project: next, summary: parts.join('；'), changed: removed > 0 };
}

/** 把某素材的影格範圍加回主軌：優先延伸相鄰片段，否則依原始時間順序插入新片段。 */
export function addRanges(p: Project, media: string, ranges: readonly Range[], by: Author): OpResult {
  const m = p.media[media];
  if (!m) throw new OpError(`找不到素材 ${media}`);
  const next = draft(p);
  let added = 0;
  for (const [ra, rb] of mergeRanges(ranges)) {
    const a0 = Math.max(0, ra);
    const b0 = Math.min(m.durationFrames, rb);
    const existing = mergeRanges(next.tracks.V1.filter((c) => c.media === media).map((c) => [c.in, c.out] as Range));
    for (const [a, b] of subtractFrom(a0, b0, existing)) {
      const v1 = next.tracks.V1;
      const prevIdx = v1.findIndex((c) => c.media === media && c.out === a && !(c.locked && by !== 'you'));
      const nextIdx = v1.findIndex((c) => c.media === media && c.in === b && !(c.locked && by !== 'you'));
      const prev = v1[prevIdx];
      const after = v1[nextIdx];
      if (prev && after && nextIdx === prevIdx + 1) {
        prev.out = after.out;
        prev.by = by;
        v1.splice(nextIdx, 1);
      } else if (prev) {
        prev.out = b;
        prev.by = by;
      } else if (after) {
        after.in = a;
        after.by = by;
      } else {
        // 依原始時間順序：放在同素材中、起點在 a 之前的最後一個片段後面
        let insertAt = v1.length;
        let lastBefore = -1;
        v1.forEach((c, i) => {
          if (c.media === media && c.in < a) lastBefore = i;
        });
        if (lastBefore >= 0) insertAt = lastBefore + 1;
        else {
          const firstAfter = v1.findIndex((c) => c.media === media && c.in > a);
          if (firstAfter >= 0) insertAt = firstAfter;
        }
        v1.splice(insertAt, 0, { id: newClipId(next), media, in: a, out: b, by });
      }
      added += b - a;
    }
  }
  return { project: next, summary: `加回 ${added} 影格（${seconds(added, p.fps)} 秒）`, changed: added > 0 };
}

export function appendMedia(p: Project, mediaId: string, by: Author): OpResult {
  const m = p.media[mediaId];
  if (!m) throw new OpError(`找不到素材 ${mediaId}`);
  const next = draft(p);
  next.tracks.V1.push({ id: newClipId(next), media: mediaId, in: 0, out: m.durationFrames, by });
  return { project: next, summary: `把 ${m.name} 整段放上主軌`, changed: true };
}

export function trimClip(p: Project, clipId: string, edges: { in?: number; out?: number }, by: Author): OpResult {
  const next = draft(p);
  const { clip } = findClip(next, clipId);
  guardLocked(clip, by);
  const m = next.media[clip.media];
  const nin = edges.in ?? clip.in;
  const nout = edges.out ?? clip.out;
  if (!m || nin < 0 || nout > m.durationFrames || nout - nin < 1) {
    throw new OpError(`修剪範圍不合法：in=${nin} out=${nout}（素材長度 ${m?.durationFrames ?? '?'} 影格）`);
  }
  const overlap = next.tracks.V1.find((c) => c.id !== clip.id && c.media === clip.media && c.in < nout && nin < c.out);
  if (overlap) throw new OpError(`修剪後會和片段 ${overlap.id} 重疊同一段素材`);
  const before = `${clip.in}-${clip.out}`;
  clip.in = nin;
  clip.out = nout;
  clip.by = by;
  return { project: next, summary: `修剪 ${clip.id}：${before} → ${nin}-${nout}`, changed: before !== `${nin}-${nout}` };
}

export function splitClip(p: Project, clipId: string, atTimelineFrame: number, by: Author): OpResult {
  const placed = layout(p).find((c) => c.id === clipId);
  if (!placed) findClip(p, clipId);
  if (!placed || atTimelineFrame <= placed.start || atTimelineFrame >= placed.end) {
    throw new OpError(`分割點 ${atTimelineFrame} 不在片段 ${clipId} 內部（${placed?.start}–${placed?.end}）`);
  }
  const next = draft(p);
  const { clip, index } = findClip(next, clipId);
  guardLocked(clip, by);
  const cut = tlToSrc(placed, atTimelineFrame);
  if (cut <= clip.in || cut >= clip.out) throw new OpError(`分割點太靠近片段 ${clipId} 的邊緣`);
  const second: Clip = { ...clip, id: newClipId(next), in: cut, by };
  clip.out = cut;
  clip.by = by;
  next.tracks.V1.splice(index + 1, 0, second);
  return { project: next, summary: `在 ${atTimelineFrame} 分割 ${clipId} → ${clipId}、${second.id}`, changed: true };
}

export function moveClip(p: Project, clipId: string, toIndex: number, by: Author): OpResult {
  const next = draft(p);
  const { clip, index } = findClip(next, clipId);
  guardLocked(clip, by);
  const target = Math.max(0, Math.min(next.tracks.V1.length - 1, toIndex));
  next.tracks.V1.splice(index, 1);
  next.tracks.V1.splice(target, 0, { ...clip, by });
  return { project: next, summary: `把 ${clipId} 從第 ${index} 個移到第 ${target} 個`, changed: index !== target };
}

export function deleteClip(p: Project, clipId: string, by: Author): OpResult {
  const next = draft(p);
  const { clip, index } = findClip(next, clipId);
  guardLocked(clip, by);
  next.tracks.V1.splice(index, 1);
  return {
    project: next,
    summary: `刪除 ${clipId}（${seconds(clipFrames(clip), p.fps)} 秒），後面自動補位`,
    changed: true,
  };
}

export function setSpeed(p: Project, clipId: string, speed: number, by: Author): OpResult {
  if (!(speed >= 0.25 && speed <= 4)) throw new OpError('速度要在 0.25 到 4 之間（1 = 原速）');
  const next = draft(p);
  const { clip } = findClip(next, clipId);
  guardLocked(clip, by);
  const before = clip.speed ?? 1;
  const s = Math.round(speed * 100) / 100;
  if (s === 1) delete clip.speed;
  else clip.speed = s;
  clip.by = by;
  return { project: next, summary: `${clipId} 速度 ${before}× → ${s}×（長度 ${seconds(clipFrames(clip), p.fps)} 秒）`, changed: before !== s };
}

export function setLocked(p: Project, clipId: string, locked: boolean, by: Author): OpResult {
  if (by !== 'you') throw new OpError('只有使用者可以鎖定或解鎖片段');
  const next = draft(p);
  const { clip } = findClip(next, clipId);
  clip.locked = locked || undefined;
  return { project: next, summary: `${locked ? '鎖定' : '解鎖'} ${clipId}`, changed: true };
}
