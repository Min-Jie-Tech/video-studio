import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { behindLayout, fontRole, pageBox, planFx } from '../src/model/capfx.ts';
import { splitPhrase, textWidth } from '../src/model/captions.ts';
import { applyOp } from '../src/model/dispatch.ts';
import { covers, extractFace, FontError, fontFaces, fontKind, readFont, without } from '../src/model/fontfile.ts';
import { adjustOf, BUILTIN, commonChars, evenLine, type FontData, lacks, NOTO, ownPad, ownStack, padFor, parsePick, scaled, summarize, widthsOf } from '../src/model/ownfont.ts';
import { captionSpan } from '../src/model/textmetrics.ts';
import { pictureParts } from '../src/model/picture-keys.ts';
import { DEFAULT_PROPS, type ShortProps } from '../src/remotion/props.ts';
import { pickFonts, pickTitle } from '../src/server/fonts.ts';
import { STUDIO_DIR } from '../src/server/paths.ts';
import { GONE, oddFont, read, ttc } from './odd-fonts.ts';

const unpack = { zlib: (b: Uint8Array) => inflateSync(b), brotli: (b: Uint8Array) => brotliDecompressSync(b) };
const file = (f: string) => readFileSync(join(STUDIO_DIR, 'remotion-public', 'fonts', f));
const noto = file('NotoSansTC-Black.ttf');

describe('讀字體檔', () => {
  it('認得格式，不是字體檔就說清楚', () => {
    expect(fontKind(noto)).toBe('ttf');
    expect(fontKind(Buffer.from('{"name":"x"}         '))).toBeNull();
    expect(() => readFont(Buffer.from('這不是字體檔啦啦啦啦啦'), unpack)).toThrow(/不是字體檔/);
    expect(() => readFont(noto.subarray(0, 3000), unpack)).toThrow(FontError);
  });
  it('名稱、粗細、有哪些字', () => {
    const f = readFont(noto, unpack);
    expect(f.family).toContain('Noto Sans TC');
    expect(f.weights).toEqual([900, 900]);
    expect(covers(f.cover, '灣'.codePointAt(0)!)).toBe(true);
    expect(covers(f.cover, 0xe000)).toBe(false);
    expect(readFont(file('Manrope-Variable.ttf'), unpack).weights).toEqual([200, 800]);
  });
  it('缺字的字型：缺的字列得出來', () => {
    const f = readFont(oddFont('gaps'), unpack);
    const d: FontData = { cover: f.cover, metrics: { cjk: 1, mid: 0.38, up: 0.8, down: 0.1, odd: {}, blank: '桶' } };
    expect(lacks(d, `${GONE}桶`).sort()).toEqual([...`${GONE}桶`].sort());
  });
  it('合集：列出每一款，拆出來的那一款和原本一樣', () => {
    const a = oddFont('narrow');
    const both = ttc([a, noto]);
    expect(fontFaces(both, unpack)).toHaveLength(2);
    expect(fontFaces(noto, unpack)).toHaveLength(1);
    const one = Buffer.from(extractFace(both, 1));
    expect(fontKind(one)).toBe('ttf');
    const want = new Map(read(noto).map((t) => [t.tag, t.data]));
    for (const t of read(one)) if (t.tag !== 'head') expect(t.data.equals(want.get(t.tag)!), t.tag).toBe(true);
    expect(() => extractFace(both, 5)).toThrow(/沒有第 6 款/);
  });
  it('WOFF、WOFF2：解壓縮後讀到的一樣', () => {
    const want = readFont(noto, unpack);
    const tables = read(noto).filter((t) => ['cmap', 'name', 'OS/2', 'head'].includes(t.tag));
    // WOFF
    const head = Buffer.alloc(44 + tables.length * 20);
    head.write('wOFF', 0, 'latin1');
    head.writeUInt16BE(tables.length, 12);
    let at = head.length;
    const packed = tables.map((t, i) => {
      const z = deflateSync(t.data);
      const o = 44 + i * 20;
      head.write(t.tag, o, 'latin1');
      [at, z.length, t.data.length].forEach((v, k) => head.writeUInt32BE(v, o + 4 + k * 4));
      at += z.length;
      return z;
    });
    const woff = readFont(Buffer.concat([head, ...packed]), unpack);
    expect([woff.kind, woff.family, woff.weights, woff.cover.length]).toEqual(['woff', want.family, want.weights, want.cover.length]);
    // WOFF2：自己寫表名（63），長度用 7 位元一組
    const b128 = (n: number) => {
      const out = [n & 127];
      for (let v = n >> 7; v; v >>= 7) out.unshift((v & 127) | 128);
      return out;
    };
    const dir = Buffer.concat(tables.map((t) => Buffer.from([63, ...Buffer.from(t.tag, 'latin1'), ...b128(t.data.length)])));
    const z = brotliCompressSync(Buffer.concat(tables.map((t) => t.data)));
    const h2 = Buffer.alloc(48);
    h2.write('wOF2', 0, 'latin1');
    h2.writeUInt32BE(0x00010000, 4);
    h2.writeUInt16BE(tables.length, 12);
    h2.writeUInt32BE(z.length, 20);
    const woff2 = readFont(Buffer.concat([h2, dir, z]), unpack);
    expect([woff2.kind, woff2.family, woff2.weights, woff2.cover.length]).toEqual(['woff2', want.family, want.weights, want.cover.length]);
  });
  it('挖掉幾個字', () => expect(without([[1, 5], [9, 9]], [3, 9, 1])).toEqual([[2, 2], [4, 5]]));
});

const font = (o: Partial<FontData['metrics']> = {}): FontData => ({ cover: [[0x20, 0x7e], [0x4e00, 0x9fff]], metrics: { cjk: 1.5, mid: 0.38, up: 0.86, down: 0.1, odd: { A: [0.6, 0.05, 0.05] }, blank: '', ...o } });

describe('字型自己的寬度', () => {
  it('大多數的字記一個寬度，不一樣的另外記；空白的字當作沒有', () => {
    const m = summarize([['大', [1.5, 0.05, 0.05, 0.8, 0.05]], ['小', [1.5, 0.05, 0.05, 0.8, 0.05]], ['一', [1.2, 0.01, 0.04, 0.5, 0]], ['空', [1.5, 0, 0, 0, 0]], [' ', [0.4, 0, 0.4, 0, 0]]]);
    expect(m.cjk).toBe(1.5);
    expect(m.odd).toEqual({ 一: [1.2, 0.01, 0.04], ' ': [0.4, 0, 0.4] });
    expect(m.blank).toBe('空');
  });
  it('缺字照內建的算、英文字型只管英文', () => {
    const w = widthsOf(font({ blank: '空' }), 0.1, textWidth);
    expect(w.em('大A')).toBeCloseTo(1.6 + 0.7);
    expect(w.em('空')).toBeCloseTo(1.1);
    const latin = font({ odd: { A: [0.9, 0, 0] } });
    expect(widthsOf(font(), 0, textWidth, latin).em('大A')).toBeCloseTo(1.5 + 0.9);
  });
  it('左右沒有留白就多加字距，和思源黑體一樣擠就不用', () => {
    expect(padFor(font({ odd: { 樸: [1, -0.012, 0.02], 珍: [1, 0.02, -0.012] } }), '樸珍')).toBe(0);
    expect(padFor(font({ odd: { 樸: [1, -0.06, 0.02], 珍: [1, 0.02, -0.06] } }), '樸珍')).toBe(0.1);
    // 沒用到的字不算
    expect(padFor(font({ odd: { 樸: [1, -0.06, 0.02] } }), '大')).toBe(0);
  });
  it('太高的字型縮小，寬度跟著縮', () => {
    expect(adjustOf({ mid: 0.38, up: 0.86, down: 0.1 }, false)).toBe(1);
    const k = adjustOf({ mid: 0.38, up: 1.0, down: 0.3 }, false);
    expect(k).toBeCloseTo(0.73, 2);
    expect(scaled(font(), k).metrics.cjk).toBeCloseTo(1.5 * k);
  });
  it('上下緣加起來固定，墨水中心在正中間', () => {
    const { ascent, descent } = evenLine(0.3);
    expect(parseFloat(ascent) - parseFloat(descent)).toBeCloseTo(60);
    expect(evenLine(NOTO.mid)).toEqual({ ascent: '110.4%', descent: '34.4%' });
  });
  it('重點字沒選就跟主字幕；手寫字不會被主字幕蓋掉', () => {
    const f = (family: string, pad = 0) => ({ family, src: '', mid: 0.38, pad, line: evenLine(0.38) });
    const own = { main: f('M', 0.02), latin: f('L', 0.05) };
    expect(ownStack(own, 'key', 'X')).toBe('"L", "M", X');
    expect(ownStack(own, 'hand', 'X')).toBe('X');
    expect(ownStack(undefined, 'main', 'X')).toBe('X');
    expect([ownPad(own, 'main'), ownPad(own, 'hand')]).toEqual([0.05, 0]);
  });
  it('常用字 5,401 個', () => expect(new Set(commonChars()).size).toBe(5401));
});

describe('排版用字型的寬度', () => {
  const words = [...'今天講三個很重要的重點給你聽'].map((text, i) => ({ id: `W${i}`, text, start: i * 5, end: i * 5 + 5, highlight: false }));
  it('字比較寬就提早換頁，沒匯入字型時完全不變', () => {
    expect(splitPhrase(words, 10, true)).toEqual(splitPhrase(words, 10, true, textWidth));
    expect(splitPhrase(words, 10, true, (t) => textWidth(t) * 1.5).length).toBeGreaterThan(splitPhrase(words, 10, true).length);
  });
  it('隨內容變化：詞帶著量好的寬度，一頁多寬照它算', () => {
    const page = { id: 'P01', start: 0, end: 90, words: words.slice(0, 5) };
    const plan = (wide?: (t: string) => number) => planFx([page], { fps: 30, directed: true, limits: { ...(wide && { wide }) } }).pages[0]!;
    const [a, b] = [plan(), plan((t) => textWidth(t) * 1.5)];
    expect(a.rows.flat()[0]!.w).toBeUndefined();
    expect(b.rows.flat()[0]!.w).toBeCloseTo(7.5);
    const box = (g: typeof a) => pageBox(g, { size: 88, tone: 'craft' }, 9999).w;
    expect(box(b)).toBeCloseTo(box(a) * 1.5);
    expect([fontRole('calm'), fontRole('quote'), fontRole('pop' as never)]).toEqual(['main', 'hand', 'key']);
  });
  it('人後大字、一般字幕也照量好的寬度', () => {
    expect(behindLayout('三十萬', 1080, [1.5, 1.5, 1.5])[0]!.size).toBeLessThan(behindLayout('三十萬', 1080)[0]!.size);
    const spec = { name: '測試', fill: '#fff', highlight: '#ff0' };
    const span = (w?: number) => captionSpan([{ text: '重點', highlight: false, ...(w && { w }) }], spec, 'color');
    expect(span(3) - span()).toBeCloseTo(1);
  });
});

describe('選哪一款', () => {
  it('專案選的優先，builtin 用內建的', () => {
    expect(pickFonts({ main: BUILTIN, key: 'f-00000001' }, { main: 'f-00000002', hand: 'f-00000003' })).toEqual({ key: 'f-00000001', hand: 'f-00000003' });
    expect(parsePick({ main: 'f-0000000a', key: '../x', other: 'f-00000001' })).toEqual({ main: 'f-0000000a' });
  });
  it('大字：沒有另外指定就跟著重點字、主字幕；品牌指定的一定會用到', () => {
    const [a, b, c] = ['f-00000001', 'f-00000002', 'f-00000003'];
    expect(pickTitle({}, { main: a })).toEqual({ main: a });
    expect(pickTitle({}, { main: a, key: b, latin: c })).toEqual({ main: b, latin: c });
    expect(pickTitle({}, { main: a, key: b, title: c })).toEqual({ main: c });
    expect(pickTitle({ title: b }, { main: a, title: c })).toEqual({ main: b });
    // 說了大字用內建的，就不會往下找
    expect(pickTitle({ title: BUILTIN }, { main: a, title: c })).toEqual({});
    expect(pickTitle(undefined, undefined)).toEqual({});
  });
  it('存在專案的字幕設定，可以清掉', () => {
    const p = { captions: { enabled: true, style: 'smart', edits: {} } } as never;
    const one = applyOp(p, [], 'captions', { fonts: { main: 'f-0000000a' } }, 'you');
    expect(one.project.captions!.fonts).toEqual({ main: 'f-0000000a' });
    expect(applyOp(one.project, [], 'captions', { fonts: null }, 'you').project.captions!.fonts).toBeUndefined();
    expect(() => applyOp(p, [], 'captions', { fonts: { main: '/etc/passwd' } }, 'you')).toThrow(/沒有這款字型/);
    expect(applyOp(p, [], 'captions', { fonts: { title: 'f-0000000a' } }, 'you').project.captions!.fonts).toEqual({ title: 'f-0000000a' });
    expect(() => applyOp(p, [], 'captions', { fonts: { logo: 'f-0000000a' } }, 'you')).toThrow(/用途只能是/);
  });
});

describe('換字型一定重畫', () => {
  const props = (own?: unknown, w?: number): ShortProps => ({
    ...DEFAULT_PROPS,
    durationInFrames: 300,
    captions: { style: 'static', pages: [{ id: '1', start: 0, end: 24, words: [{ id: 'W1', text: '水電', start: 0, end: 24, ...(w && { w }) }] }], ...(own !== undefined && { own }) } as unknown as ShortProps['captions'],
  });
  const main = [{ from: 0, frames: 300, data: { src: 'a' } }];
  const changed = (a: ShortProps, b: ShortProps) => {
    const [x, y] = [pictureParts(a, main), pictureParts(b, main)];
    return x.filter((k, i) => JSON.stringify(k) !== JSON.stringify(y[i])).length / x.length;
  };
  const f = (src: string) => ({ main: { family: 'Own 1', src, mid: 0.38, pad: 0, line: evenLine(0.38) } });
  it('從內建換成自己的、換檔案內容：每一段都要重畫', () => {
    expect(changed(props(), props(f('/font-file/f-1/aaa/font.ttf')))).toBe(1);
    expect(changed(props(f('/font-file/f-1/aaa/font.ttf')), props(f('/font-file/f-1/bbb/font.ttf')))).toBe(1);
  });
  it('字型沒換就沿用', () => expect(changed(props(f('/x'), 2), props(f('/x'), 2))).toBe(0));
});

describe('品牌的固定字型', () => {
  it('寫在風格包最上層的 fonts；別的品牌不會沾到，單支片可以另外選', () => {
    const [a, b] = ['f-00000001', 'f-00000002'];
    expect(parsePick({ main: a, title: b, x: a })).toEqual({ main: a, title: b });
    expect(pickFonts({ hand: b }, { main: a })).toEqual({ main: a, hand: b });
  });
});
