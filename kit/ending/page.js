// 在瀏覽器裡跑的部分：用 studio 同一份片尾引擎畫專屬片尾、量每一樣字。由 kit/render-ending.mjs 開起來，這個頁面不能連外。
import { createEnding } from '/engine.js';

const S = 0.5, W = 1080 * S, H = 1920 * S, FPS = 30;
const sheet = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const cv = sheet(W, H), c = cv.getContext('2d', { willReadFrequently: true });
let D, images, heard = null, now = '', icon = false, muted = '', silent = '';

// 記下正在畫哪一樣。muted：那一樣整個不畫；silent：那一樣的字不畫。拿來比「有它、沒有它」差多少，就知道看不看得清楚、有沒有被蓋住
globalThis.__wrap = (E) => new Proxy(E, { get: (o, k) => {
  if (k === 'part') return (n, f) => { if (n !== muted) o.part(n, () => { const was = now; now = n; try { f(); } finally { now = was; } }); };
  if (k === 'lineIcon') return (...a) => { icon = true; try { o.lineIcon(...a); } finally { icon = false; } };   // 圖示裡的「LINE」不是字
  return Reflect.get(o, k);
} });
const fillText = CanvasRenderingContext2D.prototype.fillText;
CanvasRenderingContext2D.prototype.fillText = function (s, ...a) {
  if (this === c && !icon) {
    if (silent && now === silent) return undefined;
    if (heard) { const m = this.getTransform(); heard.push({ s: String(s), px: (parseFloat(/([\d.]+)px/.exec(this.font)?.[1]) * Math.hypot(m.c, m.d)) / S }); }
  }
  return fillText.call(this, s, ...a);
};

const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('logo 圖打不開')); i.src = src; });
/** 測試用的假 logo：形狀和真的差很多，看換 logo 會不會跟著換 */
function fakeLogo(kind, color) {
  const [w, h] = kind === 'tall' ? [600, 640] : [1200, 300], x = sheet(w, h), g = x.getContext('2d');
  g.fillStyle = color;
  if (kind === 'tall') { g.beginPath(); g.arc(300, 230, 220, 0, 7); g.fill(); g.fillRect(60, 500, 480, 130); } else { for (let i = 0; i < 5; i++) g.fillRect(20 + i * 240, i % 2 ? 60 : 20, 190, 230); }
  return x;
}
const fake = (kind, col) => ({ dark: fakeLogo(kind, col.ink), light: fakeLogo(kind, '#FFFFFF') });

export async function boot(data) {
  D = data;
  for (const [family, file, weight] of D.fonts) { const f = new FontFace(family, `url(${file})`, { weight }); document.fonts.add(await f.load()); }
  images = { dark: await load('/logo-dark'), light: await load('/logo-light') };
  return true;
}
const build = (v) => createEnding({ width: W, height: H, act: 'own', font: 'sans', family: D.family, latin: D.latin, at: D.at, code: `E = __wrap(E); ${D.code}`, say: v.say, ...(v.ask && { ask: v.ask }), colors: v.colors, logo: v.logo ?? images });
const paint = (draw, t, part) => { c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.shadowColor = 'transparent'; c.clearRect(0, 0, W, H); c.save(); draw(c, t, part); c.restore(); };
const pixels = () => c.getImageData(0, 0, W, H).data;
const end = () => D.seconds - 1 / FPS;

/** 某一樣的範圍；字只算字本身，不算底板和圖示 */
function mask(draw, t, part, listen) {
  heard = listen ? [] : null;
  paint(draw, t, part);
  const said = heard; heard = null;
  const d = pixels(), m = new Uint8Array(W * H);
  let bare = null;
  if (part !== 'logo') { silent = part; paint(draw, t, part); silent = ''; bare = pixels(); }
  let n = 0, x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let i = 0; i < m.length; i++) {
    const j = i * 4;
    if (d[j + 3] <= 100 || (bare && Math.abs(d[j] - bare[j]) + Math.abs(d[j + 1] - bare[j + 1]) + Math.abs(d[j + 2] - bare[j + 2]) + Math.abs(d[j + 3] - bare[j + 3]) < 90)) continue;
    const x = i % W, y = (i / W) | 0; m[i] = 1; n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { m, n, box: n ? [x0 / W, y0 / H, (x1 + 1) / W, (y1 + 1) / H] : null, said };
}
const lum = (r, g, b) => { const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
/** 這一樣和它底下的對比：中位數，還有多少比例看得到（被蓋住、和底色一樣就看不到） */
function contrast(draw, t, part, m) {
  paint(draw, t); const a = pixels();
  if (part === 'logo') muted = part; else silent = part;
  paint(draw, t); muted = silent = ''; const b = pixels();
  const all = []; let seen = 0;
  for (let i = W + 1; i < m.length - W - 1; i += 3) {
    if (!m[i] || !m[i - 1] || !m[i + 1] || !m[i - W] || !m[i + W]) continue;   // 邊緣是半透明的，不算
    const j = i * 4, [p, q] = [lum(a[j], a[j + 1], a[j + 2]), lum(b[j], b[j + 1], b[j + 2])], k = (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05);
    all.push(k); if (k > 1.35 || Math.abs(a[j] - b[j]) + Math.abs(a[j + 1] - b[j + 1]) + Math.abs(a[j + 2] - b[j + 2]) > 90) seen++;
  }
  all.sort((x, y) => x - y);
  return { mid: all[all.length >> 1] ?? 0, seen: all.length ? seen / all.length : 0 };
}
/** 站定之後有多少比例被別的東西蓋住：單獨畫的顏色、整個畫面的顏色、拿掉它的畫面，三個一起比（顏色本來就和底色一樣的不算蓋住） */
function covered(draw, t, part, m) {
  paint(draw, t, part); const own = pixels();
  paint(draw, t); const a = pixels();
  if (part === 'logo') muted = part; else silent = part;
  paint(draw, t); muted = silent = ''; const b = pixels();
  const far = (p, q, j) => Math.abs(p[j] - q[j]) + Math.abs(p[j + 1] - q[j + 1]) + Math.abs(p[j + 2] - q[j + 2]);
  let n = 0, hid = 0;
  for (let i = 0; i < m.length; i += 2) { const j = i * 4; if (!m[i] || own[j + 3] < 250) continue; n++; if (far(a, b, j) < 12 && far(a, own, j) > 60) hid++; }
  return n ? hid / n : 0;
}
const cells = (m) => { const out = new Set(); for (let i = 0; i < m.length; i++) if (m[i]) out.add(((i / W / 4) | 0) * 1000 + (((i % W) / 4) | 0)); return out; };

/** 一種情況（真的品牌、短的話、長的話…）全部量一次 */
export function measure(v) {
  const logo = v.fake ? fake(v.fake, v.colors) : undefined, draw = build({ ...v, logo }), parts = ['logo', ...(v.say ? ['say'] : []), ...(v.ask ? ['ask'] : []), ...(v.ask?.small ? ['sub'] : [])];
  const t0 = performance.now(); let n = 0;
  for (let t = 0; t < D.seconds; t += v.step) { try { paint(draw, t); c.getImageData(0, 0, 1, 1); } catch (e) { return { error: `第 ${t.toFixed(1)} 秒出錯：${e.message}` }; } n++; }
  const ms = (performance.now() - t0) / n;
  // 0.5 秒以後要蓋滿整個畫面，不然會看到影片最後一格
  const holes = [0.5, D.seconds / 2, end()].filter((t) => { paint(draw, t); const d = pixels(); for (let i = 3; i < d.length; i += 4 * 97) if (d[i] < 250) return true; return false; });
  const out = parts.map((part) => {
    const at = Math.min(end(), D.at[part === 'sub' ? 'ask' : part]), a = mask(draw, at, part), b = mask(draw, end(), part, true), still = [1, 0.8, 0.6, 0.4, 0.2].map((k) => mask(draw, end() - k, part).box);
    return { part, first: a.n, last: b.n, box: b.box, still, said: b.said, ...(b.n && contrast(draw, end(), part, b.m)) };
  });
  const over = [], hidden = {}, stand = (p) => D.at[p === 'sub' ? 'ask' : p];
  for (let t = Math.min(D.at.logo, D.at.say); t < D.seconds; t += v.gap) {
    const now = Math.min(t, end()), ms = parts.map((p) => mask(draw, now, p).m), g = ms.map(cells);
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) { const k = [...g[i]].filter((x) => g[j].has(x)).length; if (k > 2 && !over.some((o) => o[0] === parts[i] && o[1] === parts[j])) over.push([parts[i], parts[j], t]); }
    parts.forEach((p, i) => { if (t < stand(p)) return; const k = covered(draw, now, p, ms[i]); if (k > (hidden[p]?.k ?? 0.02)) hidden[p] = { k, t: now }; });
  }
  return { ms, holes, parts: out, over, hidden };
}
/** 同一秒不管先畫過什麼，都要一模一樣（輸出是跳著算的） */
export function steady(v) {
  const one = build(v), shot = (d, t) => { paint(d, t); return pixels(); };
  for (let t = 0; t < D.seconds; t += 0.3) paint(one, t);
  return [0.35, 0.6, 0.95].map((k) => k * D.seconds).filter((t) => { const a = shot(one, t), b = shot(build(v), t); let bad = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) bad++; return bad > 40; });
}
/** 換一個 logo，畫出來的有沒有跟著換 */
export function logoFollows(v) {
  const a = mask(build(v), end(), 'logo').m, b = mask(build({ ...v, logo: fake('tall', v.colors) }), end(), 'logo').m;
  let diff = 0, any = 0;
  for (let i = 0; i < a.length; i++) { any += a[i] | b[i]; diff += a[i] ^ b[i]; }
  return any > 0 && diff / any > 0.1;
}
/** 總覽圖；times 沒給就 12 格：動作都在前面，聯絡方式站定以前放 9 格 */
export function overview(v, times) {
  const draw = build(v), at = times ?? [...Array.from({ length: 9 }, (_, i) => ((i + 0.5) / 9) * D.at.ask), ...[0.15, 0.55, 0.95].map((k) => D.at.ask + k * (D.seconds - D.at.ask))], big = at.length <= 4, w = big ? 540 : 270, h = big ? 960 : 480, cols = big ? at.length : 6;
  const o = sheet(cols * (w + 8), Math.ceil(at.length / cols) * (h + 34)), g = o.getContext('2d');
  g.fillStyle = '#222'; g.fillRect(0, 0, o.width, o.height);
  at.forEach((t, i) => {
    const x = (i % cols) * (w + 8) + 4, y = Math.floor(i / cols) * (h + 34);
    paint(draw, Math.min(t, end()));
    g.fillStyle = '#777'; g.fillRect(x, y + 30, w, h); g.drawImage(cv, x, y + 30, w, h);
    g.fillStyle = '#fff'; g.font = '20px sans-serif'; fillText.call(g, `${t.toFixed(2)} 秒`, x + 6, y + 22);
  });
  return o.toDataURL('image/jpeg', 0.82).split(',')[1];
}
/** 長相指紋：12 格縮成 18×32 的明暗 */
export function look(v) {
  const draw = build(v), o = sheet(18, 32), g = o.getContext('2d', { willReadFrequently: true }), half = sheet(135, 240), q = half.getContext('2d');
  g.imageSmoothingQuality = q.imageSmoothingQuality = 'high';
  let s = '';
  for (let i = 0; i < 12; i++) {
    paint(draw, Math.min(end(), ((i + 0.5) / 12) * D.seconds));
    q.fillStyle = g.fillStyle = '#777'; q.fillRect(0, 0, 135, 240); q.drawImage(cv, 0, 0, 135, 240); g.drawImage(half, 0, 0, 18, 32);
    const d = g.getImageData(0, 0, 18, 32).data;
    for (let k = 0; k < d.length; k += 4) s += String.fromCharCode(Math.round(0.3 * d[k] + 0.59 * d[k + 1] + 0.11 * d[k + 2]));
  }
  return btoa(s);
}
/** 換了話、LINE、顏色、logo 的樣子：每一種看動作中間和最後 */
export function variants(list) {
  const o = sheet(list.length * 2 * 378, 700), g = o.getContext('2d');
  g.fillStyle = '#222'; g.fillRect(0, 0, o.width, o.height);
  list.forEach((v, n) => {
    const draw = build({ ...v, logo: fake(v.fake, v.colors) });
    [D.at.logo, end()].forEach((t, i) => { paint(draw, t); g.drawImage(cv, (n * 2 + i) * 378 + 4, 34, 370, 658); });
    g.fillStyle = '#fff'; g.font = '20px sans-serif'; fillText.call(g, v.name, n * 756 + 10, 24);
  });
  return o.toDataURL('image/jpeg', 0.82).split(',')[1];
}
Object.assign(globalThis, { api: { boot, measure, steady, logoFollows, overview, look, variants } });
