// 字幕：由逐字稿和時間軸推導，加上以字 ID 記錄的修改。純函式，服務、Remotion、編輯台共用。
import type { AnimIn } from './anim.ts';
import { layout, srcToTl } from './ops.ts';
import type { Emphasis, TextStyleSpec } from './textstyle.ts';
import { fmtTime, toFrame } from './transcript.ts';
import type { CaptionSettings, CaptionStyle, Project, Transcript } from './types.ts';

export const DEFAULT_CAPTIONS: CaptionSettings = { enabled: true, style: 'word_pop', edits: {} };

export function captionSettings(p: Project): CaptionSettings {
  return { ...DEFAULT_CAPTIONS, ...p.captions, edits: { ...p.captions?.edits } };
}

/** 分頁規則（來自 brand/style.yaml 的 captions） */
export interface CaptionRules {
  /** 每頁最多幾個「字寬」：中文字算 1，英數字算 0.55 */
  maxChars: number;
  /** 字和字之間停頓超過這個長度就換頁 */
  pauseBreakMs: number;
  /** 最後一個字講完後，字幕多停留多久 */
  holdMs: number;
}

export const DEFAULT_RULES: CaptionRules = { maxChars: 10, pauseBreakMs: 450, holdMs: 350 };

export interface CaptionWord {
  id: string;
  text: string;
  /** 時間軸影格 */
  start: number;
  end: number;
  highlight: boolean;
}

export interface CaptionPage {
  id: string;
  start: number;
  end: number;
  words: CaptionWord[];
  /** 避開人臉時改用的高度（畫面比例）；沒有就用預設位置 */
  y?: number;
}

/** 給 Remotion 合成元件的字幕資料 */
export interface CaptionTrack {
  style: CaptionStyle;
  pages: CaptionPage[];
  /** 大小倍率 */
  scale?: number;
  /** 半透明底框 */
  box?: boolean;
  /** 花字樣式；沒有就用 style.yaml 的字幕顏色、描邊 */
  styleSpec?: TextStyleSpec;
  /** 強調字的強調方式（預設變色） */
  emphasis?: Emphasis;
  /** 每頁的進場動畫；沒有就用字幕樣式預設（大字幕彈出、其他直接出現） */
  anim?: AnimIn;
}

const CLAUSE_END = /[，。！？；：、,.!?;:…]$/;
const STRIP_TRAILING = /[，。、；：,.;:…\s]+$/;

/** 字幕不放句尾標點（保留 ？！ 這類語氣） */
export function displayText(raw: string): string {
  return raw.trim().replace(STRIP_TRAILING, '');
}

/** 估算字寬：中文、全形 1，英數字 0.55，空白 0.3 */
export function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    if (/\s/.test(ch)) w += 0.3;
    else if (/[\x21-\x7e]/.test(ch)) w += 0.55;
    else w += 1;
  }
  return w;
}

interface Placed {
  id: string;
  raw: string;
  media: string;
  /** 在逐字稿裡的索引，用來判斷中間有沒有被剪掉的字 */
  index: number;
  start: number;
  end: number;
  /** 原始素材裡的時間（秒）：停頓被剪掉之後，仍然知道這裡原本有停頓 */
  srcStart: number;
  srcEnd: number;
  /** 這個字是一句話的開頭 */
  sentenceStart: boolean;
}

/** 依時間軸順序列出保留的字（包含被移到前面的 hook），時間換算成時間軸影格 */
export function timelineWords(p: Project, transcripts: readonly Transcript[]): Placed[] {
  const out: Placed[] = [];
  for (const clip of layout(p)) {
    const t = transcripts.find((x) => x.media === clip.media);
    if (!t) continue;
    const starts = new Set(t.sentences.map((s) => s.from));
    t.words.forEach((w, index) => {
      const a = toFrame(w.start, p.fps);
      const b = Math.max(a + 1, toFrame(w.end, p.fps));
      const mid = (a + b) / 2;
      if (mid < clip.in || mid >= clip.out) return;
      out.push({
        id: w.id,
        raw: w.text,
        media: clip.media,
        index,
        start: srcToTl(clip, Math.max(a, clip.in)),
        end: Math.max(srcToTl(clip, Math.max(a, clip.in)) + 1, srcToTl(clip, Math.min(b, clip.out))),
        srcStart: w.start,
        srcEnd: w.end,
        sentenceStart: starts.has(index),
      });
    });
  }
  return out;
}

let segmenter: Intl.Segmenter | null | undefined;

/**
 * 每個片段之後能不能斷頁。Whisper 的中文常是一字一個片段，用內建的中文斷詞
 * （Intl.Segmenter）判斷，片段結尾落在詞中間（例如「停」｜「頓」）就不該斷。
 */
export function breakableAfter(texts: readonly string[]): boolean[] {
  segmenter ??= typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh-Hant', { granularity: 'word' }) : null;
  if (!segmenter) return texts.map(() => true);
  let joined = '';
  const ends: number[] = [];
  for (const t of texts) {
    // 英數字之間補空白，「AI」「tools」才不會被當成同一個詞
    if (/[A-Za-z0-9]$/.test(joined) && /^[A-Za-z0-9]/.test(t)) joined += ' ';
    joined += t;
    ends.push(joined.length);
  }
  const wordEnds = new Set<number>();
  for (const s of segmenter.segment(joined)) wordEnds.add(s.index + s.segment.length);
  return ends.map((e) => wordEnds.has(e) || /\s/.test(joined[e] ?? ''));
}

/**
 * 把一個片語切成每頁不超過 maxChars。用動態規劃找整體最好的切法：
 * 每頁長度接近平均、不在詞中間斷、不留只有一兩個字的孤兒頁、優先在停頓處斷。
 */
export function splitPhrase(words: readonly CaptionWord[], maxChars: number): CaptionWord[][] {
  const n = words.length;
  const widths = words.map((w) => textWidth(w.text));
  const total = widths.reduce((a, b) => a + b, 0);
  if (total <= maxChars || n < 2) return [[...words]];
  const target = total / Math.ceil(total / maxChars);
  const ok = breakableAfter(words.map((w) => w.text));
  const best: number[] = [0];
  const from: number[] = [0];
  for (let j = 1; j <= n; j++) {
    best[j] = Infinity;
    let width = 0;
    for (let i = j - 1; i >= 0; i--) {
      width += widths[i]!;
      if (width > maxChars && j - i > 1) break;
      let cost = best[i]! + (width - target) ** 2 + 6;
      if (width < 2.5) cost += 40; // 孤兒頁
      if (i > 0) {
        if (!ok[i - 1]) cost += 60; // 斷在詞中間
        cost -= Math.min(words[i]!.start - words[i - 1]!.end, 15) * 0.5; // 停頓處比較適合斷
      }
      if (cost < best[j]!) {
        best[j] = cost;
        from[j] = i;
      }
    }
  }
  const pages: CaptionWord[][] = [];
  for (let j = n; j > 0; j = from[j]!) pages.unshift(words.slice(from[j]!, j));
  return pages;
}

export function buildCaptionPages(
  p: Project,
  transcripts: readonly Transcript[],
  rules: CaptionRules = DEFAULT_RULES,
): CaptionPage[] {
  const { edits } = captionSettings(p);
  const pauseFrames = (rules.pauseBreakMs / 1000) * p.fps;
  const holdFrames = Math.round((rules.holdMs / 1000) * p.fps);
  const items = timelineWords(p, transcripts).filter((w) => !edits[w.id]?.hidden);

  // 1. 依自然斷點分成片語：句讀標點、句子開頭、長停頓（時間軸上，或原始素材裡被剪掉的停頓）、中間有字被剪掉、手動斷行
  const phrases: CaptionWord[][] = [];
  let prev: Placed | undefined;
  for (const item of items) {
    const edit = edits[item.id];
    const text = displayText(edit?.text ?? item.raw);
    if (!text) {
      prev = item;
      continue;
    }
    const word: CaptionWord = { id: item.id, text, start: item.start, end: item.end, highlight: Boolean(edit?.highlight) };
    const natural =
      !prev ||
      CLAUSE_END.test(edits[prev.id]?.text ?? prev.raw) ||
      item.sentenceStart ||
      item.start - prev.end > pauseFrames ||
      (item.srcStart - prev.srcEnd) * 1000 > rules.pauseBreakMs ||
      item.media !== prev.media ||
      item.index !== prev.index + 1;
    const breakHere = edit?.break === 'before' || (edit?.break !== 'join' && natural);
    if (breakHere || !phrases.length) phrases.push([word]);
    else phrases.at(-1)!.push(word);
    prev = item;
  }

  // 2. 太長的片語平均切頁
  const groups = phrases.flatMap((ph) => splitPhrase(ph, rules.maxChars));

  // 3. 時間：從第一個字開始，到下一頁開始或最後一個字結束 + 停留時間
  const total = layout(p).at(-1)?.end ?? 0;
  return groups.map((words, i) => {
    const start = words[0]!.start;
    const nextStart = groups[i + 1]?.[0]!.start ?? total;
    const end = Math.max(start + 1, Math.min(nextStart, words.at(-1)!.end + holdFrames));
    return { id: `P${String(i + 1).padStart(2, '0')}`, start, end, words };
  });
}

/** Claude 讀的字幕清單：每頁一行，強調字用【】標示 */
export function captionLines(pages: readonly CaptionPage[], fps: number): string[] {
  return pages.map((pg) => {
    const text = pg.words.map((w) => (w.highlight ? `【${w.text}】` : w.text)).join('');
    const ids = pg.words.length > 1 ? `${pg.words[0]!.id}–${pg.words.at(-1)!.id}` : pg.words[0]!.id;
    return `${pg.id} [${fmtTime(pg.start / fps)}–${fmtTime(pg.end / fps)}] ${text}  (${ids})`;
  });
}
