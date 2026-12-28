// 區域放大：把「這幾個字」換算成時間軸上的放大區間，以及每一格的縮放和位移。純函式，預覽、輸出、測試共用。
import { timelineWords } from './captions.ts';
import { effectSettings } from './effects.ts';
import { layout } from './ops.ts';
import type { Project, Transcript } from './types.ts';

export interface FocusSpan {
  id: string;
  /** 時間軸影格：start 開始推近，end 拉回完成 */
  start: number;
  end: number;
  x: number;
  y: number;
  zoom: number;
  /** 推近、拉回各幾格 */
  ease: number;
  from: string;
  to: string;
  /** 慢慢推近：open 開始時的倍率；back 講完用幾格拉回（0＝剛好是剪接點，直接切掉） */
  push?: { open: number; back: number };
}

export const DEFAULT_FOCUS_EASE_MS = 400;
/** 慢慢推近從 1.02 倍開始（前面是剪接點時；不是的話從 1 倍開始，才不會跳一下） */
export const PUSH_OPEN = 1.02;

/** 從講第一個字開始推近，講完最後一個字後拉回；字全部被剪掉的不會出現 */
export function buildFocus(p: Project, transcripts: readonly Transcript[]): FocusSpan[] {
  const list = effectSettings(p).focus ?? [];
  if (!list.length) return [];
  const placed = timelineWords(p, transcripts);
  const clips = layout(p), total = clips.at(-1)?.end ?? 0;
  // 畫面真的有跳的剪接點（同一段錄影只是切開、沒有剪掉東西的不算）
  const cuts = clips.flatMap((c, i) => { const b = clips[i - 1]; return !b || b.media !== c.media || b.out !== c.in ? [c.start] : []; });
  const out: FocusSpan[] = [];
  for (const f of list) {
    const t = transcripts.find((x) => x.words.some((w) => w.id === f.from));
    if (!t) continue;
    const a = t.words.findIndex((w) => w.id === f.from);
    const b = t.words.findIndex((w) => w.id === f.to);
    const ids = new Set(t.words.slice(a, b + 1).map((w) => w.id));
    const kept = placed.filter((w) => ids.has(w.id)).toSorted((x, y) => x.start - y.start);
    if (!kept.length) continue;
    if (f.push) {
      const near = 0.5 * p.fps, first = kept[0]!.start, last = kept.at(-1)!.end;
      const open = cuts.findLast((c) => c <= first && first - c < near), next = cuts.find((c) => c >= last - 1 && c - last < near);
      // 後面沒有別的話了：一直推到影片結束，不要在片尾前面拉回來
      const close = next ?? (total - last < 1.5 * p.fps ? total : undefined);
      const back = close === undefined ? Math.round(0.4 * p.fps) : 0, end = close ?? Math.min(total, last + back);
      out.push({ id: f.id, start: open ?? first, end, x: f.x, y: f.y, zoom: f.zoom, ease: 1, from: f.from, to: f.to, push: { open: open === undefined ? 1 : PUSH_OPEN, back } });
      continue;
    }
    const ease = Math.max(1, Math.round(((f.easeMs ?? DEFAULT_FOCUS_EASE_MS) / 1000) * p.fps));
    const start = kept[0]!.start;
    const end = Math.min(total, Math.max(start + ease * 2, kept.at(-1)!.end + ease));
    out.push({ id: f.id, start, end, x: f.x, y: f.y, zoom: f.zoom, ease, from: f.from, to: f.to });
  }
  return out.toSorted((x, y) => x.start - y.start);
}

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/**
 * 某一格的放大：scale 倍率；tx、ty 是位移（畫面寬高的比例，搭配以中心為原點的縮放）。
 * 放大區域的中心會被限制在畫面內，不會露出畫面外面的黑邊。
 */
export function focusAt(frame: number, spans: readonly FocusSpan[]): { scale: number; tx: number; ty: number } {
  const s = spans.filter((x) => frame >= x.start && frame < x.end).at(-1);
  if (!s) return { scale: 1, tx: 0, ty: 0 };
  if (s.push) {
    const { open, back } = s.push, top = s.end - back, t = Math.min(1, (frame - s.start) / Math.max(1, top - 1 - s.start));
    const near = open + (s.zoom - open) * (t + smooth(t)) / 2, scale = back && frame > top ? 1 + (near - 1) * (1 - smooth((frame - top) / back)) : near;
    // 臉留在原地，四周往外放大：不會露出畫面外面
    return { scale, tx: (0.5 - s.x) * (scale - 1), ty: (0.5 - s.y) * (scale - 1) };
  }
  const k = smooth(Math.min((frame - s.start) / s.ease, (s.end - frame) / s.ease));
  const scale = 1 + (s.zoom - 1) * k;
  const half = 0.5 / scale;
  const clamp = (c: number) => Math.min(1 - half, Math.max(half, c));
  const cx = clamp(0.5 + (s.x - 0.5) * k);
  const cy = clamp(0.5 + (s.y - 0.5) * k);
  return { scale, tx: -scale * (cx - 0.5), ty: -scale * (cy - 0.5) };
}
