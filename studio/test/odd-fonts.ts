// 測「自己的字型」用的怪字型：從內建的思源黑體改出來，不用另外下載。只改字寬、對照表，不動字形。
// narrow 每個字壓成 0.72 倍寬、wide 拉成 1.5 倍寬（字形跟著左右縮放）、gaps 拿掉一批字、high 整個字往上搬、tight 左右沒有留白、ttc 兩款包成合集。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STUDIO_DIR } from '../src/server/paths.ts';

type Table = { tag: string; data: Buffer };
export function read(b: Buffer): Table[] {
  return Array.from({ length: b.readUInt16BE(4) }, (_, i) => {
    const o = 12 + i * 16;
    const at = b.readUInt32BE(o + 8);
    return { tag: b.toString('latin1', o, o + 4), data: Buffer.from(b.subarray(at, at + b.readUInt32BE(o + 12))) };
  });
}
const sum = (d: Buffer) => {
  let s = 0;
  const p = Buffer.concat([d, Buffer.alloc((4 - (d.length % 4)) % 4)]);
  for (let i = 0; i < p.length; i += 4) s = (s + p.readUInt32BE(i)) >>> 0;
  return s;
};
export function write(tables: Table[], shift = 0): Buffer {
  const head = Buffer.alloc(12 + tables.length * 16);
  head.writeUInt32BE(0x00010000, 0);
  head.writeUInt16BE(tables.length, 4);
  const e = Math.floor(Math.log2(tables.length));
  head.writeUInt16BE(16 << e, 6);
  head.writeUInt16BE(e, 8);
  head.writeUInt16BE(tables.length * 16 - (16 << e), 10);
  let at = head.length;
  const body = tables.map((t, i) => {
    const o = 12 + i * 16;
    head.write(t.tag, o, 'latin1');
    head.writeUInt32BE(sum(t.data), o + 4);
    head.writeUInt32BE(at + shift, o + 8);
    head.writeUInt32BE(t.data.length, o + 12);
    const d = Buffer.concat([t.data, Buffer.alloc((4 - (t.data.length % 4)) % 4)]);
    at += d.length;
    return d;
  });
  return Buffer.concat([head, ...body]);
}
/** 兩款包成一個合集 */
export function ttc(fonts: Buffer[]): Buffer {
  const head = Buffer.alloc(12 + fonts.length * 4);
  head.write('ttcf', 0, 'latin1');
  head.writeUInt32BE(0x00010000, 4);
  head.writeUInt32BE(fonts.length, 8);
  let at = head.length;
  const parts = fonts.map((f, i) => {
    head.writeUInt32BE(at, 12 + i * 4);
    const out = write(read(f), at);
    at += out.length;
    return out;
  });
  return Buffer.concat([head, ...parts]);
}

const get = (t: Table[], tag: string) => t.find((x) => x.tag === tag)!.data;

/** 字形的每個點：x 乘上 kx 再加 dx，y 加 dy。複合字形只搬位移 */
function reshape(t: Table[], kx: number, dx: number, dy: number) {
  const long = get(t, 'head').readInt16BE(50) === 1;
  const loca = get(t, 'loca');
  const glyf = get(t, 'glyf');
  const n = get(t, 'maxp').readUInt16BE(4);
  const at = (i: number) => (long ? loca.readUInt32BE(i * 4) : loca.readUInt16BE(i * 2) * 2);
  const out: Buffer[] = [];
  const spots = [0];
  const clamp = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v)));
  let len = 0;
  for (let g = 0; g < n; g++) {
    const d = glyf.subarray(at(g), at(g + 1));
    let next = Buffer.alloc(0);
    if (d.length >= 10) {
      const c = d.readInt16BE(0);
      const head = Buffer.from(d.subarray(0, 10));
      [2, 6].forEach((o) => head.writeInt16BE(clamp(d.readInt16BE(o) * kx + dx), o));
      [4, 8].forEach((o) => head.writeInt16BE(clamp(d.readInt16BE(o) + dy), o));
      if (c < 0) {
        const rest = Buffer.from(d.subarray(10));
        // 複合字形：零件自己已經搬過，只把位移照倍率縮放（只處理 16 位元的位移）
        for (let o = 0; ; ) {
          const flags = rest.readUInt16BE(o);
          if (flags & 1 && flags & 2) rest.writeInt16BE(clamp(rest.readInt16BE(o + 4) * kx), o + 4);
          const step = 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 64 ? 4 : flags & 128 ? 8 : 0);
          if (!(flags & 32)) break;
          o += step;
        }
        next = Buffer.concat([head, rest]);
      } else if (c > 0) {
        const ends = 10 + c * 2;
        const points = d.readUInt16BE(ends - 2) + 1;
        let o = ends + 2 + d.readUInt16BE(ends);
        const flags: number[] = [];
        while (flags.length < points) {
          const f = d[o++]!;
          flags.push(f);
          if (f & 8) for (let k = d[o++]!; k > 0; k--) flags.push(f);
        }
        const axis = (short: number, same: number) => {
          let v = 0;
          return flags.map((f) => {
            if (f & short) v += f & same ? d[o++]! : -d[o++]!;
            else if (!(f & same)) {
              v += d.readInt16BE(o);
              o += 2;
            }
            return v;
          });
        };
        const xs = axis(2, 16).map((x) => clamp(x * kx + dx));
        const ys = axis(4, 32).map((y) => clamp(y + dy));
        const pts = Buffer.alloc(points * 5);
        flags.forEach((f, i) => {
          pts[i] = f & 1;
          pts.writeInt16BE(clamp(xs[i]! - (xs[i - 1] ?? 0)), points + i * 2);
          pts.writeInt16BE(clamp(ys[i]! - (ys[i - 1] ?? 0)), points * 3 + i * 2);
        });
        next = Buffer.concat([head, d.subarray(10, ends), Buffer.from([0, 0]), pts]);
      }
      if (next.length % 4) next = Buffer.concat([next, Buffer.alloc(4 - (next.length % 4))]);
    }
    out.push(next);
    len += next.length;
    spots.push(len);
  }
  t.find((x) => x.tag === 'glyf')!.data = Buffer.concat(out);
  const l = Buffer.alloc(spots.length * 4);
  spots.forEach((v, i) => l.writeUInt32BE(v, i * 4));
  t.find((x) => x.tag === 'loca')!.data = l;
  get(t, 'head').writeInt16BE(1, 50);
}
/** 字寬乘上 k 再減 cut（字型單位） */
function widen(t: Table[], k: number, cut = 0) {
  const h = get(t, 'hmtx');
  const n = get(t, 'hhea').readUInt16BE(34);
  for (let i = 0; i < n; i++) h.writeUInt16BE(Math.max(0, Math.round(h.readUInt16BE(i * 4) * k - cut)), i * 4);
  for (let i = 0; i < n; i++) h.writeInt16BE(Math.round(h.readInt16BE(i * 4 + 2) * k - cut / 2), i * 4 + 2);
  for (let o = n * 4; o + 1 < h.length; o += 2) h.writeInt16BE(Math.round(h.readInt16BE(o) * k - cut / 2), o);
}
/** 換掉對照表：只留這些字（格式 12） */
function only(t: Table[], keep: (cp: number) => boolean) {
  const cmap = get(t, 'cmap');
  const subs = Array.from({ length: cmap.readUInt16BE(2) }, (_, i) => cmap.readUInt32BE(8 + i * 8));
  const at = subs.find((o) => cmap.readUInt16BE(o) === 12)!;
  const map: [number, number][] = [];
  for (let i = 0; i < cmap.readUInt32BE(at + 12); i++) {
    const o = at + 16 + i * 12;
    const [a, z, g] = [cmap.readUInt32BE(o), cmap.readUInt32BE(o + 4), cmap.readUInt32BE(o + 8)];
    for (let cp = a; cp <= z; cp++) if (keep(cp)) map.push([cp, g + cp - a]);
  }
  const out = Buffer.alloc(12 + 16 + map.length * 12);
  out.writeUInt16BE(1, 2);
  out.writeUInt16BE(3, 4);
  out.writeUInt16BE(10, 6);
  out.writeUInt32BE(12, 8);
  out.writeUInt16BE(12, 12);
  out.writeUInt32BE(out.length - 12, 16);
  out.writeUInt32BE(map.length, 24);
  map.forEach(([cp, g], i) => {
    out.writeUInt32BE(cp, 28 + i * 12);
    out.writeUInt32BE(cp, 32 + i * 12);
    out.writeUInt32BE(g, 36 + i * 12);
  });
  t.find((x) => x.tag === 'cmap')!.data = out;
}

export const ODD = {
  narrow: '很窄（0.72 倍）',
  wide: '很寬（1.5 倍）',
  tight: '左右幾乎沒有留白、有的筆畫超出格子',
  high: '整個字偏高',
  gaps: '缺很多字',
} as const;
export type OddFont = keyof typeof ODD;
/** 測試片子裡會用到、gaps 故意沒有的字 */
export const GONE = '礎橘歌倒嗎第元';

export function oddFont(kind: OddFont): Buffer {
  const t = read(readFileSync(join(STUDIO_DIR, 'remotion-public', 'fonts', 'NotoSansTC-Black.ttf'))).filter((x) => !['GPOS', 'GSUB', 'GDEF', 'DSIG', 'vhea', 'vmtx', 'VORG', 'BASE', 'STAT', 'gasp', 'fpgm', 'prep', 'cvt '].includes(x.tag));
  const em = get(t, 'head').readUInt16BE(18);
  if (kind === 'narrow') [reshape(t, 0.72, 0, 0), widen(t, 0.72)];
  if (kind === 'wide') [reshape(t, 1.5, 0, 0), widen(t, 1.5)];
  if (kind === 'tight') [reshape(t, 1, -0.05 * em, 0), widen(t, 1, 0.1 * em)];
  if (kind === 'high') reshape(t, 1, 0, 0.12 * em);
  if (kind === 'gaps') only(t, (cp) => !GONE.includes(String.fromCodePoint(cp)) && (cp < 0x4e00 || cp % 7 !== 0));
  return write(t);
}
