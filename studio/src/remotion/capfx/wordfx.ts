// 字的特效：碎裂、裂痕、砸裂、切開、燒掉、化成沙、結冰、故障、液態金屬。
// 只吃「畫好的字」，不管是哪一款字型；只看時間，同一個 t 每次畫出來都一樣。沒有用 ctx.filter（iPhone 的網頁引擎不一定支援）。
// 每種分三層：back 字後面、body 字本身、fly 飛出去的碎屑。碎屑不是字：不蓋臉，疊字檢查也不算（capfx/engine.ts 處理）。
import type { WordFxAct } from '../../model/capfx.ts';

type Ctx = CanvasRenderingContext2D;
type Pt = readonly [number, number];
type Rgb = readonly [number, number, number];

/** 一個詞先畫好的樣子；座標都是這張圖層裡的 px */
export interface Word {
  w: number;
  h: number;
  /** 字級 */
  s: number;
  /** 有描邊的字、只有筆畫的字 */
  full: OffscreenCanvas;
  fill: OffscreenCanvas;
  /** 字、描邊的顏色；淺色背景上字是深色的 */
  text: string;
  edge: string;
  light: boolean;
  /** 筆畫佔的範圍 */
  box: { x: number; y: number; w: number; h: number };
  /** 每一直行最低的筆畫（沒有是 -1）、筆畫裡和邊緣上的點 */
  bottom: Int16Array;
  solid: Pt[];
  rim: Pt[];
  cells: Map<string, unknown>;
}
/** t：這個詞開始講之後幾秒；at：什麼時候開始變；left：離這一頁結束還有幾秒（從開始講算）；rush：時間不夠時加快幾倍 */
export interface When {
  t: number;
  at: number;
  left: number;
  rush: number;
  /** 疊字檢查：畫停住的樣子 */
  still: boolean;
}
type Draw = (c: Ctx, k: Word, m: When) => void;
export interface WordFx {
  back?: Draw;
  body: Draw;
  fly?: Draw;
}

const TAU = Math.PI * 2;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
const out3 = (p: number) => 1 - (1 - p) ** 3;
const prog = (t: number, a: number, d: number) => clamp((t - a) / d);
const smooth = (a: number, b: number, x: number) => {
  const p = clamp((x - a) / (b - a));
  return p * p * (3 - 2 * p);
};
/** 固定的亂數：同一個編號每次都一樣 */
const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
export const canvas = (w: number, h: number) => new OffscreenCanvas(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)));
const ctxOf = (cv: OffscreenCanvas, read = false) => cv.getContext('2d', { willReadFrequently: read }) as unknown as Ctx;
/** 同一個詞只算一次的東西 */
const memo = <T>(k: Word, key: string, make: () => T): T => {
  if (!k.cells.has(key)) k.cells.set(key, make());
  return k.cells.get(key) as T;
};
/** 試作時字級是 99，尺寸照字級放大 */
const unit = (k: Word) => k.s / 99;

/** 量出筆畫的範圍和位置；every：取樣點隔多遠（px） */
export function wordShape(fill: OffscreenCanvas, s: number, every = 0): Pick<Word, 'box' | 'bottom' | 'solid' | 'rim'> {
  const { width: w, height: h } = fill;
  const a = ctxOf(fill, true).getImageData(0, 0, w, h).data;
  const on = (x: number, y: number) => y >= 0 && a[(y * w + x) * 4 + 3]! > 128;
  const step = Math.max(2, Math.round(s / 48), every);
  const bottom = new Int16Array(w).fill(-1);
  const solid: Pt[] = [];
  const rim: Pt[] = [];
  let [x0, x1, y0, y1] = [w, 0, h, 0];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!on(x, y)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      bottom[x] = y;
      if (x % step === 0 && y % step === 0) {
        solid.push([x, y]);
        if (!on(x, y - step)) rim.push([x, y]);
      }
    }
  if (x1 < x0) [x0, x1, y0, y1] = [0, w - 1, 0, h - 1];
  const m = Math.ceil(s * 0.16);
  const box = { x: Math.max(0, x0 - m), y: Math.max(0, y0 - m), w: 0, h: 0 };
  box.w = Math.min(w, x1 + m) - box.x;
  box.h = Math.min(h, y1 + m) - box.y;
  return { box, bottom, solid, rim };
}

/** 雜訊（0–1）：cell 是一團多大（px） */
function noise(w: number, h: number, cell: number, seed: number, octaves = 4): Float32Array {
  const f = new Float32Array(w * h);
  let amp = 1;
  for (let o = 0; o < octaves; o++, amp /= 2) {
    const c = Math.max(1, cell / 2 ** o);
    const cols = Math.ceil(w / c) + 2;
    const grid = Float32Array.from({ length: cols * (Math.ceil(h / c) + 2) }, (_, i) => rnd((i % cols) * 57.3 + Math.floor(i / cols) * 131.9 + seed + o * 17.7));
    for (let y = 0; y < h; y++) {
      const v = y / c;
      const j = Math.floor(v);
      const sy = smooth(0, 1, v - j);
      for (let x = 0; x < w; x++) {
        const u = x / c;
        const i = Math.floor(u);
        const sx = smooth(0, 1, u - i);
        const g = j * cols + i;
        f[y * w + x]! += amp * lerp(lerp(grid[g]!, grid[g + 1]!, sx), lerp(grid[g + cols]!, grid[g + cols + 1]!, sx), sy);
      }
    }
  }
  let [lo, hi] = [Infinity, -Infinity];
  for (const v of f) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  for (let i = 0; i < f.length; i++) f[i] = (f[i]! - lo) / (hi - lo || 1);
  return f;
}

/** 陰影另外一張：字碎掉、燒掉時陰影可以自己淡掉 */
const shade = (k: Word) =>
  memo(k, 'shade', () => {
    const cv = canvas(k.w, k.h);
    const g = ctxOf(cv);
    g.shadowColor = k.light ? 'rgba(20,32,46,.3)' : 'rgba(0,0,0,.42)';
    g.shadowBlur = k.s * 0.12;
    g.shadowOffsetX = k.w * 2;
    g.shadowOffsetY = k.s * 0.06;
    g.drawImage(k.full, -k.w * 2, 0);
    return cv;
  });
function whole(c: Ctx, k: Word, img: CanvasImageSource = k.full, shadow = 1) {
  if (shadow > 0) {
    c.save();
    c.globalAlpha *= shadow;
    c.drawImage(shade(k), 0, 0);
    c.restore();
  }
  c.drawImage(img, 0, 0);
}
/** 只留形狀、換成單色 */
export function flat(img: OffscreenCanvas, color: string) {
  const cv = canvas(img.width, img.height);
  const g = ctxOf(cv);
  g.drawImage(img, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, cv.width, cv.height);
  return cv;
}
const trace = (g: Ctx, poly: readonly Pt[]) => {
  g.beginPath();
  for (const p of poly) g.lineTo(p[0], p[1]);
  g.closePath();
};
/** 沿著一條線畫到 p（0–1） */
function line(g: Ctx, pts: readonly Pt[], p = 1) {
  const n = (pts.length - 1) * p;
  g.beginPath();
  g.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i <= Math.ceil(n) && i < pts.length; i++) {
    const f = Math.min(1, n - i + 1);
    const [a, b] = [pts[i - 1]!, pts[i]!];
    g.lineTo(lerp(a[0], b[0], f), lerp(a[1], b[1], f));
  }
  g.stroke();
}
/** 震一下 */
function shake(t: number, at: number, amp: number, d = 0.3): Pt {
  const u = t - at;
  if (u < 0 || u > d) return [0, 0];
  const e = (1 - u / d) ** 2 * amp * 2;
  const f = Math.floor(u * 30);
  return [(rnd(f + 5) - 0.5) * e, (rnd(f + 91) - 0.5) * e];
}

/** 切成多邊形：每個點佔離自己最近的那一塊 */
function cut(pts: readonly Pt[], x: number, y: number, w: number, h: number): Pt[][] {
  return pts.map((p, i) => {
    let poly: Pt[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    for (let j = 0; j < pts.length && poly.length; j++) {
      if (j === i) continue;
      const q = pts[j]!;
      const [nx, ny] = [q[0] - p[0], q[1] - p[1]];
      const m = (q[0] ** 2 + q[1] ** 2 - p[0] ** 2 - p[1] ** 2) / 2;
      const next: Pt[] = [];
      for (let a = 0; a < poly.length; a++) {
        const [A, C] = [poly[a]!, poly[(a + 1) % poly.length]!];
        const [da, db] = [A[0] * nx + A[1] * ny - m, C[0] * nx + C[1] * ny - m];
        if (da <= 0) next.push(A);
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) next.push([lerp(A[0], C[0], da / (da - db)), lerp(A[1], C[1], da / (da - db))]);
      }
      poly = next;
    }
    return poly;
  });
}
interface Shard {
  i: number;
  poly: Pt[];
  cx: number;
  cy: number;
}
/** 大小差不多的碎片，蓋住整個詞 */
const shards = (k: Word, n: number, seed: number): Shard[] =>
  memo(k, `shards${n}|${seed}`, () => {
    const { x, y, w, h } = k.box;
    const col = Math.max(2, Math.round(Math.sqrt((n * w) / h)));
    const row = Math.max(2, Math.round(n / col));
    const pts: Pt[] = [];
    for (let j = 0; j < row; j++) for (let i = 0; i < col; i++) pts.push([x + ((i + 0.08 + rnd(seed + i * 3.1 + j * 71) * 0.84) / col) * w, y + ((j + 0.08 + rnd(seed + 9 + i * 7.7 + j * 13) * 0.84) / row) * h]);
    return cut(pts, x - 2, y - 2, w + 4, h + 4).flatMap((poly, i) => (poly.length > 2 ? [{ i, poly, cx: pts[i]![0], cy: pts[i]![1] }] : []));
  });
/** 一個字大約幾片：字多、行數多就多切一點，每一片差不多大 */
const many = (k: Word, perChar: number) => Math.round(perChar * Math.max(1.5, k.box.w / k.s) * Math.max(1, k.box.h / (k.s * 1.4)));
function piece(c: Ctx, img: CanvasImageSource, q: Shard, dx: number, dy: number, rot: number) {
  c.save();
  c.translate(q.cx + dx, q.cy + dy);
  c.rotate(rot);
  c.translate(-q.cx, -q.cy);
  trace(c, q.poly);
  c.clip();
  c.drawImage(img, 0, 0);
  c.restore();
}

// ── 碎裂：敲兩下，裂縫從敲的地方往外長，再炸成有厚度的碎片 ──

interface Chunk {
  i: number;
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  far: number;
  dir: number;
  front: OffscreenCanvas;
  side: OffscreenCanvas;
  rim: OffscreenCanvas;
  dark: OffscreenCanvas;
  lit: OffscreenCanvas;
}
interface Seam {
  pts: Pt[];
  near: number;
  far: number;
  late: number;
}
/** 像敲玻璃：近的碎片小、遠的大。每一片先畫好正面、斷面 */
const glass = (k: Word) =>
  memo(k, 'glass', () => {
    const { x, y, w, h } = k.box;
    const U = unit(k);
    const [ox, oy] = [x + w * 0.59, y + h * 0.44];
    const pts: Pt[] = [[ox, oy]];
    for (const [j, [r, n]] of ([[17, 5], [40, 8], [72, 11], [112, 13], [160, 13], [214, 14], [275, 14], [345, 15], [425, 16], [515, 18], [615, 20], [725, 22]] as Pt[]).entries()) {
      for (let i = 0; i < n; i++) {
        const a = ((i + rnd(j * 13 + i) * 0.7) / n) * TAU + j * 0.5;
        const q = r * U * (0.85 + rnd(j * 7 + i * 3) * 0.34);
        const [px, py] = [ox + Math.cos(a) * q, oy + Math.sin(a) * q * 0.8];
        if (px > x - 30 * U && px < x + w + 30 * U && py > y - 26 * U && py < y + h + 26 * U) pts.push([px, py]);
      }
    }
    const polys = cut(pts, x - 4, y - 4, w + 8, h + 8);
    const chunks: Chunk[] = [];
    for (const [i, poly] of polys.entries()) {
      if (poly.length < 3) continue;
      const [xs, ys] = [poly.map((p) => p[0]), poly.map((p) => p[1])];
      const [a, b] = [Math.floor(Math.min(...xs)) - 1, Math.floor(Math.min(...ys)) - 1];
      const front = canvas(Math.max(...xs) - a + 2, Math.max(...ys) - b + 2);
      const g = ctxOf(front, true);
      g.save();
      g.translate(-a, -b);
      trace(g, poly);
      g.clip();
      g.drawImage(k.full, 0, 0);
      g.restore();
      const px = g.getImageData(0, 0, front.width, front.height).data;
      let [n, sx, sy] = [0, 0, 0];
      for (let q = 0; q < front.width * front.height; q += 3) {
        if (px[q * 4 + 3]! <= 128) continue;
        n += 1;
        sx += q % front.width;
        sy += Math.floor(q / front.width);
      }
      if (n < 8) continue;
      const [cx, cy] = [a + sx / n, b + sy / n];
      chunks.push({
        i, x: a, y: b, w: front.width, h: front.height, cx, cy, far: Math.hypot(cx - ox, cy - oy) / U, dir: Math.atan2(cy - oy, cx - ox),
        front, side: flat(front, k.light ? '#8D9AAA' : '#7C889A'), rim: flat(front, k.light ? '#C3CCD8' : '#C9D2DE'), dark: flat(front, '#05070B'), lit: flat(front, '#FFFFFF'),
      });
    }
    // 裂縫：相鄰碎片共用的邊，從近的那一頭往外長
    const seen = new Set<string>();
    const seams: Seam[] = [];
    for (const poly of polys)
      for (const [i, A] of poly.entries()) {
        const C = poly[(i + 1) % poly.length]!;
        const [da, db] = [A, C].map((p) => Math.hypot(p[0] - ox, p[1] - oy) / U) as [number, number];
        const [P, Q] = da < db ? [A, C] : [C, A];
        const key = [...P, ...Q].map(Math.round).join();
        if (seen.has(key)) continue;
        seen.add(key);
        const mid: Pt = [(P[0] + Q[0]) / 2 + (rnd(P[0] + Q[1]) - 0.5) * 3 * U, (P[1] + Q[1]) / 2 + (rnd(P[1] + Q[0]) - 0.5) * 3 * U];
        seams.push({ pts: [P, mid, Q], near: Math.min(da, db), far: Math.max(da, db), late: rnd(P[0] * 3 + Q[1]) });
      }
    return { ox, oy, chunks: chunks.toSorted((p, q) => q.far - p.far), seams, mask: flat(k.full, '#000000'), cracks: canvas(k.w, k.h) };
  });
/** 一片有厚度的碎片：繞著斜斜的軸翻，正面、背面、斷面分開畫，再照光 */
function slab(c: Ctx, q: Chunk, x: number, y: number, o: { flip: number; axis: number; spin: number; size: number; thick: number; alpha: number; shade: number }) {
  if (o.alpha <= 0) return;
  const [co, si, ax, ay] = [Math.cos(o.flip), Math.sin(o.flip), Math.cos(o.axis), Math.sin(o.axis)];
  const e = Math.abs(co) < 0.04 ? 0.04 * Math.sign(co || 1) : co;
  const [m00, m01, m11] = [ax * ax + ay * ay * e, ax * ay * (1 - e), ay * ay + ax * ax * e];
  const [cs, sn] = [Math.cos(o.spin) * o.size, Math.sin(o.spin) * o.size];
  const [nx, ny] = [-ay * si, ax * si];
  const [wx, wy] = [cs * nx - sn * ny, sn * nx + cs * ny];
  const alpha = c.globalAlpha * o.alpha;
  const put = (img: OffscreenCanvas, d: number) => {
    c.save();
    c.transform(cs * m00 - sn * m01, sn * m00 + cs * m01, cs * m01 - sn * m11, sn * m01 + cs * m11, x + wx * d, y + wy * d);
    c.drawImage(img, q.x - q.cx, q.y - q.cy);
    c.restore();
  };
  const n = Math.max(2, Math.min(9, Math.ceil(Math.abs(si) * o.thick * o.size * 0.5)));
  const up = co >= 0 ? 1 : -1;
  c.save();
  c.globalAlpha = alpha;
  for (let i = 0; i < n; i++) put(i === n - 1 ? q.rim : q.side, up * o.thick * (i / n - 0.5));
  put(co >= 0 ? q.front : q.side, up * o.thick * 0.5);
  const light = (-0.42 * nx * up - 0.62 * ny * up + 0.66 * Math.abs(co) - 0.66) * o.shade;
  c.globalAlpha = alpha * clamp(Math.abs(light) * (light > 0 ? 1.5 : 0.85), 0, 0.72);
  put(light > 0 ? q.lit : q.dark, up * o.thick * 0.5);
  c.restore();
}
/** 敲兩下的時間 */
const hits = (at: number): Pt => {
  const a = Math.max(0.2, at - 0.52);
  return [a, Math.max(a + 0.1, at - 0.24)];
};
const shatter: WordFx = {
  body: (c, k, m) => {
    const { t, at } = m;
    if (t >= at) return;
    const [h1, h2] = hits(at);
    if (t < h1 || m.still) return whole(c, k);
    const G = glass(k);
    const U = unit(k);
    const [e1, e2] = [out3(prog(t, h1, 0.1)), out3(prog(t, h2, 0.1))];
    const swell = prog(t, h2 + 0.06, Math.max(0.05, at - h2 - 0.06)) ** 2;
    const [ax, ay] = shake(t, h1, 5 * U, 0.2);
    const [bx, by] = shake(t, h2, 8 * U, 0.24);
    c.translate(ax + bx, ay + by);
    c.drawImage(shade(k), 0, 0);
    for (const q of G.chunks) {
      const open = clamp(1.15 - q.far / 100) * e1 * 0.55 + clamp(1.3 - q.far / 300) * (e2 * 0.85 + swell * 1.5);
      const d = 2.6 * U * open;
      slab(c, q, q.cx + Math.cos(q.dir) * d, q.cy + Math.sin(q.dir) * d, { flip: (rnd(q.i + 2) - 0.5) * 0.34 * open, axis: rnd(q.i + 4) * TAU, spin: (rnd(q.i + 6) - 0.5) * 0.05 * open, size: 1 + 0.02 * swell, thick: 8 * U, alpha: 1, shade: 1 });
    }
    // 裂縫：深色的縫＋一條亮邊，往外長
    const reach = 95 * prog(t, h1, 0.13) + Math.max(460, (k.box.w / U) * 0.6) * prog(t, h2, 0.16);
    const g = ctxOf(G.cracks);
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, k.w, k.h);
    g.lineCap = g.lineJoin = 'round';
    for (const [off, wide, color] of [[1.1, 1.5, k.light ? 'rgba(255,255,255,.55)' : 'rgba(150,164,184,.9)'], [0, 1.9, k.light ? '#F4F7FA' : '#10151D']] as const) {
      g.strokeStyle = color;
      g.save();
      g.translate(off * U, off * U);
      for (const s of G.seams) {
        const p = clamp((reach - s.near - s.late * 34) / Math.max(8, s.far - s.near));
        if (p <= 0) continue;
        g.lineWidth = wide * U * (1.35 - 0.6 * clamp(s.near / 220)) * (1 + 0.5 * e2);
        line(g, s.pts, p);
      }
      g.restore();
    }
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(G.mask, 0, 0);
    c.drawImage(G.cracks, 0, 0);
  },
  fly: (c, k, m) => {
    const { t, at } = m;
    const [h1, h2] = hits(at);
    if (t < h1) return;
    const { ox, oy, chunks } = glass(k);
    const U = unit(k);
    const u = (t - at) * m.rush;
    if (u >= 0) {
      const [sx, sy] = shake(t, at, 12 * U);
      c.translate(sx, sy);
      const ring = prog(u, 0, 0.28);
      if (ring < 1) {
        c.strokeStyle = `rgba(255,255,255,${0.5 * (1 - ring)})`;
        c.lineWidth = 9 * U * (1 - ring);
        c.beginPath();
        c.ellipse(ox, oy, (30 + 250 * out3(ring)) * U, (20 + 150 * out3(ring)) * U, 0, 0, TAU);
        c.stroke();
      }
      // 炸開：先快、慢動作讓人看清楚、再加速掉下去
      const w = u < 0.1 ? u * 1.9 : u < 0.52 ? 0.19 + (u - 0.1) * 0.42 : 0.366 + (u - 0.52) * 0.42 + (u - 0.52) ** 2 * 2.6;
      const e = (1 - Math.exp(-1.7 * w)) / 1.7;
      const alpha = 1 - prog(u, 0.82, 0.28);
      if (alpha > 0)
        for (const { q, size } of chunks.map((x) => ({ q: x, size: clamp(1 / (1 - ((rnd(x.i + 11) - 0.32) * 620 * w) / 760), 0.55, 2.2) })).sort((a, b) => a.size - b.size)) {
          const v = 330 + 190 * rnd(q.i + 3) - Math.min(q.far, 300) * 0.55;
          const a = q.dir + (rnd(q.i) - 0.5) * 0.5;
          slab(c, q, q.cx + (Math.cos(q.dir) * 6 + Math.cos(a) * v * e * (0.7 + size * 0.3)) * U, q.cy + (Math.sin(q.dir) * 6 + Math.sin(a) * v * e * 0.8 + 430 * w * w) * U, {
            flip: (rnd(q.i + 2) - 0.5) * 0.5 + (rnd(q.i + 5) > 0.5 ? 1 : -1) * (2 + rnd(q.i + 7) * 4.4) * w, axis: rnd(q.i + 4) * TAU, spin: (rnd(q.i + 6) - 0.5) * 5 * w, size, thick: 9 * U, alpha, shade: 1.15,
          });
        }
    }
    // 小碎屑、敲到的火花
    const chips = (from: number, n: number, seed: number, v0: number) => {
      const w = t - from;
      if (w < 0 || w > 0.75) return;
      for (let i = 0; i < n; i++) {
        const a = rnd(seed + i) * TAU;
        const d = v0 * (0.35 + rnd(seed + i * 3)) * ((1 - Math.exp(-3.4 * w)) / 3.4);
        const r = (1.3 + rnd(seed + i * 5) * 3.4) * U;
        c.save();
        c.translate(ox + Math.cos(a) * d * U, oy + (Math.sin(a) * d * 0.85 + 260 * w * w) * U);
        c.rotate(a + w * (rnd(i + seed) - 0.5) * 26);
        c.globalAlpha *= 1 - prog(w, 0.4, 0.35);
        c.fillStyle = rnd(i) > 0.35 ? k.text : '#8D99AA';
        trace(c, [[-r, r * 0.6], [r, r * 0.3], [-r * 0.1, -r]]);
        c.fill();
        c.restore();
      }
    };
    const flash = (from: number, r: number) => {
      const p = (t - from) / 0.13;
      if (p < 0 || p > 1) return;
      const R = r * U * out3(p);
      c.save();
      c.globalAlpha *= 1 - p;
      c.fillStyle = '#FFFFFF';
      trace(c, Array.from({ length: 18 }, (_, i) => {
        const a = (i / 18) * TAU + r;
        const q = i % 2 ? R * 0.22 : R * (0.6 + rnd(i + r) * 0.6);
        return [ox + Math.cos(a) * q, oy + Math.sin(a) * q] as Pt;
      }));
      c.fill();
      c.restore();
    };
    chips(h1, 12, 5, 260);
    chips(h2, 22, 77, 420);
    chips(at, 46, 210, 640);
    flash(h1, 40);
    flash(h2, 62);
    flash(at, 96);
  },
};

// ── 裂痕：敲一下裂開，停住，字還看得懂 ──

const fracture: WordFx = {
  body: (c, k, m) => {
    const u = m.t - m.at;
    if (u < 0) return whole(c, k);
    const U = unit(k);
    const { x, y, w, h } = k.box;
    const [ox, oy] = [x + w * 0.38, y + h * 0.4];
    const [sx, sy] = m.still ? [0, 0] : shake(m.t, m.at, 7 * U);
    c.translate(sx, sy);
    c.save();
    c.globalAlpha *= 0.8;
    c.drawImage(shade(k), 0, 0);
    c.restore();
    const e = out3(prog(u, 0, 0.12));
    for (const q of shards(k, many(k, 11), 23)) {
      const [dx, dy] = [q.cx - ox, q.cy - oy];
      const d = Math.hypot(dx, dy) || 1;
      const r = clamp(1.25 - d / U / 260, 0.12) * e * U;
      piece(c, k.full, q, (dx / d) * 6.5 * r, (dy / d) * 6 * r + rnd(q.i) * 2.5 * r, ((rnd(q.i + 3) - 0.5) * 0.17 * r) / U);
    }
  },
  fly: (c, k, m) => {
    const u = m.t - m.at;
    if (u < 0 || u > 0.6) return;
    const U = unit(k);
    const { x, y, w, h } = k.box;
    for (let i = 0; i < 26; i++) {
      const a = rnd(i + 3) * TAU;
      const d = (120 + rnd(i * 3) * 260) * ((1 - Math.exp(-4 * u)) / 4);
      const r = (1.5 + rnd(i * 5) * 3.4) * U;
      c.save();
      c.translate(x + w * 0.38 + Math.cos(a) * d * U, y + h * 0.4 + (Math.sin(a) * d * 0.8 + 300 * u * u) * U);
      c.rotate(a + u * (rnd(i) - 0.5) * 24);
      c.globalAlpha *= 1 - prog(u, 0.3, 0.3);
      c.fillStyle = i % 3 ? k.text : '#8D99AA';
      trace(c, [[-r, r * 0.6], [r, r * 0.3], [-r * 0.1, -r]]);
      c.fill();
      c.restore();
    }
  },
};

// ── 砸裂：字重重落下，後面的畫面裂開 ──

type Crack = { pts: Pt[]; from: number };
/** 從落點往外的裂縫：一折一折的，旁邊岔出短的；from 是從主裂縫的哪裡岔出來（0–1） */
const cracks = (ox: number, oy: number, n: number, len: number, seed: number): Crack[] =>
  Array.from({ length: n }, (_, i) => {
    const base = ((i + rnd(seed + i) * 0.6) / n) * TAU;
    const L = len * (0.5 + rnd(seed + i * 5) * 0.65);
    const walk = (x: number, y: number, a: number, l: number, steps: number, s: number): Pt[] => {
      const pts: Pt[] = [[x, y]];
      for (let j = 0; j < steps; j++) {
        const q = a + (j % 2 ? 1 : -1) * (0.2 + rnd(s + j) * 0.6);
        const d = (l / steps) * (0.6 + rnd(s + j * 3) * 0.8);
        x += Math.cos(q) * d;
        y += Math.sin(q) * d * 0.75;
        pts.push([x, y]);
      }
      return pts;
    };
    const main = walk(ox, oy, base, L, 8, seed + i * 11);
    return [{ pts: main, from: 0 }, ...[3, 5, 6].flatMap((j) => (rnd(seed + i * 7 + j) > 0.35 ? [{ pts: walk(...main[j]!, base + (rnd(seed + i + j) > 0.5 ? 0.9 : -0.9), L * 0.24, 3, seed + i * 17 + j), from: j / 8 }] : []))];
  }).flat();
/** 越往外越細的裂縫，畫到 p（0–1） */
function split(g: Ctx, { pts, from }: Crack, p: number, wide: number) {
  const n = (pts.length - 1) * clamp((p - from) / (1 - from));
  if (n <= 0) return;
  const w0 = wide * (from ? 0.55 * (1 - from * 0.6) : 1);
  const up: Pt[] = [];
  const down: Pt[] = [];
  for (let i = 0; i <= Math.ceil(n); i++) {
    const f = Math.min(1, n - i + 1);
    const [a, b] = [pts[Math.max(0, i - 1)]!, pts[i]!];
    const [x, y] = [lerp(a[0], b[0], f), lerp(a[1], b[1], f)];
    const q = pts[Math.min(pts.length - 1, i + 1)]!;
    const d = Math.hypot(q[0] - a[0], q[1] - a[1]) || 1;
    const w = w0 * (1 - Math.min(i, n) / (pts.length - 1)) * 0.5 * (0.75 + rnd(a[0] + i) * 0.5);
    up.push([x - ((q[1] - a[1]) / d) * w, y + ((q[0] - a[0]) / d) * w]);
    down.unshift([x + ((q[1] - a[1]) / d) * w, y - ((q[0] - a[0]) / d) * w]);
  }
  trace(g, [...up, ...down]);
  g.fill();
}
/** 落地的時間：和「蓋下去」的進場同步 */
const LAND = 0.12;
const impact: WordFx = {
  back: (c, k, m) => {
    const u = m.t - LAND;
    if (u <= 0) return;
    const U = unit(k);
    const { x, y, w, h } = k.box;
    const [ox, oy] = [x + w / 2, y + h * 0.72];
    const all = memo(k, 'cracks', () => cracks(ox, oy, 13, Math.max(230 * U, w * 0.55), 61));
    const p = out3(prog(u, 0, 0.16));
    const [sx, sy] = shake(m.t, LAND, 9 * U);
    c.translate(sx, sy);
    // 亮的缺口邊、黑色的縫
    for (const [off, wide, color] of [[1.6, 13, 'rgba(255,255,255,.5)'], [0, 11, 'rgba(6,8,12,.92)']] as const) {
      c.fillStyle = color;
      c.save();
      c.translate(off * U, off * U);
      for (const l of all) split(c, l, p, wide * U);
      c.restore();
    }
    // 揚起的灰
    const a0 = c.globalAlpha;
    c.fillStyle = k.light ? '#5A544C' : '#D6CEC2';
    for (let i = 0; i < 26 && u > 0.05 && u < 0.75; i++) {
      const a = -Math.PI * rnd(i);
      const d = (60 + rnd(i + 7) * 190) * ((1 - Math.exp(-4 * u)) / 4) * U;
      c.globalAlpha = a0 * 0.3 * prog(u, 0.05, 0.12) * (1 - prog(u, 0.15, 0.6));
      c.beginPath();
      c.arc(ox + (rnd(i + 3) - 0.5) * w + Math.cos(a) * d, y + h - rnd(i + 21) * 22 * U + Math.sin(a) * d * 0.45, (9 + 30 * prog(u, 0, 0.5) * rnd(i + 1)) * U, 0, TAU);
      c.fill();
    }
    c.globalAlpha = a0;
  },
  body: (c, k, m) => {
    const [sx, sy] = m.still ? [0, 0] : shake(m.t, LAND, 9 * unit(k));
    c.translate(sx, sy);
    whole(c, k);
  },
};

// ── 切開：斜斜一刀，上下錯開 ──

const slice: WordFx = {
  body: (c, k, m) => {
    const u = m.t - m.at;
    if (u < 0) return whole(c, k);
    const U = unit(k);
    const [A, B] = blade(k);
    const a = Math.atan2(B[1] - A[1], B[0] - A[0]);
    const e = out3(prog(u, 0.03, 0.16));
    const at = (x: number) => lerp(A[1], B[1], (x - A[0]) / (B[0] - A[0]));
    c.drawImage(shade(k), 0, 0);
    for (const d of [1, -1]) {
      c.save();
      c.translate((Math.cos(a) * 9 - Math.sin(a) * 3.5) * d * e * U, (Math.sin(a) * 9 + Math.cos(a) * 3.5) * d * e * U);
      const far = d < 0 ? -k.h : k.h * 2;
      trace(c, [[-k.s, at(-k.s)], [k.w + k.s, at(k.w + k.s)], [k.w + k.s, far], [-k.s, far]]);
      c.clip();
      c.drawImage(k.full, 0, 0);
      c.restore();
    }
  },
  fly: (c, k, m) => {
    const u = m.t - m.at;
    if (u < -0.05 || u > 0.4) return;
    const U = unit(k);
    const [A, B] = blade(k);
    const p = prog(u, -0.05, 0.1);
    const f = 1 - prog(u, 0.08, 0.16);
    if (f > 0) {
      c.save();
      c.strokeStyle = `rgba(255,255,255,${f})`;
      c.shadowColor = '#7FE3FF';
      c.shadowBlur = 16 * U;
      c.lineWidth = (5 * f + 0.5) * U;
      c.lineCap = 'round';
      line(c, [A, B], p);
      c.restore();
    }
    // 刀過去帶出來的火花
    c.lineCap = 'round';
    for (let i = 0; i < 18 && u > 0; i++) {
      const s = rnd(i + 2);
      const w = u - s * 0.06;
      if (w <= 0 || w > 0.3) continue;
      const a = -0.45 - rnd(i * 3) * 0.7;
      const d = (150 + rnd(i * 7) * 260) * ((1 - Math.exp(-6 * w)) / 6) * U;
      const [x, y] = [lerp(A[0], B[0], s), lerp(A[1], B[1], s)];
      const len = 12 * U * (1 - w / 0.3);
      c.strokeStyle = `rgba(190,238,255,${1 - w / 0.3})`;
      c.lineWidth = 1.8 * U;
      line(c, [[x + Math.cos(a) * d, y + Math.sin(a) * d], [x + Math.cos(a) * (d + len), y + Math.sin(a) * (d + len)]]);
    }
  },
};
const blade = (k: Word): [Pt, Pt] => {
  const { x, y, w, h } = k.box;
  const [m, d] = [k.s * 0.24, Math.min(0.24 * h, 0.12 * w)];
  return [[x - m, y + h / 2 + d], [x + w + m, y + h / 2 - d]];
};

// ── 燒掉：從下面燒上來，邊緣有火 ──

/** 半解析度的遮罩（字的邊緣還是原本的解析度，只有燒的邊界是半解析度） */
interface Half {
  w: number;
  h: number;
  /** 每一點輪到的先後（0–1 上下） */
  order: Float32Array;
  data: ImageData;
  cv: OffscreenCanvas;
  tint: ImageData;
  tintCv: OffscreenCanvas;
  out: OffscreenCanvas;
}
const half = (k: Word, key: string, seed: number, cell: number, order: (n: number, x: number, y: number) => number): Half =>
  memo(k, key, () => {
    const [w, h] = [Math.ceil(k.w / 2), Math.ceil(k.h / 2)];
    const f = noise(w, h, (cell * unit(k)) / 2, seed);
    for (let i = 0; i < f.length; i++) f[i] = order(f[i]!, ((i % w) * 2 - k.box.x) / k.box.w, (Math.floor(i / w) * 2 - k.box.y) / k.box.h);
    return { w, h, order: f, data: new ImageData(w, h), cv: canvas(w, h), tint: new ImageData(w, h), tintCv: canvas(w, h), out: canvas(k.w, k.h) };
  });
/** 字 ∩ 遮罩，再把顏色疊在字上 */
function masked(k: Word, H: Half, tinted: boolean): OffscreenCanvas {
  const g = ctxOf(H.out);
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, k.w, k.h);
  g.drawImage(k.full, 0, 0);
  ctxOf(H.cv).putImageData(H.data, 0, 0);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(H.cv, 0, 0, H.w * 2, H.h * 2);
  if (tinted) {
    ctxOf(H.tintCv).putImageData(H.tint, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.drawImage(H.tintCv, 0, 0, H.w * 2, H.h * 2);
  }
  return H.out;
}
const BURN = 1.05;
const heat = (k: Word) => half(k, 'burn', 3, 46, (n, _x, y) => n * 0.62 + (1 - y) * 0.38);
const burn: WordFx = {
  body: (c, k, m) => {
    const u = (m.t - m.at) * m.rush;
    if (u < 0) return whole(c, k);
    if (u >= BURN) return;
    const H = heat(k);
    const th = (u / BURN) * 1.22 - 0.08;
    const [mask, tint] = [H.data.data, H.tint.data];
    for (let i = 0; i < H.order.length; i++) {
      const o = i * 4;
      const d = H.order[i]! - th;
      mask[o + 3] = d < 0 ? 0 : d < 0.008 ? (d / 0.008) * 255 : 255;
      let [r, g, b, a] = [0, 0, 0, 0];
      if (d < 0.035) {
        const q = clamp(d / 0.035);
        [r, g, b, a] = [255, lerp(240, 120, q), lerp(160, 10, q), 255];
      } else if (d < 0.075) {
        const q = (d - 0.035) / 0.04;
        [r, g, b, a] = [lerp(235, 40, q), lerp(70, 14, q), lerp(5, 8, q), 255];
      } else if (d < 0.19) a = 235 * (1 - (d - 0.075) / 0.115);
      tint[o] = r;
      tint[o + 1] = g;
      tint[o + 2] = b;
      tint[o + 3] = a;
    }
    whole(c, k, masked(k, H, true), 1 - prog(u, 0, 0.5));
  },
  fly: (c, k, m) => {
    const u = (m.t - m.at) * m.rush;
    if (u < 0) return;
    const H = heat(k);
    const U = unit(k);
    c.globalCompositeOperation = k.light ? 'source-over' : 'lighter';
    for (let i = 0; i < 130; i++) {
      const [x, y] = k.solid[Math.floor(rnd(i + 3) * k.solid.length)] ?? [0, 0];
      const born = ((H.order[(y >> 1) * H.w + (x >> 1)]! + 0.08) / 1.22) * BURN;
      const w = u - born;
      if (w < 0 || w > 0.75) continue;
      const f = 1 - w / 0.75;
      c.fillStyle = `rgba(255,${Math.round(90 + 130 * f)},30,${f})`;
      c.beginPath();
      c.arc(x + (Math.sin(w * 9 + i) * 9 + 22 * w) * U, y - (60 + rnd(i) * 95) * w * U, (0.8 + 2.3 * f * rnd(i + 8)) * U, 0, TAU);
      c.fill();
    }
  },
};

// ── 化成沙：被風吹散 ──

const grains = (k: Word) => half(k, 'dust', 3, 46, (n, x) => x * 0.55 + (n - 0.5) * 0.5 + 0.12);
const dust: WordFx = {
  body: (c, k, m) => {
    const u = (m.t - m.at) * m.rush;
    if (u < 0) return whole(c, k);
    if (u >= 0.95) return;
    const H = grains(k);
    const a = H.data.data;
    for (let i = 0; i < H.order.length; i++) a[i * 4 + 3] = clamp((H.order[i]! - u) * 90) * 255;
    whole(c, k, masked(k, H, false), 1 - prog(u, 0, 0.5));
  },
  fly: (c, k, m) => {
    const u = (m.t - m.at) * m.rush;
    if (u < 0) return;
    const H = grains(k);
    const U = unit(k);
    const sway = memo(k, 'sway', () => noise(H.w, H.h, 45 * U, 29));
    const LIFE = 0.85;
    c.fillStyle = k.text;
    const a0 = c.globalAlpha;
    for (const [i, [x, y]] of k.solid.entries()) {
      const at = (y >> 1) * H.w + (x >> 1);
      const w = u - H.order[at]!;
      if (w < 0 || w > LIFE) continue;
      const f = w / LIFE;
      const r = rnd(i);
      const z = lerp(2.5, 0.9, f) * U;
      c.globalAlpha = a0 * (1 - f) ** 1.3;
      c.fillRect(x + ((70 + r * 150) * f * f + Math.sin(f * 6 + r * 9) * 7 * f) * U, y + (-(18 + rnd(i + 5) * 62) * f + (sway[at]! - 0.5) * 60 * f) * U, z, z);
    }
    c.globalAlpha = a0;
  },
};

// ── 結冰：從下面凍上來，長出冰柱 ──

const ice = (k: Word) =>
  memo(k, 'ice', () => {
    const U = unit(k);
    const { x, y, w, h } = k.box;
    const m = canvas(k.w, k.h);
    const g = ctxOf(m);
    g.drawImage(k.fill, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    const f = g.createLinearGradient(0, y, 0, y + h);
    f.addColorStop(0, '#FFFFFF');
    f.addColorStop(0.45, '#BDEBFF');
    f.addColorStop(1, '#3FA6E8');
    g.fillStyle = f;
    g.fillRect(0, 0, k.w, k.h);
    for (const q of shards(k, many(k, 29), 88)) {
      trace(g, q.poly);
      g.fillStyle = rnd(q.i) > 0.5 ? `rgba(255,255,255,${rnd(q.i + 1) * 0.6})` : `rgba(16,92,160,${rnd(q.i + 1) * 0.34})`;
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,.55)';
      g.lineWidth = 0.9 * U;
      g.stroke();
    }
    const cv = canvas(k.w, k.h);
    const o = ctxOf(cv);
    o.drawImage(flat(k.full, '#0D3B66'), 0, 0);
    o.fillStyle = '#D9F4FF';
    o.strokeStyle = '#0D3B66';
    o.lineWidth = 2.6 * U;
    o.lineJoin = 'round';
    for (let q = x + 8 * U; q < x + w - 6 * U; q += (7 + rnd(q) * 11) * U) {
      const at = Math.round(q);
      const b = k.bottom[at] ?? -1;
      if (b < y + h * 0.6) continue;
      const [l, r] = [(8 + rnd(q + 1) * 18) * U, (3 + rnd(q + 2) * 3.5) * U];
      trace(o, [[at - r, b - 2 * U], [at + r, b - 2 * U], [at, b + l]]);
      o.stroke();
      o.fill();
    }
    o.drawImage(m, 0, 0);
    return cv;
  });
const freeze: WordFx = {
  body: (c, k, m) => {
    const p = m.still ? 1 : prog(m.t, m.at, 0.55);
    if (p < 1) whole(c, k);
    if (p <= 0) return;
    const U = unit(k);
    const img = ice(k);
    if (p >= 1) return whole(c, k, img);
    const { y, h } = k.box;
    const top = lerp(y + h + 40 * U, y - 14 * U, out3(p));
    const edge: Pt[] = [[k.w, k.h], [0, k.h]];
    for (let x = 0; x <= k.w; x += 8) edge.push([x, top + (rnd(Math.floor(x / 34)) - 0.5) * 34 * U * (1 - p) + Math.sin(x / (21 * U)) * 6 * U]);
    c.save();
    trace(c, edge);
    c.clip();
    c.drawImage(img, 0, 0);
    c.restore();
  },
  fly: (c, k, m) => {
    const u = m.t - m.at - 0.55;
    if (u < 0 || !k.rim.length) return;
    const U = unit(k);
    c.strokeStyle = '#FFFFFF';
    c.lineWidth = 1.7 * U;
    c.lineCap = 'round';
    for (let i = 0; i < 5; i++) {
      const w = u * 0.9 + i * 0.37;
      const q = w % 1.4;
      if (q > 0.4) continue;
      const [x, y] = k.rim[Math.floor(rnd(i + Math.floor(w / 1.4) * 5) * k.rim.length)]!;
      const r = 11 * U * Math.sin((q / 0.4) * Math.PI);
      line(c, [[x - r, y], [x + r, y]]);
      line(c, [[x, y - r], [x, y + r]]);
    }
  },
};

// ── 故障：畫面撕裂、紅藍錯位 ──

const glitch: WordFx = {
  body: (c, k, m) => {
    const u = m.t - m.at;
    const on = !m.still && ((u >= 0 && u < 0.34) || (u > 1.05 && u < 1.21) || (u > 1.85 && u < 1.95));
    const U = unit(k);
    const f = Math.floor(m.t * 18);
    const d = (on ? 5 + rnd(f) * 11 : 2.6) * U;
    c.drawImage(shade(k), 0, 0);
    // 紅藍錯位夾在描邊和字中間，描邊粗的字也看得到
    const img = memo(k, 'split', () => canvas(k.w, k.h));
    const g = ctxOf(img);
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, k.w, k.h);
    g.drawImage(memo(k, 'line', () => flat(k.full, k.edge)), 0, 0);
    if (!k.light) g.globalCompositeOperation = 'lighter';
    g.drawImage(memo(k, 'red', () => flat(k.fill, '#FF2A4D')), -d, on ? (rnd(f + 1) * 4 - 2) * U : 0);
    g.drawImage(memo(k, 'cyan', () => flat(k.fill, '#1BE7FF')), d, 0);
    g.globalCompositeOperation = 'source-over';
    g.drawImage(k.fill, 0, 0);
    if (!on) return c.drawImage(img, 0, 0);
    for (let y = 0, i = 0; y < k.h; i++) {
      const h = Math.min(k.h - y, Math.ceil((6 + rnd(f * 3 + i) * 30) * U));
      const off = rnd(f * 7 + i) > 0.55 ? (rnd(f + i * 13) - 0.5) * 56 * U : 0;
      c.drawImage(img, 0, y, k.w, h, off, y, k.w, h);
      if (off && rnd(i + f) > 0.6) {
        c.fillStyle = rnd(i) > 0.5 ? 'rgba(27,231,255,.65)' : 'rgba(255,42,77,.65)';
        c.fillRect(k.box.x + rnd(i + f) * k.box.w * 0.7, y, (30 + rnd(f + i) * 80) * U, 3 * U);
      }
      y += h;
    }
  },
};

// ── 液態金屬：水銀珠流過來合成字，表面一直在流 ──

/** 離筆畫邊緣多遠（裡面是正的，px） */
function distance(alpha: Uint8ClampedArray, w: number, h: number): Float32Array {
  const INF = 1e20;
  const n = w * h;
  const [a, b] = [new Float64Array(n), new Float64Array(n)];
  for (let i = 0; i < n; i++) {
    const q = alpha[i * 4 + 3]! / 255;
    a[i] = q >= 1 ? 0 : q <= 0 ? INF : Math.max(0, 0.5 - q) ** 2;
    b[i] = q >= 1 ? INF : q <= 0 ? 0 : Math.max(0, q - 0.5) ** 2;
  }
  const L = Math.max(w, h);
  const [f, z, v] = [new Float64Array(L), new Float64Array(L + 1), new Uint32Array(L)];
  const pass = (g: Float64Array, from: number, step: number, len: number) => {
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    f[0] = g[from]!;
    for (let q = 1, k = 0, s = 0; q < len; q++) {
      f[q] = g[from + q * step]!;
      do {
        const r = v[k]!;
        s = (f[q]! - f[r]! + q * q - r * r) / (q - r) / 2;
      } while (s <= z[k]! && --k > -1);
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    for (let q = 0, k = 0; q < len; q++) {
      while (z[k + 1]! < q) k++;
      const r = v[k]!;
      g[from + q * step] = f[r]! + (q - r) ** 2;
    }
  };
  for (const g of [a, b]) {
    for (let x = 0; x < w; x++) pass(g, x, w, h);
    for (let y = 0; y < h; y++) pass(g, y * w, 1, w);
  }
  return Float32Array.from(a, (q, i) => Math.sqrt(b[i]!) - Math.sqrt(q));
}
/** 模糊一次（水平＋垂直） */
function soften(f: Float32Array, w: number, h: number, r: number, tmp: Float32Array) {
  const n = 2 * r + 1;
  const pass = (from: Float32Array, to: Float32Array, lines: number, len: number, step: number, next: number) => {
    for (let j = 0; j < lines; j++) {
      const o = j * next;
      let s = 0;
      for (let i = -r; i <= r; i++) s += from[o + clamp(i, 0, len - 1) * step]!;
      for (let i = 0; i < len; i++) {
        to[o + i * step] = s / n;
        s += from[o + Math.min(len - 1, i + r + 1) * step]! - from[o + Math.max(0, i - r) * step]!;
      }
    }
  };
  pass(f, tmp, h, w, 1, w);
  pass(tmp, f, w, h, w, 1);
}
interface Wave {
  f: Float32Array;
  x: Float32Array;
  y: Float32Array;
}
/** 可以無限接的水波（256×256）：高低和斜度 */
let WAVES: readonly [Wave, Wave] | undefined;
const waves = () =>
  (WAVES ??= [[5, 3], [3, 41]].map(([cells, seed]) => {
    const n = 256;
    const f = new Float32Array(n * n);
    const g = (i: number, j: number) => rnd((i % cells!) * 19.7 + (j % cells!) * 83.1 + seed!);
    const ease = (p: number) => p * p * p * (p * (p * 6 - 15) + 10);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const [u, v] = [(x / n) * cells!, (y / n) * cells!];
        const [i, j] = [Math.floor(u), Math.floor(v)];
        f[y * n + x] = lerp(lerp(g(i, j), g(i + 1, j), ease(u - i)), lerp(g(i, j + 1), g(i + 1, j + 1), ease(u - i)), ease(v - j)) - 0.5;
      }
    const at = (i: number, j: number) => f[((j + n) % n) * n + ((i + n) % n)]!;
    return { f, x: Float32Array.from(f, (_, k) => (at((k % n) + 1, Math.floor(k / n)) - at((k % n) - 1, Math.floor(k / n))) * 16), y: Float32Array.from(f, (_, k) => (at(k % n, Math.floor(k / n) + 1) - at(k % n, Math.floor(k / n) - 1)) * 16) };
  }) as unknown as readonly [Wave, Wave]);
/** 金屬照到的攝影棚：上面亮、一條黑色地平線、下面反光，帶一點點藍紫；[高度, 紅, 綠, 藍] */
const SKY: readonly (readonly [number, ...Rgb])[] = [
  [-1, 246, 250, 255], [-0.66, 112, 131, 160], [-0.4, 176, 193, 217], [-0.12, 255, 255, 255], [0.08, 222, 232, 246], [0.17, 30, 37, 54],
  [0.27, 44, 54, 76], [0.4, 122, 138, 166], [0.56, 206, 218, 235], [0.72, 248, 251, 255], [0.87, 142, 157, 182], [1, 78, 90, 112],
];
let STUDIO: Uint8ClampedArray | undefined;
const studio = () => {
  if (STUDIO) return STUDIO;
  const n = 256;
  const o = new Uint8ClampedArray(n * n * 3);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const [u, v0] = [(i / (n - 1)) * 2 - 1, (j / (n - 1)) * 2 - 1];
      const v = clamp(v0 + 0.13 * Math.sin(u * 3.1) + 0.05 * u, -1, 1);
      let a = 0;
      while (a < SKY.length - 2 && v > SKY[a + 1]![0]) a++;
      const [p, q] = [SKY[a]!, SKY[a + 1]!];
      const m = smooth(0, 1, (v - p[0]) / (q[0] - p[0]));
      const lamp = smooth(0.2, 0.1, Math.hypot((u + 0.42) * 0.75, v0 + 0.5)) + 0.8 * smooth(0.13, 0.05, Math.hypot(u - 0.55, (v0 - 0.32) * 0.6));
      const w = Math.sin(u * 3.4 + v0 * 2.6);
      const k = (j * n + i) * 3;
      o[k] = lerp(p[1], q[1], m) + 14 * w + 160 * lamp;
      o[k + 1] = lerp(p[2], q[2], m) - 7 * w + 165 * lamp;
      o[k + 2] = lerp(p[3], q[3], m) + 12 * Math.cos(u * 2.7 - v0 * 3) + 170 * lamp;
    }
  return (STUDIO = o);
};
/** 詞講完才成形就來不及看：流進來加快 */
const POUR = 1.55;
const metal: WordFx = {
  body: (c, k, m) => {
    const { w, h } = k;
    const q = k.s / 198;
    const M = memo(k, 'metal', () => {
      const d = distance(ctxOf(k.fill, true).getImageData(0, 0, w, h).data, w, h);
      const deep = d.filter((v, i) => i % 5 === 0 && v > 1).sort();
      const core = k.solid.filter((_, i) => i % 7 === 0);
      const n = Math.max(18, Math.round((k.box.w / k.s) * 8));
      // 水銀珠：從四周流進筆畫
      const beads = Array.from({ length: core.length ? n : 0 }, (_, i) => {
        const [x1, y1] = core[Math.floor(((i + rnd(i)) / n) * core.length)]!;
        const a = rnd(i + 3) * TAU;
        const far = (80 + rnd(i + 5) * 140) * q;
        const r = (9.6 + rnd(i + 7) * 14.4) * q;
        const e = r + 6 * q;
        return { x1, y1, x0: clamp(x1 + Math.cos(a) * far, e, w - e), y0: clamp(y1 + Math.sin(a) * far * 0.42, e, h - e), r, at: rnd(i + 9) * 0.22 };
      });
      return { d, R: Math.max(5 * q, deep[Math.floor(deep.length * 0.93)] ?? 8 * q), beads, out: canvas(w, h), img: new ImageData(w, h), D: new Float32Array(w * h), F: new Float32Array(w * h), T: new Float32Array(w * h) };
    });
    // 時間太短就直接成形，不要還沒看清楚就換頁
    const p = m.still || m.left < 1.1 ? 99 : m.t * POUR;
    const { d, R, D, F, img } = M;
    const px = img.data;
    const [A, B] = waves();
    const sky = studio();
    const live = p < 1.15;
    const rim = k.s * 0.085;
    const ow = lerp(2.2 * q, rim, smooth(0.42, 0.95, p));
    const settle = live ? 12 * q * (1 - prog(p, 0.5, 0.9)) : 0;
    const flow = (v: number) => Math.floor(m.t * v);
    const [a1, a2, b1, b2] = [flow(46), flow(30), flow(24), flow(-38)];
    const [X, Y] = [Int32Array.from({ length: w }, (_, x) => Math.floor(x / q)), Int32Array.from({ length: h }, (_, y) => Math.floor(y / q))];
    // 筆畫從中心線往外長；最後表面還會微微起伏
    for (let y = 0; y < h; y++)
      for (let x = 0, i = y * w; x < w; x++, i++) {
        const v = d[i]!;
        if (!live && v < -rim - 14 * q) {
          D[i] = -99;
          continue;
        }
        const wob = B.f[(((Y[y]! + b2) & 255) << 8) + ((X[x]! + b1) & 255)]!;
        const grow = live ? out3(clamp((p - 0.12 - (wob + 0.5) * 0.34) / 0.42)) : 1;
        D[i] = Math.min(v, R * 1.25) - (1 - grow) * (R * 1.5 + 22 * q) + wob * (4 * q * clamp(v / R) + settle) - 0.4 * q;
      }
    if (live)
      for (const b of M.beads) {
        const e = smooth(0, 1, (p - b.at) / 0.55);
        const [bx, by] = [lerp(b.x0, b.x1, e), lerp(b.y0, b.y1, e)];
        const r = b.r * out3(clamp(p / 0.12)) * (1 - smooth(0.72, 1.12, p));
        if (r < 1) continue;
        const K = 18 * q;
        const z = r + K;
        for (let y = Math.max(0, Math.floor(by - z)); y < Math.min(h, by + z); y++)
          for (let x = Math.max(0, Math.floor(bx - z)); x < Math.min(w, bx + z); x++) {
            const i = y * w + x;
            const v = r - Math.hypot(x - bx, y - by);
            const near = Math.max(K - Math.abs(v - D[i]!), 0) / K; // 靠近就黏在一起
            D[i] = Math.max(v, D[i]!) + near * near * K * 0.25;
          }
      }
    // 圓鼓鼓的厚度
    for (let i = 0; i < D.length; i++) {
      const v = clamp(D[i]! / R);
      F[i] = R * Math.sqrt(v * (2 - v));
    }
    const soft = Math.max(1, Math.round(2 * q));
    soften(F, w, h, soft, M.T);
    soften(F, w, h, soft, M.T);
    const [tx, ty] = [0.24 * Math.sin(m.t * 1.15), -0.1 + 0.06 * Math.sin(m.t * 0.8 + 1)];
    const line0: Rgb = k.light ? [16, 24, 36] : [6, 8, 13];
    const dim = lerp(0.95, 0.45, smooth(0.45, 0.9, p));
    // 邊緣一圈暗暗的厚度；筆畫細的字這一圈要窄，不然整個字都是暗的
    const lip = Math.min(3.2 * q, R * 0.3);
    for (let y = 0; y < h; y++)
      for (let x = 0, i = y * w; x < w; x++, i++) {
        const o = i * 4;
        const v = D[i]!;
        if (v < -ow - 1) {
          px[o + 3] = 0;
          continue;
        }
        let [r, g, b] = line0;
        const on = clamp(v + 0.5);
        if (on > 0) {
          const w1 = (((Y[y]! + a2) & 255) << 8) + ((X[x]! + a1) & 255);
          const w2 = (((Y[y]! + b2) & 255) << 8) + ((X[x]! - b1) & 255);
          const nx = ((x ? F[i - 1]! : 0) - (x < w - 1 ? F[i + 1]! : 0)) * 0.5 + A.x[w1]! * 0.3 + B.x[w2]! * 0.38;
          const ny = ((y ? F[i - w]! : 0) - (y < h - 1 ? F[i + w]! : 0)) * 0.5 + A.y[w1]! * 0.3 + B.y[w2]! * 0.38;
          const n = 2 / (1 + nx * nx + ny * ny);
          const s = (Math.round((clamp(ny * n + ty, -1, 1) + 1) * 127.5) * 256 + Math.round((clamp(nx * n + tx, -1, 1) + 1) * 127.5)) * 3;
          const e = (dim + (1 - dim) * clamp(v / lip)) * on;
          [r, g, b] = [r * (1 - on) + sky[s]! * e, g * (1 - on) + sky[s + 1]! * e, b * (1 - on) + sky[s + 2]! * e];
        }
        px[o] = r;
        px[o + 1] = g;
        px[o + 2] = b;
        px[o + 3] = 255 * clamp(v + ow + 0.5);
      }
    ctxOf(M.out).putImageData(img, 0, 0);
    c.save();
    c.globalAlpha *= prog(m.t, 0, 0.05);
    c.shadowColor = 'rgba(0,0,0,.5)';
    c.shadowBlur = k.s * 0.13;
    c.shadowOffsetY = k.s * 0.07;
    c.drawImage(M.out, 0, 0);
    c.restore();
  },
  // 停住之後偶爾閃一下
  fly: (c, k, m) => {
    if (!k.rim.length) return;
    const U = unit(k);
    c.fillStyle = '#FFFFFF';
    c.shadowColor = '#CFE3FF';
    c.shadowBlur = 9 * U;
    for (let i = 0; i < 3; i++) {
      const u = m.t - 0.75 - i * 0.43;
      if (u < 0) continue;
      const n = Math.floor(u / 1.25);
      const p = (u % 1.25) / 0.42;
      if (p > 1) continue;
      const [x, y] = k.rim[Math.floor(rnd(i * 7 + n * 3 + 1) * k.rim.length)]!;
      const r = 19 * U * Math.sin(p * Math.PI);
      const turn = 0.12 + p * 0.3;
      trace(c, Array.from({ length: 8 }, (_, j) => {
        const a = (j / 8) * TAU + turn;
        const q = j % 2 ? r * 0.1 : j % 4 ? r * 0.6 : r;
        return [x + Math.cos(a) * q, y + Math.sin(a) * q] as Pt;
      }));
      c.fill();
    }
  },
};

export const WORD_FX: Record<WordFxAct, WordFx> = { shatter, fracture, impact, slice, burn, dust, freeze, glitch, metal };
