// 調整講話的先後順序（DESIGN.md 14.27）：把招呼往後移、把最強的一句搬到最前面。純函式。
// 只用句子、字的 ID，不碰時間碼；順序沒調過的專案，這裡的東西都不會起作用。
import { clipFrames, OpError, type OpResult } from './ops.ts';
import { captionSettings, importedBefore, timelineWords } from './captions.ts';
import { effectSettings } from './effects.ts';
import { layersOf } from './tracks.ts';
import { joinWords, parseRefs, toFrame } from './transcript.ts';
import type { Author, Clip, Project, Transcript, Word } from './types.ts';

/** 錄影的一段：一句話，或一句話裡被指定的幾個字；沒有逐字稿的素材整支算一段 */
interface Section {
  media: string;
  /** 逐字稿的字 [first, last) */
  first: number;
  last: number;
  /** 影格 [from, to) */
  from: number;
  to: number;
}

/** 兩個字中間切開的地方：停頓的正中間 */
const between = (a: Word, b: Word, fps: number) => Math.round(((a.end + b.start) / 2) * fps);

function sectionsOf(p: Project, ts: readonly Transcript[], extra: ReadonlyMap<string, ReadonlySet<number>>): Section[] {
  return Object.values(p.media).flatMap((m) => {
    const t = ts.find((x) => x.media === m.id);
    if (!t?.words.length) return [{ media: m.id, first: 0, last: 0, from: 0, to: m.durationFrames }];
    const starts = [...new Set([0, ...t.sentences.map((s) => s.from), ...(extra.get(m.id) ?? [])])].filter((i) => i < t.words.length).toSorted((a, b) => a - b);
    const cut = (i: number) => (i <= 0 ? 0 : i >= t.words.length ? m.durationFrames : between(t.words[i - 1]!, t.words[i]!, p.fps));
    return starts.map((first, i) => {
      const last = starts[i + 1] ?? t.words.length;
      return { media: m.id, first, last, from: cut(first), to: cut(last) };
    });
  });
}

const spans = (p: Project) => p.tracks.V1.map((c) => [c.media, c.in, c.out, c.gainDb ?? 0].join()).join(' ');

/** 這個字在不在這一段裡（看字的正中間，和字幕同一個算法） */
const inside = (w: Word, a: number, b: number, fps: number) => {
  const mid = (toFrame(w.start, fps) + Math.max(toFrame(w.start, fps) + 1, toFrame(w.end, fps))) / 2;
  return mid >= a && mid < b;
};

/** 搬過之後，影片最後一句的停留時間跟著換：原本的最後一句不用再多留，新的最後一句要留 */
function settleTail(before: Project, q: Project, ts: readonly Transcript[]) {
  const was = before.tracks.V1.at(-1);
  const now = q.tracks.V1.at(-1);
  if (!was || !now || (was.media === now.media && was.out === now.out)) return;
  const { padTailMs, padHeadMs, endHoldMs = 600 } = q.settings;
  const lastWord = (c: Clip) => ts.find((t) => t.media === c.media)?.words.filter((w) => inside(w, c.in, c.out, q.fps)).at(-1);
  const old = q.tracks.V1.find((c) => c.media === was.media && c.out === was.out);
  const oldWord = old && lastWord(old);
  if (old && oldWord && !old.locked) old.out = Math.max(old.in + 1, Math.min(old.out, toFrame(oldWord.end + padTailMs / 1000, q.fps)));
  const word = lastWord(now);
  if (!word || now.locked) return;
  const words = ts.find((t) => t.media === now.media)!.words;
  const next = words[words.indexOf(word) + 1];
  const limit = Math.min(
    next ? toFrame(next.start - padHeadMs / 1000, q.fps) : q.media[now.media]!.durationFrames,
    ...q.tracks.V1.filter((c) => c !== now && c.media === now.media && c.in >= now.out).map((c) => c.in),
  );
  now.out = Math.max(now.out, Math.min(limit, toFrame(word.end + endHoldMs / 1000, q.fps)));
}

/**
 * 調順序。order 照要播的先後寫：S012、S004-S006、W00012-W00030、整支素材 m1。
 * 寫到的排在最前面，沒寫到的接在後面、順序不變；只寫 m1 就是改回錄影原本的順序。
 * gains：接點兩邊差太多時要調的音量（dB），以素材影格範圍指定；沒給就拿掉以前調的。
 */
export function arrange(p: Project, ts: readonly Transcript[], order: readonly string[], by: Author, gains: readonly RunGain[] = []): OpResult {
  if (!order.length) throw new OpError('order 是空的：照要播的先後寫句子編號，例如 ["S003", "S001"]');
  const wants = order.map((raw) => {
    const ref = raw.trim();
    const media = p.media[ref.toLowerCase()];
    if (media) return { ref, media: media.id, first: 0, last: Infinity };
    const run = parseRefs(ts, [ref])[0]!;
    return { ref, media: run.media, first: run.from, last: run.to };
  });
  const edges = new Map<string, Set<number>>();
  for (const w of wants) {
    const set = edges.get(w.media) ?? new Set<number>();
    edges.set(w.media, set.add(w.first));
    if (Number.isFinite(w.last)) set.add(w.last);
  }
  for (const [i, a] of wants.entries()) {
    const twice = wants.slice(i + 1).find((b) => b.media === a.media && a.first < b.last && b.first < a.last);
    if (twice) throw new OpError(`${a.ref} 和 ${twice.ref} 有重複的內容：同一句只能放一個地方`);
  }
  const sections = sectionsOf(p, ts, edges);
  const rankOf = (s: Section) => {
    const i = wants.findIndex((w) => w.media === s.media && s.first >= w.first && s.last <= w.last);
    return i < 0 ? wants.length : i;
  };
  // 主軌在每一段的邊界切開。停頓已經剪過的話，邊界會落在片段的邊緣：沒有字的那一小塊跟著旁邊有字的，不要切出只有幾格的碎片
  const spoken = (media: string, a: number, b: number) => ts.some((t) => t.media === media && t.words.some((w) => inside(w, a, b, p.fps)));
  const pieces = p.tracks.V1.flatMap((c, at) => {
    const parts = sections
      .filter((s) => s.media === c.media && s.from < c.out && s.to > c.in)
      .map((s) => ({ in: Math.max(c.in, s.from), out: Math.min(c.out, s.to), rank: rankOf(s) }));
    const talk = parts.filter((x) => spoken(c.media, x.in, x.out));
    // 整段都沒有字（停頓、空景）：跟著佔最多的那一句
    const keep = talk.length ? talk : parts.toSorted((a, b) => b.out - b.in - (a.out - a.in)).slice(0, 1);
    return keep.map((x, i) => ({
      clip: { ...c, in: i ? keep[i - 1]!.out : c.in, out: i < keep.length - 1 ? x.out : c.out, ...(i && { split: true as const }) },
      rank: x.rank,
      at,
    }));
  });
  for (const [i, w] of wants.entries()) if (!pieces.some((x) => x.rank === i)) throw new OpError(`${w.ref} 已經剪掉了，先用 cut 的 restore 加回來`);
  // 寫到的那幾句照錄影的先後；沒寫到的維持現在的先後
  const sorted = pieces.toSorted((a, b) => a.rank - b.rank || (a.rank < wants.length ? a.clip.in - b.clip.in : 0));

  const q = structuredClone(p);
  /** 有轉場、字卡掛在上面的片段，合併時不能消失 */
  const used = new Set<string>([
    ...(effectSettings(p).transitions ?? []).map((t) => t.clip),
    ...layersOf(p).flatMap((t) => t.items.flatMap((it) => [it.start, it.end].flatMap((a) => (a?.type === 'clip' ? [a.clip] : [])))),
  ]);
  const same = (a: Clip, b: Clip) => a.speed === b.speed && a.zoom === b.zoom && a.locked === b.locked;
  const out: { clip: Clip; at: number }[] = [];
  for (const { clip, at } of sorted) {
    delete clip.gainDb;
    const last = out.at(-1);
    // 調順序切開的，排回來就接回去；本來就分開的片段（推近、轉場在那裡換）不動
    if (last && last.clip.media === clip.media && last.clip.out === clip.in && clip.split && same(last.clip, clip) && (last.at === at || !used.has(clip.id))) {
      last.clip.out = clip.out;
      last.at = at;
    } else out.push({ clip: { ...clip }, at });
  }
  const ids = new Set<string>();
  q.tracks.V1 = out.map(({ clip }) => {
    const id = ids.has(clip.id) ? `c${++q.counters.clip}` : clip.id;
    ids.add(id);
    return { ...clip, id };
  });
  if (by !== 'you') {
    const touched = p.tracks.V1.find((c, i) => c.locked && (q.tracks.V1.every((x) => x.id !== c.id || x.in !== c.in || x.out !== c.out) || pieces.some((x) => x.at === i && x.rank < wants.length)));
    if (touched && spans(q) !== spans(p)) throw new OpError(`片段 ${touched.id} 已被使用者鎖定，請先詢問使用者`);
  }
  settleTail(p, q, ts);
  const moved = new Set(q.tracks.V1.filter((c, i) => c.id !== p.tracks.V1[i]?.id || c.in !== p.tracks.V1[i]?.in).map((c) => c.id));
  for (const c of q.tracks.V1) {
    const g = gains.find((x) => x.media === c.media && c.in < x.to && c.out > x.from)?.gainDb;
    if (g) c.gainDb = g;
    if (moved.has(c.id)) c.by = by;
  }
  const changed = spans(q) !== spans(p);
  if (!changed) return { project: p, summary: '順序沒有變', changed: false };
  const joins = reorderJoins(q, ts).length;
  const fixed = layersOf(q).flatMap((t) => t.items).filter((it) => it.start.type === 'time').length;
  const notes = [
    joins ? `調了順序，有 ${joins} 個接點` : '改回錄影原本的順序',
    ...(q.tracks.V1.some((c) => c.gainDb) ? [`接點音量拉平：${[...new Set(gains.map((g) => `${g.gainDb > 0 ? '+' : ''}${g.gainDb} dB`))].join('、')}`] : []),
    ...(fixed ? [`⚠ 有 ${fixed} 個音效或字卡是照秒數放的，不會跟著搬，要重放`] : []),
    ...(effectSettings(q).transitions?.length ? ['⚠ 已經放的轉場跟著片段走，看一下還對不對'] : []),
  ];
  return { project: q, summary: notes.join('；'), changed };
}

/** 接點：這個片段前面那一段，在錄影裡不是它前面的內容（只是剪掉停頓、贅字的不算；素材照匯入的順序接也不算，後匯入的排到前面才算，例如先放預告） */
export function reorderJoins(p: Project, ts: readonly Transcript[]): { clip: string; index: number }[] {
  const v1 = p.tracks.V1;
  return v1.flatMap((c, index) => {
    const prev = v1[index - 1];
    if (!prev) return [];
    const spoken = ts.some((t) => t.media === c.media);
    const jumped =
      prev.media === c.media
        ? spoken && (c.in < prev.out || v1.some((x) => x.media === c.media && x.in >= prev.out && x.out <= c.in))
        : importedBefore(p, c.media, prev.media) || v1.slice(0, index).some((x) => x.media === c.media) || v1.slice(index).some((x) => x.media === prev.media);
    return jumped ? [{ clip: c.id, index }] : [];
  });
}

/** 一段音量要調多少：素材影格 [from, to) */
export interface RunGain {
  media: string;
  from: number;
  to: number;
  gainDb: number;
}

/** 被接點分開的一段：素材影格 [from, to)；kept 是裡面真的留著的部分（剪掉的 NG 不能算進音量） */
export interface OrderedRun {
  media: string;
  from: number;
  to: number;
  frames: number;
  kept: [number, number][];
}

/** 被接點分開的每一段（量音量用）：同一段裡都是錄影原本的先後 */
export function orderedRuns(p: Project, ts: readonly Transcript[]): OrderedRun[] {
  const joins = new Set(reorderJoins(p, ts).map((j) => j.index));
  const out: OrderedRun[] = [];
  p.tracks.V1.forEach((c, i) => {
    const last = out.at(-1);
    if (last && last.media === c.media && !joins.has(i)) {
      last.to = c.out;
      last.frames += clipFrames(c);
      last.kept.push([c.in, c.out]);
    } else out.push({ media: c.media, from: c.in, to: c.out, frames: clipFrames(c), kept: [[c.in, c.out]] });
  });
  return out;
}

/** 差不到這麼多就聽不太出來，不動 */
const LEVEL_FROM_DB = 2;
const LEVEL_MAX_DB = 6;
/** 每一段調多少才會和最長的那一段一樣大聲；lufs 和 runs 一一對應，量不到的給 null */
export function levelRuns(runs: readonly Omit<OrderedRun, 'kept'>[], lufs: readonly (number | null)[]): RunGain[] {
  const base = runs.map((r, i) => ({ r, v: lufs[i] })).filter((x) => typeof x.v === 'number').toSorted((a, b) => b.r.frames - a.r.frames)[0];
  if (!base) return [];
  return runs.flatMap(({ media, from, to }, i) => {
    const v = lufs[i];
    if (typeof v !== 'number' || Math.abs(base.v! - v) < LEVEL_FROM_DB) return [];
    return [{ media, from, to, gainDb: Math.round(Math.max(-LEVEL_MAX_DB, Math.min(LEVEL_MAX_DB, base.v! - v)) * 10) / 10 }];
  });
}

/** 現在的內容，照播放順序一句一行，接點標出來（讓 Claude 從頭讀一次） */
export function readingLines(p: Project, ts: readonly Transcript[]): string[] {
  const { edits } = captionSettings(p);
  const joins = new Map(reorderJoins(p, ts).map((j) => [j.index, j.clip]));
  let frame = 0;
  const clips = p.tracks.V1.map((c, index) => ({ index, start: frame, end: (frame += clipFrames(c)) }));
  const out: { id: string; words: string[]; at: number; join?: string }[] = [];
  let lastClip = 0;
  for (const w of timelineWords(p, ts)) {
    const s = ts.find((t) => t.media === w.media)!.sentences.find((x) => w.index >= x.from && w.index < x.to);
    const clip = clips.find((c) => w.start >= c.start && w.start < c.end)?.index ?? lastClip;
    const join = clips.slice(lastClip + 1, clip + 1).map((c) => joins.get(c.index)).find(Boolean);
    lastClip = clip;
    const text = edits[w.id]?.hidden ? '' : (edits[w.id]?.text ?? w.raw);
    const last = out.at(-1);
    if (last && last.id === (s?.id ?? '') && !join) last.words.push(text);
    else out.push({ id: s?.id ?? '', words: [text], at: w.start / p.fps, ...(join && { join }) });
  }
  return out.flatMap((l) => [...(l.join ? [`  ── 接點（片段 ${l.join} 前面）`] : []), `${l.id} [${l.at.toFixed(1)}s] ${joinWords(l.words)}`]);
}
