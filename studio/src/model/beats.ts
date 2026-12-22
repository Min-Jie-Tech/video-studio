// 卡點：背景音樂的拍點換算到時間軸上，給拍點標記、拖曳吸附、跟著拍子動的特效（推近、閃白、震動），以及把字卡、音效、爆字對齊到最近的拍點。
// 拍點本身由 media-ai 分析（秒，音樂檔內的時間）；這裡只做換算。純函式。
import { timelineWords } from './captions.ts';
import { OpError } from './ops.ts';
import { parseRefs } from './transcript.ts';
import type { BarEnergy } from './music.ts';
import type { Anchor, BeatEffect, Project, Transcript } from './types.ts';

/** 一首音樂的節拍分析結果（秒） */
export interface BeatInfo {
  bpm: number;
  beats: number[];
  /** 每小節第一拍（重拍） */
  downbeats: number[];
  duration: number;
  /** 拍點上的起音強度是平均的幾倍：2 以上算可靠 */
  confidence: number;
  /** 每小節的響度與起音密度（找副歌、最熱鬧的段落用） */
  bars?: BarEnergy[];
}

/** 時間軸上的一拍 */
export interface BeatMark {
  frame: number;
  /** 小節裡的第幾拍（0＝重拍） */
  pos: number;
}

/** 一個背景音樂項目在時間軸上的位置（和合成元件的循環算法一致） */
export interface MusicPlacement {
  start: number;
  end: number;
  /** 從音樂第幾格開始 */
  trimBefore: number;
  /** 音樂本身長度（影格），循環時用 */
  length?: number;
  loop: boolean;
  info: BeatInfo;
}

/** 每一拍是小節裡的第幾拍：從最近的重拍往後數（重拍之前的往前倒數）；沒有重拍資料就每 4 拍一小節 */
export function beatPositions(info: BeatInfo): number[] {
  const isDown = new Set<number>();
  let d = 0;
  info.beats.forEach((b, i) => {
    while (d < info.downbeats.length && info.downbeats[d]! < b - 0.02) d++;
    if (d < info.downbeats.length && Math.abs(info.downbeats[d]! - b) <= 0.02) isDown.add(i);
  });
  if (!isDown.size) return info.beats.map((_, i) => i % 4);
  const first = Math.min(...isDown);
  let last = first;
  return info.beats.map((_, i) => {
    if (i < first) return (((i - first) % 4) + 4) % 4;
    if (isDown.has(i)) last = i;
    return (i - last) % 4;
  });
}

export function beatGrid(sources: readonly MusicPlacement[], fps: number): BeatMark[] {
  const out: BeatMark[] = [];
  for (const s of sources) {
    const pos = beatPositions(s.info);
    const len = s.loop && s.length ? Math.max(1, s.length - s.trimBefore) : s.end - s.start;
    for (let from = s.start; from < s.end; from += len) {
      const until = Math.min(s.end, from + len);
      s.info.beats.forEach((b, i) => {
        const frame = from + Math.round(b * fps) - s.trimBefore;
        if (frame >= from && frame < until) out.push({ frame, pos: pos[i]! });
      });
    }
  }
  // 兩首音樂重疊時同一格只留一個
  return out.toSorted((a, b) => a.frame - b.frame).filter((m, i, arr) => i === 0 || m.frame - arr[i - 1]!.frame > 1);
}

/** 最近的一拍（距離超過 max 格就不算） */
export function nearestBeat(grid: readonly BeatMark[], frame: number, max: number): BeatMark | undefined {
  let best: BeatMark | undefined;
  for (const m of grid) {
    const d = Math.abs(m.frame - frame);
    if (d <= max && (!best || d < Math.abs(best.frame - frame))) best = m;
  }
  return best;
}

/** every：1 每拍、2 每兩拍（重拍和第 3 拍）、4 每小節（重拍） */
export function selectBeats(grid: readonly BeatMark[], every: 1 | 2 | 4, range?: readonly [number, number]): BeatMark[] {
  return grid.filter((m) => (every === 1 || m.pos % every === 0) && (!range || (m.frame >= range[0] && m.frame < range[1])));
}

export const BEAT_KINDS = ['pulse', 'flash', 'shake'] as const;
export type BeatKind = (typeof BEAT_KINDS)[number];
export const BEAT_KIND_NAMES: Record<BeatKind, string> = { pulse: '推近彈一下', flash: '閃白', shake: '震動' };
/** 預設強度：推近 6%、閃白 35%、震動 1 */
export const BEAT_DEFAULT_AMOUNT: Record<BeatKind, number> = { pulse: 0.06, flash: 0.35, shake: 1 };

export interface BeatHit {
  frame: number;
  kind: BeatKind;
  amount: number;
}

/** 卡點特效的範圍：指定的字（剪掉了就沒有）或整支片 */
function effectRange(p: Project, transcripts: readonly Transcript[], e: BeatEffect): [number, number] | null {
  if (!e.from) return null;
  const placed = timelineWords(p, transcripts);
  const t = transcripts.find((x) => x.words.some((w) => w.id === e.from));
  if (!t) return [0, 0];
  const a = t.words.findIndex((w) => w.id === e.from);
  const b = t.words.findIndex((w) => w.id === (e.to ?? e.from));
  const ids = new Set(t.words.slice(a, b + 1).map((w) => w.id));
  const kept = placed.filter((w) => ids.has(w.id));
  if (!kept.length) return [0, 0];
  return [Math.min(...kept.map((w) => w.start)), Math.max(...kept.map((w) => w.end))];
}

export function buildBeatHits(p: Project, transcripts: readonly Transcript[], grid: readonly BeatMark[]): BeatHit[] {
  const out: BeatHit[] = [];
  for (const e of p.effects?.beats ?? []) {
    const range = effectRange(p, transcripts, e) ?? undefined;
    for (const m of selectBeats(grid, e.every, range)) out.push({ frame: m.frame, kind: e.kind, amount: e.amount ?? BEAT_DEFAULT_AMOUNT[e.kind] });
  }
  return out.toSorted((a, b) => a.frame - b.frame);
}

/** 拍點特效強度：打在拍上那一格最強，之後很快衰減（約 0.15 秒） */
export function beatEnvelope(frame: number, hit: number, fps: number): number {
  const d = frame - hit;
  if (d < 0 || d > fps * 0.4) return 0;
  return Math.exp(-d / (fps * 0.08));
}

/** 錨點整個往後（或往前）移幾格 */
export function shiftAnchor(a: Anchor, delta: number): Anchor {
  if (a.type === 'time') return { type: 'time', frame: Math.max(0, a.frame + delta) };
  const offset = (a.offset ?? 0) + delta;
  const { offset: _old, ...rest } = a;
  return offset ? ({ ...rest, offset } as Anchor) : (rest as Anchor);
}

/** 解析卡點特效的字範圍 */
export function parseBeatRange(transcripts: readonly Transcript[], ref: string): { from: string; to: string } {
  const runs = parseRefs(transcripts, [ref]);
  if (runs.length !== 1) throw new OpError(`卡點範圍要是一段連續的字：${ref}`);
  const run = runs[0]!;
  const t = transcripts.find((x) => x.media === run.media)!;
  return { from: t.words[run.from]!.id, to: t.words[run.to - 1]!.id };
}
