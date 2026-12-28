// 示意動畫（DESIGN.md 14.23）：畫面只看第幾格決定，手機 App、電腦共用。分三層，中間夾著去背的人：
//   back  背景和會動的東西（整張不透明）→ 人（person() 給位置）→ front 前面的矮牆（字幕放在牆上）
import type { StageArt, StageSpan } from '../../model/stage.ts';
import { type Ink, type Tones, drawArt } from './art.ts';
import { TAIWAN } from './taiwan.ts';

export interface StageLook { base: string; accent: string; alert: string; paper: string; family: string }
export type StageFace = { x: number; y: number; h: number } | null;
/** 加上那段時間臉在哪裡（畫面比例，鏡頭放大後的）、主畫面固定的縮放 */
export type StageView = StageSpan & { face: StageFace; scale: number };
/** 人在畫面的位置：原本的整個畫面縮到 z 倍、左上角放在 x、y（px）；k 是融進去的程度；r 是動畫從中間打開的半徑（px，null＝整個畫面） */
export interface StagePerson { x: number; y: number; z: number; k: number; r: number | null }

const W = 1080, H = 1920;
/** 矮牆的上緣：兩行字幕（中心在畫面高度 0.778）整個落在牆上，不蓋到人 */
export const STAGE_WALL = 1345;
const cl = (x: number) => Math.max(0, Math.min(1, x)), mix = (a: number, b: number, k: number) => a + (b - a) * k;
const out = (x: number) => 1 - (1 - cl(x)) ** 3, io = (x: number) => { const v = cl(x); return v * v * (3 - 2 * v); };
const back = (x: number) => { const v = cl(x), s = 1.9; return 1 + (s + 1) * (v - 1) ** 3 + s * (v - 1) ** 2; };
const seeded = (n: number) => { let s = (n * 7919 + 13) % 2147483647; return () => (s = (s * 16807) % 2147483647) / 2147483647; };

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
const hex = (v: number[]) => `#${v.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('')}`;
const blend = (a: string, b: string, k: number) => { const [x, y] = [rgb(a), rgb(b)]; return hex(x.map((v, i) => mix(v, y[i]!, cl(k)))); };
const fade = (h: string, a: number) => `rgba(${rgb(h).join()},${cl(a)})`;
const lum = (h: string) => { const [r, g, b] = rgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
function hsl(h: string) { const [r, g, b] = rgb(h).map((v) => v / 255) as [number, number, number], a = Math.max(r, g, b), i = Math.min(r, g, b), d = a - i, l = (a + i) / 2; return [d ? (a === r ? ((g - b) / d + 6) % 6 : a === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 : 230, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l] as const; }
function tone(h: number, s: number, l: number) { const f = (n: number) => { const k = (n + h / 30) % 12; return (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255; }; return hex([f(0), f(8), f(4)]); }

/** 品牌的深色＋強調色 → 整套色票 */
export function stageTones(k: StageLook): Tones {
  const [h, s0] = hsl(k.base), s = Math.max(0.16, Math.min(0.5, s0));
  // 強調色要夠亮，在深色上才看得到
  const [ah, as, al] = hsl(k.accent), sun = lum(k.accent) > 0.5 ? k.accent : tone(ah, Math.max(as, 0.5), Math.max(0.66, al));
  return { night: tone(h, s, 0.15), base: tone(h, s, 0.22), deep: tone(h, s * 0.72, 0.29), teal: tone(h, s * 0.66, 0.36), mid: tone(h, s * 0.6, 0.51), lite: tone(h, s * 0.78, 0.63), sun, side: blend(sun, tone(ah, 0.6, 0.2), 0.42), paper: k.paper, grey: tone(h, 0.12, 0.7), alert: k.alert, leaf: '#6E8F5E' };
}

/** 這一段要的地圖：經緯度 → 畫面，跟長寬比修正 */
const MAP = { x: 78, y: 300, s: 292, k: 0.917 };
const spot = (lon: number, lat: number): [number, number] => [MAP.x + (lon - 120.03) * MAP.k * MAP.s, MAP.y + (25.31 - lat) * MAP.s];
const OFF = [['連江縣', '馬祖', 344], ['金門縣', '金門', 474], ['澎湖縣', '澎湖', 604]] as const;

export function createStage(d: Omit<StageView, 'scale'>, look: StageLook) {
  const P = stageTones(look), N = d.end - d.start, map = d.kind === 'map', items = d.items, rnd = seeded(d.start + d.kind.length);
  // ── 人站哪裡：地圖在右下角，其他在中間下面。臉縮到固定大小，身體蓋到牆後面 ──
  const face = d.face ?? { x: 0.5, y: 0.42, h: 0.22 }, z = Math.max(0.34, Math.min(1.15, (map ? 280 : 250) / (face.h * H)));
  const px = (map ? 826 : 540) - face.x * W * z, py = Math.max((map ? 1050 : 1085) - face.y * H * z, STAGE_WALL + 34 - H * z);
  /** 頭頂（含頭髮）在哪裡：動畫的內容放在它上面 */
  const hair = py + (face.y - face.h * 0.95) * H * z;
  const area = { x: 60, y: 300, w: 960, h: Math.max(420, Math.min(hair - 34, 860) - 300) }, mx = area.x + area.w / 2;
  const leave = (f: number) => (d.cut ? 0 : io((f - (N - 11)) / 11));
  const person = (f: number): StagePerson => {
    const k = io((f - 2) / 12) * (1 - leave(f)), open = io(f / 9) * (1 - leave(f - 1));
    return { x: px * k, y: py * k, z: mix(1, z, k), k, r: open >= 1 ? null : open * 1320 };
  };

  const font = (s: number) => `900 ${s}px "${look.family}","Noto Sans TC","PingFang TC",sans-serif`;
  /** 牌子上的字：放不下就縮小 */
  const label = (c: Ink, t: string, x: number, y: number, size: number, max: number, fill: string, edge = P.night) => {
    c.font = font(size); const s = Math.min(size, (size * max) / Math.max(1, c.measureText(t).width));
    c.font = font(s); c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round'; c.strokeStyle = edge; c.lineWidth = s * 0.2; c.strokeText(t, x, y); c.fillStyle = fill; c.fillText(t, x, y); c.textAlign = 'start';
  };
  /** 有厚度的底板，圖畫在上面；lit 0 是還沒講到 */
  const plate = (c: Ink, x: number, y: number, s: number, k: number, lit: number, art?: StageArt, o: { dull?: boolean; turn?: number } = {}) => {
    if (k <= 0) return;
    const top = o.dull ? blend(P.teal, P.mid, 0.45) : blend(P.deep, P.sun, lit), side = o.dull ? P.deep : blend(P.night, P.side, lit), q = s / 2, d0 = s * 0.075;
    c.save(); c.translate(x, y); c.scale(k * (o.turn ?? 1), k);
    c.fillStyle = fade(P.night, 0.4); c.beginPath(); c.ellipse(0, q + d0 * 1.7, q * 0.86, d0 * 1.1, 0, 0, 7); c.fill();
    c.fillStyle = side; c.beginPath(); c.roundRect(-q, -q + d0, s, s, s * 0.17); c.fill();
    c.fillStyle = top; c.beginPath(); c.roundRect(-q, -q, s, s, s * 0.17); c.fill();
    if (art) { c.save(); c.scale(s / 290, s / 290); c.globalAlpha *= mix(0.32, 1, o.dull ? 1 : lit); drawArt(c, art, P, look.family); c.restore(); }
    c.restore();
  };
  /** 打勾、打叉的小圓章 */
  const badge = (c: Ink, x: number, y: number, r: number, k: number, ok: boolean) => {
    if (k <= 0) return;
    c.save(); c.translate(x, y); c.scale(k, k); c.fillStyle = P.night; c.beginPath(); c.arc(0, 0, r * 1.16, 0, 7); c.fill(); c.fillStyle = ok ? P.leaf : P.alert; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill();
    c.strokeStyle = P.paper; c.lineWidth = r * 0.3; c.lineCap = c.lineJoin = 'round'; c.beginPath();
    if (ok) { c.moveTo(-r * 0.45, r * 0.03); c.lineTo(-r * 0.1, r * 0.38); c.lineTo(r * 0.48, -r * 0.34); } else { c.moveTo(-r * 0.36, -r * 0.36); c.lineTo(r * 0.36, r * 0.36); c.moveTo(r * 0.36, -r * 0.36); c.lineTo(-r * 0.36, r * 0.36); }
    c.stroke(); c.restore();
  };
  const burst = (c: Ink, x: number, y: number, r: number, k: number, color = P.sun) => {
    if (k <= 0 || k >= 1) return;
    c.save(); c.strokeStyle = fade(color, 1 - k); c.lineWidth = 11 * (1 - k * 0.5); c.lineCap = 'round';
    for (let i = 0; i < 14; i++) { const a = (i / 14) * 6.283 + 0.2, a0 = r * mix(0.7, 1.12, out(k)), a1 = r * mix(0.8, 1.42 + (i % 2) * 0.12, out(k)); c.beginPath(); c.moveTo(x + Math.cos(a) * a0, y + Math.sin(a) * a0); c.lineTo(x + Math.cos(a) * a1, y + Math.sin(a) * a1); c.stroke(); }
    c.restore();
  };

  /**
   * 不會動的部分先畫成一張底圖，內容變了才重畫（手機一格一格畫，差好幾倍）。
   * iPhone 的畫布偶爾會畫錯（邊緣差一點），底圖一錯，後面幾十格都跟著錯：畫到兩次一模一樣才收
   */
  const baked = () => {
    let was = '', cv: HTMLCanvasElement | undefined, q: Ink | undefined;
    return (key: string, paint: (c: Ink) => void) => {
      if (!cv) { cv = Object.assign(document.createElement('canvas'), { width: W, height: H }); q = cv.getContext('2d', { willReadFrequently: true })!; }
      if (was !== key) {
        was = key;
        const once = () => { q!.setTransform(1, 0, 0, 1, 0, 0); q!.clearRect(0, 0, W, H); paint(q!); return new Uint32Array(q!.getImageData(0, 0, W, H).data.buffer); };
        for (let a = once(), n = 0; n < 4; n++) { const b = once(); if (a.every((v, i) => v === b[i])) break; a = b; }
      }
      return cv;
    };
  };

  // ── 背景 ──
  const stars = Array.from({ length: 46 }, () => [rnd() * W, rnd() * 1400, 1 + rnd() * 2.4, rnd() * 6.3] as const);
  const blocks = Array.from({ length: 13 }, (_, i) => [i * 88 - 20, 60 + rnd() * 190] as const);
  const still = baked();
  const sky = (cc: Ink, f: number) => {
    cc.drawImage(still('sky', (c) => {
    const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, P.night); g.addColorStop(0.45, P.base); g.addColorStop(1, P.teal); c.fillStyle = g; c.fillRect(0, 0, W, H);
    if (!map) { // 主角後面一圈柔光，遠處一排房子
      const y = area.y + area.h / 2, q = c.createRadialGradient(mx, y, 30, mx, y, 640); q.addColorStop(0, fade(P.mid, 0.75)); q.addColorStop(1, fade(P.mid, 0)); c.fillStyle = q; c.fillRect(0, 0, W, 1400);
      c.fillStyle = fade(P.deep, 0.8); for (const [x, h] of blocks) c.fillRect(x, STAGE_WALL - h, 72, h);
    }
    }), 0, 0);
    for (const [x, y, r, p] of stars) { cc.fillStyle = fade(P.paper, 0.22 + 0.22 * Math.sin(p + f * 0.12)); cc.beginPath(); cc.arc(x, y, r, 0, 7); cc.fill(); }
  };

  // ── 台灣地圖 ──
  const isle = () => {
    const path = (rings: number[][], at: (lon: number, lat: number) => [number, number]) => { const q = new Path2D(); for (const r of rings) { for (let i = 0; i < r.length; i += 2) { const [x, y] = at(118 + r[i]! / 1000, 21 + r[i + 1]! / 1000); if (i) q.lineTo(x, y); else q.moveTo(x, y); } q.closePath(); } return q; };
    const off = new Set<string>(OFF.map((x) => x[0])), whole = new Path2D();
    /** 每個縣市什麼時候亮：講到全部就由北往南掃 */
    const lit = (name: string, lat: number) => { const i = items.find((x) => x.counties?.includes(name)); if (!i) return Infinity; return i.at + (i.counties!.length > 6 ? ((25.1 - lat) / 3.1) * 24 : 0); };
    const land = Object.entries(TAIWAN).filter(([n]) => !off.has(n)).map(([name, rings]) => {
      const big = [...rings].sort((a, b) => b.length - a.length)[0]!, n = big.length / 2, mean = (o: number) => big.reduce((s, v, i) => (i % 2 === o ? s + v : s), 0) / n / 1000;
      const q = path(rings, spot), lat = 21 + mean(1); whole.addPath(q);
      return { name, path: q, mid: spot(118 + mean(0), lat), at: lit(name, lat) };
    });
    const islands = OFF.map(([name, text, y], i) => {
      const rings = TAIWAN[name]!, v = rings.flat(), xs = v.filter((_, k) => k % 2 === 0), ys = v.filter((_, k) => k % 2), [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], s = 58 / Math.max((x1 - x0) * MAP.k, y1 - y0);
      return { text, x: 92, y, at: lit(name, 25) + i * 3, path: path(rings, (lon, lat) => [((lon - 118) * 1000 - (x0 + x1) / 2) * MAP.k * s, -((lat - 21) * 1000 - (y0 + y1) / 2) * s]) };
    });
    const T: [StageArt | 'peak', number, number, number][] = [['house', 121.75, 25.0, 0.2], ['office', 121.5, 25.03, 0.34], ['office', 121.2, 24.92, 0.25], ['house', 120.95, 24.7, 0.22], ['house', 120.78, 24.42, 0.2], ['office', 120.64, 24.15, 0.27], ['house', 120.48, 23.95, 0.2], ['tree', 121.2, 24.45, 0.21], ['tree', 120.98, 24.05, 0.24], ['peak', 120.95, 23.42, 1], ['house', 120.4, 23.62, 0.2], ['house', 120.3, 23.35, 0.2], ['house', 120.2, 22.98, 0.23], ['office', 120.38, 22.68, 0.32], ['house', 121.6, 23.92, 0.22], ['tree', 121.32, 23.52, 0.2], ['house', 121.1, 22.82, 0.2], ['tree', 120.75, 22.2, 0.2], ['house', 120.6, 22.5, 0.2]];
    const first = items[0]!.at, wide = items.some((x) => (x.counties?.length ?? 0) > 6);
    const things = T.map(([a, lon, lat, s]) => ({ a, s, p: spot(lon, lat), at: Math.max(6, first + ((25.1 - lat) / 3.1) * 24 + 4) })).sort((a, b) => a.p[1] - b.p[1]);
    // 地名牌：插在縣市上面；靠太近的往上讓
    const flags: { text: string; x: number; y: number; at: number; tip: [number, number] }[] = [];
    if (items.some((x) => x.counties && x.counties.length <= 6)) for (const i of items) {
      if (!i.counties || i.counties.length > 6) continue;
      const on = land.filter((g) => i.counties!.includes(g.name)); if (!on.length) continue;
      const tip: [number, number] = [on.reduce((s, g) => s + g.mid[0], 0) / on.length, on.reduce((s, g) => s + g.mid[1], 0) / on.length];
      let y = tip[1] - 96; for (const q of [...flags].sort((a, b) => b.y - a.y)) if (Math.abs(q.x - tip[0]) < 210 && Math.abs(q.y - y) < 84) y = q.y - 84;
      flags.push({ text: i.text ?? i.place!, x: Math.max(130, Math.min(560, tip[0])), y: Math.max(330, y), at: i.at, tip });
    }
    const lens = items.filter((x) => x.art), ground = baked(), top = baked(), ZOOM = 1.03;
    /** 底圖用放大後的尺寸畫，貼回去才清楚；原點在 (370, 840) */
    const stamp = (c: Ink, sheet: HTMLCanvasElement) => { c.save(); c.translate(370, 840); c.scale(1 / ZOOM, 1 / ZOOM); c.translate(-370, -840); c.drawImage(sheet, 0, 0); c.restore(); };
    const big = (paint: (q: Ink) => void) => (q: Ink) => { q.save(); q.translate(370, 840); q.scale(ZOOM, ZOOM); q.translate(-370, -840); q.lineJoin = 'round'; paint(q); q.restore(); };
    return (c: Ink, f: number) => {
      const u = back((f - 5) / 15), hit = Math.max(...lens.slice(1).map((x) => (f >= x.at ? 1 - (f - x.at) / 9 : 0)), 0), bump = hit > 0 ? Math.sin((1 - hit) * Math.PI * 2) * hit * 7 : 0;
      c.save(); c.translate(370, 840 + mix(520, 0, u) + bump); const zz = mix(1, 1.03, f / N); c.scale(zz, zz); c.translate(-370, -840); c.globalAlpha = cl((f - 4) / 6);
      c.lineJoin = 'round'; stamp(c, ground('sea', big((q) => { for (const [w, a] of [[190, 0.07], [124, 0.09], [62, 0.13]] as const) { q.strokeStyle = fade(P.lite, a); q.lineWidth = w; q.stroke(whole); } })));
      for (const s of items) { const k = (f - s.at) / 20; if (s.counties && s.counties.length > 6 && k > 0 && k < 1) { c.strokeStyle = fade(P.sun, 0.26 * (1 - k)); c.lineWidth = 20 + 240 * out(k); c.stroke(whole); } }
      const on = (at: number) => out((f - at) / 7);
      // 縣市正在變色、房子正在冒出來才一格一格畫；都停了就用底圖
      const moving = land.some((g) => f > g.at && f < g.at + 14) || (wide && things.some((q) => f < q.at + 10 && f > first));
      const isleAt = (c: Ink) => {
      for (let dy = 26; dy > 0; dy -= 2) { c.save(); c.translate(0, dy); for (const g of land) { c.fillStyle = blend(P.night, P.side, on(g.at)); c.fill(g.path); } c.restore(); }
      for (const g of land) { const k = on(g.at), fl = k * (1 - cl((f - g.at - 3) / 9)); c.fillStyle = blend(blend(P.mid, P.sun, k), '#FFFFFF', (Number.isFinite(g.at) ? fl : 0) * 0.75); c.fill(g.path); }
      c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 2.2; for (const g of land) c.stroke(g.path);
      if (wide) for (const q of things) {
        if (f <= q.at) continue;
        const k = back((f - q.at) / 9); c.save(); c.translate(q.p[0], q.p[1]); c.fillStyle = fade(P.night, 0.24); c.beginPath(); c.ellipse(0, 1, q.a === 'peak' ? 70 : 25, 6, 0, 0, 7); c.fill();
        if (q.a === 'peak') { c.scale(1, k); for (const [x, w, h, col] of [[-36, 42, 62, P.mid], [38, 40, 68, P.mid], [0, 54, 102, P.teal]] as const) { c.fillStyle = col; c.beginPath(); c.moveTo(x - w, 0); c.lineTo(x, -h); c.lineTo(x + w, 0); c.fill(); c.fillStyle = P.paper; c.beginPath(); c.moveTo(x - w * 0.36, -h * 0.64); c.lineTo(x, -h); c.lineTo(x + w * 0.36, -h * 0.64); c.lineTo(x + w * 0.12, -h * 0.55); c.lineTo(x, -h * 0.66); c.lineTo(x - w * 0.14, -h * 0.54); c.fill(); } }
        else { c.scale(q.s * mix(1.35, 1, cl(k)), q.s * k); c.translate(0, -100); drawArt(c, q.a, P, look.family); }
        c.restore();
      }
      };
      if (moving) isleAt(c); else stamp(c, top(land.map((g) => (f > g.at ? 1 : 0)).join('') + (f > first), big(isleAt)));
      for (const q of [...flags].sort((a, b) => a.y - b.y)) {
        const k = back((f - q.at - 4) / 9); if (f <= q.at + 4) continue;
        c.save(); c.strokeStyle = P.paper; c.lineWidth = 6; c.lineCap = 'round'; c.beginPath(); c.moveTo(q.tip[0], q.tip[1]); c.lineTo(q.x, mix(q.tip[1], q.y, cl(k))); c.stroke(); c.fillStyle = P.alert; c.beginPath(); c.arc(q.tip[0], q.tip[1], 11, 0, 7); c.fill();
        c.translate(q.x, q.y); c.scale(k, k); c.font = font(42); const w = c.measureText(q.text).width + 44; c.fillStyle = P.night; c.beginPath(); c.roundRect(-w / 2, -34, w, 68, 16); c.fill(); c.fillStyle = P.paper; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(q.text, 0, 2); c.restore();
      }
      c.restore();
      for (const q of islands) {
        if (f <= q.at || !Number.isFinite(q.at)) continue;
        const k = back((f - q.at) / 9); c.save(); c.translate(q.x, q.y); c.scale(k, k); c.setLineDash([7, 8]); c.strokeStyle = fade(P.sun, 0.75); c.lineWidth = 2.5; c.beginPath(); c.arc(0, 0, 42, 0, 7); c.stroke(); c.setLineDash([]);
        c.lineJoin = 'round'; c.lineWidth = 4; c.fillStyle = c.strokeStyle = P.side; c.translate(0, 5); c.fill(q.path); c.stroke(q.path); c.translate(0, -5); c.fillStyle = c.strokeStyle = P.sun; c.fill(q.path); c.stroke(q.path);
        c.font = font(33); c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = P.paper; c.fillText(q.text, 0, 64); c.restore();
      }
      // 圓窗：放大看這裡有什麼，講到下一樣就換
      const cur = lens.filter((x) => f > x.at).at(-1); if (!cur) return;
      const k = back((f - lens[0]!.at) / 11), sw = lens[0] === cur ? 1 : back((f - cur.at) / 10), X = 842, Y = 490, R = 178, [tx, ty] = spot(121.3, 24.75);
      c.save(); c.globalAlpha = cl(k); c.fillStyle = fade(P.sun, 0.3); c.beginPath(); c.moveTo(tx, ty); c.lineTo(mix(tx, X - 150, cl(k)), mix(ty, Y - 118, cl(k))); c.lineTo(mix(tx, X - 120, cl(k)), mix(ty, Y + 148, cl(k))); c.fill(); c.restore();
      c.save(); c.translate(X, Y); c.scale(k, k); c.fillStyle = fade(P.night, 0.35); c.beginPath(); c.arc(0, 14, R + 12, 0, 7); c.fill();
      c.save(); c.beginPath(); c.arc(0, 0, R, 0, 7); c.clip(); const g = c.createLinearGradient(0, -R, 0, R); g.addColorStop(0, P.mid); g.addColorStop(1, P.lite); c.fillStyle = g; c.fillRect(-R, -R, 2 * R, 2 * R);
      for (let i = 0; i < 7; i++) { c.fillStyle = fade(P.teal, 0.42); c.fillRect(-R + i * 56, 34 + ((i * 37) % 5) * 12, 50, 120); } c.fillStyle = P.deep; c.fillRect(-R, 118, 2 * R, 90);
      c.save(); c.translate(0, 120); c.scale(mix(1.25, 1, cl(sw)) * 1.12, 1.12 * sw); c.translate(0, -100); drawArt(c, cur.art!, P, look.family); c.restore(); c.restore();
      c.strokeStyle = P.sun; c.lineWidth = 11; c.beginPath(); c.arc(0, 0, R, 0, 7); c.stroke(); c.restore();
      if (cur !== lens[0]) burst(c, X, Y, R * 0.98, (f - cur.at) / 12);
      if (cur.text) { c.save(); c.globalAlpha = cl((f - lens[0]!.at - 4) / 5); label(c, cur.text, X, Y + R + 42, 48, 380, P.paper); c.restore(); }
    };
  };

  /** 每一項排在哪裡：一排放得下就一排，不然兩排 */
  const cells = (n: number, gap: number, max: number) => {
    const rows = n > 4 ? 2 : 1, per = Math.ceil(n / rows), text = 74, s = Math.min(max, (area.w - gap * (per - 1)) / per, area.h / rows - text - 34), step = s + text + 34, y0 = area.y + (area.h - step * rows) / 2 + s / 2 + 6;
    return Array.from({ length: n }, (_, i) => { const r = Math.floor(i / per), k = Math.min(per, n - r * per), q = i - r * per; return { x: mx + (q - (k - 1) / 2) * (s + gap), y: y0 + r * step, s }; });
  };
  const list = () => { const at = cells(items.length, items.length === 4 ? 30 : 44, 300); return (c: Ink, f: number) => items.forEach((i, n) => {
    const { x, y, s } = at[n]!, t = f - i.at, k = back(t / 9), no = i.ok === false; if (t <= 0) return;
    burst(c, x, y, s * 0.62, t / 12, no ? P.alert : P.sun); plate(c, x, y, s, k, 1, i.art, { dull: no }); badge(c, x + s * 0.44, y - s * 0.44, s * 0.15, i.ok === undefined ? 0 : back((t - 7) / 8), !no);
    c.save(); c.globalAlpha = cl((t - 3) / 5); label(c, i.text!, x, y + s / 2 + 62, 52, s + 36, no ? P.grey : P.paper); c.restore();
  }); };
  const flow = () => { const n = items.length, at = cells(n, n > 3 ? 72 : n > 2 ? 86 : 150, 290), two = at[0]!.y !== at.at(-1)!.y; return (c: Ink, f: number) => {
    // 箭頭先畫好暗的，講到下一步才亮著流過去
    for (let i = 0; i < n - 1; i++) {
      const a = at[i]!, b = at[i + 1]!, turn = two && a.y !== b.y, go = io((f - items[i + 1]!.at + 8) / 10), show = cl((f - 6 - i * 3) / 6), [x0, y0, x1, y1] = turn ? [a.x - a.s * 0.5, a.y + a.s / 2 + 110, b.x + b.s * 0.5, b.y - b.s / 2 - 10] : [a.x + a.s / 2 + 14, a.y, b.x - b.s / 2 - 14, b.y];
      const ang = Math.atan2(y1 - y0, x1 - x0), draw = (k: number, col: string, w: number) => { const X = mix(x0, x1, k), Y = mix(y0, y1, k); c.strokeStyle = c.fillStyle = col; c.lineWidth = w; c.lineCap = 'round'; c.beginPath(); c.moveTo(x0, y0); c.lineTo(X - Math.cos(ang) * 14, Y - Math.sin(ang) * 14); c.stroke(); c.save(); c.translate(X, Y); c.rotate(ang); c.beginPath(); c.moveTo(6, 0); c.lineTo(-22, -21); c.lineTo(-22, 21); c.fill(); c.restore(); };
      if (show > 0) { c.save(); c.globalAlpha = show; draw(1, P.teal, 13); c.restore(); } if (go > 0.25) draw(go, P.sun, 13);
    }
    items.forEach((i, k) => { const { x, y, s } = at[k]!, t = f - i.at, pop = back((f - 4 - k * 3) / 9), beat = t > 0 && t < 10 ? 1 + Math.sin((t / 10) * Math.PI) * 0.1 : 1; if (f <= 4 + k * 3) return; burst(c, x, y, s * 0.62, t / 12); plate(c, x, y, s, pop * beat, out(t / 6), i.art); c.save(); c.globalAlpha = mix(0.45, 1, cl(t / 5)) * cl((f - 7 - k * 3) / 5); label(c, i.text!, x, y + s / 2 + 62, 52, s + (n > 3 ? 44 : n > 2 ? 60 : 120), P.paper); c.restore(); });
  }; };
  const change = () => { const [a, b] = items as [StageSpan['items'][0], StageSpan['items'][0]], s = Math.min(400, area.h - 120), y = area.y + (area.h - 110) / 2 + 4; return (c: Ink, f: number) => {
    const t = f - b.at, k = back((f - Math.min(a.at, 6)) / 10), turn = cl((t + 4) / 8), now = turn > 0.5, sway = now ? 0 : Math.sin(f * 0.35) * 0.012 * cl((f - 14) / 10);
    c.save(); c.translate(mx, y); c.rotate(sway); c.translate(-mx, -y); burst(c, mx, y, s * 0.62, t / 14); plate(c, mx, y, s, k * (t > 2 ? 1 + 0.06 * Math.sin(cl((t - 2) / 9) * Math.PI) : 1), 1, now ? b.art : a.art, { dull: !now, turn: Math.max(0.03, Math.abs(Math.cos(turn * Math.PI))) }); c.restore();
    if (b.ok !== false) badge(c, mx + s * 0.46, y - s * 0.46, s * 0.13, back((t - 9) / 8), true);
    const word = now ? b.text : a.text; if (word) { c.save(); c.globalAlpha = cl(now ? t / 5 : (f - 9) / 5); label(c, word, mx, y + s / 2 + 74, 66, 860, now ? P.sun : P.grey); c.restore(); }
    // 兩邊的箭頭：從舊的往新的掃過去
    if (t > 0 && t < 16) { c.save(); c.globalAlpha = 1 - t / 16; c.strokeStyle = P.sun; c.lineWidth = 10; c.lineCap = 'round'; for (let i = 0; i < 6; i++) { const Y = y - s * 0.42 + i * s * 0.17, X = mx - s * 0.9 + out(t / 12) * s * 1.6 + (i % 3) * 40; c.beginPath(); c.moveTo(X - 110, Y); c.lineTo(X, Y); c.stroke(); } c.restore(); }
  }; };
  const pile = () => {
    // 一欄一欄疊上去，中間的欄被人擋住也沒關係；越掉越快
    const cols = 6, w = W / cols, n = 34, from = items[0]!.at, till = Math.max(from + 40, Math.min(N - 14, (items[1]?.at ?? N) + 8)), tops = Array.from({ length: cols }, () => STAGE_WALL + 10);
    const all = Array.from({ length: n }, (_, i) => { let k = Math.floor(rnd() * cols); if (tops[k]! < area.y + 330) k = tops.indexOf(Math.max(...tops)); const size = 150 + rnd() * 34, y = tops[k]! - size * 0.36; tops[k]! -= size * 0.62; return { x: (k + 0.5) * w + (rnd() - 0.5) * 34, y, size, a: (rnd() - 0.5) * 0.62, at: from + (till - from) * (i / n) ** 0.72 }; });
    return (c: Ink, f: number) => {
      for (const q of all) { const t = f - q.at; if (t <= 0) continue; const k = cl(t / 9), y = mix(-140, q.y, k * k), sq = t > 9 && t < 15 ? Math.sin(((t - 9) / 6) * Math.PI) * 0.12 : 0; c.save(); c.translate(q.x, y + q.size * 0.3); c.rotate(q.a * mix(2.2, 1, k)); c.scale(1 + sq, 1 - sq); plate(c, 0, -q.size * 0.3, q.size, 1, 1, items[0]!.art); c.restore(); }
      const head = f < (items[1]?.at ?? Infinity) ? items[0]! : items[1]!, t = f - head.at; if (head.text && t > 0) { const k = back(t / 9); c.save(); c.translate(mx, area.y + 78); c.scale(k, k); c.font = font(head === items[1] ? 104 : 76); const tw = Math.min(900, c.measureText(head.text).width) + 76; c.fillStyle = head === items[1] ? P.alert : P.night; c.beginPath(); c.roundRect(-tw / 2, -78, tw, 156, 30); c.fill(); label(c, head.text, 0, 4, head === items[1] ? 104 : 76, tw - 70, P.paper, head === items[1] ? P.alert : P.night); c.restore(); }
    };
  };
  const grow = () => {
    const col = d.down ? P.alert : P.sun, side = blend(col, P.night, 0.42), n = 5, gap = 34, bw = 112, base = area.y + area.h - 26, room = area.h - 210, x0 = mx - ((n - 1) * (bw + gap)) / 2, lv = Array.from({ length: n }, (_, i) => { const k = i / (n - 1), u = d.down ? 1 - k : k; return 0.16 + 0.84 * u ** 1.5; }), from = items[0]!.at, step = Math.max(4, Math.min(9, ((items[1]?.at ?? N - 24) - from) / n));
    return (c: Ink, f: number) => {
      c.fillStyle = P.lite; c.beginPath(); c.roundRect(x0 - bw, base, (n - 1) * (bw + gap) + bw * 2, 12, 6); c.fill();
      lv.forEach((v, i) => { const h = room * v * back((f - from - i * step) / 10); if (h <= 2) return; const x = x0 + i * (bw + gap) - bw / 2; c.fillStyle = i === n - 1 ? side : blend(side, P.night, 0.35); c.fillRect(x + 14, base - h + 12, bw, h - 12); c.fillStyle = i === n - 1 ? col : blend(col, P.mid, 0.5); c.beginPath(); c.roundRect(x, base - h, bw, h, [16, 16, 0, 0]); c.fill(); });
      const u = io((f - from - 6) / (step * n)); if (u > 0) { c.save(); c.strokeStyle = c.fillStyle = P.paper; c.lineWidth = 15; c.lineCap = c.lineJoin = 'round'; const pt = (i: number) => [x0 + i * (bw + gap), base - room * lv[i]! - 58] as const, m = u * (n - 1); c.beginPath(); let X = 0, Y = 0, a = 0; for (let i = 0; i <= Math.min(n - 1, Math.ceil(m)); i++) { const p = pt(i), q = i > 0 ? pt(i - 1) : p, k = cl(m - (i - 1)); X = i ? mix(q[0], p[0], k) : p[0]; Y = i ? mix(q[1], p[1], k) : p[1]; if (i) a = Math.atan2(p[1] - q[1], p[0] - q[0]); c.lineTo(X, Y); } c.stroke(); c.translate(X, Y); c.rotate(a); c.beginPath(); c.moveTo(36, 0); c.lineTo(-14, -31); c.lineTo(-14, 31); c.fill(); c.restore(); }
      const side0 = d.down ? 1 : -1, x = mx + side0 * 190; items.forEach((i, k) => { const t = f - i.at; if (t <= 0) return; const big = k === 1, s = back(t / 9); c.save(); c.translate(x, area.y + (big ? 176 : 50)); c.scale(s, s); label(c, i.text!, 0, 0, big ? 128 : 66, 540, big ? col : P.paper); c.restore(); });
    };
  };
  let show: ((c: Ink, f: number) => void) | undefined;

  return {
    person,
    back: (c: Ink, f: number) => { c.save(); sky(c, f); (show ??= { map: isle, list, flow, change, pile, grow }[d.kind]())(c, f); c.restore(); },
    front: (c: Ink, f: number) => {
      const p = person(f), up = out((f - 2) / 11) * (1 - leave(f)), y = mix(H + 40, STAGE_WALL, up);
      c.save();
      if (p.r !== null && f < 12) { c.strokeStyle = P.sun; c.lineWidth = 26 * (1 - f / 12) + 6; c.beginPath(); c.arc(W * 0.52, H * 0.42, p.r, 0, 7); c.stroke(); }
      if (y < H) {
        c.fillStyle = P.teal; c.fillRect(0, y, W, H - y); c.fillStyle = P.deep;
        for (let r = 0; r < 10; r++) { const Y = y + 26 + r * 50; c.fillRect(0, Y + 46, W, 4); for (let q = -1; q < 8; q++) c.fillRect(q * 154 + (r % 2 ? 77 : 0), Y, 4, 48); }
        const g = c.createLinearGradient(0, y, 0, y + H - STAGE_WALL); g.addColorStop(0, fade(P.base, 0.15)); g.addColorStop(1, fade(P.base, 0.85)); c.fillStyle = g; c.fillRect(0, y, W, H - y);
        c.fillStyle = P.lite; c.fillRect(0, y - 4, W, 30); c.fillStyle = blend(P.lite, P.paper, 0.35); c.fillRect(0, y - 4, W, 8);
      }
      c.restore();
    },
    /** 內容的下緣（人的頭頂上面）；檢查用 */
    area, hair,
  };
}
