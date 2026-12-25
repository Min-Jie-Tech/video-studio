import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { advance, blockSpan, captionSpan, fitSize, tracking } from '../src/model/textmetrics.ts';
import { DEFAULT_TEXT_STYLES, type TextStyleSpec } from '../src/model/textstyle.ts';

/** 讀字型檔：字寬和墨水的左右邊（千分之一 em） */
function font(file: string) {
  const b = readFileSync(join(import.meta.dirname, '..', 'remotion-public', 'fonts', file));
  const tables = new Map<string, number>();
  for (let i = 0; i < b.readUInt16BE(4); i++) tables.set(b.toString('latin1', 12 + i * 16, 16 + i * 16), b.readUInt32BE(20 + i * 16));
  const [head, hhea, hmtx, cmap, loca, glyf] = ['head', 'hhea', 'hmtx', 'cmap', 'loca', 'glyf'].map((t) => tables.get(t)!) as [number, number, number, number, number, number];
  const upm = b.readUInt16BE(head + 18);
  const long = b.readInt16BE(head + 50) === 1;
  const metrics = b.readUInt16BE(hhea + 34);
  const subs = Array.from({ length: b.readUInt16BE(cmap + 2) }, (_, i) => cmap + b.readUInt32BE(cmap + 8 + i * 8));
  const sub = subs.find((o) => b.readUInt16BE(o) === 12)!;
  const gid = (cp: number) => {
    for (let i = 0; i < b.readUInt32BE(sub + 12); i++) {
      const o = sub + 16 + i * 12;
      if (cp >= b.readUInt32BE(o) && cp <= b.readUInt32BE(o + 4)) return b.readUInt32BE(o + 8) + cp - b.readUInt32BE(o);
    }
    return 0;
  };
  return (ch: string) => {
    const g = gid(ch.codePointAt(0)!);
    const adv = b.readUInt16BE(hmtx + Math.min(g, metrics - 1) * 4);
    const at = long ? b.readUInt32BE(loca + g * 4) : b.readUInt16BE(loca + g * 2) * 2;
    return { adv: (adv / upm) * 1000, xMin: (b.readInt16BE(glyf + at + 2) / upm) * 1000, xMax: (b.readInt16BE(glyf + at + 6) / upm) * 1000 };
  };
}
const black = font('NotoSansTC-Black.ttf');

describe('字的實際大小', () => {
  it('英文、數字的字寬不比字型檔窄（窄了就會算成放得下、其實會疊到）', () => {
    for (let c = 33; c < 127; c++) {
      const ch = String.fromCharCode(c);
      expect(advance(ch) * 1000, ch).toBeGreaterThanOrEqual(black(ch).adv - 6);
    }
  });
  it('任何兩個字接在一起，筆畫之間都有看得見的空隙', () => {
    // 左右留白最少的字（從字型檔量的）
    const tight = '歌桶浴代公淨略橘繪氧執礎還倒灌';
    const gap = (spec: Pick<TextStyleSpec, 'stroke' | 'outer' | 'box'>) => {
      let min = Infinity;
      for (const a of tight) for (const b of tight) min = Math.min(min, black(a).adv - black(a).xMax + black(b).xMin + tracking(spec) * 1000);
      return min;
    };
    expect(gap({})).toBeGreaterThanOrEqual(24);
    expect(gap({ stroke: { color: '#000000', width: 0.13 } })).toBeGreaterThanOrEqual(55);
    for (const s of Object.values(DEFAULT_TEXT_STYLES)) expect(gap(s), s.name).toBeGreaterThanOrEqual(24);
  });
  it('描邊、螢光筆底、底框都算進寬度', () => {
    const plain: TextStyleSpec = { name: 'x', fill: '#FFFFFF', highlight: '#FFD400' };
    const bold = { ...plain, stroke: { color: '#000000', width: 0.13 } };
    expect(blockSpan('還倒灌', bold)).toBeGreaterThan(blockSpan('還倒灌', plain) + 0.3);
    expect(blockSpan('短\n比較長的一行', plain)).toBe(blockSpan('比較長的一行', plain));
    const w = (highlight: boolean) => captionSpan([{ text: '還', highlight: false }, { text: '倒灌', highlight }], bold, 'marker');
    expect(w(true)).toBeCloseTo(w(false) + 0.24);
  });
  it('放不下就縮小到真的放得下', () => {
    const at = (px: number) => 8 + 40 / px;
    const s = fitSize(120, 600, at);
    expect(at(s) * s).toBeLessThanOrEqual(600);
    expect(fitSize(50, 600, at)).toBe(50);
  });
});
