// 使用者匯入的字型（DESIGN.md 14.16「自己的字型」）：用在哪裡、每個字多寬、上下置中在哪裡。純函式。
// 內建的思源黑體每個中文字都一樣寬，別的字型不一定（0.7–1.5 倍都有），所以寬度要用字型自己的，「字不能重疊」才守得住。
import { covers, type Ranges } from './fontfile.ts';

/** main 主字幕、key 重點字、title 大字（開頭大字、字卡、爆字）、hand 手寫字（引述、語氣）、latin 英文和數字 */
export const FONT_ROLES = ['main', 'key', 'title', 'hand', 'latin'] as const;
export type FontRole = (typeof FONT_ROLES)[number];
export const FONT_ROLE_NAMES: Record<FontRole, string> = { main: '主字幕', key: '重點字', title: '大字（開頭、字卡、爆字）', hand: '手寫字（引述、語氣）', latin: '英文、數字' };
/** 畫一段字時分的用途；大字是另外一組，裡面只有 main 和 latin */
export const DRAW_ROLES = ['main', 'key', 'hand', 'latin'] as const;
export type DrawRole = (typeof DRAW_ROLES)[number];
/** 每個用途選了哪一款（字型 ID）；BUILTIN＝這支片用內建的，不跟風格包 */
export type FontPick = Partial<Record<FontRole, string>>;
export const BUILTIN = 'builtin';
export const FONT_ID = /^f-[0-9a-f]{8}$/;

export const parsePick = (v: unknown): FontPick =>
  Object.fromEntries(FONT_ROLES.flatMap((role) => {
    const id = v && typeof v === 'object' ? (v as Record<string, unknown>)[role] : undefined;
    return typeof id === 'string' && (id === BUILTIN || FONT_ID.test(id)) ? [[role, id]] : [];
  }));

/** 內建的思源黑體用同一個量法量出來的（em）：墨水中心離基線多高、最擠的兩個字左右留白加起來多少（負的代表會碰到，靠字距撐開） */
export const NOTO = { mid: 0.38, side: -0.024 };
/** 筆畫上下最多佔多高（離中心，em）；比這個高的字型縮小一點，不然會碰到上下行。英文字型看基線以上、以下 */
const TALLEST = { half: 0.5, up: 0.82, down: 0.3 };
/** 一行的高度（em），上下緣一律照這個放 */
const LINE = 1.448;

/** 英文、數字、常用符號：這個範圍用「英文、數字」的字型 */
export const LATIN: Ranges = [[0x20, 0x24f], [0x2000, 0x206f], [0x20a0, 0x20cf], [0x2100, 0x214f]];
export const rangeCss = (r: Ranges) => r.map(([a, z]) => `U+${a.toString(16).toUpperCase()}${z > a ? `-${z.toString(16).toUpperCase()}` : ''}`).join(', ');

/** 量出來的一個字：寬、左邊留白、右邊留白、基線以上、基線以下（em；留白是負的代表超出自己的格子） */
export type Ink = readonly [w: number, left: number, right: number, up: number, down: number];

/** 一款字型量出來的數字，存在字型旁邊的 font.json */
export interface FontMetrics {
  /** 大多數中文字多寬（em） */
  cjk: number;
  /** 墨水中心離基線多高；最高的字、最低的字離基線多遠 */
  mid: number;
  up: number;
  down: number;
  /** 和大多數不一樣的字：寬、左邊留白、右邊留白 */
  odd: Record<string, [number, number, number]>;
  /** 有字碼但是空白的字：當作沒有這個字 */
  blank: string;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const at = (list: number[], q: number) => list[Math.min(list.length - 1, Math.max(0, Math.floor(list.length * q)))]!;
const sorted = (list: number[]) => list.sort((a, b) => a - b);
const isHan = (ch: string) => /[\u3400-\u9fff\uf900-\ufaff]/.test(ch);
/** 留白比這個少的字要記下來，排字距時才知道 */
const TIGHT = 0.03;

/** 每個字量到的 → 存起來的數字 */
export function summarize(rows: readonly (readonly [string, Ink])[]): FontMetrics {
  const space = (ch: string) => /[\s\u3000\u2000-\u200f\u2028-\u202f\u00ad\u00a0]/.test(ch);
  const blank = rows.filter(([ch, k]) => !space(ch) && k[3] + k[4] <= 0.001).map(([ch]) => ch);
  const gone = new Set(blank);
  const drawn = rows.filter(([ch]) => !gone.has(ch));
  const han = drawn.filter(([ch]) => isHan(ch));
  const base = han.length ? han : drawn.filter(([ch]) => /[A-Za-z0-9]/.test(ch));
  const count = new Map<number, number>();
  for (const [, k] of base) count.set(r3(k[0]), (count.get(r3(k[0])) ?? 0) + 1);
  const cjk = [...count].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 1;
  const mid = base.length ? at(sorted(base.map(([, k]) => (k[3] - k[4]) / 2)), 0.5) : NOTO.mid;
  const far = (i: 3 | 4) => (base.length ? at(sorted(base.map(([, k]) => k[i])), 0.98) : 0);
  const odd: FontMetrics['odd'] = {};
  for (const [ch, k] of drawn) if (Math.abs(k[0] - cjk) > 0.004 || (!space(ch) && Math.min(k[1], k[2]) < TIGHT)) odd[ch] = [r3(k[0]), r3(k[1]), r3(k[2])];
  return { cjk, mid: r3(mid), up: r3(far(3)), down: r3(far(4)), odd, blank: blank.join('') };
}

/** 給排版用的寬度：一段字多寬（em，含這款字型另外要加的字距） */
export interface FontWidths {
  em: (text: string) => number;
  /** 這款字型的字左右留白比思源黑體少，每個字要多加多少字距 */
  pad: number;
}
/** 畫面用的一款字型 */
export interface OwnFont {
  family: string;
  src: string;
  /** 墨水中心離基線多高（em）：畫布上的字照這個上下置中 */
  mid: number;
  /** 每個字多加多少字距 */
  pad: number;
  /** 筆畫太高的字型縮成幾倍 */
  adjust?: number;
  /** 網頁排字的上下緣（FontFace 的 ascentOverride、descentOverride） */
  line: { ascent: string; descent: string };
  /** 只用在哪些字（英文字型；或字型裡有空白字要跳過） */
  range?: string;
}
export type OwnFonts = Partial<Record<DrawRole, OwnFont>>;

export type FontData = { cover: Ranges; metrics: FontMetrics };
export const hasChar = (f: FontData, ch: string) => covers(f.cover, ch.codePointAt(0)!) && !f.metrics.blank.includes(ch);
export const isLatin = (ch: string) => covers(LATIN, ch.codePointAt(0)!);

/** 這些字用這款字型時，每個字至少要多加多少字距，任何兩個字接在一起才不會黏住（0.01 一格往上取） */
export function padFor(f: FontData, chars: Iterable<string>): number {
  let [left, right] = [TIGHT, TIGHT];
  for (const ch of new Set(chars)) {
    const k = hasChar(f, ch) ? f.metrics.odd[ch] : undefined;
    if (!k || /\s/.test(ch)) continue;
    left = Math.min(left, k[1]);
    right = Math.min(right, k[2]);
  }
  return Math.min(0.4, Math.max(0, Math.ceil((NOTO.side - left - right) * 100 - 1e-6) / 100));
}

/** latin：另外指定的英文字型；都沒有的字用思源黑體補，寬度照 spare 算 */
export function widthsOf(f: FontData | undefined, pad: number, spare: (ch: string) => number, latin?: FontData): FontWidths {
  const one = (ch: string) => {
    const use = latin && isLatin(ch) && hasChar(latin, ch) ? latin : f && hasChar(f, ch) ? f : undefined;
    return (use ? (use.metrics.odd[ch]?.[0] ?? use.metrics.cjk) : spare(ch)) + pad;
  };
  return { pad, em: (text) => [...text].reduce((n, ch) => n + one(ch), 0) };
}

/** 一段字用哪些字型，前面的先用；rest 是原本的（缺字時往後找） */
export function ownStack(own: OwnFonts | undefined, role: 'main' | 'key' | 'hand', rest: string): string {
  if (!own) return rest;
  const f = role === 'key' ? (own.key ?? own.main) : own[role];
  const latin = role === 'hand' ? undefined : own.latin;
  return [...[latin, f].flatMap((x) => (x ? [`"${x.family}"`] : [])), rest].join(', ');
}
/** 這個用途實際用的那一款 */
export const ownOf = (own: OwnFonts | undefined, role: 'main' | 'key' | 'hand') => (role === 'key' ? (own?.key ?? own?.main) : own?.[role]);

/** 字距另外要加多少：一行裡可能混著英文字型，取大的 */
export const ownPad = (own: OwnFonts | undefined, role: 'main' | 'key' | 'hand') => Math.max(ownOf(own, role)?.pad ?? 0, role === 'hand' ? 0 : (own?.latin?.pad ?? 0));

/**
 * 網頁排字時行高的中線照字型自己寫的上下緣，每款都不一樣（量過差到字級的 7%）；
 * 改成同一個標準：主字幕的墨水中心剛好在一行的正中間。同一行的字型用同一個 mid，底線才會對齊。
 */
export const evenLine = (mid: number, adjust = 1) => {
  const pct = (n: number) => `${Math.round((Math.max(0, n) / adjust) * 1e4) / 100}%`;
  return { ascent: pct(LINE / 2 + mid), descent: pct(LINE / 2 - mid) };
};

/** 筆畫太高就縮小：回傳倍率（1＝不用） */
export function adjustOf({ mid, up, down }: Pick<FontMetrics, 'mid' | 'up' | 'down'>, latin: boolean): number {
  const k = latin ? Math.min(TALLEST.up / Math.max(up, 0.01), TALLEST.down / Math.max(down, 0.01)) : TALLEST.half / Math.max(up - mid, down + mid, 0.01);
  return k >= 0.98 ? 1 : Math.max(0.4, Math.floor(k * 100) / 100);
}
/** 縮小之後的數字 */
export function scaled(f: FontData, k: number): FontData {
  if (k === 1) return f;
  const m = f.metrics;
  return { cover: f.cover, metrics: { ...m, cjk: m.cjk * k, mid: m.mid * k, up: m.up * k, down: m.down * k, odd: Object.fromEntries(Object.entries(m.odd).map(([ch, v]) => [ch, [v[0] * k, v[1] * k, v[2] * k]])) } };
}

// ── 缺字 ──

/** 教育部常用字的範圍：Big5 第一級 5,401 字 */
let common: string[] | undefined;
export function commonChars(): string[] {
  if (common) return common;
  const big5 = new TextDecoder('big5');
  const out: string[] = [];
  for (let hi = 0xa4; hi <= 0xc6; hi++)
    for (let lo = 0x40; lo <= 0xfe; lo++) {
      if ((lo > 0x7e && lo < 0xa1) || (hi === 0xc6 && lo > 0x7e)) continue;
      const ch = big5.decode(Uint8Array.of(hi, lo));
      if (isHan(ch) && [...ch].length === 1) out.push(ch);
    }
  return (common = out);
}
/** 這段字裡，這款字型沒有的字 */
export const lacks = (f: FontData, chars: Iterable<string>) => [...new Set(chars)].filter((ch) => !/\s/.test(ch) && !hasChar(f, ch));
