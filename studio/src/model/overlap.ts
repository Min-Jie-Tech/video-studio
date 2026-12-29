// 「字不能重疊」的審片檢查：列出畫面上每一樣字、排出要看哪幾格、把量到的結果寫成人看得懂的問題。
// 量的部分在 server/overlap.ts（真的畫出來數像素）。純函式。
import { KIND_NAME } from './arrange.ts';
import type { BakedText } from './baked.ts';
import { endingParts, PART_NAME } from './ending.ts';
import type { ProbeMoment, ProbePart } from '../remotion/Probe.tsx';
import type { ShortProps } from '../remotion/props.ts';

export interface TextElement {
  id: string;
  name: string;
  text: string;
  start: number;
  end: number;
  /** 字幕：有幾行（carry＝留在上面的上一頁）、每個詞什麼時候出現 */
  rows?: (number | 'carry')[];
  beats?: number[];
  /** 每一行的詞什麼時候出現（和 rows 同順序；carry 一開始就在） */
  rowBeats?: number[][];
}

/** 這支片畫面上所有的字 */
export function textElements(p: ShortProps): TextElement[] {
  const out: TextElement[] = [];
  const stop = p.outro?.from ?? p.durationInFrames;
  const add = (e: TextElement) => {
    const end = Math.min(e.end, stop);
    if (end - e.start >= 2 && e.text.trim()) out.push({ ...e, end, text: e.text.replace(/\s*\n\s*/g, ' ').replace(/[【】]/g, '') });
  };
  const c = p.captions;
  const behind = new Set(c?.fx?.behind.filter((b) => b.mask).map((b) => b.token.id));
  if (c?.fx) {
    for (const g of c.fx.pages) {
      // 放到人後面的字不在字幕這裡；整行都是的話那一行就沒有了
      const rows = g.rows.map((r) => r.filter((k) => !behind.has(k.id))).filter((r) => r.length);
      if (!rows.length) continue;
      add({
        id: g.id,
        name: '字幕',
        text: rows.flat().map((k) => k.text).join(''),
        start: g.start,
        end: g.end,
        rows: [...rows.keys(), ...(g.carry ? (['carry'] as const) : [])],
        beats: rows.flat().map((k) => k.start),
        rowBeats: [...rows.map((r) => r.map((k) => k.start)), ...(g.carry ? [[g.start]] : [])],
      });
    }
    for (const k of c.fx.chips) add({ id: k.id, name: '條列徽章', text: `${k.n}${k.title ? ` ${k.title}` : ''}`, start: k.start, end: k.end });
    for (const b of c.fx.behind) if (b.mask) add({ id: b.token.id, name: '人後大字', text: b.token.text, start: b.token.start, end: b.end });
  } else {
    for (const g of c?.pages ?? []) add({ id: g.id, name: '字幕', text: g.words.map((w) => w.text).join(''), start: g.start, end: g.end, beats: g.words.map((w) => w.start) });
  }
  for (const v of p.visuals) if (v.kind === 'text') add({ id: v.id, name: KIND_NAME[v.template], text: v.text, start: v.start, end: v.end });
  for (const x of p.pops) add({ id: x.id, name: '爆字', text: x.text, start: x.start, end: x.end });
  // 品牌片尾的字：從快站定的時候開始看（進場還在動的時候也不能疊到）
  if (p.outro?.ending) {
    const end = p.outro.from + p.outro.frames;
    for (const x of endingParts(p.outro.ending, p.fps)) out.push({ id: `ending:${x.part}`, name: PART_NAME[x.part], text: x.part === 'logo' ? 'logo' : x.text, start: p.outro.from + Math.max(1, x.at - Math.round(p.fps * 0.25)), end });
  }
  if (p.watermark) add({ id: 'logo', name: '角落 logo', text: 'logo', start: p.watermark.from ?? 0, end: stop });
  return out;
}

/** 每一格要比的兩樣 */
type Pair = { frame: number; a: ProbePart; b: ProbePart };
const keyOf = (x: ProbePart) => `${x.id}|${x.row ?? ''}|${x.ink ?? ''}`;

/**
 * 要看哪幾格：
 * - 兩樣字同時在畫面上：剛一起出現（進場動畫會放大）、中間、快結束
 * - 每頁字幕自己：上下兩行、相鄰的字，在每個詞出現後和快結束時各看一次；
 *   詞剛彈進來的頭兩格也看（重點詞是放大著進來的，那時最容易頂到旁邊）
 */
export function probeMoments(els: readonly TextElement[], fps: number): ProbeMoment[] {
  const pairs: Pair[] = [];
  const out: ProbeMoment[] = [];
  const entering = (beats: readonly number[]) => beats.flatMap((x) => [x + fps * 0.034, x + fps * 0.067]);
  const at = (s: number, e: number, frames: number[]) => [...new Set(frames.map((f) => Math.min(e - 1, Math.max(s, Math.round(f)))))];
  els.forEach((a, i) => {
    for (const b of els.slice(i + 1)) {
      const [s, e] = [Math.max(a.start, b.start), Math.min(a.end, b.end)];
      if (e - s < 2) continue;
      for (const frame of at(s, e, [s + fps * 0.12, (s + e) / 2, e - 3])) pairs.push({ frame, a: { id: a.id }, b: { id: b.id } });
    }
    if (!a.beats) return;
    const last = Math.max(...a.beats);
    for (const frame of at(a.start, a.end, [...entering(a.beats), ...a.beats.map((x) => x + fps * 0.14), last + fps * 0.4, a.end - 3])) out.push({ frame, parts: [{ id: a.id, ink: 0 }, { id: a.id, ink: 1 }, { id: a.id, ink: 'seen' }] });
    a.rows?.forEach((r, k) => {
      a.rows!.slice(k + 1).forEach((q, j) => {
        const [x, y] = [a.rowBeats?.[k] ?? [], a.rowBeats?.[k + 1 + j] ?? []];
        const both = Math.max(Math.min(...x), Math.min(...y));      // 兩行都在畫面上之後才有得比
        for (const frame of at(a.start, a.end, [...entering([...x, ...y].filter((b) => b >= both)), last + fps * 0.14, a.end - 3])) pairs.push({ frame, a: { id: a.id, row: r }, b: { id: a.id, row: q } });
      });
    });
  });
  // 一格最多放三樣（紅、綠、藍）：同一格的塞在一起，少算幾張
  const byFrame = new Map<number, Pair[]>();
  for (const x of pairs) byFrame.set(x.frame, [...(byFrame.get(x.frame) ?? []), x]);
  for (const [frame, list] of [...byFrame].toSorted((x, y) => x[0] - y[0])) {
    const open: { parts: Map<string, ProbePart>; whole: boolean }[] = [];
    for (const { a, b } of list) {
      const whole = a.row === undefined;
      const fits = (g: (typeof open)[number]) => g.whole && whole && new Set([...g.parts.keys(), keyOf(a), keyOf(b)]).size <= 3;
      const g = open.find(fits) ?? open[open.push({ parts: new Map(), whole }) - 1]!;
      g.parts.set(keyOf(a), a).set(keyOf(b), b);
    }
    for (const g of open) out.push({ frame, parts: [...g.parts.values()] });
  }
  return out.toSorted((x, y) => x.frame - y.frame);
}

/** 每樣字和插入畫面裡的字同時出現：看剛出現、中間、快結束那幾格，那塊範圍裡有沒有它的筆畫 */
export interface LabelMoment {
  frame: number;
  id: string;
  label: string;
  text: string;
  box: readonly number[];
  px?: number;
}
export function labelMoments(els: readonly TextElement[], baked: readonly BakedText[], fps: number): LabelMoment[] {
  const out: LabelMoment[] = [];
  for (const e of els)
    for (const b of baked) {
      const [s, t] = [Math.max(e.start, b.start), Math.min(e.end, b.end)];
      if (t - s < 2) continue;
      const frames = [s + fps * 0.12, (s + t) / 2, t - 3].map((f) => Math.min(t - 1, Math.max(s, Math.round(f))));
      for (const frame of new Set(frames)) out.push({ frame, id: e.id, label: b.id, text: b.text, box: b.box });
    }
  return out;
}

/** 一格量到的：第 i、j 樣有幾個像素疊在一起、各自佔幾個像素。j 是 seen：i 的筆畫有幾個像素被蓋掉、看不到 */
export interface Hit {
  moment: number;
  i: number;
  j: number;
  px: number;
  area: [number, number];
}
export interface Overlap {
  ids: [string, string];
  at: number;
  /** 比較小的那一樣被疊到幾成 */
  share: number;
  message: string;
}

/** 量到的結果 → 問題清單；同樣兩個只留最嚴重的那一格 */
export function overlapFindings(els: readonly TextElement[], moments: readonly ProbeMoment[], hits: readonly Hit[], fps: number, labels: readonly LabelMoment[] = []): Overlap[] {
  const of = new Map(els.map((e) => [e.id, e]));
  const worst = new Map<string, Overlap>();
  for (const h of hits) {
    const m = moments[h.moment]!;
    const [a, b] = [m.parts[h.i]!, m.parts[h.j]!];
    const [x, y] = [of.get(a.id)!, of.get(b.id)!];
    const share = h.px / Math.max(1, Math.min(...h.area));
    const when = `${(m.frame / fps).toFixed(1)} 秒`;
    const much = `約 ${Math.max(1, Math.round(share * 100))}%`;
    const message =
      a.id !== b.id
        ? `${x.name}「${x.text}」和${y.name}「${y.text}」疊在一起（${when}，${much}）`
        : b.ink === 'seen'
          ? `${x.name}「${x.text}」有字被旁邊的描邊蓋到（${when}，${much}）`
        : a.ink !== undefined
          ? `${x.name}「${x.text}」裡相鄰的字黏在一起或疊到（${when}，${much}）`
          : `${x.name}「${x.text}」上下兩行疊在一起（${when}，${much}）`;
    const key = `${a.id}|${b.id}|${b.ink === 'seen' ? 'seen' : a.ink === undefined ? '' : 'ink'}`;
    if (share > (worst.get(key)?.share ?? 0)) worst.set(key, { ids: [a.id, b.id], at: m.frame, share: Math.round(share * 1000) / 1000, message });
  }
  for (const l of labels) {
    const x = of.get(l.id)!;
    const key = `${l.id}|${l.label}`;
    if (!worst.has(key)) worst.set(key, { ids: [l.id, l.label], at: l.frame, share: 1, message: `${x.name}「${x.text}」壓到插入畫面裡的字「${l.text}」（${(l.frame / fps).toFixed(1)} 秒）` });
  }
  return [...worst.values()].toSorted((p, q) => p.at - q.at);
}
