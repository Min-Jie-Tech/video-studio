// 字幕：由逐字稿和時間軸推導，加上以字 ID 記錄的修改。純函式，服務、Remotion、編輯台共用。
import type { AnimIn } from './anim.ts';
import type { CaptionAct, CaptionProbe, FxBehind, FxChip, FxColors, FxPage, ToneId } from './capfx.ts';
import { layout, srcToTl } from './ops.ts';
import type { OwnFonts } from './ownfont.ts';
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
  /** 照意思斷句（不斷在「的、被、就」後面）、出現不到 0.7 秒的頁和旁邊合併 */
  phrasing?: boolean;
  /** 自己匯入的字型：一段字多寬（單位和 maxChars 一樣）；字比較寬就提早換頁 */
  wide?: (text: string) => number;
}

export const DEFAULT_RULES: CaptionRules = { maxChars: 10, pauseBreakMs: 450, holdMs: 350 };

export interface CaptionWord {
  id: string;
  text: string;
  /** 時間軸影格 */
  start: number;
  end: number;
  highlight: boolean;
  /** 隨內容變化（capfx.ts）：演法、演法從這個字開始、角落標題、這一頁的高度 */
  act?: CaptionAct;
  head?: boolean;
  title?: string;
  y?: number;
  /** 自己匯入的字型：這個詞多寬（em，不含描邊加的字距） */
  w?: number;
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
  /** 隨內容變化（style: smart）：排好的演法，由 CaptionsFx 畫 */
  fx?: FxTrack;
  /** 使用者自己匯入的字型（ownfont.ts） */
  own?: OwnFonts;
  /** 審片檢查用：只畫一部分 */
  probe?: CaptionProbe;
}

/** 隨內容變化的字幕：給 Remotion 的資料 */
export type FxTrack = {
  tone: ToneId;
  colors: FxColors;
  pages: FxPage[];
  chips: FxChip[];
  behind: FxBehind[];
  /** 平講的字級（px，畫面短邊 1080 時） */
  size: number;
  /** 一頁最高多少 px（字幕位置很窄的版型用）；超過就整頁縮小 */
  maxHeight?: number;
  /** false：不畫裝飾用的游標（畫面上有真的操作游標時會混在一起） */
  cursor?: boolean;
  /** 調性要用的字型檔（remotion-public/fonts/）；src 只有編輯台給 */
  fonts: { family: string; file: string; weight: string; src?: string }[];
  issues: string[];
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
/** 單獨一個字也常常自己成一個詞：旁邊的字不一定跟它是一起的 */
const ALONE = new Set('的了嗎呢吧啊著過得地喔哦耶啦嘛我你妳他她它這那哪誰就也都還和跟與或在是有沒不很太會要能可把被讓給對從到比更最再又才只像將向由以而但用每各來去做找看說講想請叫等先後上下裡外好大小多少新舊全真快慢一二三四五六七八九十百千萬兩幾'.split(''));
const NUMBER = /[第一二三四五六七八九十百千萬兩幾0-9]$/, COUNTED = /^[一二三四五六七八九十百千萬兩0-9家個位間台臺次年月天日號樓層坪元塊支張片種項樣件組戶名成倍分秒點]/;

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
  const segs = [...segmenter.segment(joined)].map((s) => ({ text: s.segment, end: s.index + s.segment.length }));
  const loose = (x?: string) => Boolean(x && /^\p{Script=Han}$/u.test(x) && !ALONE.has(x));
  segs.forEach((s, i) => {
    const next = segs[i + 1]?.text;
    // 斷詞字典裡沒有的行業詞會被拆成一個一個字（統｜包、商｜辦）：連著的單字當成同一個詞。「第十二家」也不拆
    if ((loose(s.text) && loose(next)) || (next && NUMBER.test(s.text) && COUNTED.test(next))) return;
    wordEnds.add(s.end);
  });
  return ends.map((e) => wordEnds.has(e) || /\s/.test(joined[e] ?? ''));
}

/** 放在一頁最後面會懸著的字：後面一定還有話 */
const NO_END = new Set(
  '第 全 的 被 還 就 是 把 在 跟 和 與 或 也 都 很 會 要 讓 給 對 從 到 比 更 最 再 又 才 只 像 將 向 由 以 而 但 用 沒 不 別 每 各 這 那 哪 因為 所以 如果 可是 但是 而且 還有 就是 不是 只是 還是 或是 或者 一個 這個 那個 每個 需要 可以 應該 已經 比較 非常 為了 關於 雖然 然後 其實 會被 就會 也會 都會'.split(' '),
);
/** 不能放在一頁最前面的字 */
const NO_START = /^[的了嗎呢吧啊著過們得地喔]/;

/** 每個片段之後斷頁會不會怪：前面是虛字、後面是助詞 */
export function awkwardAfter(texts: readonly string[]): boolean[] {
  const ok = breakableAfter(texts);
  let word = '';
  return texts.map((t, i) => {
    word += t;
    const bad = NO_END.has(word) || NO_START.test(texts[i + 1] ?? '');
    if (ok[i]) word = '';
    return bad;
  });
}

/** 出現不到 0.7 秒的頁和旁邊合併（中間沒有停頓、合起來放得下、不會變成一頁兩個重點） */
function mergeShort(groups: CaptionWord[][], breaks: ReadonlySet<string>, rules: CaptionRules, fps: number, total: number): CaptionWord[][] {
  const out = groups.map((g) => [...g]);
  const width = (g: readonly CaptionWord[]) => (rules.wide ?? textWidth)(g.map((w) => w.text).join(''));
  const keyed = (g: readonly CaptionWord[]) => g.some((w) => w.highlight || (w.act && w.act !== 'calm'));
  const can = (a?: CaptionWord[], b?: CaptionWord[]) =>
    Boolean(a && b) &&
    !breaks.has(b![0]!.id) &&
    b![0]!.start - a!.at(-1)!.end <= (rules.pauseBreakMs / 1000) * fps * 0.6 &&
    width(a!) + width(b!) <= rules.maxChars + 2 &&
    !(keyed(a!) && keyed(b!)) &&
    ![...a!, ...b!].some((w) => w.act === 'step' || w.act === 'versus' || w.act === 'list');
  for (let i = 0; i < out.length; i++) {
    const g = out[i]!;
    const end = Math.min(out[i + 1]?.[0]!.start ?? total, g.at(-1)!.end + (rules.holdMs / 1000) * fps);
    if (end - g[0]!.start >= fps * 0.7) continue;
    const prev = can(out[i - 1], g);
    const next = can(g, out[i + 1]);
    if (!prev && !next) continue;
    // 兩邊都可以時，併到停頓比較短的那邊
    const toPrev = prev && (!next || g[0]!.start - out[i - 1]!.at(-1)!.end <= out[i + 1]![0]!.start - g.at(-1)!.end);
    if (toPrev) out.splice(i - 1, 2, [...out[i - 1]!, ...g]);
    else out.splice(i, 2, [...g, ...out[i + 1]!]);
    i = Math.max(-1, i - 2);
  }
  return out;
}

/** a 比 b 先匯入（專案的素材照匯入的先後排） */
export function importedBefore(p: Project, a: string, b: string): boolean {
  const order = Object.keys(p.media);
  return order.indexOf(a) < order.indexOf(b);
}

/**
 * 把一個片語切成每頁不超過 maxChars。用動態規劃找整體最好的切法：
 * 每頁長度接近平均、不在詞中間斷、不留只有一兩個字的孤兒頁、優先在停頓處斷。
 * phrasing：再避開「的、被、就」這類虛字結尾，也不把同一個演法的詞拆開。
 */
export function splitPhrase(words: readonly CaptionWord[], maxChars: number, phrasing = false, wide: (text: string) => number = textWidth): CaptionWord[][] {
  const n = words.length;
  const widths = words.map((w) => wide(w.text));
  const total = widths.reduce((a, b) => a + b, 0);
  if (total <= maxChars || n < 2) return [[...words]];
  const target = total / Math.ceil(total / maxChars);
  const texts = words.map((w) => w.text);
  const ok = breakableAfter(texts);
  const awkward = phrasing ? awkwardAfter(texts) : [];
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
        if (awkward[i - 1]) cost += 45; // 斷在虛字後面
        if (phrasing && words[i]!.act && words[i]!.act === words[i - 1]!.act && !words[i]!.head) cost += 200; // 同一個演法的詞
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
  const items = timelineWords(p, transcripts);

  // 1. 依自然斷點分成片語：句讀標點、句子開頭、長停頓（時間軸上，或原始素材裡被剪掉的停頓）、中間有字被剪掉、手動斷行
  const phrases: CaptionWord[][] = [];
  let prev: Placed | undefined;
  /** 沒有顯示的字（改錯字時併進前一個字的、只有標點的）前後該斷的地方，留給下一個有顯示的字 */
  let broke = false;
  // 順序調過的接點（往回跳、跳過還留著的內容、後匯入的素材排到前面）：兩邊是不同的話，短的頁也不能合併過去
  const seams = new Set<string>();
  let seam = false;
  const kept = new Map<string, number[]>();
  for (const x of items) kept.set(x.media, [...(kept.get(x.media) ?? []), x.index]);
  for (const item of items) {
    if (prev && prev.media !== item.media) seam ||= importedBefore(p, item.media, prev.media);
    else if (prev) seam ||= item.index < prev.index || (item.index > prev.index + 1 && kept.get(item.media)!.some((k) => k > prev!.index && k < item.index));
    const edit = edits[item.id];
    const text = edit?.hidden ? '' : displayText(edit?.text ?? item.raw);
    const natural =
      !prev ||
      CLAUSE_END.test(edits[prev.id]?.text ?? prev.raw) ||
      item.sentenceStart ||
      item.start - prev.end > pauseFrames ||
      (item.srcStart - prev.srcEnd) * 1000 > rules.pauseBreakMs ||
      item.media !== prev.media ||
      item.index !== prev.index + 1;
    prev = item;
    broke ||= natural;
    if (!text) continue;
    const word: CaptionWord = {
      id: item.id,
      text,
      start: item.start,
      end: item.end,
      highlight: Boolean(edit?.highlight),
      ...(edit?.act && { act: edit.act }),
      ...(edit?.head && { head: true }),
      ...(edit?.title && { title: edit.title }),
      ...(edit?.y !== undefined && { y: edit.y }),
    };
    const breakHere = edit?.break === 'before' || (edit?.break !== 'join' && broke);
    if (breakHere || !phrases.length) phrases.push([word]);
    else phrases.at(-1)!.push(word);
    if (seam) seams.add(word.id);
    broke = seam = false;
  }

  // 2. 太長的片語平均切頁
  const split = phrases.flatMap((ph) => splitPhrase(ph, rules.maxChars, rules.phrasing, rules.wide));

  // 3. 時間：從第一個字開始，到下一頁開始或最後一個字結束 + 停留時間
  const total = layout(p).at(-1)?.end ?? 0;
  const forced = new Set(Object.entries(edits).flatMap(([id, e]) => (e.break === 'before' ? [id] : [])));
  const groups = rules.phrasing ? mergeShort(split, seams.size ? new Set([...forced, ...seams]) : forced, rules, p.fps, total) : split;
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
