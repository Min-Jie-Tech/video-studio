// 逐字稿：建立 ID、解析 ID 參照、把字換算成要剪掉的影格範圍。
import { coverage, OpError } from './ops.ts';
import type { Project, Range, Sentence, Settings, Transcript, Word } from './types.ts';

export interface RawWord {
  text: string;
  start: number;
  end: number;
  p?: number;
  filler?: Word['filler'];
}
export interface RawSegment {
  start: number;
  end: number;
  text: string;
  words: RawWord[];
}
export interface RawTranscript {
  model: string;
  language: string;
  segments: RawSegment[];
}

const SENTENCE_END = /[。！？!?…]$/;
const TRAILING_PUNCT = /[，。！？、；：,.!?;:…\s]+$/;

/** 去掉字尾標點：比對贅詞、錯字時用（「嗯，」要能比對到「嗯」） */
const core = (text: string) => text.replace(TRAILING_PUNCT, '');
const SPLIT_GAP_S = 0.6;

export const wordId = (n: number) => `W${String(n).padStart(5, '0')}`;
export const sentenceId = (n: number) => `S${String(n).padStart(3, '0')}`;

/** 把轉錄結果編上專案內唯一的 ID，並依句尾標點或長停頓分句。會修改 counters。 */
export function buildTranscript(media: string, raw: RawTranscript, counters: Project['counters']): Transcript {
  const words: Word[] = [];
  const sentences: Sentence[] = [];
  for (const seg of raw.segments) {
    let from = words.length;
    seg.words.forEach((w, i) => {
      const text = w.text.trim();
      if (!text) return;
      const prev = words.at(-1);
      if (prev && words.length > from && w.start - prev.end > SPLIT_GAP_S) {
        counters.sentence += 1;
        sentences.push({ id: sentenceId(counters.sentence), from, to: words.length });
        from = words.length;
      }
      counters.word += 1;
      words.push({ id: wordId(counters.word), text, start: w.start, end: Math.max(w.end, w.start), p: w.p, ...(w.filler && { filler: w.filler }) });
      const isLast = i === seg.words.length - 1;
      if (!isLast && SENTENCE_END.test(text)) {
        counters.sentence += 1;
        sentences.push({ id: sentenceId(counters.sentence), from, to: words.length });
        from = words.length;
      }
    });
    if (words.length > from) {
      counters.sentence += 1;
      sentences.push({ id: sentenceId(counters.sentence), from, to: words.length });
    }
  }
  return { media, model: raw.model, language: raw.language, words, sentences };
}

/**
 * 依詞彙表校字（只改字、不改時間）。錯字可能橫跨好幾個字，例如「克」「勞」「德」：
 * 只處理和字邊界對齊的出現，合併成一個字，時間取頭尾。
 */
export function applyCorrections(raw: RawTranscript, corrections: Readonly<Record<string, string>>): { raw: RawTranscript; count: number } {
  const entries = Object.entries(corrections).filter(([wrong, right]) => wrong && wrong !== right);
  let count = 0;
  const segments = raw.segments.map((seg) => {
    let words = seg.words.map((w) => ({ ...w }));
    for (const [wrong, right] of entries) {
      let changed = true;
      while (changed) {
        changed = false;
        const starts: number[] = [];
        let text = '';
        for (const w of words) {
          starts.push(text.length);
          text += w.text;
        }
        let pos = text.indexOf(wrong);
        while (pos >= 0) {
          const i = starts.indexOf(pos);
          // 結尾對齊到某個字的本體（不含字尾標點），標點保留在修正後的字上
          const j = words.findIndex((w, k) => starts[k]! + core(w.text).length === pos + wrong.length);
          if (i >= 0 && j >= i) {
            const punct = words[j]!.text.slice(core(words[j]!.text).length);
            const merged = { ...words[i]!, text: right + punct, end: words[j]!.end };
            words = [...words.slice(0, i), merged, ...words.slice(j + 1)];
            count += 1;
            changed = true;
            break;
          }
          pos = text.indexOf(wrong, pos + 1);
        }
      }
    }
    return { ...seg, words, text: words.map((w) => w.text).join('') };
  });
  return { raw: { ...raw, segments }, count };
}

export function sentenceText(t: Transcript, s: Sentence): string {
  return joinWords(t.words.slice(s.from, s.to).map((w) => w.text));
}

/** 中文字直接相連，英數字之間補空白 */
export function joinWords(texts: string[]): string {
  let out = '';
  for (const text of texts) {
    if (out && /[A-Za-z0-9]$/.test(out) && /^[A-Za-z0-9]/.test(text)) out += ' ';
    out += text;
  }
  return out;
}

/** 一段連續的字：某素材逐字稿中的索引範圍 [from, to) */
export interface WordRun {
  media: string;
  from: number;
  to: number;
}

interface Located {
  media: string;
  from: number;
  to: number;
}

function indexTranscripts(transcripts: readonly Transcript[]) {
  const map = new Map<string, Located>();
  for (const t of transcripts) {
    t.words.forEach((w, i) => map.set(w.id, { media: t.media, from: i, to: i + 1 }));
    t.sentences.forEach((s) => map.set(s.id, { media: t.media, from: s.from, to: s.to }));
  }
  return map;
}

/** 解析 ID 參照：S004、W00120、S004-S006、W00120-W00133（端點都包含） */
export function parseRefs(transcripts: readonly Transcript[], refs: readonly string[]): WordRun[] {
  const index = indexTranscripts(transcripts);
  const lookup = (id: string): Located => {
    const hit = index.get(id.trim().toUpperCase());
    if (hit) return hit;
    const kind = id.trim().toUpperCase().startsWith('W') ? 'W' : 'S';
    const ids = [...index.keys()].filter((k) => k.startsWith(kind));
    throw new OpError(`找不到 ${id}。可用範圍：${ids[0] ?? '（無）'} – ${ids.at(-1) ?? '（無）'}`);
  };
  const runs: WordRun[] = [];
  for (const ref of refs) {
    const [a, b] = ref.split('-').map((s) => s.trim()).filter(Boolean);
    if (!a) throw new OpError(`無法解析參照：「${ref}」`);
    const first = lookup(a);
    const last = b ? lookup(b) : first;
    if (first.media !== last.media) throw new OpError(`${ref} 跨了不同素材，請分開指定`);
    const from = Math.min(first.from, last.from);
    const to = Math.max(first.to, last.to);
    runs.push({ media: first.media, from, to });
  }
  return mergeRuns(runs);
}

function mergeRuns(runs: WordRun[]): WordRun[] {
  const sorted = runs.toSorted((x, y) => (x.media === y.media ? x.from - y.from : x.media < y.media ? -1 : 1));
  const out: WordRun[] = [];
  for (const r of sorted) {
    const last = out.at(-1);
    if (last && last.media === r.media && r.from <= last.to) last.to = Math.max(last.to, r.to);
    else out.push({ ...r });
  }
  return out;
}

export const toFrame = (seconds: number, fps: number) => Math.max(0, Math.round(seconds * fps));

/** 某個字的「前緣」：剪掉這個字時，從這裡開始剪（保留 padHead 的緩衝，不切到前一個字） */
function lead(t: Transcript, i: number, padHeadS: number): number {
  const w = t.words[i]!;
  const prevEnd = i > 0 ? t.words[i - 1]!.end : 0;
  return Math.min(w.start, Math.max(prevEnd, w.start - padHeadS));
}

/** 連續的字要剪掉的影格範圍：從第一個字的前緣，到下一個字的前緣（連同後面的停頓一起剪） */
export function runToRange(t: Transcript, run: WordRun, fps: number, settings: Settings, durationFrames: number): Range {
  const pad = settings.padHeadMs / 1000;
  const start = toFrame(lead(t, run.from, pad), fps);
  const end = run.to < t.words.length ? toFrame(lead(t, run.to, pad), fps) : durationFrames;
  return [start, Math.max(start, end)];
}

/** 後面接片尾時，最後一句講完留多久：自己拿手機錄的人講完 0.35 秒就會起身、按停止（2026-12-30 量的） */
export const HOLD_BEFORE_ENDING_MS = 250;
/** 最後一句講完後留多久（秒）。沒有片尾時留長一點（預設 0.6 秒），影片才不會突然斷掉；有片尾就接過去 */
export function endHold(s: Settings): number {
  const hold = s.endHoldMs ?? 600;
  return (s.brand?.outro ? Math.min(hold, HOLD_BEFORE_ENDING_MS) : hold) / 1000;
}

/** 字和字之間超過 maxGap 的停頓，以及開頭和結尾的空白；skip 的字當成沒有講話，一起剪 */
export function silenceRanges(t: Transcript, fps: number, settings: Settings, durationFrames: number, skip: readonly string[] = []): Range[] {
  const words = skip.length ? t.words.filter((w) => !skip.includes(w.id)) : t.words;
  const first = words[0];
  const last = words.at(-1);
  if (!first || !last) return [];
  const padHead = settings.padHeadMs / 1000;
  const padTail = settings.padTailMs / 1000;
  const ranges: Range[] = [];
  const leadEnd = toFrame(first.start - padHead, fps);
  if (leadEnd > 0) ranges.push([0, leadEnd]);
  for (let i = 1; i < words.length; i++) {
    const prev = words[i - 1]!;
    const cur = words[i]!;
    if ((cur.start - prev.end) * 1000 <= settings.maxGapMs) continue;
    const a = toFrame(prev.end + padTail, fps);
    const b = toFrame(cur.start - padHead, fps);
    if (b > a) ranges.push([a, b]);
  }
  // 結尾多留一點，最後一句的字幕和動畫才不會被切掉
  const tailStart = toFrame(last.end + Math.max(padTail, endHold(settings)), fps);
  if (tailStart < durationFrames) ranges.push([tailStart, durationFrames]);
  return ranges;
}

export function isWordKept(p: Project, t: Transcript, w: Word): boolean {
  const a = toFrame(w.start, p.fps);
  const b = Math.max(a + 1, toFrame(w.end, p.fps));
  return coverage(p, t.media, [a, b]) >= 0.5;
}

export interface FillerHit {
  ref: string;
  text: string;
  context: string;
}

/** 找出贅詞候選。只回報和字邊界對齊的完整出現；要不要刪由 Claude 或使用者判斷。 */
export function findFillers(p: Project, t: Transcript, fillers: readonly string[]): FillerHit[] {
  const hits: FillerHit[] = [];
  const kept = t.words.map((w) => isWordKept(p, t, w));
  for (const s of t.sentences) {
    const ws = t.words.slice(s.from, s.to);
    // 用去掉字尾標點的文字比對，「嗯，」才比對得到「嗯」
    let text = '';
    const starts: number[] = [];
    for (const w of ws) {
      starts.push(text.length);
      text += core(w.text);
    }
    const ends = ws.map((w, i) => starts[i]! + core(w.text).length);
    for (const f of fillers) {
      let pos = text.indexOf(f);
      while (pos >= 0) {
        const wi = starts.indexOf(pos);
        const wj = ends.indexOf(pos + f.length);
        if (wi >= 0 && wj >= wi && kept.slice(s.from + wi, s.from + wj + 1).every(Boolean)) {
          const a = t.words[s.from + wi]!.id;
          const b = t.words[s.from + wj]!.id;
          const before = text.slice(Math.max(0, pos - 8), pos);
          const after = text.slice(pos + f.length, pos + f.length + 8);
          hits.push({ ref: a === b ? a : `${a}-${b}`, text: f, context: `${s.id}：…${before}【${f}】${after}…` });
        }
        pos = text.indexOf(f, pos + f.length);
      }
    }
  }
  return hits.toSorted((x, y) => (x.ref < y.ref ? -1 : 1));
}

export interface FillerSpot { ref: string; text: string; sentence: string; after: string; where: 'head' | 'mid' | 'rough' }
/** 還留著的贅字（匯入時量過邊界的）：要不要剪看語意，由 Claude 決定 */
export function fillerSpots(p: Project, t: Transcript): FillerSpot[] {
  const out: FillerSpot[] = [];
  for (const s of t.sentences) {
    for (let i = s.from; i < s.to; i++) {
      const where = t.words[i]!.filler;
      if (!where || !isWordKept(p, t, t.words[i]!)) continue;
      let j = i;
      while (j + 1 < s.to && t.words[j + 1]!.filler === where && isWordKept(p, t, t.words[j + 1]!)) j++;
      const say = (a: number, b: number) => joinWords(t.words.slice(a, b).map((w) => w.text));
      out.push({ ref: i === j ? t.words[i]!.id : `${t.words[i]!.id}-${t.words[j]!.id}`, text: say(i, j + 1), sentence: s.id, after: say(j + 1, Math.min(t.words.length, j + 7)), where });
      i = j;
    }
  }
  return out;
}

/** 只是一聲、沒有意思的字 */
const SOUNDS = new Set(['嗯', '呃', '欸', '啊', '喔', '哦', '噢', '唉', '誒', '哎']);
/** 單獨出現的語助詞（前後都停了一下，不屬於哪一句）：和停頓一起剪。接在句尾的「喔」「啊」是語氣，不算 */
export function aloneSounds(t: Transcript, gap = 0.2): string[] {
  return t.words.filter((w, i) => SOUNDS.has(core(w.text)) && w.start - (t.words[i - 1]?.end ?? -1) >= gap && (t.words[i + 1]?.start ?? Infinity) - w.end >= gap).map((w) => w.id);
}

export function fmtTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

/**
 * Claude 讀的精簡逐字稿。每句一行：
 *   S012 [1:02.3] ✓ 文字          全部保留
 *   S013 [1:05.8] ✗ 文字          全部剪掉
 *   S014 [1:08.0] ◐ 文字[-剪掉的字-]文字   部分剪掉
 * words=true 時，每個字前面加上 ID。
 */
export function transcriptLines(
  p: Project,
  t: Transcript,
  opts: { from?: string; to?: string; words?: boolean; hideRemoved?: boolean } = {},
): string[] {
  const lines: string[] = [];
  const fromIdx = opts.from ? t.sentences.findIndex((s) => s.id === opts.from) : 0;
  const toIdx = opts.to ? t.sentences.findIndex((s) => s.id === opts.to) : t.sentences.length - 1;
  if (fromIdx < 0 || toIdx < 0) throw new OpError(`找不到句子 ${fromIdx < 0 ? opts.from : opts.to}`);
  for (const s of t.sentences.slice(fromIdx, toIdx + 1)) {
    const ws = t.words.slice(s.from, s.to);
    const kept = ws.map((w) => isWordKept(p, t, w));
    const all = kept.every(Boolean);
    const none = kept.every((k) => !k);
    if (none && opts.hideRemoved) continue;
    const mark = all ? '✓' : none ? '✗' : '◐';
    let body = '';
    if (opts.words) {
      body = ws.map((w, i) => `${w.id}${kept[i] ? '' : '✗'}:${w.text}`).join(' ');
    } else if (all || none) {
      body = joinWords(ws.map((w) => w.text));
    } else {
      const parts: string[] = [];
      let i = 0;
      while (i < ws.length) {
        const k = kept[i];
        let j = i;
        while (j < ws.length && kept[j] === k) j++;
        const seg = joinWords(ws.slice(i, j).map((w) => w.text));
        parts.push(k ? seg : `[-${seg}-]`);
        i = j;
      }
      body = parts.join('');
    }
    lines.push(`${s.id} [${fmtTime(ws[0]!.start)}] ${mark} ${body}`);
  }
  return lines;
}
