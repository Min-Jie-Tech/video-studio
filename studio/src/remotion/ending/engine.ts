// 片尾的畫圖引擎（canvas）。八種演法共用一份；品牌的 logo、顏色、字體、話從外面給。
// 畫面只看 t（秒），同一格每次畫出來都一樣；編輯台預覽、預覽圖、輸出、品檢共用這一份。
// 每種演法：接過來（最後一格畫面還在底下，0–0.3 秒蓋上去）→ logo 亮相 → 一句話 → 行動 → 停住看得完。
import type { EndingAct, EndingAsk, EndingColors, EndingFont, EndingPart, EndingTimes } from '../../model/ending.ts';

type Ctx = CanvasRenderingContext2D;
type Pic = HTMLImageElement | HTMLCanvasElement;
type Pt = readonly [number, number];

export interface EndingScene {
  /** 影片的寬高 */
  width: number;
  height: number;
  act: EndingAct | 'own';
  say?: string;
  ask?: EndingAsk;
  /** 對話：客人先說的那句 */
  lead?: string;
  font: EndingFont;
  colors: EndingColors;
  /** 深色版（放亮底）、淺色版（放深底） */
  logo?: { dark: Pic; light: Pic };
  /** 最後一格的人（去背）；box 是人的範圍（畫面比例 x0、y0、x1、y1），cut 是人被畫面左右邊切到 */
  person?: { img: Pic; box: readonly [number, number, number, number]; cut: boolean };
  /** 字幕字型、英文字型的 family */
  family: string;
  latin?: string;
  at: EndingTimes;
  /** 專屬演法的程式（風格包的 ending.js） */
  code?: string;
}

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
/** t 在 a 開始、d 秒內走完的進度 */
const pr = (t: number, a: number, d: number) => clamp((t - a) / d);
const out3 = (k: number) => 1 - (1 - k) ** 3;
const in3 = (k: number) => k ** 3;
const io = (k: number) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);
const back = (k: number, s = 1.7) => (k <= 0 ? 0 : k >= 1 ? 1 : 1 + (s + 1) * (k - 1) ** 3 + s * (k - 1) ** 2);
const ring = (t: number, a: number, f = 24, d = 7) => (t < a ? 0 : Math.exp(-(t - a) * d) * Math.sin((t - a) * f));
const rnd = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
/** 接過來的時間：這段時間底下還看得到最後一格畫面 */
export const ENTER = 0.32;
const LINE_GREEN = '#06C755';
const TAU = Math.PI * 2;

const PAINT = new Set(['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage']);
const GLOW = new Set(['shadowBlur', 'shadowColor', 'filter']);

interface TextOpt {
  col?: string | undefined;
  font?: EndingFont | 'latin';
  align?: 'left' | 'center';
  /** 字距（em） */
  ls?: number;
}

/** 一個品牌的片尾；材質先畫好放著，之後每格只貼上去 */
export function createEnding(s: EndingScene): (ctx: Ctx, t: number, probe?: EndingPart) => void {
  // 用設計尺寸畫：直式寬 1080、橫式高 1080，再縮放到影片大小
  const wide = s.width > s.height;
  const k0 = wide ? s.height / 1080 : s.width / 1080;
  const W = s.width / k0;
  const H = s.height / k0;
  const C = s.colors as Record<string, string>;
  const col = (name: string) => C[name] ?? '#888888';
  const latin = s.latin ? `"${s.latin}",` : '';
  const FONT: Record<EndingFont | 'latin', [number, string]> = {
    sans: [900, `${latin}"${s.family}","Noto Sans TC","PingFang TC",sans-serif`],
    round: [700, `${latin}"Studio Round","Yuanti TC","${s.family}",sans-serif`],
    serif: [900, `"Studio Serif","Songti TC","Noto Serif TC",serif`],
    hand: [700, `"Studio Hand","HanziPen TC","Hannotate TC","${s.family}",cursive`],
    latin: [800, `${latin}"${s.family}",sans-serif`],
  };
  /** 直式一欄往下排；橫式左邊 logo＋那句話，右邊行動 */
  const P = wide
    ? { logo: { x: W * 0.285, y: 390, w: 760, h: 400 }, say: { x: W * 0.285, y: 760, w: 840 }, ask: { x: W * 0.75, y: 540, w: 720, h: 240 } }
    : { logo: { x: 540, y: H * 0.323, w: 740, h: Math.min(470, H * 0.25) }, say: { x: 540, y: H * 0.558, w: 820 }, ask: { x: 540, y: H * 0.7, w: 800, h: 240 } };

  let c: Ctx = document.createElement('canvas').getContext('2d')!;
  // ── 檢查用：只畫某一樣字 ──
  let only: EndingPart | undefined;
  let open = false;
  /** 這一段畫的是 logo／那句話／行動…；檢查時只有被點名的那一樣會真的畫上去 */
  const part = (name: EndingPart, f: () => void) => {
    const before = open;
    open = only === name;
    f();
    open = before;
  };
  const inspect = (ctx: Ctx): Ctx =>
    new Proxy(ctx, {
      get: (o, k) => {
        if (PAINT.has(k as string) && !open) return () => {};
        const v = Reflect.get(o, k, o) as unknown;
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(o) : v;
      },
      set: (o, k, v) => GLOW.has(k as string) || Reflect.set(o, k, v, o),
    });

  // ── 畫圖小工具 ──
  const inn = (f: () => void) => {
    c.save();
    f();
    c.restore();
  };
  const at = (x: number, y: number, z: number, r: number, f: () => void) =>
    inn(() => {
      c.translate(x, y);
      c.rotate(r);
      c.scale(z, z);
      f();
    });
  const rr = (x: number, y: number, w: number, h: number, r: number | number[]) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
  };
  const disc = (x: number, y: number, r: number) => {
    c.beginPath();
    c.arc(x, y, Math.max(0, r), 0, TAU);
    c.fill();
  };
  /** 另外一張畫布：畫好再貼回來（檢查時裡面照樣畫，貼不貼得上看外面） */
  const paint = (w: number, h: number, f: () => void): HTMLCanvasElement => {
    const el = document.createElement('canvas');
    el.width = Math.max(1, Math.round(w));
    el.height = Math.max(1, Math.round(h));
    const keep = c;
    c = el.getContext('2d')!;
    f();
    c = keep;
    return el;
  };
  const cache = new Map<string, HTMLCanvasElement>();
  const once = (key: string, f: () => HTMLCanvasElement) => cache.get(key) ?? cache.set(key, f()).get(key)!;
  const pw = (i: Pic) => ('naturalWidth' in i ? i.naturalWidth : i.width) || 1;
  const ph = (i: Pic) => ('naturalHeight' in i ? i.naturalHeight : i.height) || 1;
  const LOGO = s.logo;
  /** logo 放進 w×h 裡最大多寬 */
  const fitW = (img: Pic, w: number, h: number) => Math.min(w, (h * pw(img)) / ph(img));
  const tall = (img: Pic, w: number) => (w * ph(img)) / pw(img);
  const put = (img: Pic, x: number, y: number, w: number) => c.drawImage(img, x - w / 2, y - tall(img, w) / 2, w, tall(img, w));
  /** 換成單一顏色的剪影 */
  const tint = (img: Pic, color: string) =>
    once(`tint ${color} ${img === LOGO?.light ? 'l' : 'd'}`, () => {
      const z = Math.min(1, 1600 / pw(img));
      return paint(pw(img) * z, ph(img) * z, () => {
        c.drawImage(img, 0, 0, pw(img) * z, ph(img) * z);
        c.globalCompositeOperation = 'source-in';
        c.fillStyle = color;
        c.fillRect(0, 0, 4000, 4000);
      });
    });
  const grain = (key: string, w: number, h: number, base: string, n: number, a: number) =>
    once(key, () =>
      paint(w, h, () => {
        c.fillStyle = base;
        c.fillRect(0, 0, w, h);
        for (let i = 0; i < n; i++) {
          c.fillStyle = `rgba(${rnd(i + 1) > 0.5 ? '255,255,255' : '0,0,0'},${rnd(i * 3 + 1) * a})`;
          const z = 1 + rnd(i * 7 + 1) * 3;
          c.fillRect(rnd(i * 11 + 1) * w, rnd(i * 13 + 1) * h, z * (1 + rnd(i * 5) * 5), z);
        }
      }),
    );
  /** 邊邊有起伏的水面：從 y 往下填滿 */
  const water = (y: number, t: number, color: string, amp: number, x0 = -60, x1 = W + 60, y1 = H + 60) => {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x0, y1);
    for (let x = x0; x <= x1 + 17; x += 18) c.lineTo(x, y + Math.sin(x * 0.011 + t * 4.2) * amp + Math.sin(x * 0.023 - t * 3.1) * amp * 0.5);
    c.lineTo(x1, y1);
    c.fill();
  };

  // ── 字 ──
  const setFont = (px: number, o: TextOpt) => {
    const [w, f] = FONT[o.font ?? s.font];
    c.font = `${w} ${px}px ${f}`;
    c.letterSpacing = `${(o.ls ?? LS) * px}px`;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
  };
  const LS = 0.03;
  const span = (str: string, px: number, o: TextOpt = {}) => {
    setFont(px, o);
    return c.measureText(str).width - (o.ls ?? LS) * px;
  };
  /** 放得進 max 寬的字級 */
  const fit = (str: string, px: number, max: number, min: number, o: TextOpt = {}) => Math.max(min, Math.min(px, (px * max) / Math.max(1, span(str, px, o))));
  /** 寫一行字，y 是中心 */
  const txt = (str: string, x: number, y: number, px: number, o: TextOpt = {}) => {
    const w = span(str, px, o);
    c.fillStyle = o.col ?? '#fff';
    c.fillText(str, o.align === 'left' ? x : x - w / 2, y + px * 0.36);
    c.letterSpacing = '0px';
    return w;
  };
  /** 太長就在標點的地方分兩行 */
  const lines = (str: string, px: number, max: number, min: number, o: TextOpt = {}): { rows: string[]; px: number } => {
    const one = fit(str, px, max, min, o);
    if (one >= px * 0.8 || str.length < 8) return { rows: [str], px: one };
    const mid = str.length / 2;
    const cuts = [...str].flatMap((ch, i) => (/[，、。！？,!? ]/.test(ch) && i > 1 && i < str.length - 2 ? [i + 1] : []));
    const cut = cuts.toSorted((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0];
    if (!cut || Math.abs(cut - mid) > str.length * 0.3) return { rows: [str], px: one };
    const rows = [str.slice(0, cut).replace(/[，、, ]$/, ''), str.slice(cut)];
    return { rows, px: Math.min(px * 0.92, ...rows.map((r) => fit(r, px * 0.92, max, min, o))) };
  };
  /** 那句話；reveal 給每個字的進場 0–1（一個字一個字出現） */
  const sayAt = (x: number, y: number, max: number, px: number, o: TextOpt, reveal?: (i: number) => number) => {
    if (!s.say) return;
    const { rows, px: z } = lines(s.say, px, max, 50, o);
    let n = 0;
    part('say', () =>
      rows.forEach((row, r) => {
        const cy = y + (r - (rows.length - 1) / 2) * z * 1.28;
        if (!reveal) return void txt(row, x, cy, z, o);
        const x0 = x - span(row, z, o) / 2;
        [...row].forEach((ch, i) => {
          const a = reveal(n);
          n += 1;
          if (a <= 0) return;
          inn(() => {
            c.globalAlpha *= clamp(a);
            txt(ch, x0 + (i ? span([...row].slice(0, i).join(''), z, o) + (o.ls ?? LS) * z : 0), cy, z, { ...o, align: 'left' });
          });
        });
      }),
    );
  };
  const lineIcon = (x: number, y: number, z: number) => {
    c.fillStyle = LINE_GREEN;
    rr(x - z / 2, y - z / 2, z, z, z * 0.24);
    c.fill();
    c.fillStyle = '#fff';
    c.beginPath();
    c.ellipse(x, y - z * 0.04, z * 0.35, z * 0.29, 0, 0, TAU);
    c.fill();
    c.beginPath();
    c.moveTo(x - z * 0.1, y + z * 0.2);
    c.lineTo(x - z * 0.02, y + z * 0.38);
    c.lineTo(x + z * 0.2, y + z * 0.14);
    c.fill();
    txt('LINE', x, y - z * 0.03, z * 0.2, { col: LINE_GREEN, font: 'latin', ls: 0 });
  };
  /**
   * 行動那一塊（中心 x、y，範圍 w×h）：大字＋小字；LINE 的話左邊放圖示、大字是帳號。
   * typed：帳號打到第幾成。回傳大字的寬、中心，手帳用來圈起來。
   */
  const askAt = (x: number, y: number, w: number, h: number, o: TextOpt & { soft?: string; typed?: number; big?: number; gap?: number }): { x: number; y: number; w: number; px: number } => {
    const a = s.ask;
    if (!a) return { x, y, w: 0, px: 0 };
    const z = a.line ? Math.min(h * 0.6, 128) : 0;
    const max = w - (z ? z + 36 : 0);
    const bigO: TextOpt = { ...o, ...(a.line && { font: 'latin' as const, ls: 0 }) };
    const smallO: TextOpt = { ...o, col: o.soft ?? o.col, ls: Math.min(o.ls ?? LS, 0.03) };
    const bigPx = fit(a.big, o.big ?? Math.min(96, h * 0.42), max, 44, bigO);
    const smallPx = a.small ? fit(a.small, Math.min(52, h * 0.22), max, 32, smallO) : 0;
    const gap = a.small ? (o.gap ?? h * 0.075) : 0;
    const total = bigPx + (a.small ? gap + smallPx : 0);
    const by = y - total / 2 + bigPx / 2;
    const sy = y + total / 2 - smallPx / 2;
    const bw = span(a.big, bigPx, bigO);
    const block = z ? z + 36 + Math.max(bw, a.small ? span(a.small, smallPx, smallO) : 0) : 0;
    const tx = z ? x - block / 2 + z + 36 : x;
    if (z) part('ask', () => lineIcon(x - block / 2 + z / 2, y, z));
    const str = o.typed === undefined ? a.big : a.big.slice(0, Math.floor(o.typed * a.big.length + 1e-6));
    if (str) part('ask', () => txt(str, tx, by, bigPx, { ...bigO, align: z ? 'left' : 'center' }));
    if (a.small) part('sub', () => txt(a.small!, tx, sy, smallPx, { ...smallO, align: z ? 'left' : 'center' }));
    return { x: z ? tx + bw / 2 : x, y: by, w: bw, px: bigPx };
  };

  // ── 1 人留下來 ──
  const stay = (t: number) => {
    const p = s.person;
    const k = out3(pr(t, 0.1, 0.45));
    inn(() => {
      // 品牌色從人的背後擴開，底下是最後一格
      const cx = wide ? W * 0.27 : 540;
      const cy = H * 0.55;
      c.beginPath();
      c.arc(cx, cy, k * Math.hypot(W, H), 0, TAU);
      c.clip();
      const g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, col('top'));
      g.addColorStop(1, col('end'));
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      c.globalAlpha = 0.1;
      c.strokeStyle = col('ring');
      c.lineWidth = 46;
      for (let i = 0; i < 4; i++) {
        c.beginPath();
        c.arc(cx, cy, 300 + i * 230 + t * 14, 0, TAU);
        c.stroke();
      }
    });
    const L = wide ? { x: W * 0.72, y: 285, w: 620, h: 230 } : { x: 540, y: H * 0.224, w: 620, h: 190 };
    const lk = back(pr(t, 0.55, 0.45));
    if (LOGO && lk > 0) part('logo', () => at(L.x, L.y, lk, 0, () => put(LOGO.light, 0, 0, fitW(LOGO.light, L.w, L.h))));
    if (p) {
      // 頭頂放到 logo 下面，人的中線移到畫面中間
      const [x0, y0, x1] = p.box;
      const zoom = io(pr(t, 0.2, 0.55));
      const top = wide ? H * 0.1 : L.y + L.h / 2 + 34;
      const z = wide ? 0.9 : clamp((H * 0.68 - top) / Math.max(1, (0.62 - y0) * H), 0.6, 0.74);
      const mid = ((x0 + x1) / 2) * W;
      const room = p.cut ? 0 : 1;
      const dx = lerp(0, (wide ? W * 0.27 : 540) - mid * z, zoom * (wide ? 1 : room)) + (p.cut && !wide ? lerp(0, 540 * (1 - z), zoom) : 0);
      const body = once('person', () =>
        paint(W, H, () => {
          c.drawImage(p.img, 0, 0, W, H);
          c.globalCompositeOperation = 'destination-in';
          const fade = (x: number, y: number, u: number, v: number) => {
            const g = c.createLinearGradient(x, y, u, v);
            g.addColorStop(0, '#000');
            g.addColorStop(1, 'rgba(0,0,0,0)');
            c.fillStyle = g;
            c.fillRect(0, 0, W, H);
          };
          // 縮小以後身體的切邊會露出來：下面、左右淡掉
          fade(0, H * 0.85, 0, H * 0.99);
          if (p.cut) {
            fade(W * 0.88, 0, W * 0.995, 0);
            fade(W * 0.12, 0, W * 0.005, 0);
          }
        }),
      );
      inn(() => {
        c.translate(dx, lerp(0, wide ? H * (1 - z) : top - y0 * H * z, zoom));
        c.scale(lerp(1, z, zoom), lerp(1, z, zoom));
        c.drawImage(t < 0.14 ? p.img : body, 0, 0, W, H);
      });
    }
    if (t < 0.24) {
      c.fillStyle = `rgba(255,255,255,${0.85 * (1 - pr(t, 0.02, 0.22))})`;
      c.fillRect(0, 0, W, H);
    }
    const kc = back(pr(t, 0.62, 0.42), 1.1);
    if (kc <= 0) return;
    inn(() => {
      const [w, h] = wide ? [760, 480] : [840, 356];
      const [x, y] = wide ? [W * 0.72, 700] : [540, H * 0.732];
      c.translate(x, y + (1 - kc) * H * 0.4);
      c.shadowColor = 'rgba(5,12,34,.5)';
      c.shadowBlur = 40;
      c.shadowOffsetY = 16;
      c.fillStyle = col('plate');
      rr(-w / 2, -h / 2, w, h, 44);
      c.fill();
      c.shadowColor = 'transparent';
      const head = s.say ? (wide ? 150 : 112) : 0;
      sayAt(0, -h / 2 + head / 2 + 22, w - 90, 64, { col: col('ink') });
      c.fillStyle = col('field');
      rr(-w / 2 + 36, -h / 2 + head + 34, w - 72, h - head - 70, 28);
      c.fill();
      askAt(0, -h / 2 + head + 34 + (h - head - 70) / 2, w - 140, h - head - 70, { col: col('ink'), soft: col('soft'), typed: s.ask?.line ? pr(t, 1.3, 0.55) : 1, big: 84 });
    });
  };

  // ── 2 蓋章 ──
  const stamp = (t: number) => {
    const hit = 0.45;
    const sh = t > hit ? Math.exp(-(t - hit) * 9) * 16 : 0;
    const jig = Math.floor(t * 30);
    const kraft = grain('kraft', W + 40, H + 40, col('paper'), Math.round((W * H) / 230), 0.07);
    const ink = once('ink', () =>
      paint(1100, 900, () => {
        for (let i = 0; i < 1700; i++) {
          c.fillStyle = `rgba(0,0,0,${0.3 + rnd(i) * 0.7})`;
          disc(rnd(i * 7) * 1100, rnd(i * 5) * 900, (1 + rnd(i * 3) * 5) * 0.7);
        }
      }),
    );
    const slide = (1 - out3(pr(t, 0, 0.26))) * (H + 60); // 牛皮紙從下面蓋上來
    inn(() => {
      c.translate((rnd(jig) - 0.5) * sh, (rnd(jig + 9) - 0.5) * sh + slide);
      c.shadowColor = 'rgba(0,0,0,.45)';
      c.shadowBlur = slide > 0 ? 50 : 0;
      c.drawImage(kraft, -20, -20);
      c.shadowBlur = 0;
      const L = P.logo;
      const p = pr(t, 0.2, hit - 0.2);
      const z = lerp(2.4, 1, in3(p));
      if (LOGO && p > 0) {
        const lw = fitW(LOGO.dark, L.w - 90, L.h - 90);
        const [bw, bh] = [Math.max(lw + 130, 420), tall(LOGO.dark, lw) + 120];
        if (t < hit) {
          c.fillStyle = `rgba(40,20,5,${0.35 * p})`;
          c.beginPath();
          c.ellipse(L.x, L.y + 20, (bw / 2) * z, (bh / 2) * z, 0, 0, TAU);
          c.fill();
        }
        const mark = (worn: boolean) =>
          once(`mark${worn}`, () =>
            paint(bw + 40, bh + 40, () => {
              c.translate(bw / 2 + 20, bh / 2 + 20);
              c.strokeStyle = col('print');
              c.lineWidth = 15;
              rr(-bw / 2, -bh / 2, bw, bh, 38);
              c.stroke();
              c.lineWidth = 5;
              rr(-bw / 2 + 26, -bh / 2 + 26, bw - 52, bh - 52, 24);
              c.stroke();
              put(tint(LOGO.dark, col('print')), 0, 0, lw);
              if (worn) {
                c.globalCompositeOperation = 'destination-out';
                c.drawImage(ink, -550, -450);
              }
            }),
          );
        part('logo', () =>
          at(L.x, L.y, z, -0.06, () => {
            c.globalAlpha = clamp(p * 1.6);
            put(mark(t >= hit && only === undefined), 0, 0, bw + 40);
          }),
        );
        if (t > hit)
          for (let i = 0; i < 26; i++) {
            const q = pr(t, hit, 0.5 + rnd(i) * 0.3);
            if (q >= 1) continue;
            const a = rnd(i * 3) * TAU;
            c.fillStyle = `rgba(120,80,40,${0.5 * (1 - q)})`;
            disc(L.x + Math.cos(a) * (bw / 2 + q * 190), L.y + Math.sin(a) * (bh / 2 + q * 130), 8 + rnd(i) * 16);
          }
      }
      const n = s.say?.length ?? 1;
      const each = Math.min(0.045, 0.5 / n);
      sayAt(P.say.x, P.say.y, P.say.w, 78, { col: col('print'), ls: 0.02 }, (i) => pr(t, 1.08 + i * each, 0.12));
      const p2 = pr(t, 1.76, 0.22);
      if (p2 > 0 && s.ask)
        at(P.ask.x, P.ask.y, lerp(1.9, 1, in3(p2)), 0.03, () => {
          c.globalAlpha = p2;
          const [w, h] = [P.ask.w - 20, 264];
          c.fillStyle = col('seal');
          rr(-w / 2, -h / 2, w, h, 26);
          c.fill();
          c.strokeStyle = col('cream');
          c.lineWidth = 6;
          rr(-w / 2 + 19, -h / 2 + 19, w - 38, h - 38, 16);
          c.stroke();
          askAt(0, 0, w - 110, h - 40, { col: col('cream') });
        });
    });
  };

  // ── 3 開門營業 ──
  const shutter = (t: number) => {
    const fall = in3(pr(t, 0, 0.26));
    const up = io(pr(t, 0.45, 0.85));
    const lift = up * (H - (wide ? 150 : 240)) + (1 - fall) * (H + 60) - ring(t, 0.26, 40, 14) * 18;
    const bounce = ring(t, 1.3, 20, 6) * 14;
    const L = { ...P.logo, y: wide ? 455 : H * 0.335 };
    if (fall >= 1) {
      const g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, col('top'));
      g.addColorStop(1, col('end'));
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      c.fillStyle = 'rgba(140,80,30,.16)';
      const base = wide ? 520 : H * 0.526;
      for (let i = 0; i < 4; i++) {
        c.fillRect(0, base + i * 230, W, 18);
        for (let j = 0; j < W / 120; j++) {
          const h = 80 + rnd(i * 5 + j * 3) * 90;
          rr(20 + j * 122, base + i * 230 - h, 50 + rnd(i * 9 + j) * 46, h, 12);
          c.fill();
        }
      }
      // 招牌燈箱
      const on = t > 1.4 ? 1 : t > 1.27 && t < 1.33 ? 0.8 : 0.25;
      const lw = LOGO ? fitW(LOGO.dark, L.w - 60, (wide ? 300 : 330)) : 500;
      const [bw, bh] = [Math.max(lw + 150, 560), (LOGO ? tall(LOGO.dark, lw) : 160) + 110];
      at(L.x, L.y + bounce, 1, 0, () => {
        c.strokeStyle = col('wood');
        c.lineWidth = 12;
        c.beginPath();
        for (const x of [-bw * 0.34, bw * 0.34]) {
          c.moveTo(x, -L.y);
          c.lineTo(x, -bh / 2);
        }
        c.stroke();
        c.shadowColor = `rgba(255,210,120,${on})`;
        c.shadowBlur = 90 * on;
        c.fillStyle = on > 0.5 ? col('lit') : col('dim');
        rr(-bw / 2, -bh / 2, bw, bh, 34);
        c.fill();
        c.shadowColor = 'transparent';
        c.strokeStyle = col('main');
        c.lineWidth = 18;
        c.stroke();
        if (LOGO) part('logo', () => put(LOGO.dark, 0, 0, lw));
      });
      // 吊牌：那句話
      const kb = back(pr(t, 1.75, 0.4));
      const ty = wide ? L.y + bh / 2 + 62 : H * 0.535;
      if (kb > 0 && s.say)
        at(P.say.x, ty, 1, ring(t, 1.9, 9, 1.9) * 0.08, () => {
          c.globalAlpha = clamp(kb * 2);
          c.strokeStyle = col('wood');
          c.lineWidth = 7;
          c.beginPath();
          for (const x of [-230, 230]) {
            c.moveTo(x, L.y + bh / 2 - ty + 9);
            c.lineTo(x, 0);
          }
          c.stroke();
          c.translate(0, (1 - kb) * -90);
          const { rows } = lines(s.say!, 76, P.say.w - 110, 50);
          const h = rows.length > 1 ? 236 : 168;
          c.fillStyle = col('main');
          rr(-P.say.w / 2 + 10, 0, P.say.w - 20, h, 24);
          c.fill();
          sayAt(0, h / 2, P.say.w - 110, 76, { col: col('on') });
        });
      const kc = back(pr(t, 2.35, 0.4));
      if (kc > 0 && s.ask)
        at(P.ask.x, wide ? P.ask.y + 30 : H * 0.74, kc, 0, () => {
          c.shadowColor = 'rgba(90,50,10,.28)';
          c.shadowBlur = 34;
          c.shadowOffsetY = 12;
          c.fillStyle = col('pill');
          rr(-P.ask.w / 2, -118, P.ask.w, 236, 64);
          c.fill();
          c.shadowColor = 'transparent';
          askAt(0, 0, P.ask.w - 90, 208, { col: col('ink') });
        });
    }
    // 門：先拉下來蓋住畫面，再拉上去
    inn(() => {
      c.translate(0, -lift);
      for (let y = -64 * 3; y < H + 40; y += 64) {
        const q = c.createLinearGradient(0, y, 0, y + 64);
        q.addColorStop(0, '#9AA3AD');
        q.addColorStop(0.35, '#C9D0D6');
        q.addColorStop(0.9, '#7C868F');
        q.addColorStop(1, '#59626B');
        c.fillStyle = q;
        c.fillRect(0, y, W, 65);
      }
      c.fillStyle = '#3E464D';
      c.fillRect(0, H + 30, W, 40);
      if (LOGO && up < 1) {
        const lw = fitW(LOGO.dark, 720, 360);
        const lh = tall(LOGO.dark, lw);
        const y = H * 0.46;
        c.fillStyle = 'rgba(255,253,246,.92)';
        rr(W / 2 - lw / 2 - 60, y - lh / 2 - 50, lw + 120, lh + 100, 20);
        c.fill();
        put(LOGO.dark, W / 2, y, lw);
      }
    });
    // 遮雨棚：跟著門下來，之後一直在
    const a = wide ? 0.62 : 1;
    inn(() => {
      c.translate(0, -(1 - fall) * 260);
      c.scale(a, a);
      for (let i = 0; i < W / a / 120; i++) {
        c.fillStyle = i % 2 ? '#fff' : col('main');
        c.beginPath();
        c.moveTo(i * 120, 0);
        c.lineTo(i * 120 + 120, 0);
        c.lineTo(i * 120 + 120, 170);
        c.arc(i * 120 + 60, 170, 60, 0, Math.PI);
        c.closePath();
        c.fill();
      }
    });
  };

  // ── 4 霓虹招牌 ──
  const neon = (t: number) => {
    const wall = once('wall', () =>
      paint(W, H, () => {
        c.fillStyle = col('wall');
        c.fillRect(0, 0, W, H);
        for (let y = 0, r = 0; y < H * 0.78; y += 62, r++)
          for (let x = r % 2 ? -80 : 0; x < W; x += 160) {
            const v = 26 + rnd(x + y * 3) * 12;
            c.fillStyle = `rgb(${v + 6},${v},${v + 12})`;
            c.fillRect(x + 3, y + 3, 154, 56);
          }
        c.fillStyle = col('floor');
        c.fillRect(0, H * 0.781, W, H);
      }),
    );
    // 像關燈：最後一格先暗下來，磚牆才浮出來
    const dark = pr(t, 0, 0.18);
    c.fillStyle = `rgba(8,6,12,${dark})`;
    c.fillRect(0, 0, W, H);
    inn(() => {
      c.globalAlpha = pr(t, 0.12, 0.2);
      c.drawImage(wall, 0, 0, W, H);
    });
    const on = (a: number) => (t < a ? 0 : t < a + 0.07 ? 1 : t < a + 0.14 ? 0.15 : t < a + 0.2 ? 0.9 : t < a + 0.3 ? 0.3 : 1);
    const tube = (draw: () => void, color: string, k: number, w: number) => {
      if (k <= 0.01) return;
      inn(() => {
        c.globalAlpha = k;
        c.lineCap = c.lineJoin = 'round';
        c.shadowColor = color;
        c.strokeStyle = color;
        for (const [b, l] of [[70, w * 1.7], [30, w * 1.4]] as const) {
          c.shadowBlur = b;
          c.lineWidth = l;
          draw();
        }
        c.shadowBlur = 8;
        c.strokeStyle = '#fff';
        c.lineWidth = w * 0.55;
        draw();
      });
    };
    const [k1, k2, k3] = [on(0.35), on(1), on(1.65)];
    const L = P.logo;
    const lw = LOGO ? fitW(LOGO.dark, L.w - 120, L.h - 60) : 400;
    const lh = LOGO ? tall(LOGO.dark, lw) : 200;
    inn(() => {
      c.globalAlpha = 0.34 * k1;
      const glow = once('glow', () =>
        paint(512, 512, () => {
          const g = c.createRadialGradient(256, 256, 12, 256, 256, 256);
          g.addColorStop(0, col('logo'));
          g.addColorStop(1, 'rgba(0,0,0,0)');
          c.fillStyle = g;
          c.fillRect(0, 0, 512, 512);
        }),
      );
      c.drawImage(glow, L.x - 780, L.y - 780, 1560, 1560);
    });
    if (LOGO && t > 0.14)
      part('logo', () =>
        inn(() => {
          c.globalAlpha = (0.16 + 0.84 * k1) * pr(t, 0.14, 0.2);
          if (k1 > 0.1) {
            c.shadowColor = col('logo');
            c.shadowBlur = 60;
            put(tint(LOGO.dark, col('logo')), L.x, L.y, lw);
            c.shadowBlur = 24;
          }
          put(tint(LOGO.dark, k1 > 0.1 ? col('core') : col('off')), L.x, L.y, lw);
        }),
      );
    const [bw, bh] = [Math.max(lw + 170, 600), lh + 150];
    tube(() => {
      rr(L.x - bw / 2, L.y - bh / 2, bw, bh, 60);
      c.stroke();
    }, col('frame'), k2, 11);
    inn(() => {
      c.globalAlpha = k2;
      c.shadowColor = col('frame');
      c.shadowBlur = k2 * 34;
      if (k2 > 0) sayAt(P.say.x, P.say.y - (wide ? 0 : 14), P.say.w, 92, { col: col('say'), ls: 0.06 });
    });
    if (s.ask) {
      tube(() => {
        rr(P.ask.x - P.ask.w / 2, P.ask.y - 125, P.ask.w, 250, 125);
        c.stroke();
      }, col('logo'), k3, 9);
      if (k3 > 0)
        inn(() => {
          c.globalAlpha = k3;
          askAt(P.ask.x, P.ask.y, P.ask.w - 170, 220, { col: col('on'), soft: col('say') });
        });
    }
    // 地上的倒影
    if (LOGO)
      inn(() => {
        c.beginPath();
        c.rect(0, H * 0.781, W, H);
        c.clip();
        c.globalAlpha = 0.2 * k1;
        c.translate(0, H * 0.781 * 1.62);
        c.scale(1, -0.62);
        put(tint(LOGO.dark, col('logo')), L.x, H * 0.781 - lh / 2 - 60 + Math.sin(t * 2) * 3, lw);
      });
  };

  // ── 5 注滿 ──
  const fill = (t: number) => {
    // 一道浪從底下淹上來，蓋住最後一格
    const rise = io(pr(t, 0, 0.34));
    if (rise < 1) water(lerp(H + 40, -60, rise), t, col('bg'), 26);
    else {
      c.fillStyle = col('bg');
      c.fillRect(0, 0, W, H);
    }
    for (let i = 0; i < 14; i++) {
      const a = (t * (0.12 + rnd(i) * 0.1) + rnd(i * 3)) % 1;
      inn(() => {
        c.globalAlpha = 0.1 * (1 - a) * rise;
        c.fillStyle = col('main');
        disc(rnd(i * 5) * W, H - a * H, 12 + rnd(i) * 40);
      });
    }
    const L = P.logo;
    const start = 0.32;
    const full = 1.48;
    if (LOGO) {
      const w = fitW(LOGO.dark, L.w - 60, L.h);
      const h = tall(LOGO.dark, w);
      const lv = io(pr(t, start, full - start));
      const pad = 40;
      const draw = () => {
        inn(() => {
          c.globalAlpha = pr(t, 0.22, 0.12);
          put(tint(LOGO.dark, col('faint')), L.x, L.y, w);
        });
        // logo 的形狀裝水：滿了以後就是 logo 原來的顏色
        const layer = paint(w + pad * 2, h + pad * 2, () => {
          const top = pad + h + 20 - lv * (h + 60);
          c.save();
          c.beginPath();
          c.moveTo(0, h + pad * 2);
          const amp = 16 * (1 - pr(t, full + 0.1, 0.8) * 0.7);
          for (let x = 0; x <= w + pad * 2 + 17; x += 18) c.lineTo(x, top + Math.sin(x * 0.011 + t * 4.2) * amp + Math.sin(x * 0.023 - t * 3.1) * amp * 0.5);
          c.lineTo(w + pad * 2, h + pad * 2);
          c.clip();
          put(LOGO.dark, w / 2 + pad, h / 2 + pad, w);
          c.restore();
          c.globalCompositeOperation = 'source-atop';
          for (let i = 0; i < 16; i++) {
            const q = (t * 0.7 + rnd(i)) % 1;
            c.fillStyle = `rgba(255,255,255,${0.4 * (1 - pr(t, 2.2, 0.8)) * lv})`;
            disc(pad + rnd(i * 3) * w, pad + h * 0.9 - q * h * 0.7 * lv, 5 + rnd(i) * 12);
          }
        });
        at(L.x, L.y, 1 + ring(t, full, 22, 8) * 0.05, 0, () => c.drawImage(layer, -w / 2 - pad, -h / 2 - pad));
      };
      part('logo', draw);
      if (t > full)
        for (let i = 0; i < 10; i++) {
          const q = pr(t, full, 0.55);
          if (q >= 1) break;
          const a = -Math.PI * (0.1 + 0.8 * (i / 9));
          c.fillStyle = col('main');
          disc(L.x + Math.cos(a) * (w * 0.3 + q * 260), L.y - h / 2 + Math.sin(a) * q * 200 + q * q * 260, 15 * (1 - q));
        }
    }
    const ks = out3(pr(t, 1.62, 0.4));
    if (ks > 0)
      inn(() => {
        c.globalAlpha = ks;
        sayAt(P.say.x, P.say.y + (1 - ks) * 40, P.say.w, 80, { col: col('ink') });
      });
    const kb = back(pr(t, 2.08, 0.35));
    const f2 = io(pr(t, 2.38, 0.6));
    if (kb > 0 && s.ask)
      at(P.ask.x, P.ask.y, kb, 0, () => {
        const [w, h] = [P.ask.w, 230];
        const r = { sans: 30, round: 115, serif: 8, hand: 60 }[s.font];
        c.fillStyle = col('plate');
        rr(-w / 2, -h / 2, w, h, r);
        c.fill();
        const wave = (color: string, upper: boolean) => {
          const y = h / 2 + 12 - f2 * (h + 42);
          c.beginPath();
          c.moveTo(-w / 2 - 20, upper ? -h : h);
          for (let x = -w / 2 - 20; x <= w / 2 + 20; x += 16) c.lineTo(x, y + Math.sin(x * 0.012 + t * 4.2) * 10);
          c.lineTo(w / 2 + 20, upper ? -h : h);
          c.closePath();
          c.clip();
          if (!upper) {
            c.fillStyle = color;
            c.fillRect(-w, -h * 2, w * 2, h * 4);
          }
        };
        // 水面以下白字、水面以上彩色字，漲到哪裡就換到哪裡
        inn(() => {
          wave('', true);
          askAt(0, 0, w - 90, h - 14, { col: col('ctaInk') });
        });
        inn(() => {
          rr(-w / 2, -h / 2, w, h, r);
          c.clip();
          wave(col('cta'), false);
          askAt(0, 0, w - 90, h - 14, { col: col('on') });
        });
        c.strokeStyle = col('cta');
        c.lineWidth = 9;
        rr(-w / 2, -h / 2, w, h, r);
        c.stroke();
      });
  };

  // ── 6 名片 ──
  const card = (t: number) => {
    inn(() => {
      c.globalAlpha = out3(pr(t, 0, 0.3));
      const g = c.createRadialGradient(W / 2, H * 0.37, 60, W / 2, H * 0.42, Math.max(W, H) * 0.65);
      g.addColorStop(0, col('glow'));
      g.addColorStop(1, col('end'));
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    });
    const L = P.logo;
    const ang = io(pr(t, 0.3, 0.9)) * Math.PI;
    const face = Math.max(0.012, Math.abs(Math.cos(ang)));
    const front = ang > Math.PI / 2;
    const lift = Math.sin(ang);
    const rise = lerp(H * 0.5, 0, out3(pr(t, 0, 0.5)));
    const [w, h] = wide ? [800, 494] : [860, 530];
    inn(() => {
      c.translate(L.x, L.y + rise);
      c.globalAlpha = 0.45;
      c.fillStyle = '#000';
      c.filter = 'blur(26px)';
      rr((-w / 2) * face - 6, -h * 0.28 + lift * 30, w * face + 12, h * 0.83, 20);
      c.fill();
    });
    inn(() => {
      c.translate(L.x, L.y + rise - lift * 40);
      c.transform(face, lift * 0.09 * (front ? -1 : 1), 0, 1 + lift * 0.06, 0, 0);
      const plate = () => rr(-w / 2, -h / 2, w, h, 18);
      c.fillStyle = front ? col('front') : col('back');
      plate();
      c.fill();
      c.strokeStyle = col('foil');
      c.lineWidth = 3;
      rr(-w / 2 + 28, -h / 2 + 28, w - 56, h - 56, 8);
      c.stroke();
      if (front) {
        if (LOGO) part('logo', () => put(tint(LOGO.dark, col('foil')), 0, 0, fitW(LOGO.dark, w - 200, h - 190)));
        const sx = lerp(-900, 900, pr(t, 1.2, 0.8));
        inn(() => {
          plate();
          c.clip();
          const q = c.createLinearGradient(sx - 160, 0, sx + 160, 90);
          q.addColorStop(0, 'rgba(255,248,226,0)');
          q.addColorStop(0.5, 'rgba(255,248,226,.34)');
          q.addColorStop(1, 'rgba(255,248,226,0)');
          c.fillStyle = q;
          c.fillRect(-w / 2, -h / 2, w, h);
        });
      } else {
        c.strokeStyle = 'rgba(120,96,48,.35)';
        c.lineWidth = 2;
        for (let i = -9; i < 10; i++) {
          c.beginPath();
          c.moveTo(i * 60 - 200, -h / 2 + 28);
          c.lineTo(i * 60 + 200, h / 2 - 28);
          c.stroke();
        }
      }
      c.fillStyle = `rgba(0,0,0,${lift * 0.35})`;
      plate();
      c.fill();
    });
    const { rows } = lines(s.say ?? '', 72, P.say.w - 60, 50, { ls: 0.05 });
    const kl = out3(pr(t, 1.45, 0.6));
    const gap = rows.length > 1 ? 118 : 86;
    const sy = P.say.y + (wide ? 40 : 0);
    c.fillStyle = col('foil');
    if (s.say) for (const y of [sy - gap, sy + gap]) c.fillRect(P.say.x - 380 * kl, y, 760 * kl, 2.5);
    const ks = pr(t, 1.6, 0.6);
    if (ks > 0)
      inn(() => {
        c.globalAlpha = ks;
        sayAt(P.say.x, sy, P.say.w - 60, 72, { col: col('say'), ls: 0.05 });
      });
    const kc = pr(t, 2.15, 0.6);
    if (kc > 0 && s.ask)
      inn(() => {
        c.globalAlpha = kc;
        c.translate(P.ask.x, P.ask.y + (1 - out3(kc)) * 30);
        c.fillStyle = col('foil');
        rr(-P.ask.w / 2 + 20, -110, P.ask.w - 40, 220, 8);
        c.fill();
        askAt(0, 0, P.ask.w - 130, 196, { col: col('askInk'), ls: 0.05 });
      });
  };

  // ── 7 手帳 ──
  const note = (t: number) => {
    const page = once('page', () =>
      paint(W, H, () => {
        c.fillStyle = col('paper');
        c.fillRect(0, 0, W, H);
        c.strokeStyle = col('grid');
        c.lineWidth = 2;
        c.beginPath();
        for (let y = 60; y < H; y += 60) {
          c.moveTo(0, y);
          c.lineTo(W, y);
        }
        for (let x = 60; x < W; x += 60) {
          c.moveTo(x, 0);
          c.lineTo(x, H);
        }
        c.stroke();
      }),
    );
    // 翻到這一頁：紙從右邊蓋過來
    const slide = (1 - out3(pr(t, 0, 0.28))) * (W + 60);
    inn(() => {
      c.translate(slide, 0);
      c.shadowColor = 'rgba(0,0,0,.4)';
      c.shadowBlur = slide > 0 ? 60 : 0;
      c.drawImage(page, 0, 0);
    });
    if (t < 0.24) return;
    const step = Math.floor(t * 8);
    const wob = (i: number) => (rnd(i + step * 17) - 0.5) * 3;
    const pen = (pts: readonly Pt[], w: number, color: string, k: number) => {
      if (k <= 0) return;
      const n = Math.max(1, Math.floor((pts.length - 1) * k));
      c.strokeStyle = color;
      c.lineWidth = w;
      c.lineCap = c.lineJoin = 'round';
      c.beginPath();
      pts.slice(0, n + 1).forEach(([x, y], i) => c.lineTo(x + wob(i), y + wob(i + 40)));
      c.stroke();
    };
    const seg = (x0: number, y0: number, x1: number, y1: number, bend: number): Pt[] =>
      Array.from({ length: 25 }, (_, i) => [lerp(x0, x1, i / 24), lerp(y0, y1, i / 24) + Math.sin((i / 24) * Math.PI) * bend] as const);
    const L = { ...P.logo, y: P.logo.y - 40 };
    if (LOGO) {
      const w = fitW(LOGO.dark, L.w, L.h - 80);
      const h = tall(LOGO.dark, w);
      const k = pr(t, 0.25, 0.75);
      // 筆來回塗過去，logo 就出現；塗完就是完整的 logo
      const shown = k >= 1 ? LOGO.dark : paint(w, h, () => {
        const runs = 30;
        pen(Array.from({ length: runs * 2 }, (_, i) => [(i / (runs * 2 - 1)) * (w + 80) - 40, i % 2 ? h + 20 : -20] as const), Math.max(74, (w / runs) * 2.4), '#000', k);
        c.globalCompositeOperation = 'source-in';
        c.drawImage(LOGO.dark, 0, 0, w, h);
      });
      part('logo', () => put(shown, L.x, L.y, w));
      const lineW = clamp(w * 0.95, 420, 760);
      const ly = L.y + h / 2 + 44;
      pen(seg(L.x - lineW / 2, ly, L.x + lineW / 2, ly - 10, 16), 13, col('pen'), out3(pr(t, 1.03, 0.3)));
      pen(seg(L.x - lineW * 0.44, ly + 32, L.x + lineW * 0.44, ly + 23, 14), 9, col('pen'), out3(pr(t, 1.2, 0.26)));
    }
    const each = Math.min(0.05, 0.55 / (s.say?.length ?? 1));
    sayAt(P.say.x, P.say.y - (wide ? 0 : 40), P.say.w, 80, { col: col('ink'), ls: 0.02 }, (i) => pr(t, 1.4 + i * each, 0.1));
    const kp = back(pr(t, 2.05, 0.35));
    if (kp > 0 && s.ask)
      at(P.ask.x, P.ask.y, kp, -0.03, () => {
        const [w, h] = [P.ask.w - 40, 370];
        c.shadowColor = 'rgba(60,50,20,.3)';
        c.shadowBlur = 26;
        c.shadowOffsetY = 14;
        c.fillStyle = col('sticky');
        c.fillRect(-w / 2, -h / 2, w, h);
        c.shadowColor = 'transparent';
        c.fillStyle = 'rgba(255,255,255,.55)';
        at(0, -h / 2 - 4, 1, 0.03, () => c.fillRect(-90, -26, 180, 52));
        const got = askAt(0, 14, w - 110, h - 110, { col: col('ink'), big: 104, ls: 0.02, gap: 46 });
        // 把要做的事圈起來：留言關鍵字就圈「」裡的字，其他畫底線
        const q = pr(t, 2.5, 0.45);
        const a = s.ask!;
        const [i, j] = [a.big.indexOf('「'), a.big.indexOf('」')];
        if (!a.line && i >= 0 && j > i) {
          const o: TextOpt = { ls: 0.02 };
          const x0 = got.x - got.w / 2 + span(a.big.slice(0, i), got.px, o);
          const x1 = got.x - got.w / 2 + span(a.big.slice(0, j + 1), got.px, o);
          const [rx, ry] = [(x1 - x0) / 2 + 14, got.px * 0.72];
          pen(Array.from({ length: 50 }, (_, n) => {
            const th = -2.4 + (n / 49) * 6.7;
            return [(x0 + x1) / 2 + Math.cos(th) * rx, got.y + Math.sin(th) * ry] as const;
          }), 9, col('pen'), q);
        } else pen(seg(got.x - got.w / 2, got.y + got.px * 0.62, got.x + got.w / 2, got.y + got.px * 0.58, 8), 9, col('pen'), out3(q));
      });
  };

  // ── 8 對話 ──
  const chat = (t: number) => {
    const up = out3(pr(t, 0, 0.3));
    inn(() => {
      // 像打開聊天室：整頁從下面推上來
      c.translate(0, (1 - up) * (H + 40));
      c.fillStyle = col('bg');
      c.shadowColor = 'rgba(0,0,0,.35)';
      c.shadowBlur = up < 1 ? 60 : 0;
      rr(0, 0, W, H + 80, up < 1 ? [60, 60, 0, 0] : 0);
      c.fill();
      c.shadowBlur = 0;
      c.clip();
      c.globalAlpha = 0.08;
      c.fillStyle = col('blob');
      for (let i = 0; i < 6; i++) disc(rnd(i * 3) * W, rnd(i * 7) * H + Math.sin(t + i) * 20, 120 + rnd(i) * 160);
    });
    const bubble = (x: number, y: number, w: number, h: number, color: string, side: 'l' | 'r') => {
      c.shadowColor = 'rgba(30,30,60,.16)';
      c.shadowBlur = 34;
      c.shadowOffsetY = 12;
      c.fillStyle = color;
      rr(x, y, w, h, side === 'r' ? [54, 54, 14, 54] : [54, 54, 54, 14]);
      c.fill();
      c.shadowColor = 'transparent';
    };
    const BW = 840;
    const X0 = wide ? P.logo.x - BW / 2 : 120;
    const lead = s.lead;
    const { rows } = lines(s.say ?? '', 74, BW - 100, 50);
    const lw = LOGO ? fitW(LOGO.dark, BW - 200, wide ? 230 : 290) : 0;
    const lh = LOGO ? tall(LOGO.dark, lw) : 0;
    const textH = s.say ? (rows.length > 1 ? 230 : 130) : 40;
    const bh = lh + 130 + textH;
    const above = lead ? 212 : 0;
    // 整組在安全區裡上下置中（直式：兩個泡泡＋按鈕；橫式：按鈕在右邊）
    const top = wide ? (H - above - bh) / 2 : (285 / 1920) * H + Math.max(0, ((1315 / 1920) * H - above - bh - 56 - 224) / 2);
    if (lead) {
      const a = back(pr(t, 0.24, 0.32));
      if (a > 0) {
        const px = fit(lead, 74, BW - 200, 50);
        const w = span(lead, px) + 100;
        const n = Math.floor(pr(t, 0.4, 0.45) * lead.length + 1e-6);
        at(X0 + BW, top + 82, a, 0, () => {
          bubble(-w, -82, w, 164, col('mine'), 'r');
          if (n) part('lead', () => txt(lead.slice(0, n), -w + 50, 0, px, { align: 'left', col: col('on') }));
        });
      }
    }
    const by = top + above;
    if (t > 1 && t < 1.45) {
      bubble(X0, by, 230, 130, col('plate'), 'l');
      for (let i = 0; i < 3; i++) {
        c.fillStyle = col('dot');
        disc(X0 + 65 + i * 50, by + 65 - Math.max(0, Math.sin(t * 12 - i)) * 14, 13);
      }
    }
    const b = back(pr(t, 1.45, 0.4), 1.2);
    if (b > 0)
      at(X0, by + bh, b, 0, () => {
        bubble(0, -bh, BW, bh, col('plate'), 'l');
        if (LOGO) part('logo', () => put(LOGO.dark, BW / 2, -bh + 72 + lh / 2, lw));
        const k = pr(t, 1.82, 0.35);
        if (k > 0)
          inn(() => {
            c.globalAlpha = k;
            sayAt(BW / 2, -textH / 2 - 26, BW - 100, 74, { col: col('ink') });
          });
      });
    const d = back(pr(t, 2.28, 0.35));
    if (d <= 0 || !s.ask) return;
    const tap = 3;
    const press = t > tap ? Math.exp(-(t - tap) * 9) : 0;
    const ay = wide ? P.ask.y : by + bh + 56 + 112;
    const [w, h] = [wide ? P.ask.w : BW, 224];
    at(P.ask.x, ay, d * (1 - press * 0.06), 0, () => {
      const shape = () => rr(-w / 2, -h / 2, w, h, s.ask!.small ? 72 : h / 2);
      c.fillStyle = col('mine');
      shape();
      c.fill();
      const q = pr(t, tap, 0.55);
      if (q > 0 && q < 1)
        inn(() => {
          shape();
          c.clip();
          c.globalAlpha = (1 - q) * 0.4;
          c.fillStyle = '#fff';
          disc(w * 0.3, 60, q * 780);
        });
      askAt(0, 0, w - 110, h - 30, { col: col('on'), ls: 0.01 });
    });
    const m = out3(pr(t, 2.55, 0.4));
    if (m > 0 && t < 3.7)
      inn(() => {
        c.globalAlpha = 1 - pr(t, 3.45, 0.25);
        at(lerp(P.ask.x + 460, P.ask.x + w * 0.36, m), lerp(ay + 300, ay + 74, m), 1 - press * 0.12, 0, () => {
          c.shadowColor = 'rgba(0,0,0,.35)';
          c.shadowBlur = 14;
          c.shadowOffsetY = 6;
          c.fillStyle = '#fff';
          c.strokeStyle = '#1E2A3A';
          c.lineWidth = 5;
          c.lineJoin = 'round';
          c.beginPath();
          ([[0, 0], [0, 74], [18, 58], [31, 88], [46, 81], [33, 52], [56, 50]] as const).forEach(([x, y]) => c.lineTo(x, y));
          c.closePath();
          c.fill();
          c.shadowColor = 'transparent';
          c.stroke();
        });
      });
  };

  const acts: Record<EndingAct, (t: number) => void> = { stay, stamp, shutter, neon, fill, card, note, chat };
  // 專屬演法：風格包自己的 ending.js，拿到同一套工具（E.c 是現在的畫布），回傳 { draw(t) }
  const own =
    s.act === 'own' && s.code
      ? (new Function('E', s.code) as (e: unknown) => { draw: (t: number) => void })({
          get c() {
            return c;
          },
          W, H, wide, part, scene: s, colors: s.colors, clamp, lerp, rnd, rr, at, txt, fit, span, lineIcon, font: { sans: s.family, latin: s.latin ?? s.family },
        })
      : null;
  const draw = s.act === 'own' ? (t: number) => own?.draw(t) : acts[s.act];
  return (ctx, t, probe) => {
    only = probe;
    open = false;
    c = probe ? inspect(ctx) : ctx;
    ctx.save();
    ctx.setTransform(k0, 0, 0, k0, 0, 0);
    draw(t);
    ctx.restore();
  };
}
