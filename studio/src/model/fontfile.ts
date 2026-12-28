// 讀使用者的字體檔（TTF、OTF、TTC、WOFF、WOFF2）：叫什麼名字、有哪些字、有幾種粗細、合集裡有哪幾款。純函式，不碰檔案。
// 字寬和墨水的位置不在這裡讀：可變字型、OTF 要照粗細重算，用瀏覽器真的畫一次最準（server/fonts.ts）。
// 解壓縮由呼叫的人給（電腦用 node:zlib），手機也能用同一份程式。

export type FontKind = 'ttf' | 'otf' | 'ttc' | 'woff' | 'woff2';
/** 解壓縮：woff 是 zlib，woff2 是 brotli */
export type Unpack = { zlib: (b: Uint8Array) => Uint8Array; brotli: (b: Uint8Array) => Uint8Array };
/** 連續的字碼範圍，含頭含尾 */
export type Ranges = [number, number][];

export interface FontInfo {
  kind: FontKind;
  /** 字型名稱、樣式名稱（Regular、Bold…），有繁體中文名稱就用中文 */
  family: string;
  style: string;
  /** 可以用的粗細；可變字型是範圍，其他頭尾一樣 */
  weights: [number, number];
  /** 有哪些字 */
  cover: Ranges;
  /** 字體檔自己標示「不准嵌入」（OS/2 fsType 第 1 位） */
  restricted: boolean;
}

export class FontError extends Error {}

/** 給人看的名字。粗細可以調的，檔案裡寫的是最細那一種的名字，不要顯示 */
export const fontName = (r: Pick<FontInfo, 'family' | 'style'> & { weights?: FontInfo['weights'] }) =>
  /^(regular|normal|標準|roman)?$/i.test(r.style) || (r.weights && r.weights[0] < r.weights[1]) ? r.family : `${r.family} ${r.style}`;

type Table = { at: number; size: number; data?: Uint8Array };
type Tables = Map<string, Table>;
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const tag = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

export function fontKind(b: Uint8Array): FontKind | null {
  if (b.length < 12) return null;
  const t = tag(b, 0);
  if (t === 'ttcf') return 'ttc';
  if (t === 'wOFF') return 'woff';
  if (t === 'wOF2') return 'woff2';
  if (t === 'OTTO') return 'otf';
  if (t === 'true' || view(b).getUint32(0) === 0x00010000) return 'ttf';
  return null;
}

/** TTC 裡每一款的目錄位置；單獨一款的檔案就是 0 */
function starts(b: Uint8Array): number[] {
  if (fontKind(b) !== 'ttc') return [0];
  const v = view(b);
  const n = v.getUint32(8);
  if (!n || n > 256) throw new FontError('這個字體合集壞掉了');
  return Array.from({ length: n }, (_, i) => v.getUint32(12 + i * 4));
}

function sfntTables(b: Uint8Array, start: number): Tables {
  const v = view(b);
  const out: Tables = new Map();
  for (let i = 0; i < v.getUint16(start + 4); i++) {
    const o = start + 12 + i * 16;
    out.set(tag(b, o), { at: v.getUint32(o + 8), size: v.getUint32(o + 12) });
  }
  return out;
}

function woffTables(b: Uint8Array, unpack: Unpack): Tables {
  const v = view(b);
  const out: Tables = new Map();
  for (let i = 0; i < v.getUint16(12); i++) {
    const o = 44 + i * 20;
    const [at, packed, size] = [v.getUint32(o + 4), v.getUint32(o + 8), v.getUint32(o + 12)];
    const raw = b.subarray(at, at + packed);
    // 只解要讀的表，字形很大不用解
    if (READ.has(tag(b, o))) out.set(tag(b, o), { at: 0, size, data: packed < size ? unpack.zlib(raw) : raw });
  }
  return out;
}

const READ = new Set(['name', 'cmap', 'OS/2', 'fvar']);
/** WOFF2 規格裡常見表的編號 */
const KNOWN = 'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill'.match(/.{4}(?: |$)/g)!.map((t) => t.slice(0, 4));

function woff2Tables(b: Uint8Array, unpack: Unpack): Tables {
  const v = view(b);
  if (tag(b, 4) === 'ttcf') throw new FontError('這是 WOFF2 的字體合集，請改用單獨一款的檔案');
  let o = 48;
  const base128 = () => {
    let n = 0;
    for (let i = 0; i < 5; i++) {
      const x = v.getUint8(o++);
      n = n * 128 + (x & 127);
      if (!(x & 128)) return n;
    }
    throw new FontError('這個 WOFF2 檔壞掉了');
  };
  const list: { name: string; size: number }[] = [];
  for (let i = 0; i < v.getUint16(12); i++) {
    const flags = v.getUint8(o++);
    let name = KNOWN[flags & 63];
    if ((flags & 63) === 63) {
      name = tag(b, o);
      o += 4;
    }
    let size = base128();
    const shape = name === 'glyf' || name === 'loca';
    // 有重新編碼過的表，實際長度寫在後面
    if (shape ? flags >> 6 !== 3 : flags >> 6 !== 0) size = base128();
    list.push({ name: name!, size });
  }
  const all = unpack.brotli(b.subarray(o, o + v.getUint32(20)));
  const out: Tables = new Map();
  let at = 0;
  for (const t of list) {
    out.set(t.name, { at: 0, size: t.size, data: all.subarray(at, at + t.size) });
    at += t.size;
  }
  return out;
}

const NAME_LANG = [0x0404, 0x0c04, 0x0409, 0x0804];
function names(b: Uint8Array): (id: number) => string | undefined {
  const v = view(b);
  const text = v.getUint16(4);
  const all: { id: number; rank: number; value: string }[] = [];
  for (let i = 0; i < v.getUint16(2); i++) {
    const o = 6 + i * 12;
    const [platform, , lang, id, size, at] = [0, 2, 4, 6, 8, 10].map((k) => v.getUint16(o + k)) as [number, number, number, number, number, number];
    if (platform !== 3 && platform !== 0 && platform !== 1) continue;
    const raw = b.subarray(text + at, text + at + size);
    let value = '';
    if (platform === 1) value = [...raw].every((x) => x < 128) ? String.fromCharCode(...raw) : '';
    else for (let k = 0; k + 1 < raw.length; k += 2) value += String.fromCharCode(raw[k]! * 256 + raw[k + 1]!);
    const at2 = NAME_LANG.indexOf(lang);
    if (value.trim()) all.push({ id, rank: platform === 3 ? (at2 < 0 ? 5 : at2) : 9, value: value.trim() });
  }
  return (id) => all.filter((x) => x.id === id).sort((p, q) => p.rank - q.rank)[0]?.value;
}

/** 字碼 → 有沒有這個字（合併成連續範圍）；對到第 0 個字形（方框）的不算 */
function coverage(b: Uint8Array): Ranges {
  const v = view(b);
  const subs = Array.from({ length: v.getUint16(2) }, (_, i) => ({ platform: v.getUint16(4 + i * 8), encoding: v.getUint16(6 + i * 8), at: v.getUint32(8 + i * 8) })).map((s) => ({ ...s, format: v.getUint16(s.at) }));
  const unicode = subs.filter((s) => s.platform === 0 || (s.platform === 3 && (s.encoding === 1 || s.encoding === 10)));
  const pick = unicode.find((s) => s.format === 12) ?? unicode.find((s) => s.format === 4);
  if (!pick) throw new FontError('這款字型沒有 Unicode 對照表，太舊了不能用');
  const out: Ranges = [];
  const add = (a: number, z: number) => {
    const last = out.at(-1);
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], z);
    else out.push([a, z]);
  };
  const o = pick.at;
  if (pick.format === 12) {
    for (let i = 0, n = Math.min(v.getUint32(o + 12), 200_000); i < n; i++) {
      const g = o + 16 + i * 12;
      const [a, z, first] = [v.getUint32(g), v.getUint32(g + 4), v.getUint32(g + 8)];
      if (a > z || z > 0x10ffff) throw new FontError('這款字型的對照表壞掉了');
      if (first !== 0) add(a, z);
      else if (z > a) add(a + 1, z);
    }
  } else {
    const n = v.getUint16(o + 6) / 2;
    for (let i = 0; i < n; i++) {
      const z = v.getUint16(o + 14 + i * 2);
      const a = v.getUint16(o + 16 + (n + i) * 2);
      const delta = v.getUint16(o + 16 + (2 * n + i) * 2);
      const spot = o + 16 + (3 * n + i) * 2;
      const offset = v.getUint16(spot);
      for (let c = a; c <= z && c < 0xffff; c++) {
        const g = offset ? v.getUint16(spot + offset + (c - a) * 2) : c;
        if (g && (g + delta) % 65536) add(c, c);
      }
    }
  }
  return out;
}

const guard = <T>(work: () => T): T => {
  try {
    return work();
  } catch (err) {
    if (err instanceof FontError) throw err;
    throw new FontError('字體檔讀不出來，可能壞掉了或不完整');
  }
};

function tablesOf(b: Uint8Array, unpack: Unpack, face: number): Tables {
  const kind = fontKind(b);
  if (!kind) throw new FontError('這不是字體檔，可以用 TTF、OTF、TTC、WOFF、WOFF2');
  if (kind === 'woff') return woffTables(b, unpack);
  if (kind === 'woff2') return woff2Tables(b, unpack);
  const at = starts(b)[face];
  if (at === undefined) throw new FontError(`這個合集裡沒有第 ${face + 1} 款`);
  return sfntTables(b, at);
}
const tableBytes = (b: Uint8Array, t: Tables, name: string): Uint8Array | undefined => {
  const x = t.get(name);
  return x && (x.data ?? b.subarray(x.at, x.at + x.size));
};

/** 檔案裡有哪幾款（TTC 才會有好幾款） */
export function fontFaces(b: Uint8Array, unpack: Unpack): { family: string; style: string }[] {
  return guard(() => {
    const n = fontKind(b) === 'ttc' ? starts(b).length : 1;
    return Array.from({ length: n }, (_, i) => {
      const get = names(tableBytes(b, tablesOf(b, unpack, i), 'name')!);
      return { family: get(16) ?? get(1) ?? '沒有名字的字型', style: get(17) ?? get(2) ?? '' };
    });
  });
}

export function readFont(b: Uint8Array, unpack: Unpack, face = 0): FontInfo {
  return guard(() => {
    const t = tablesOf(b, unpack, face);
    const cmap = tableBytes(b, t, 'cmap');
    if (!cmap) throw new FontError('這款字型沒有文字對照表，不能用');
    const os2 = tableBytes(b, t, 'OS/2');
    const fvar = tableBytes(b, t, 'fvar');
    const own = os2 && os2.length >= 10 ? view(os2).getUint16(4) : 400;
    let weights: [number, number] = [own, own];
    if (fvar) {
      const v = view(fvar);
      for (let i = 0; i < v.getUint16(8); i++) {
        const o = v.getUint16(4) + i * v.getUint16(10);
        if (tag(fvar, o) === 'wght') weights = [Math.round(v.getInt32(o + 4) / 65536), Math.round(v.getInt32(o + 12) / 65536)];
      }
    }
    const cover = coverage(cmap);
    if (!cover.length) throw new FontError('這款字型裡沒有字');
    return { kind: fontKind(b)!, ...fontFaces(b, unpack)[face]!, weights, cover, restricted: Boolean(os2 && os2.length >= 10 && view(os2).getUint16(8) & 2) };
  });
}

/** 把合集（TTC）裡的一款拆成單獨的字體檔：瀏覽器只吃單獨一款 */
export function extractFace(b: Uint8Array, face: number): Uint8Array {
  return guard(() => {
    if (fontKind(b) !== 'ttc') return b;
    const start = starts(b)[face];
    if (start === undefined) throw new FontError(`這個合集裡沒有第 ${face + 1} 款`);
    const tables = [...sfntTables(b, start)];
    const pad = (n: number) => (n + 3) & ~3;
    const head = 12 + tables.length * 16;
    const out = new Uint8Array(head + tables.reduce((n, [, t]) => n + pad(t.size), 0));
    const v = view(out);
    out.set(b.subarray(start, start + 12));
    let at = head;
    let whole = 0;
    let fix = -1;
    const sum = (from: number, size: number) => {
      let s = 0;
      for (let i = from; i < from + pad(size); i += 4) s = (s + v.getUint32(i)) >>> 0;
      return s;
    };
    tables.forEach(([name, t], i) => {
      if (t.at + t.size > b.length) throw new FontError('這個字體合集不完整');
      out.set(b.subarray(t.at, t.at + t.size), at);
      if (name === 'head') {
        fix = at + 8;
        v.setUint32(fix, 0);
      }
      const o = 12 + i * 16;
      [...name].forEach((ch, k) => v.setUint8(o + k, ch.charCodeAt(0)));
      const s = sum(at, t.size);
      v.setUint32(o + 4, s);
      v.setUint32(o + 8, at);
      v.setUint32(o + 12, t.size);
      whole = (whole + s) >>> 0;
      at += pad(t.size);
    });
    if (fix >= 0) v.setUint32(fix, (0xb1b0afba - ((whole + sum(0, head)) >>> 0)) >>> 0);
    return out;
  });
}

export const covers = (r: Ranges, cp: number): boolean => {
  let [lo, hi] = [0, r.length - 1];
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (cp < r[m]![0]) hi = m - 1;
    else if (cp > r[m]![1]) lo = m + 1;
    else return true;
  }
  return false;
};
export const rangeSize = (r: Ranges) => r.reduce((n, [a, z]) => n + z - a + 1, 0);
/** 從範圍裡挖掉一些字 */
export function without(r: Ranges, gone: readonly number[]): Ranges {
  const out: Ranges = [];
  const drop = [...new Set(gone)].sort((a, b) => a - b);
  let i = 0;
  for (const [a, z] of r) {
    let from = a;
    while (i < drop.length && drop[i]! < a) i++;
    while (i < drop.length && drop[i]! <= z) {
      if (drop[i]! > from) out.push([from, drop[i]! - 1]);
      from = drop[i]! + 1;
      i++;
    }
    if (from <= z) out.push([from, z]);
  }
  return out;
}
