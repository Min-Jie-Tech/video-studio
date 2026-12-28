// 字的實際大小：字寬從字型檔量（不是估的），字距跟著描邊加寬。字幕、字卡、爆字、封面、版面檢查都用這一份，
// 畫出來多寬、檢查就算多寬。「字不能重疊」的規則（DESIGN.md 14.16）從這裡開始。純函式。
import type { CaptionWord } from './captions.ts';
import type { Emphasis, TextStyleSpec } from './textstyle.ts';

/** 英文、數字、半形標點的字寬（百分之一 em）：思源黑體 Black 和 Manrope 800 取寬的那個，test/textmetrics.test.ts 會和字型檔對 */
const ASCII = [
  23, 40, 63, 94, 64, 99, 77, 35, 46, 46, 53, 61, 35, 42, 35, 45, 67, 61, 61, 61, 62, 61, 62, 61, 62, 62, 36, 36, 64, 75, 64, 56,
  104, 68, 70, 75, 73, 63, 60, 74, 77, 35, 59, 71, 60, 88, 76, 79, 69, 79, 71, 67, 64, 76, 65, 99, 67, 63, 68, 43, 45, 43, 68, 66,
  64, 61, 66, 58, 66, 61, 40, 62, 66, 32, 32, 63, 33, 98, 66, 64, 66, 66, 46, 55, 44, 65, 61, 90, 60, 60, 54, 46, 32, 46, 73,
] as const;

/** 一段字不含字距的寬度（em）：中文、全形是 1 */
export function advance(text: string): number {
  let w = 0;
  for (const ch of text) w += (ASCII[ch.charCodeAt(0) - 32] ?? 100) / 100;
  return w;
}

/** 字外面那一圈有多厚（em）：描邊、外描邊取寬的 */
export const edgeOf = (spec: Pick<TextStyleSpec, 'stroke' | 'outer' | 'box'>) => Math.max(spec.outer?.width ?? 0, spec.stroke?.width ?? 0);

/**
 * 字距（em）。這套黑體的字左右留白只有 0–3%，粗字、加了描邊會黏在一起，所以一定要加：
 * 沒描邊 3%，有描邊加描邊的一半（描邊 0.13 → 6.5%）。
 */
export const tracking = (spec: Pick<TextStyleSpec, 'stroke' | 'outer' | 'box'>) => Math.round(Math.max(0.03, edgeOf(spec) * 0.5) * 1000) / 1000;

/** 審片檢查：相鄰的字，筆畫之間至少要留這麼多空隙（em），少於這個看起來就黏在一起 */
export const MIN_GAP = 0.04;

/** 一個詞在一行裡最多能放大幾倍、還不會碰到旁邊的字（把兩邊的字距用完為止） */
export function growRoom(text: string, spec: Pick<TextStyleSpec, 'stroke' | 'outer' | 'box'>, wide = advance(text)): number {
  const t = tracking(spec);
  return 1 + (2 * t) / (wide + [...text].length * t);
}

/** 一行字畫出來多寬（em）：字寬＋字距＋描邊和立體陰影；底框的留白另外算（styleExtent） */
export function lineSpan(text: string, spec: TextStyleSpec, wide = advance(text)): number {
  const n = [...text].length;
  return wide + n * tracking(spec) + 2 * edgeOf(spec) + (spec.depth ? 0.24 : 0);
}
/** 一塊字的每一行，去掉【】標記 */
export const plainLines = (text: string) => text.split('\n').map((l) => l.replace(/[【】]/g, ''));
/** 好幾行（\n）取最寬的；【】是標記，不佔位置。wide：自己匯入的字型，每一行量好的寬度（em） */
export const blockSpan = (text: string, spec: TextStyleSpec, wide?: readonly number[]) => Math.max(...plainLines(text).map((l, i) => lineSpan(l, spec, wide?.[i]))) + (spec.box ? 2 * spec.box.padX : 0);

/** 前一個詞的結尾、後一個詞的開頭都是英數字時，中間空一格 */
export const latinGap = (prev: string | undefined, next: string) => (prev !== undefined && /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(next) ? 0.28 : 0);

/** 一頁字幕畫出來多寬（em）：字寬、字距、描邊，加上螢光筆底、放大彈出、英文之間多出來的空間 */
export function captionSpan(words: readonly Pick<CaptionWord, 'text' | 'highlight' | 'w'>[], spec: TextStyleSpec, emphasis: Emphasis): number {
  // 自己匯入的字型：每個詞帶著量好的寬度
  let w = lineSpan(words.map((x) => x.text).join(''), spec, words.reduce((n, x) => n + (x.w ?? advance(x.text)), 0));
  words.forEach((x, i) => {
    const prev = words[i - 1];
    w += latinGap(prev?.text, x.text);
    if (!x.highlight) return;
    if (emphasis === 'marker') w += (prev?.highlight ? 0 : 0.12) + (words[i + 1]?.highlight ? 0 : 0.12);
    if (emphasis === 'pop') w += 0.24 * (x.w ?? advance(x.text));
  });
  return w;
}

/** 放不下就縮小。沒有花字樣式的描邊是固定像素，字縮小後描邊的比例變大，所以要再算一次 */
export function fitSize(want: number, available: number, spanAt: (size: number) => number): number {
  let size = want;
  for (let i = 0; i < 3 && spanAt(size) * size > available; i++) size = Math.floor(available / spanAt(size));
  return Math.max(1, size);
}
