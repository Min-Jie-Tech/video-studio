// 字幕「隨內容變化」的畫圖引擎（canvas）。兩層分開：
//   演法（ACT）由內容決定：劃掉、蓋章、數字滾上來…；質感（TONES）由產業決定：字型、進場、重點底、劃掉的筆、徽章、警告的樣子。
// 畫面只看影格，同一格每次畫出來都一樣；編輯台預覽、預覽圖、輸出共用這一份。
import { ACTS, behindLayout, type CaptionProbe, CARRY, countGhosts, countSettle, fitY, type FxBehind, type FxChip, type FxColors, type FxPage, type FxToken, type InkProbe, isWordFx, rowHeight, rowTimes, SIDE, type ToneId, TRAIL, turnAt, type WordFxAct } from '../../model/capfx.ts';
import { contrast } from '../../model/color.ts';
import { NOTO, ownOf, type OwnFonts, ownPad, ownStack } from '../../model/ownfont.ts';
import { MIN_GAP } from '../../model/textmetrics.ts';
import { WORD_FX, type Word, wordShape } from './wordfx.ts';

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];
/** 畫一段字時的調整 */
interface Ink {
  str?: string;
  fill?: string | CanvasGradient;
  stroke?: string;
  outer?: string;
  sw?: number;
  ow?: number;
  shadow?: boolean;
  straight?: boolean;
  /** 警告的色差（系統・科技） */
  split?: number;
  /** 同一個字的殘影：檢查字有沒有疊到時不算 */
  ghost?: boolean;
}
/** 一個詞在畫面上的位置：x 左緣、y 中心、w 寬、s 字級 */
interface Box {
  str: string;
  x: number;
  y: number;
  w: number;
  s: number;
  hit: boolean;
  /** 手寫字（語氣、引述）不管哪個調性都用手寫 */
  hand?: boolean;
  /** 講這個詞花幾秒、離這一頁結束還有幾秒 */
  dur: number;
  left: number;
  beats: number[];
  noMark?: boolean;
  /** 下面還有一行字：往下垂的裝飾（游標）不畫，不然會蓋到 */
  below?: boolean;
  /** 唸到之前就已經站在這裡了：唸到時彈一下就好，不重新進場 */
  stands?: boolean;
  /** 四周還空著多少（px）：旁邊沒有字就是無限大。進場會放大的，不能超過這個範圍 */
  room?: { left: number; side: number; up: number; edge: number };
}

export interface FxScene {
  width: number;
  height: number;
  tone: ToneId;
  colors: FxColors;
  /** 平講的字級（px） */
  size: number;
  /** 字幕中心高度（px）、最寬、最高（px） */
  y: number;
  maxWidth: number;
  maxHeight?: number;
  /** 上一頁縮小留在上面（對比）：上面有字 */
  carried?: boolean;
  /** false：不畫裝飾用的游標 */
  cursor?: boolean;
  /** 安全區（px）：上、下、左 */
  safe: { top: number; bottom: number; left: number };
  /** 條列徽章的上緣（px）：角落有 logo 時往下讓 */
  chipTop: number;
  /** 字幕字型、英文字型的 family 名稱 */
  family: string;
  latin?: string;
  /** 使用者自己匯入的字型 */
  own?: OwnFonts;
  /** 審片檢查用：只畫其中一行，或只畫單數／雙數的字（看字和字有沒有疊到） */
  probe?: CaptionProbe;
}

const TAU = Math.PI * 2;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
const out3 = (p: number) => 1 - (1 - p) ** 3;
const out5 = (p: number) => 1 - (1 - p) ** 5;
const io = (p: number) => (p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2);
const back = (p: number, s = 1.9) => 1 + (s + 1) * (p - 1) ** 3 + s * (p - 1) ** 2;
const spring = (t: number, f = 3.2, d = 7) => (t <= 0 ? 0 : 1 - Math.exp(-d * t) * Math.cos(TAU * f * t));
/** 從 a 秒開始、花 d 秒的進度 */
const prog = (t: number, a: number, d: number) => clamp((t - a) / d);
/** 上了品牌色的字：往亮的一邊調（淺色背景上往深色調），才看得清楚 */
/** 鋪在這個底色上的字：深色、白色選看得清楚的那個 */
const onto = (col: string) => ((contrast(B.ink, col) ?? 0) >= (contrast('#FFFFFF', col) ?? 0) ? B.ink : '#FFFFFF');
const tint = (col: string, p: number) => (B.onLight ? mix(col, B.ink, Math.min(1, p + 0.35)) : mix(col, '#FFFFFF', p));
/** 固定的亂數：同一個編號每次都一樣 */
const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
/** 手繪線一秒抖 8 次，像一格一格畫的 */
const boil = (t: number) => Math.floor(t * 8);
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
const mix = (a: string, b: string, p: number) => {
  const y = hex(b);
  return `#${hex(a)
    .map((v, i) => Math.round(lerp(v, y[i]!, p)).toString(16).padStart(2, '0'))
    .join('')}`;
};
const rgba = (h: string, a: number) => {
  const [r, g, b] = hex(h);
  return `rgba(${r},${g},${b},${a})`;
};

type Family = 'black' | 'sans' | 'round' | 'serif' | 'hand' | 'note' | 'digit';
interface Face {
  f: Family;
  w: number;
  /** 描邊、外描邊（字級的幾倍） */
  sw: number;
  ow?: number;
  /** 字距、斜度、字級倍率 */
  ls?: number;
  skew?: number;
  k?: number;
}
type Enter = 'slam' | 'mask' | 'spring' | 'blur' | 'rise' | 'wipe' | 'write' | 'cut';
type Mark = 'tape' | 'select' | 'brush' | 'hair' | 'pill' | 'rule' | 'marker' | 'burst';
type Strike = 'spray' | 'line' | 'crayon' | 'hairline' | 'cross' | 'double' | 'redpen' | 'x';
type Badge = 'nut' | 'mono' | 'plate' | 'serif' | 'disc' | 'diamond' | 'circle' | 'star';
type Warn = 'hazard' | 'glitch' | 'ng' | 'soft' | 'capsule' | 'seal' | 'ring' | 'bang';
interface Tone {
  base: Face;
  hit: Face;
  enter: Enter;
  mark: Mark;
  strike: Strike;
  badge: Badge;
  warn: Warn;
  /** 重點詞歪幾度 */
  tilt?: number;
}

/** 產業調性：新增一個產業只要多一組，演法全部能用 */
const TONES: Record<ToneId, Tone> = {
  craft: { base: { f: 'black', w: 900, sw: 0.1, ls: 0.05 }, hit: { f: 'black', w: 900, sw: 0.1, ls: 0.05, skew: 0.07 }, enter: 'slam', mark: 'tape', strike: 'spray', badge: 'nut', warn: 'hazard', tilt: -2 },
  tech: { base: { f: 'sans', w: 700, sw: 0, ls: 0.03 }, hit: { f: 'black', w: 900, sw: 0, ls: 0.03 }, enter: 'mask', mark: 'select', strike: 'line', badge: 'mono', warn: 'glitch' },
  food: { base: { f: 'round', w: 700, sw: 0.13, ls: 0.065 }, hit: { f: 'hand', w: 700, sw: 0.13, ls: 0.065, k: 1.12 }, enter: 'spring', mark: 'brush', strike: 'crayon', badge: 'plate', warn: 'ng', tilt: -3 },
  beauty: { base: { f: 'serif', w: 700, sw: 0, ls: 0.14 }, hit: { f: 'serif', w: 900, sw: 0, ls: 0.08 }, enter: 'blur', mark: 'hair', strike: 'hairline', badge: 'serif', warn: 'soft' },
  medical: { base: { f: 'sans', w: 700, sw: 0, ls: 0.03 }, hit: { f: 'round', w: 700, sw: 0, ls: 0.03 }, enter: 'rise', mark: 'pill', strike: 'cross', badge: 'disc', warn: 'capsule' },
  realty: { base: { f: 'serif', w: 900, sw: 0, ls: 0.06 }, hit: { f: 'serif', w: 900, sw: 0, ls: 0.03 }, enter: 'wipe', mark: 'rule', strike: 'double', badge: 'diamond', warn: 'seal' },
  edu: { base: { f: 'round', w: 700, sw: 0.13, ls: 0.065 }, hit: { f: 'note', w: 700, sw: 0.12, ls: 0.06 }, enter: 'write', mark: 'marker', strike: 'redpen', badge: 'circle', warn: 'ring', tilt: -1 },
  promo: { base: { f: 'black', w: 900, sw: 0.12, ls: 0.06, skew: 0.12 }, hit: { f: 'black', w: 900, sw: 0.1, ow: 0.2, ls: 0.1, skew: 0.12 }, enter: 'spring', mark: 'burst', strike: 'x', badge: 'star', warn: 'bang', tilt: -4 },
};

// 畫一格時共用的狀態：畫布、調性、顏色、現在的時間（秒）
let c: Ctx;
let cursor = true;
let T: Tone;
let B: FxColors;
/** 字的顏色、描邊和陰影的顏色（淺色背景上對調） */
let TEXT: string;
let EDGE: string;
let now = 0;
/** 這一頁臉在哪裡（px），打光要避開 */
let faces: number[][] = [];
let FONT: Record<Family, string>;
/** 使用者自己匯入的字型 */
let OWN: OwnFonts | undefined;
/** 只畫字、不畫描邊和陰影（逐字畫的時候，第二層用） */
let onlyFill = false;
/** 檢查用：只留單數（1）或雙數（0）的字，或全部的字＋黑色的描邊（seen），其他裝飾都不畫；ord 是現在這個詞的第一個字、這個字，在這一行排第幾 */
let ink: InkProbe | null = null;
/** 檢查用：飛出去的泡泡、碎屑不是字，會跑到字的後面，不算 */
let probing = false;
let ord = 0;
const PAINT = new Set(['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage']);
const real = new WeakMap<Ctx, Ctx>();
/** 畫布本身；檢查用的畫布換回真的那一張 */
const raw = (x: Ctx) => real.get(x) ?? x;
/** 只有字畫得上去的畫布 */
function inkOnly(ctx: Ctx): Ctx {
  const p = new Proxy(ctx, {
    get: (o, k) => {
      if (PAINT.has(k as string)) return () => {};
      const v = Reflect.get(o, k, o) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(o) : v;
    },
    set: (o, k, v) => Reflect.set(o, k, v, o),
  });
  real.set(p, ctx);
  return p;
}

function begin(ctx: Ctx, s: FxScene, t: number) {
  ink = s.probe?.ink ?? null;
  probing = s.probe !== undefined;
  ord = 0;
  faces = [];
  c = ink === null ? ctx : inkOnly(ctx);
  T = TONES[s.tone];
  B = s.colors;
  cursor = s.cursor !== false;
  [TEXT, EDGE] = B.onLight ? [B.ink, B.paper] : [B.paper, B.ink];
  now = t;
  OWN = s.own;
  const latin = s.latin ? `"${s.latin}",` : '';
  // 前面是專案附的開源字型；沒有裝就用這台電腦的字型（macOS 內建）。
  // 黑體最後一定要接字幕字型：雲端電腦沒有思源黑體、蘋方，不接就會變成系統隨便挑的字，沒有任何錯誤訊息
  FONT = {
    black: `${latin}"${s.family}","Noto Sans TC","PingFang TC",sans-serif`,
    sans: `${latin}"Noto Sans TC","PingFang TC","${s.family}",sans-serif`,
    round: `${latin}"Studio Round","Yuanti TC","Noto Sans TC",sans-serif`,
    serif: '"Studio Serif","Songti TC","Noto Serif TC",serif',
    hand: '"Studio Hand","HanziPen TC","Hannotate TC","Noto Sans TC",cursive',
    note: '"Studio Hand","Hannotate TC","HanziPen TC","Noto Sans TC",cursive',
    digit: `${latin}"${s.family}",sans-serif`,
  };
}

const HAND: Face = { f: 'hand', w: 700, sw: 0.1, ls: 0.05 };
const face = (b: Pick<Box, 'hit' | 'hand'>) => (b.hand ? HAND : b.hit ? T.hit : T.base);
const roleOf = (b: Pick<Box, 'hit' | 'hand'>) => (b.hand ? 'hand' : b.hit ? 'key' : 'main') as 'main' | 'key' | 'hand';
/** 字距（字級的幾倍）：自己匯入的字型留白比較少時再多加一點 */
const spacing = (b: Pick<Box, 'hit' | 'hand'>) => (face(b).ls ?? 0) + (OWN ? ownPad(OWN, roleOf(b)) : 0);
/** 自己匯入的字型，墨水中心比思源黑體高多少（字級的幾倍）：上下置中用 */
const lift = (role: 'main' | 'key' | 'hand') => (ownOf(OWN, role)?.mid ?? NOTO.mid) - NOTO.mid;
function setFont(b: Pick<Box, 'hit' | 'hand' | 's'>) {
  const f = face(b);
  c.font = `${f.w} ${b.s}px ${ownStack(OWN, roleOf(b), FONT[f.f])}`;
  c.letterSpacing = `${spacing(b) * b.s}px`;
}
function width(b: Pick<Box, 'hit' | 'hand' | 's' | 'str'>, s = b.str) {
  setFont(b);
  return c.measureText(s).width - spacing(b) * b.s;
}

/** 一段字：左緣 x、中心 y */
function text(b: Box, x: number, y: number, o: Ink = {}) {
  const f = face(b);
  const s = b.s;
  const sw = onlyFill ? 0 : (o.sw ?? f.sw) * s;
  const ow = onlyFill ? 0 : (o.ow ?? f.ow ?? 0) * s;
  c.save();
  c.translate(x, y + s * (0.365 + lift(roleOf(b))));
  if (f.skew && !o.straight) c.transform(1, 0, -f.skew, 1, s * 0.36 * f.skew, 0);
  setFont(b);
  c.lineJoin = 'round';
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  const str = o.str ?? b.str;
  if (ink !== null) {
    if (!o.ghost) {
      // 每個字往外胖一圈（最小空隙的一半）：兩個字太近也算疊到
      const real = raw(c);
      if (ink === 'seen' && Math.max(ow, sw)) {
        real.strokeStyle = '#000000';
        real.lineWidth = Math.max(ow, sw) * 2;
        real.strokeText(str, 0, 0);
      }
      real.fillStyle = real.strokeStyle = '#FFFFFF';
      real.lineWidth = MIN_GAP * s;
      let acc = '';
      [...str].forEach((ch, i) => {
        if (ink === 'seen' || (ord + i) % 2 === ink) {
          const dx = acc ? c.measureText(acc).width : 0;
          real.strokeText(ch, dx, 0);
          real.fillText(ch, dx, 0);
        }
        acc += ch;
      });
    }
    c.restore();
    return;
  }
  const shade = !onlyFill && (o.shadow ?? true);
  if (shade) {
    c.shadowColor = rgba(sw && !B.onLight ? '#000000' : EDGE, sw ? 0.38 : 0.75);
    c.shadowBlur = s * (sw ? 0.12 : 0.22);
    c.shadowOffsetY = s * (sw ? 0.06 : 0.03);
  }
  if (ow) {
    c.strokeStyle = o.outer ?? TEXT;
    c.lineWidth = ow * 2;
    c.strokeText(str, 0, 0);
    c.shadowColor = 'transparent';
  }
  if (sw) {
    c.strokeStyle = o.stroke ?? EDGE;
    c.lineWidth = sw * 2;
    c.strokeText(str, 0, 0);
    c.shadowColor = 'transparent';
  }
  c.fillStyle = o.fill ?? TEXT;
  c.fillText(str, 0, 0);
  if (shade && !sw) {
    // 沒有描邊的調性：陰影疊兩次，亮背景上也看得清楚
    c.fillText(str, 0, 0);
    c.shadowColor = 'transparent';
    c.fillText(str, 0, 0);
  }
  c.restore();
}

/** 一個字一個字處理：字元、離左緣多遠、字寬、第幾個 */
function each(b: Box, fn: (ch: string, dx: number, w: number, i: number, n: number) => void) {
  const chars = [...b.str];
  const first = ord;
  // 畫兩層：先全部照常畫，再只畫字，後一個字的描邊才不會蓋到前一個字
  for (const top of [false, true]) {
    onlyFill = top;
    let acc = '';
    chars.forEach((ch, i) => {
      const dx = acc ? width(b, acc) + spacing(b) * b.s : 0;
      acc += ch;
      ord = first + i;
      fn(ch, dx, width(b, ch), i, chars.length);
    });
  }
  ord = first;
  onlyFill = false;
}

// ── 畫筆 ──

function rr(x: number, y: number, w: number, h: number, r: number) {
  const p = new Path2D();
  p.roundRect(x, y, Math.max(0, w), h, Math.max(0, Math.min(r, h / 2, w / 2)));
  return p;
}
/** 手繪線：照點慢慢畫出來，每 1/8 秒抖一下 */
function pen(pts: Pt[], lw: number, color: string, p: number, seed = 1, wob = 3) {
  if (p <= 0) return;
  const len: number[] = [];
  for (let i = 1; i < pts.length; i++) len.push(Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  let left = len.reduce((a, b) => a + b, 0) * p;
  const j = (i: number) => (rnd(seed + i * 7 + boil(now) * 3) - 0.5) * wob * 2;
  c.save();
  c.strokeStyle = color;
  c.lineCap = c.lineJoin = 'round';
  c.lineWidth = lw;
  c.beginPath();
  c.moveTo(pts[0]![0] + j(0), pts[0]![1] + j(1));
  for (let i = 1; i < pts.length && left > 0; i++) {
    const q = Math.min(1, left / (len[i - 1]! || 1));
    c.lineTo(lerp(pts[i - 1]![0], pts[i]![0], q) + j(i * 2), lerp(pts[i - 1]![1], pts[i]![1], q) + j(i * 2 + 1));
    left -= len[i - 1]!;
  }
  c.stroke();
  c.restore();
}
const seg = (x0: number, y0: number, x1: number, y1: number, n = 8, bow = 0): Pt[] =>
  Array.from({ length: n + 1 }, (_, i) => [lerp(x0, x1, i / n), lerp(y0, y1, i / n) + Math.sin((i / n) * Math.PI) * bow]);
const loop = (cx: number, cy: number, rx: number, ry: number, turns = 1.12, n = 40, a0 = -2.4): Pt[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + (i / n) * TAU * turns;
    const g = 1 + (i / n) * 0.05;
    return [cx + Math.cos(a) * rx * g, cy + Math.sin(a) * ry * g];
  });
function star(r: number, n: number, inner: number) {
  const p = new Path2D();
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * TAU;
    const q = i % 2 ? r * inner : r;
    p.lineTo(Math.cos(a) * q, Math.sin(a) * q);
  }
  p.closePath();
  return p;
}
function disc(x: number, y: number, r: number, fill: string) {
  c.fillStyle = fill;
  c.beginPath();
  c.arc(x, y, Math.max(0, r), 0, TAU);
  c.fill();
}
function spark(x: number, y: number, r: number) {
  c.save();
  c.translate(x, y);
  c.fillStyle = '#fff';
  c.fill(star(r, 4, 0.16));
  c.restore();
}
/** 警示三角形 */
function tri(x: number, y: number, s: number, col: string, ink: string) {
  if (s <= 0) return;
  c.save();
  c.translate(x, y);
  c.lineJoin = 'round';
  c.strokeStyle = c.fillStyle = col;
  c.lineWidth = s * 0.22;
  c.beginPath();
  c.moveTo(0, -s * 0.42);
  c.lineTo(s * 0.48, s * 0.38);
  c.lineTo(-s * 0.48, s * 0.38);
  c.closePath();
  c.stroke();
  c.fill();
  c.fillStyle = ink;
  c.fill(rr(-s * 0.055, -s * 0.24, s * 0.11, s * 0.36, s * 0.05));
  disc(0, s * 0.25, s * 0.07, ink);
  c.restore();
}
/** 以某一點為中心旋轉（度） */
/** 整個詞歪幾度；上下有別行時，字越長歪得越少，兩端才不會碰到上下行 */
function turn(b: Box, deg: number) {
  const most = ((b.room ?? OPEN).up + b.s * (OWN ? 0.01 : 0.08)) / Math.max(1, b.w / 2);
  c.translate(b.x + b.w / 2, b.y);
  c.rotate(Math.sign(deg) * Math.min(Math.abs(deg * Math.PI) / 180, Math.asin(Math.min(1, most))));
  c.translate(-b.x - b.w / 2, -b.y);
}
/** 一團柔光（品牌色）。臉的地方挖掉、邊緣慢慢淡，膚色才不會變黃；先畫在小張的再放大，柔光看不出差別 */
function glow(x: number, y: number, r: number, alpha: number) {
  const paint = (k: Ctx) => {
    const g = k.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(B.accent, alpha));
    g.addColorStop(1, rgba(B.accent, 0));
    k.fillStyle = g;
    k.fillRect(x - r, y - r, r * 2, r * 2);
  };
  c.save();
  if (!faces.length) paint(c);
  else {
    const S = 4, cv = new OffscreenCanvas(Math.ceil((r * 2) / S), Math.ceil((r * 2) / S)), k = cv.getContext('2d') as unknown as Ctx;
    k.scale(1 / S, 1 / S);
    k.translate(r - x, r - y);
    paint(k);
    k.globalCompositeOperation = 'destination-out';
    for (const [fx, fy, fw, fh] of faces as [number, number, number, number][]) {
      // 臉框只到眉毛、下巴，往外多挖一圈到頭髮和脖子
      k.save();
      k.translate(fx + fw / 2, fy + fh * 0.46);
      k.scale(fw * 1.25, fh * 1.35);
      const m = k.createRadialGradient(0, 0, 0, 0, 0, 1);
      m.addColorStop(0, '#000');
      m.addColorStop(0.62, '#000');
      m.addColorStop(1, 'rgba(0,0,0,0)');
      k.fillStyle = m;
      k.fillRect(-1, -1, 2, 2);
      k.restore();
    }
    c.drawImage(cv, x - r, y - r, cv.width * S, cv.height * S);
  }
  c.restore();
}
/** 在字的形狀裡面畫東西（水位、咬痕） */
function inside(b: Box, fn: () => void) {
  const pad = Math.ceil(b.s * 0.6);
  const cv = new OffscreenCanvas(Math.ceil(b.w + pad * 2), Math.ceil(b.s * 1.3 + pad * 2));
  const keep = c;
  const layer = cv.getContext('2d') as unknown as Ctx;
  c = ink === null ? layer : inkOnly(layer);
  c.translate(pad - b.x, pad + b.s * 0.65 - b.y);
  try {
    fn();
  } finally {
    c = keep;
  }
  raw(c).drawImage(cv, b.x - pad, b.y - b.s * 0.65 - pad);
}

// ── 進場手感：移動畫布、回傳透明度 ──

/** 旁邊沒有字 */
const OPEN = { left: Infinity, side: Infinity, up: Infinity, edge: Infinity };
const ENTER: Record<Enter, (t: number, b: Box) => number> = {
  slam: (t, b) => {
    const p = prog(t, 0, 0.12);
    // 放大、轉角度都會往外長：旁邊、上下行空多少就演多大，一格都不能碰到別的字
    const [hw, hh] = [b.w / 2, b.s / 2];
    const { side, up } = b.room ?? OPEN;
    const k = clamp(Math.min(side / (0.5 * hw + 0.09 * hh), up / (0.5 * hh + 0.09 * hw)));
    const z = lerp(1 + 0.5 * k, 1, p * p);
    const q = Math.max(0, t - 0.12);
    const sh = p < 1 ? 0 : Math.exp(-q * 16) * Math.sin(q * 70);
    const cx = b.x + b.w / 2;
    c.translate(cx, b.y + sh * b.s * 0.07);
    c.rotate((1 - p) * -0.09 * k + sh * 0.02);
    c.scale(z + Math.max(0, sh) * 0.05, z - Math.max(0, sh) * 0.09);
    c.translate(-cx, -b.y);
    return clamp(p * 2.2);
  },
  mask: (t, b) => {
    const p = out5(prog(t, 0, 0.3));
    if (p < 0.98) {
      const r = new Path2D();
      r.rect(b.x - b.w, b.y - b.s * 0.72, b.w * 3, b.s * 1.44);
      c.clip(r);
    }
    c.translate(0, (1 - p) * b.s * 1.1);
    return 1;
  },
  spring: (t, b) => {
    // 彈過頭只留一點點，不然會有幾格碰到旁邊的字、上下行
    const raw = Math.max(0.01, spring(t + 0.03, 2.7, 9));
    const q = raw > 1 ? 1 + (raw - 1) * 0.3 : raw;
    turn(b, (1 - q) * 6);
    const cx = b.x + b.w / 2;
    c.translate(cx, b.y);
    c.scale(q, Math.max(0.01, q * (1 + (1 - q) * 0.25)));
    c.translate(-cx, -b.y);
    return clamp(t * 20);
  },
  blur: (t, b) => {
    const p = out3(prog(t, 0, 0.5));
    if (p < 0.98) c.filter = `blur(${((1 - p) * b.s * 0.16).toFixed(1)}px)`;
    const cx = b.x + b.w / 2;
    c.translate(cx, b.y);
    c.scale(lerp(1.08, 1, p), 1);
    c.translate(-cx, -b.y);
    return p;
  },
  rise: (t, b) => {
    const p = out3(prog(t, 0, 0.32));
    c.translate(0, (1 - p) * b.s * 0.4);
    return p;
  },
  wipe: (t, b) => {
    const p = io(prog(t, 0, 0.36));
    if (p < 1) {
      const r = new Path2D();
      r.rect(b.x - b.s * 0.3, b.y - b.s, (b.w + b.s * 0.6) * p, b.s * 2);
      c.clip(r);
    }
    return 1;
  },
  write: (t, b) => {
    const p = prog(t, 0, 0.3);
    if (p < 1) {
      const r = new Path2D();
      r.rect(b.x - b.s * 0.3, b.y - b.s, (b.w + b.s * 0.6) * p, b.s * 2);
      c.clip(r);
    }
    turn(b, Math.sin(boil(now) * 2.3) * 0.35);
    return 1;
  },
  cut: (t) => clamp(t * 30 + 0.35),
};

/** 已經站著的詞，唸到的時候彈一下：旁邊、上下行空多少就彈多大 */
function nudge(t: number, b: Box) {
  const { side, up } = b.room ?? OPEN;
  const z = 1 + Math.min(0.08, (side * 2) / b.w, (up * 2) / b.s) * Math.sin(prog(t, 0, 0.24) * Math.PI);
  const cx = b.x + b.w / 2;
  c.translate(cx, b.y);
  c.scale(z, z);
  c.translate(-cx, -b.y);
  return 1;
}
function group(b: Box, t: number, fn: () => void, o: { enter?: Enter; tilt?: number } = {}) {
  c.save();
  c.globalAlpha *= b.stands ? nudge(t, b) : ENTER[o.enter ?? T.enter](t, b);
  const tilt = o.tilt ?? T.tilt;
  if (tilt && b.hit) turn(b, tilt);
  fn();
  c.restore();
}

// ── 重點底：畫底、回傳字要怎麼改 ──

const MARK: Record<Mark, (b: Box, p: number, seed: number, col: string) => Ink> = {
  // 撕下來的膠帶：兩頭毛邊
  tape: (b, p, seed, col) => {
    const x0 = b.x - b.s * 0.22;
    const x1 = lerp(x0, b.x + b.w + b.s * 0.22, out3(p));
    const y0 = b.y - b.s * 0.62;
    const y1 = b.y + b.s * 0.62;
    const n = 7;
    c.save();
    turn(b, -1.5);
    c.shadowColor = 'rgba(0,0,0,.35)';
    c.shadowBlur = 14;
    c.shadowOffsetY = 7;
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y0 + 4);
    for (let i = 0; i <= n; i++) c.lineTo(x1 + (i % 2 ? 9 : -5) + rnd(seed + i) * 8, lerp(y0 + 4, y1, i / n));
    c.lineTo(x0, y1 - 3);
    for (let i = n; i >= 0; i--) c.lineTo(x0 + (i % 2 ? -9 : 5) - rnd(seed + i + 20) * 8, lerp(y0, y1 - 3, i / n));
    c.closePath();
    c.fillStyle = col;
    c.fill();
    c.shadowColor = 'transparent';
    c.clip();
    c.fillStyle = 'rgba(255,255,255,.22)';
    c.fillRect(x0 - 20, y0, x1 - x0 + 40, b.s * 0.1);
    for (let i = 0; i < 9; i++) {
      c.fillStyle = `rgba(0,0,0,${0.03 + rnd(seed + i) * 0.05})`;
      c.fillRect(x0, lerp(y0, y1, rnd(seed + i * 3)), x1 - x0, 2);
    }
    c.restore();
    return { fill: onto(col), sw: 0, ow: 0, shadow: false };
  },
  // 被游標框選
  select: (b, p, _seed, col) => {
    const m = b.s * 0.16;
    const x0 = b.x - m;
    const y0 = b.y - b.s * 0.62;
    const w = (b.w + m * 2) * out5(clamp(p * 1.3));
    const h = b.s * 1.24;
    const r = b.s * 0.065;
    c.save();
    c.fillStyle = rgba(col, 0.26);
    c.fillRect(x0, y0, w, h);
    c.strokeStyle = col;
    c.lineWidth = Math.max(3, b.s * 0.035);
    c.strokeRect(x0, y0, w, h);
    for (const [x, y] of [[x0, y0], [x0 + w, y0], [x0, y0 + h], [x0 + w, y0 + h]] as Pt[]) {
      c.fillStyle = '#fff';
      c.fillRect(x - r, y - r, r * 2, r * 2);
      c.strokeRect(x - r, y - r, r * 2, r * 2);
    }
    if (!cursor || b.below) {
      c.restore();
      return {};
    }
    c.translate(x0 + w + 4, y0 + h + 2);
    c.scale(b.s * 0.02, b.s * 0.02);
    c.fillStyle = '#fff';
    c.strokeStyle = B.ink;
    c.lineWidth = 4;
    c.lineJoin = 'round';
    c.beginPath();
    for (const [x, y] of [[0, 0], [0, 34], [8, 27], [13, 39], [19, 36], [14, 25], [25, 25]] as Pt[]) c.lineTo(x, y);
    c.closePath();
    c.fill();
    c.stroke();
    c.restore();
    return {};
  },
  brush: (b, p, seed, col) => {
    const y = b.y + b.s * 0.56;
    for (let i = 0; i < 5; i++) {
      pen(seg(b.x - b.s * 0.1 + i * 5, y + i * b.s * 0.035, b.x + b.w + b.s * 0.12 - i * 9, y - b.s * 0.05 + i * b.s * 0.04, 10, b.s * 0.07), b.s * 0.055, col, out3(p), seed + i, 1.6);
    }
    return { fill: tint(col, 0.12) };
  },
  hair: (b, p, _seed, col) => {
    const m = b.x + b.w / 2;
    const h = Math.max(1, (b.w / 2 + b.s * 0.2) * io(p));
    const g = c.createLinearGradient(m - h, 0, m + h, 0);
    g.addColorStop(0, rgba(col, 0));
    g.addColorStop(0.5, col);
    g.addColorStop(1, rgba(col, 0));
    c.save();
    c.fillStyle = g;
    c.fillRect(m - h, b.y + b.s * 0.7, h * 2, 3);
    c.restore();
    const k = prog(p, 0.4, 0.6);
    if (k > 0) spark(b.x + b.w + b.s * 0.12, b.y - b.s * 0.5, b.s * 0.26 * Math.sin(k * Math.PI * 0.85));
    return { fill: tint(col, 0.35) };
  },
  pill: (b, p, _seed, col) => {
    const w = (b.w + b.s * 0.72) * out3(p);
    c.save();
    c.globalAlpha *= clamp(p * 3);
    c.fillStyle = col;
    c.shadowColor = 'rgba(0,0,0,.25)';
    c.shadowBlur = 16;
    c.shadowOffsetY = 6;
    c.fill(rr(b.x + b.w / 2 - w / 2, b.y - b.s * 0.66, w, b.s * 1.32, b.s));
    c.restore();
    return { fill: B.paper, shadow: false };
  },
  rule: (b, p, _seed, col) => {
    const m = b.x + b.w / 2;
    const h = (b.w / 2 + b.s * 0.25) * io(p);
    c.save();
    c.fillStyle = col;
    for (const y of [b.y - b.s * 0.76, b.y + b.s * 0.74]) c.fillRect(m - h, y, h * 2, 3);
    c.restore();
    const g = c.createLinearGradient(0, -b.s * 0.8, 0, b.s * 0.1);
    g.addColorStop(0, mix(col, '#FFFFFF', 0.8));
    g.addColorStop(0.5, col);
    g.addColorStop(1, mix(col, '#000000', 0.25));
    return { fill: g };
  },
  marker: (b, p, seed, col) => {
    for (let i = 0; i < 3; i++) {
      pen(seg(b.x - b.s * 0.12, b.y + (i - 1) * b.s * 0.36 + b.s * 0.05, b.x + b.w + b.s * 0.12, b.y + (i - 1) * b.s * 0.34, 9, 3), b.s * 0.44, col, clamp(p * 3 - i), seed + i, 2);
    }
    return { fill: B.ink, sw: 0, shadow: false };
  },
  burst: (b, p, _seed, col) => {
    const q = back(p);
    c.save();
    c.translate(b.x + b.w / 2, b.y);
    c.scale(Math.max(0, q * (b.w / b.s) * 0.31), Math.max(0, q * 0.4));
    c.rotate(0.1 + boil(now) * 0.02);
    c.fillStyle = B.alert;
    c.fill(star(b.s * 2.35, 18, 0.84));
    c.restore();
    return { fill: col, stroke: B.ink, outer: '#fff' };
  },
};

/** 重點底畫到哪、字的顏色就換到哪（還沒畫到的地方保持原本的字，看得清楚） */
function marked(b: Box, p: number, col: string, draw: (o: Ink) => void = (o) => text(b, b.x, b.y, o), tweak: (o: Ink) => Ink = (o) => o) {
  if (p < 1) draw({});
  if (p <= 0) return;
  const o = tweak(MARK[T.mark](b, p, b.x, col));
  if (p >= 1) return draw(o);
  const fromCenter = ['pill', 'hair', 'rule', 'burst'].includes(T.mark);
  const m = b.s * 0.25;
  const w = (b.w + m * 2) * (T.mark === 'marker' ? clamp(p * 3 - 1) : out3(p));
  const r = new Path2D();
  r.rect(fromCenter ? b.x + b.w / 2 - w / 2 : b.x - m, b.y - b.s, w, b.s * 2);
  c.save();
  c.clip(r);
  draw(o);
  c.restore();
}

// ── 劃掉 ──

const bar = (x: number, y: number, w: number, h: number, r = 0) => {
  c.save();
  c.fillStyle = B.alert;
  c.fill(rr(x, y, w, h, r));
  c.restore();
};
const STRIKE: Record<Strike, (b: Box, p: number, seed: number) => void> = {
  spray: (b, p, s) => {
    if (p <= 0) return;
    const y = b.y + b.s * 0.02;
    const x0 = b.x - b.s * 0.25;
    const end = b.x + b.w + b.s * 0.25;
    const x1 = lerp(x0, end, out3(p));
    c.save();
    c.lineCap = 'round';
    c.strokeStyle = c.fillStyle = B.alert;
    c.lineWidth = b.s * 0.17;
    c.beginPath();
    c.moveTo(x0, y + b.s * 0.1);
    c.quadraticCurveTo((x0 + x1) / 2, y - b.s * 0.12, x1, y - b.s * 0.06);
    c.stroke();
    const a = c.globalAlpha;
    for (let i = 0; i < 70; i++) {
      const x = lerp(x0, end, rnd(s + i));
      if (x > x1) continue;
      const d = (rnd(s + i * 3) - 0.5) * b.s * 0.55;
      c.globalAlpha = a * (0.75 - Math.abs(d) / b.s);
      disc(x, y + d, 1.5 + rnd(s + i * 5) * 3.4, B.alert);
    }
    c.globalAlpha = a;
    for (const [u, l] of [[0.3, 0.5], [0.72, 0.8]] as Pt[]) {
      const x = lerp(x0, b.x + b.w, u);
      if (x < x1) c.fill(rr(x, y, b.s * 0.05, b.s * 0.2 + b.s * l * 0.6 * prog(p, u * 0.6, 0.6), 9));
    }
    c.restore();
  },
  line: (b, p) => bar(b.x - b.s * 0.12, b.y - b.s * 0.04, (b.w + b.s * 0.24) * out5(p), b.s * 0.08, 9),
  crayon: (b, p, s) => {
    for (let i = 0; i < 4; i++) {
      pen(seg(b.x - b.s * 0.15, b.y + (i - 1.5) * b.s * 0.07, b.x + b.w + b.s * 0.15, b.y + (1.5 - i) * b.s * 0.09, 12), b.s * 0.06, rgba(B.alert, 0.85), clamp(p * 1.6 - i * 0.2), s + i, 4);
    }
  },
  hairline: (b, p) => bar(b.x - b.s * 0.1, b.y, (b.w + b.s * 0.2) * io(p), 4),
  cross: (b, p) => {
    STRIKE.line(b, clamp(p * 1.5), 0);
    const r = b.s * 0.28 * back(prog(p, 0.5, 0.5));
    if (p <= 0.5 || r <= 0) return;
    const x = b.x + b.w + b.s * 0.16;
    const y = b.y - b.s * 0.56;
    c.save();
    disc(x, y, r, B.alert);
    c.strokeStyle = '#fff';
    c.lineWidth = r * 0.3;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(x - r * 0.4, y - r * 0.4);
    c.lineTo(x + r * 0.4, y + r * 0.4);
    c.moveTo(x + r * 0.4, y - r * 0.4);
    c.lineTo(x - r * 0.4, y + r * 0.4);
    c.stroke();
    c.restore();
  },
  double: (b, p) => {
    for (const d of [-0.07, 0.07]) bar(b.x - b.s * 0.15, b.y + d * b.s, (b.w + b.s * 0.3) * io(p), 4);
  },
  redpen: (b, p, s) => pen(Array.from({ length: 8 }, (_, i) => [lerp(b.x - b.s * 0.1, b.x + b.w + b.s * 0.1, i / 7), b.y + (i % 2 ? -1 : 1) * b.s * 0.2] as Pt), b.s * 0.07, B.alert, p, s, 3),
  x: (b, p, s) => {
    const y0 = b.y - b.s * 0.5;
    const y1 = b.y + b.s * 0.5;
    for (const [from, to, q] of [[b.x, b.x + b.w, clamp(p * 2)], [b.x + b.w, b.x, clamp(p * 2 - 1)]] as [number, number, number][]) {
      pen(seg(from, y0, to, y1), b.s * 0.16, '#fff', q, s, 2);
      pen(seg(from, y0, to, y1), b.s * 0.1, B.alert, q, s, 2);
    }
  },
};

// ── 條列徽章 ──

function num(n: string, x: number, y: number, s: number, fill: string, f: Family = 'digit', w = 900) {
  c.save();
  // 徽章裡的數字跟著重點字的字型；「NG!」「慎」是印章圖案，不換
  const own = /^\d+$/.test(n) ? OWN : undefined;
  c.font = `${w} ${s}px ${ownStack(own, 'key', FONT[f])}`;
  c.letterSpacing = '0px';
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.fillStyle = fill;
  const m = own && c.measureText(n);
  c.fillText(n, x, y + (m ? (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 : s * 0.355));
  c.restore();
}
const ring = (x: number, y: number, r: number, p: number) => {
  c.beginPath();
  c.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + TAU * p);
  c.stroke();
};
const BADGE: Record<Badge, (n: string, x: number, y: number, r: number, t: number) => void> = {
  // 螺帽鎖緊
  nut: (n, x, y, r, t) => {
    const p = out3(prog(t, 0, 0.34));
    const a = (1 - p) * -2.4;
    c.save();
    c.translate(x, y);
    c.scale(lerp(1.6, 1, p), lerp(1.6, 1, p));
    c.rotate(a);
    c.lineJoin = 'round';
    c.fillStyle = c.strokeStyle = B.accent;
    c.lineWidth = r * 0.26;
    c.shadowColor = 'rgba(0,0,0,.4)';
    c.shadowBlur = 16;
    c.shadowOffsetY = 8;
    c.beginPath();
    for (let i = 0; i < 6; i++) c.lineTo(Math.cos((i / 6) * TAU) * r * 0.92, Math.sin((i / 6) * TAU) * r * 0.92);
    c.closePath();
    c.stroke();
    c.shadowColor = 'transparent';
    c.fill();
    disc(0, 0, r * 0.68, B.ink);
    c.strokeStyle = 'rgba(255,255,255,.35)';
    c.lineWidth = r * 0.05;
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      c.arc(0, 0, r * (0.68 - i * 0.045), 0.4 + i, 2.4 + i);
      c.stroke();
    }
    c.rotate(-a);
    num(n, 0, 0, r * 1.02, B.paper);
    c.restore();
  },
  mono: (n, x, y, r, t) => {
    const q = rr(x - r, y - r * 0.8, r * 2, r * 1.6, r * 0.3);
    c.save();
    c.strokeStyle = B.accent;
    c.lineWidth = r * 0.07;
    c.fillStyle = rgba(B.ink, 0.75);
    c.fill(q);
    c.setLineDash([out5(prog(t, 0, 0.35)) * r * 8, 9999]);
    c.stroke(q);
    c.restore();
    num(n.padStart(2, '0'), x, y, r * 1.02, B.paper, 'digit', 800);
  },
  plate: (n, x, y, r, t) => {
    const q = spring(t, 2.7, 8);
    c.save();
    c.translate(x, y);
    c.scale(q, q);
    c.rotate((1 - q) * 1.2);
    c.fillStyle = B.paper;
    c.fill(star(r * 1.12, 16, 0.92));
    disc(0, 0, r * 0.8, B.accent);
    c.restore();
    num(n, x, y, r * 1.05, B.ink, 'round', 700);
  },
  serif: (n, x, y, r, t) => {
    const p = io(prog(t, 0, 0.5));
    c.save();
    c.strokeStyle = B.accent;
    c.lineWidth = 3;
    ring(x, y, r * 0.95, p);
    c.globalAlpha *= p;
    num(n, x, y, r * 1.1, B.paper, 'serif', 400);
    c.restore();
  },
  disc: (n, x, y, r, t) => {
    const p = out3(prog(t, 0, 0.35));
    c.save();
    c.globalAlpha *= p;
    disc(x, y, r * lerp(0.7, 0.86, p), B.accent);
    c.strokeStyle = rgba(B.accent, 0.5);
    c.lineWidth = r * 0.08;
    ring(x, y, r * 1.02, p);
    num(n, x, y, r * 1.05, B.paper, 'round', 700);
    c.restore();
  },
  diamond: (n, x, y, r, t) => {
    const p = io(prog(t, 0, 0.45));
    c.save();
    c.translate(x, y);
    c.rotate(Math.PI / 4 + (1 - p) * 1.2);
    c.globalAlpha *= p;
    c.strokeStyle = B.accent;
    c.lineWidth = 4;
    c.strokeRect(-r * 0.72, -r * 0.72, r * 1.44, r * 1.44);
    c.lineWidth = 1.5;
    c.strokeRect(-r * 0.6, -r * 0.6, r * 1.2, r * 1.2);
    c.restore();
    num(n, x, y, r * 0.95 * (0.7 + 0.3 * p), B.accent, 'serif', 700);
  },
  circle: (n, x, y, r, t) => {
    num(n, x, y, r * 1.3 * out3(prog(t, 0, 0.15)), B.paper, 'note', 700);
    pen(loop(x, y, r * 0.95, r * 0.88, 1.5), r * 0.1, B.accent, prog(t, 0.08, 0.4), 5, 2);
  },
  star: (n, x, y, r, t) => {
    const q = spring(t, 3, 8);
    c.save();
    c.translate(x, y);
    c.scale(q, q);
    c.rotate(boil(now) * 0.05);
    c.fillStyle = '#fff';
    c.fill(star(r * 1.28, 12, 0.76));
    c.fillStyle = B.alert;
    c.fill(star(r * 1.12, 12, 0.76));
    c.restore();
    num(n, x, y, r * 1.1, B.accent);
  },
};

// ── 警告 ──

const WARN: Record<Warn, (b: Box, t: number) => Ink> = {
  hazard: (b, t) => {
    const m = b.s * 0.35;
    const h = b.s * 0.2;
    const x0 = b.x - m;
    const full = b.w + m * 2;
    const w = full * out3(prog(t, 0.06, 0.22));
    const g = h * 1.5;
    for (const d of [-1, 1]) {
      const y = b.y + d * b.s * 0.8 - h / 2;
      const r = new Path2D();
      r.rect(d < 0 ? x0 : x0 + full - w, y, w, h);
      c.save();
      turn(b, -1.5);
      c.clip(r);
      c.fillStyle = B.ink;
      c.fillRect(x0, y, full, h);
      c.fillStyle = B.alert;
      for (let x = x0 - g * 4 + ((now * 60 * -d) % (g * 2)); x < x0 + full + g * 2; x += g * 2) {
        c.beginPath();
        c.moveTo(x, y + h);
        c.lineTo(x + h, y);
        c.lineTo(x + h + g, y);
        c.lineTo(x + g, y + h);
        c.closePath();
        c.fill();
      }
      c.restore();
    }
    return {};
  },
  glitch: (b, t) => {
    const k = Math.exp(-t * 5);
    tri(b.x - b.s * 0.02, b.y - b.s * 0.84, b.s * 0.52 * back(prog(t, 0, 0.25)), B.alert, '#fff');
    return { split: (rnd(boil(now * 3)) - 0.5) * b.s * 0.22 * k + b.s * 0.03 * k, fill: tint(B.alert, 0.25) };
  },
  ng: (b, t) => {
    const q = Math.max(0, spring(t - 0.12, 3, 8));
    c.save();
    c.translate(b.x + b.w + b.s * 0.1, b.y - b.s * 0.72);
    c.rotate(0.2);
    c.scale(q, q);
    num('NG!', 0, 0, b.s * 0.62, B.alert, 'hand', 700);
    c.restore();
    return { fill: tint(B.alert, 0.2) };
  },
  soft: (b, t) => {
    MARK.hair(b, prog(t, 0.1, 0.6), 1, B.alert);
    return { fill: tint(B.alert, 0.35) };
  },
  capsule: (b, t) => {
    MARK.pill(b, prog(t, 0, 0.3), 1, B.alert);
    return { fill: '#FFFFFF', shadow: false };
  },
  seal: (b, t) => {
    const p = prog(t, 0.2, 0.12);
    if (p <= 0) return {};
    const s = b.s * 0.52;
    c.save();
    c.translate(b.x + b.w + b.s * 0.2, b.y - b.s * 0.35);
    c.rotate(0.12);
    c.scale(lerp(1.8, 1, p * p), lerp(1.8, 1, p * p));
    c.globalAlpha *= clamp(p * 2);
    c.fillStyle = B.alert;
    c.fill(rr(-s / 2, -s / 2, s, s, 6));
    num('慎', 0, 0, s * 0.72, '#fff', 'serif', 900);
    c.restore();
    return {};
  },
  ring: (b, t) => {
    pen(loop(b.x + b.w / 2, b.y, b.w / 2 + b.s * 0.42, b.s * 0.92, 1.35, 60), b.s * 0.075, B.alert, prog(t, 0.12, 0.4), 9, 3);
    return {};
  },
  bang: (b, t) => {
    MARK.burst(b, prog(t, 0, 0.25), 3, B.accent);
    return { fill: '#fff', stroke: B.ink, outer: B.accent };
  },
};

// ── 演法：t 是這個詞開始講之後幾秒 ──

type Act = (b: Box, t: number) => void;
const plain: Act = (b, t) => group(b, t, () => text(b, b.x, b.y));

// ── 字的特效（wordfx.ts）：先把這個詞畫成一張圖，特效只動這張圖 ──

/** 換頁之後只畫上一頁還在飛的碎屑：剩下幾成（0＝平常） */
let trail = 0;
/** 最近用過的詞；同一個詞每一格都要用，不用重畫 */
const words = new Map<string, Word>();
const WORDS_KEPT = 8;
/** 這個詞的圖和筆畫位置；描邊至少這麼粗，碎掉時才有厚度 */
const edgeOf = (b: Box) => Math.max(face(b).sw, 0.09);
function wordOf(b: Box): Word {
  setFont(b);
  // 字型載好之前畫的不能留著用：把量到的筆畫大小也算進去
  const m = c.measureText(b.str);
  const f = face(b);
  const key = [b.str, c.font, c.letterSpacing, f.skew, edgeOf(b), f.ow, TEXT, EDGE, B.onLight, m.width, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent, m.actualBoundingBoxLeft, m.actualBoundingBoxRight].join('|');
  const hit = words.get(key);
  if (hit) return hit;
  const pad = Math.ceil(b.s * 0.32);
  const [w, h] = [Math.ceil(b.w) + pad * 2, Math.ceil(b.s * 1.15) + pad * 2];
  const layer = (o: Ink) => {
    const cv = new OffscreenCanvas(w, h);
    const keep = c;
    c = cv.getContext('2d', { willReadFrequently: o.sw === 0 }) as unknown as Ctx;
    try {
      text(b, pad, h / 2, { ...o, shadow: false });
    } finally {
      c = keep;
    }
    return cv;
  };
  const fill = layer({ sw: 0, ow: 0 });
  const made: Word = { w, h, s: b.s, full: layer({ sw: edgeOf(b) }), fill, text: TEXT, edge: EDGE, light: B.onLight === true, ...wordShape(fill, b.s), cells: new Map() };
  words.set(key, made);
  if (words.size > WORDS_KEPT) words.delete(words.keys().next().value!);
  return made;
}
/** 飛出去的東西不蓋到臉：像飛到人的後面 */
function awayFromFaces(fn: () => void) {
  c.save();
  for (const [x, y, w, h] of faces as [number, number, number, number][]) {
    const m = new Path2D();
    m.rect(-1e4, -1e4, 3e4, 3e4);
    m.ellipse(x + w / 2, y + h * 0.45, w * 0.56, h * 0.58, 0, 0, TAU);
    c.clip(m, 'evenodd');
  }
  fn();
  c.restore();
}
const wordFx =
  (act: WordFxAct): Act =>
  (b, t) => {
    const fx = WORD_FX[act];
    const { at, rush } = turnAt(act, b.dur, b.left);
    // 上一頁留下來的字（對比）：畫停住的樣子；已經不見的就不再出現
    const settled = t > 90;
    const gone = ACTS[act].fx.ends === 'gone' && t >= at;
    const enter = act === 'impact' ? 'slam' : act === 'metal' ? 'cut' : T.enter;
    if (ink !== null) {
      if (!gone) group(b, t, () => text(b, b.x, b.y, { sw: edgeOf(b), shadow: false }), { enter, tilt: 0 });
      return;
    }
    if (settled && gone) return;
    const k = wordOf(b);
    const when = { t: settled ? 9 : t, at, left: b.left, rush, still: probing || settled };
    const origin = () => c.translate(Math.round(b.x) - Math.ceil(b.s * 0.32), Math.round(b.y - k.h / 2));
    const loose = (draw: (typeof fx)['fly']) => {
      if (!draw || when.still) return;
      awayFromFaces(() => {
        origin();
        draw(c, k, when);
      });
    };
    if (trail) {
      c.save();
      c.globalAlpha *= trail;
      loose(fx.fly);
      c.restore();
      return;
    }
    loose(fx.back);
    group(b, t, () => {
      origin();
      fx.body(c, k, when);
    }, { enter, tilt: 0 });
    loose(fx.fly);
  };

const ACT: Record<Exclude<FxToken['act'], 'step'>, Act> = {
  // 平講：直接出現，第一格就看得清楚
  calm: (b, t) => {
    const p = out3(prog(t, 0, 0.1));
    c.save();
    c.globalAlpha *= T.enter === 'blur' || T.enter === 'rise' ? out3(prog(t, -0.03, 0.3)) : lerp(0.5, 1, p);
    c.translate(0, (1 - p) * 8);
    text(b, b.x, b.y);
    c.restore();
  },
  big: plain,
  versus: plain,
  mark: (b, t) => group(b, t, () => marked(b, prog(t, 0.04, 0.24), B.accent)),
  alert: (b, t) =>
    group(b, t, () => {
      marked(b, prog(t, 0.04, 0.24), B.alert, undefined, (o) => (T.mark === 'burst' ? { ...o, fill: '#fff' } : o));
      if (T.mark === 'tape') tri(b.x - b.s * 0.12, b.y - b.s * 0.74, b.s * 0.62 * back(prog(t, 0.16, 0.2)), '#FFD84A', '#1E2A3A');
    }),
  strike: (b, t) => {
    const p = prog(t, Math.max(0.3, Math.min(b.dur, b.left - 0.4)), 0.24);
    group(b, t, () => {
      c.globalAlpha *= 1 - 0.25 * p;
      text(b, b.x, b.y, p > 0 ? { fill: mix(TEXT, '#8B95A5', 0.75 * p) } : {});
    });
    c.save();
    turn(b, T.tilt ?? 0);
    STRIKE[T.strike](b, p, b.x + 3);
    c.restore();
  },
  stamp: (b, t) =>
    group(b, t, () => {
      const o = WARN[T.warn](b, t);
      if (o.split) {
        c.save();
        c.globalCompositeOperation = 'lighter';
        text(b, b.x - o.split, b.y, { fill: '#ff2d55', shadow: false, ghost: true });
        text(b, b.x + o.split, b.y, { fill: '#18d2ff', shadow: false, ghost: true });
        c.restore();
      }
      text(b, b.x, b.y, o);
    }),
  // 數字從小數到大（只有殘影，不會停在假的數字上），停住之後鋪底
  count: (b, t) => {
    if (!/\d/.test(b.str)) return b.noMark ? plain(b, t) : ACT.mark(b, t);
    const ghosts = countGhosts(b.str, t);
    const roll = (o: Ink) =>
      each(b, (ch, dx, w, i) => {
        if (!/\d/.test(ch)) return text(b, b.x + dx, b.y, { ...o, str: ch });
        // 疊字檢查（字畫成白、描邊畫成黑）量停住的樣子：殘影是半透明的，會被誤認成筆畫被蓋掉
        const marks = ink === null ? ghosts?.get(i) : undefined;
        if (!marks) return text(b, b.x + dx, b.y, { ...o, str: ch, straight: !T.hit.skew });
        const cell = new Path2D();
        cell.rect(b.x + dx, b.y - b.s * 0.7, w, b.s * 1.4); // 只在自己那一格裡轉，不碰旁邊的字
        c.save();
        c.clip(cell);
        // 每個瞬間照比例相加（真的動態模糊），哪一個都不會比較清楚；離中間越遠越淡，上下不會像被切掉
        c.globalCompositeOperation = 'lighter';
        const base = c.globalAlpha;
        for (const g of marks) {
          c.globalAlpha = base * g.share * clamp(1.25 - Math.abs(g.dy) * 1.5);
          text(b, b.x + dx + (w - width(b, g.digit)) / 2, b.y + g.dy * b.s, { ...o, str: g.digit, straight: !T.hit.skew });
        }
        c.restore();
      });
    group(b, t, () => (b.noMark ? roll({}) : marked(b, prog(t, countSettle(b.str) + 0.04, 0.24), B.accent, roll)), { enter: 'cut' });
  },
  // 冒泡：字浮起來，泡泡從字裡冒出來
  bubble: (b, t) => {
    each(b, (ch, dx, _w, i) => {
      const q = spring(t - i * 0.05, 2.4, 6);
      c.save();
      c.globalAlpha *= clamp((t - i * 0.05) * 14 + 0.3);
      text(b, b.x + dx, b.y + (1 - q) * b.s * 0.5 + Math.sin(now * 7 + i * 1.7) * b.s * 0.035, { str: ch });
      c.restore();
    });
    for (let i = 0; i < 16 && !probing; i++) {
      const u = (t - i * 0.055) / (0.75 + rnd(i) * 0.5);
      if (u < 0) continue;
      const k = u % 1;
      const x = b.x + rnd(i * 3 + Math.floor(u)) * b.w + Math.sin(now * 5 + i) * 10;
      const y = b.y - b.s * 0.1 - k * b.s * 1.25;
      const r = b.s * (0.05 + rnd(i * 7) * 0.09) * (0.5 + k * 0.7);
      const pop = prog(k, 0.86, 0.14);
      c.save();
      c.globalAlpha *= 1 - pop;
      c.strokeStyle = '#fff';
      c.lineWidth = Math.max(2.5, r * 0.18);
      disc(x, y, r * (1 + pop * 0.6), rgba(B.accent, 0.35));
      c.stroke();
      c.lineWidth *= 0.8;
      c.beginPath();
      c.arc(x, y, r * 0.6, 3.5, 4.6);
      c.stroke();
      c.restore();
    }
  },
  // 倒灌：水從字的底下淹上來
  flood: (b, t) => {
    const top = lerp(b.y + b.s * 0.55, b.y - b.s * 0.32, io(prog(t, 0.08, clamp(b.dur, 0.4, 0.8)))) + Math.sin(now * 6) * 3;
    group(b, t, () => {
      text(b, b.x, b.y);
      inside(b, () => {
        c.fillStyle = B.accent;
        c.beginPath();
        c.moveTo(b.x - 60, b.y + b.s);
        for (let x = b.x - 60; x <= b.x + b.w + 60; x += 8) c.lineTo(x, top + Math.sin(x * 0.045 + now * 9) * b.s * 0.045);
        c.lineTo(b.x + b.w + 60, b.y + b.s);
        c.closePath();
        c.fill();
        for (let i = 0; i < 9; i++) {
          const u = (now * (0.7 + rnd(i) * 0.6) + rnd(i * 5)) % 1;
          disc(b.x + rnd(i * 9) * b.w, lerp(b.y + b.s * 0.55, top + 8, u), b.s * (0.014 + rnd(i) * 0.02), 'rgba(255,255,255,.55)');
        }
        c.globalCompositeOperation = 'destination-in';
        text(b, b.x, b.y, { sw: 0, ow: 0, shadow: false, fill: '#000000' });
      });
    });
    for (let i = 0; i < 7; i++) {
      const u = prog(t, 0.12 + i * 0.05, 0.5);
      if (u <= 0 || u >= 1) continue;
      c.save();
      disc(b.x + rnd(i + 2) * b.w + (rnd(i) - 0.5) * 120 * u, b.y - b.s * 0.3 - Math.sin(u * Math.PI) * b.s * 0.5, b.s * 0.045 * (1 - u * 0.5), B.accent);
      c.restore();
    }
  },
  // 咬壞：從邊緣一口一口缺角、碎片掉下來
  crack: (b, t) => {
    const edge = mix(B.alert, '#FFF27A', 0.55);
    const bites = ([[0.97, -0.42, 0.3, 0.16], [0.03, 0.42, 0.27, 0.3], [0.52, 0.5, 0.2, 0.42], [0.36, -0.52, 0.19, 0.54]] as [number, number, number, number][]).map(([u, v, r, at], i) => ({ x: b.x + b.w * u, y: b.y + b.s * v, r: b.s * r, at, i }));
    const blob = (q: (typeof bites)[number], p: number, more = 0) => {
      const o = new Path2D();
      for (let n = 0; n < 7; n++) {
        const a = (n / 7) * TAU + q.i;
        const r = q.r * 0.46 * p + more;
        const x = q.x + Math.cos(a) * q.r * 0.62 * p;
        const y = q.y + Math.sin(a) * q.r * 0.62 * p;
        o.moveTo(x + r, y);
        o.arc(x, y, r, 0, TAU);
      }
      o.moveTo(q.x + q.r * 0.7 * p, q.y);
      o.arc(q.x, q.y, q.r * 0.7 * p, 0, TAU);
      return o;
    };
    group(b, t, () => {
      c.translate((rnd(boil(now * 3)) - 0.5) * Math.exp(-Math.max(0, t - 0.12) * 3) * 4, 0);
      inside(b, () => {
        text(b, b.x, b.y, { shadow: false });
        for (const q of bites) {
          const p = out3(prog(t, q.at, 0.12)) * (1 + 0.12 * prog(t, q.at + 0.12, 0.6));
          if (p <= 0) continue;
          c.globalCompositeOperation = 'source-atop';
          c.fillStyle = edge;
          c.fill(blob(q, p, b.s * 0.035));
          c.globalCompositeOperation = 'destination-out';
          c.fill(blob(q, p));
        }
      });
    });
    for (const q of probing ? [] : bites) {
      const u = t - q.at;
      if (u < 0 || u > 0.8) continue;
      for (let k = 0; k < 7; k++) {
        const s = b.s * (0.04 + rnd(q.i * 5 + k) * 0.06);
        c.save();
        c.translate(q.x + (rnd(q.i + k * 7) - 0.5) * 260 * u, q.y - 120 * u * (k % 2) + 900 * u * u);
        c.rotate(u * 9 * (k - 1.5));
        c.globalAlpha *= 1 - prog(u, 0.5, 0.3);
        c.fillStyle = k === 1 ? edge : k === 2 ? B.ink : B.paper;
        c.beginPath();
        for (let a = 0; a < 5; a++) c.lineTo(Math.cos((a / 5) * TAU) * s * (0.6 + rnd(a + q.i) * 0.6), Math.sin((a / 5) * TAU) * s);
        c.closePath();
        c.fill();
        c.restore();
      }
    }
  },
  // 越來越…：每個字比前一個大，最後一個字抖
  grow: (b, t) => {
    // 每個字一樣大小放大後會擠到旁邊：先照放大後的寬度排好位置
    const chars = [...b.str];
    const scale = chars.map((_, i) => lerp(0.7, 1.22, chars.length > 1 ? i / (chars.length - 1) : 1));
    const ls = spacing(b) * b.s;
    // 每個字會抖、會彈過頭一點，空隙多留 3%
    const room = ls + b.s * 0.03;
    const wide = chars.map((ch, i) => width(b, ch) * scale[i]!);
    const mid: number[] = [];
    let at0 = b.x + b.w / 2 - (wide.reduce((p, q) => p + q, 0) + scale.slice(1).reduce((p, q) => p + q * room, 0)) / 2;
    chars.forEach((_, i) => {
      if (i) at0 += room * scale[i]!;
      mid.push(at0 + wide[i]! / 2);
      at0 += wide[i]!;
    });
    each(b, (ch, _dx, w, i, n) => {
      const at = t - (b.beats[i] ?? i * 0.16);
      const q = spring(at, 3, 9);
      if (q <= 0) return;
      const u = n > 1 ? i / (n - 1) : 1;
      const k = scale[i]! * q;
      const sh = i === n - 1 ? Math.max(0, 1 - Math.max(0, at - 0.1) * 1.6) * 6 : 0;
      const cx = mid[i]!;
      const base = b.y + b.s * 0.36;
      c.save();
      c.translate(cx + (rnd(boil(now * 3) + i) - 0.5) * sh, base + (rnd(boil(now * 3) + i + 9) - 0.5) * sh);
      c.scale(k, k);
      c.translate(-cx, -base);
      text(b, cx - w / 2, b.y, { str: ch, fill: mix(TEXT, B.alert, u) });
      c.restore();
    });
  },
  // 安心：光慢慢亮、字輕輕浮上來、打勾
  relief: (b, t) => {
    const cx = b.x + b.w / 2;
    glow(cx, b.y, b.w * 0.85, 0.42 * out3(prog(t, 0, 0.7)));
    each(b, (ch, dx, _w, i) => {
      const q = out3(prog(t, i * 0.07 - 0.04, 0.4));
      c.save();
      c.globalAlpha *= q;
      text(b, b.x + dx, b.y + (1 - q) * b.s * 0.3, { str: ch, straight: true });
      c.restore();
    });
    const r = b.s * 0.27;
    const x = b.x + b.w + b.s * 0.26;
    const y = b.y - b.s * 0.5;
    const q = t > 0.36 ? back(prog(t, 0.36, 0.25)) : 0;
    if (q <= 0) return;
    c.save();
    disc(x, y, r * q, B.accent);
    c.restore();
    pen([[x - r * 0.45, y + r * 0.02], [x - r * 0.1, y + r * 0.38], [x + r * 0.5, y - r * 0.36]], r * 0.26, B.ink, prog(t, 0.5, 0.18), 1, 0);
  },
  // 名詞：四個角框起來
  term: (b, t) => {
    const p = out3(prog(t, 0.05, 0.3));
    const m = lerp(b.s * 0.9, b.s * 0.24, p);
    const l = b.s * 0.32;
    const y0 = b.y - b.s * 0.5 - m * 0.7;
    const y1 = b.y + b.s * 0.5 + m * 0.7;
    group(b, t, () => text(b, b.x, b.y), { tilt: 0, enter: T.enter === 'slam' ? 'rise' : T.enter });
    c.save();
    c.globalAlpha *= p;
    c.strokeStyle = B.accent;
    c.lineWidth = b.s * 0.06;
    c.lineCap = 'round';
    for (const [x, y, dx, dy] of [[b.x - m, y0, 1, 1], [b.x + b.w + m, y0, -1, 1], [b.x - m, y1, 1, -1], [b.x + b.w + m, y1, -1, -1]] as [number, number, number, number][]) {
      c.beginPath();
      c.moveTo(x + dx * l, y);
      c.lineTo(x, y);
      c.lineTo(x, y + dy * l);
      c.stroke();
    }
    c.restore();
  },
  // 提問：問號放大、自己晃
  ask: (b, t) => {
    const body = b.str.replace(/[？?！!]+$/, '');
    const wb = width(b, body);
    const main = { ...b, str: body, w: wb };
    group(main, t, () => text(main, b.x, b.y), { tilt: 0 });
    const s = spring(t - Math.max(0.15, (b.beats[[...body].length - 1] ?? 0) + 0.05), 2.4, 5);
    if (s <= 0) return;
    const q: Box = { ...b, str: '？', s: b.s * 1.35 };
    const x = b.x + wb + b.s * 0.12;
    const w = width(q);
    c.save();
    c.translate(x + w * 0.4, b.y + b.s * 0.45);
    c.rotate((1 - s) * 0.9 + Math.sin(now * 5) * 0.07 + 0.1);
    c.scale(s, s);
    c.translate(-x - w * 0.4, -b.y - b.s * 0.45);
    ord += [...body].length;
    text(q, x, b.y - b.s * 0.1, { fill: tint(B.accent, 0.1) });
    c.restore();
  },
  // 累加清單：講一個出一個、打勾
  list: (b, t) => {
    const p = out5(prog(t, -0.02, 0.28));
    c.save();
    c.translate((1 - p) * -200, 0);
    c.globalAlpha *= p;
    text(b, b.x, b.y, { straight: true });
    const x = b.x - b.s * 0.95;
    pen([[x, b.y + b.s * 0.02], [x + b.s * 0.24, b.y + b.s * 0.28], [x + b.s * 0.68, b.y - b.s * 0.32]], b.s * 0.16, B.accent, prog(t, 0.12, 0.2), b.y, 1);
    c.restore();
  },
  // 引述：對話框，字照講話的速度寫出來
  quote: (b, t) => {
    const q = spring(t + 0.03, 2.6, 8);
    const cx = b.x + b.w / 2;
    const m = b.s * 0.55;
    c.save();
    c.translate(cx, b.y);
    c.scale(q, q);
    c.rotate(-0.026);
    c.fillStyle = '#fff';
    c.shadowColor = 'rgba(0,0,0,.35)';
    c.shadowBlur = 20;
    c.shadowOffsetY = 10;
    const bubble = rr(-b.w / 2 - m, -b.s * 1.05, b.w + m * 2, b.s * 2.1, b.s * 0.7);
    const tail = -b.w * 0.28;
    bubble.moveTo(tail + b.s * 0.4, b.s * 0.95);
    bubble.lineTo(tail - b.s * 0.6, b.s * 1.4);
    bubble.lineTo(tail - b.s * 0.25, b.s * 0.9);
    c.fill(bubble);
    c.restore();
    const n = [...b.str].filter((_, i) => t >= (b.beats[i] ?? 0)).length;
    if (!n) return;
    c.save();
    turn(b, -1.5);
    text(b, b.x, b.y, { str: [...b.str].slice(0, n).join(''), fill: B.ink, sw: 0, shadow: false });
    c.restore();
  },
  // 語氣：小小的手寫字，旁邊幾撇
  mood: (b, t) => {
    const p = out3(prog(t, -0.03, 0.35));
    const room = b.room ?? OPEN;
    c.save();
    // 手寫字的筆畫比較高、還會上下飄 3px，歪的幅度要算進去，不然字長的時候會碰到上下行
    turn({ ...b, room: { ...room, up: room.up - 3 - b.s * 0.08 } }, 5);
    c.globalAlpha *= p;
    c.translate(0, (1 - p) * -Math.min(b.s * 0.4, room.up) + Math.sin(now * 3) * 3);
    text(b, b.x, b.y, { fill: tint(B.accent, 0.15) });
    c.restore();
    for (let i = 0; i < 3; i++) {
      pen(seg(b.x - b.s * 0.25, b.y - b.s * 0.35 + i * b.s * 0.3, b.x - b.s * 0.62, b.y - b.s * 0.45 + i * b.s * 0.38, 4), b.s * 0.07, tint(B.accent, 0.15), prog(t, 0.1 + i * 0.07, 0.2), i, 1);
    }
  },
  // 留言：示範打字、送出
  cta: (b, t) => {
    const p = out5(prog(t, -0.1, 0.35));
    const h = b.s * 1.75;
    const x0 = b.x - b.s * 1.75;
    const w = b.w + b.s * 3.9;
    const n = [...b.str].filter((_, i) => t >= 0.12 + (b.beats[i] ?? 0)).length;
    const done = 0.12 + (b.beats.at(-1) ?? 0) + 0.25;
    c.save();
    c.translate(0, (1 - p) * b.s * 1.6);
    c.globalAlpha *= p;
    c.fillStyle = '#fff';
    c.shadowColor = 'rgba(0,0,0,.35)';
    c.shadowBlur = 24;
    c.shadowOffsetY = 10;
    c.fill(rr(x0, b.y - h / 2, w, h, h));
    c.shadowColor = 'transparent';
    const ax = x0 + h * 0.5;
    c.save();
    c.beginPath();
    c.arc(ax, b.y, b.s * 0.58, 0, TAU);
    c.clip();
    disc(ax, b.y, b.s * 0.58, mix(B.accent, '#FFFFFF', 0.2));
    disc(ax, b.y - b.s * 0.15, b.s * 0.2, B.ink);
    disc(ax, b.y + b.s * 0.5, b.s * 0.36, B.ink);
    c.restore();
    if (n) text(b, b.x, b.y, { str: [...b.str].slice(0, n).join(''), fill: B.ink, sw: 0, ow: 0, shadow: false, straight: true });
    if (Math.floor(now * 2.5) % 2 === 0 && t < done) {
      c.fillStyle = B.ink;
      c.fillRect(b.x + (n ? width(b, [...b.str].slice(0, n).join('')) : 0) + b.s * 0.08, b.y - b.s * 0.48, b.s * 0.06, b.s * 0.96);
    }
    const on = n === [...b.str].length;
    const s = 1 - Math.sin(prog(t, done, 0.18) * Math.PI) * 0.18;
    c.translate(x0 + w - h * 0.5, b.y);
    c.scale(s, s);
    disc(0, 0, b.s * 0.6, on ? mix(B.accent, B.ink, 0.35) : '#C9D3DC');
    c.strokeStyle = '#fff';
    c.lineWidth = b.s * 0.12;
    c.lineCap = c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(0, b.s * 0.28);
    c.lineTo(0, -b.s * 0.26);
    c.moveTo(-b.s * 0.22, -b.s * 0.04);
    c.lineTo(0, -b.s * 0.28);
    c.lineTo(b.s * 0.22, -b.s * 0.04);
    c.stroke();
    c.restore();
  },
  // 人名、頻道名：從旁邊滑進來
  name: (b, t) => {
    const p = out5(prog(t, -0.02, 0.28));
    c.save();
    // 左邊有字：從那個字的旁邊冒出來，不要穿過去
    if (p < 1 && (b.room ?? OPEN).left < Infinity) {
      const m = new Path2D();
      const from = Math.min(b.s * (face(b).sw + 0.02), (b.room ?? OPEN).edge);
      m.rect(b.x - from, b.y - b.s, b.w * 2, b.s * 2);
      c.clip(m);
    }
    c.translate((1 - p) * -(b.x + b.w), 0);
    text(b, b.x, b.y);
    c.restore();
  },
  // 人後大字還沒有去背遮罩時，照一般大字演
  behind: (b, t) => (/\d/.test(b.str) ? ACT.count(b, t) : plain(b, t)),
  shatter: wordFx('shatter'),
  fracture: wordFx('fracture'),
  impact: wordFx('impact'),
  slice: wordFx('slice'),
  burn: wordFx('burn'),
  dust: wordFx('dust'),
  freeze: wordFx('freeze'),
  glitch: wordFx('glitch'),
  metal: wordFx('metal'),
};

// ── 排版 ──

interface Cell {
  k: FxToken;
  b: Box;
}

/** 一行：同一條底線、總寬不超過 max；left 有給就靠左 */
function row(r: readonly FxToken[], cx: number, cy: number, base: number, max: number, pageEnd: number, fps: number, left?: number): Cell[] {
  const cells: Cell[] = r.map((k) => {
    const hand = k.act === 'mood' || k.act === 'quote';
    const hit = k.act !== 'calm' && !hand;
    return {
      k,
      b: { str: k.text, x: 0, y: 0, w: 0, s: k.size * base * (hit ? (T.hit.k ?? 1) : 1), hit, hand, dur: (k.end - k.start) / fps, left: (pageEnd - k.start) / fps, beats: k.beats.map((x) => x / fps) },
    };
  });
  // 詞和詞之間至少要放得下後一個詞的描邊，才不會蓋到前一個詞的字
  const rim = (x: Cell) => (Math.max(face(x.b).sw, face(x.b).ow ?? 0) + 0.03 + (OWN ? ownPad(OWN, roleOf(x.b)) : 0)) * x.b.s;
  // 有底色、有裝飾的詞再讓出裝飾的寬度
  const gap = (p: Cell | undefined, q: Cell) =>
    p ? Math.max(rim(p), rim(q), (p.b.hit !== q.b.hit ? 0.16 : 0.1) * Math.min(p.b.s, q.b.s)) + (SIDE[p.k.act]?.[1] ?? 0) * p.b.s + (SIDE[q.k.act]?.[0] ?? 0) * q.b.s : 0;
  const side = (i: 0 | 1) => {
    const e = cells.at(i ? -1 : 0)!;
    return (SIDE[e.k.act]?.[i] ?? 0) * e.b.s;
  };
  const total = () => cells.reduce((n, x, i) => n + width(x.b) + gap(cells[i - 1], x), 0);
  const z = Math.min(1, max / (total() + side(0) + side(1)));
  for (const x of cells) x.b.s *= z;
  // 同一條底線：每個詞的墨水中心離底線多遠，照它的字型算
  const drop = (x: Cell) => x.b.s * (0.36 + lift(roleOf(x.b)));
  const line = cy + Math.max(...cells.map(drop));
  // 兩邊的裝飾不一樣寬時（留言框、打勾），整組一起置中
  let x = left ?? cx - total() / 2 + (side(0) - side(1)) / 2;
  cells.forEach((q, i) => {
    x += gap(cells[i - 1], q);
    q.b.w = width(q.b);
    q.b.x = x;
    q.b.y = line - drop(q);
    x += q.b.w;
  });
  // 離旁邊的詞還有多少空位（扣掉兩邊的描邊）
  cells.forEach((q, i) => {
    const free = (l: Cell | undefined, r: Cell | undefined) => (l && r ? Math.max(0, r.b.x - l.b.x - l.b.w - rim(l) - rim(r)) : Infinity);
    const left = free(cells[i - 1], q);
    // 左邊那個字的描邊畫到哪裡：滑進來的字從那裡才開始露出來，筆畫不會被它的描邊蓋到
    const p = cells[i - 1]?.b;
    const edge = p ? Math.max(0, q.b.x - p.x - p.w - Math.max(face(p).sw, face(p).ow ?? 0) * p.s) : Infinity;
    q.b.room = { left, side: Math.min(left, free(q, cells[i + 1])), up: Infinity, edge };
  });
  return cells;
}

/** 一頁：各行從上到下排好、以 cy 為中心；回傳總高度 */
function rows(page: Pick<FxPage, 'rows' | 'end'>, s: FxScene, cy: number, frame: number, fps: number, settled = false): number {
  let base = s.size;
  let hs = page.rows.map((r) => rowHeight(r, base, s.tone));
  const fit = s.maxHeight ? Math.min(1, s.maxHeight / hs.reduce((a, b) => a + b, 0)) : 1;
  if (fit < 1) [base, hs] = [base * fit, hs.map((h) => h * fit)];
  const total = hs.reduce((a, b) => a + b, 0);
  let y = cy - total / 2;
  const cx = s.width / 2;
  // 蓋下去的那一刻，整頁一起震
  if (T.enter === 'slam' && !settled) {
    for (const k of page.rows.flat()) {
      const u = (frame - k.start) / fps - 0.12;
      if ((k.act !== 'stamp' && k.act !== 'crack') || u <= 0 || u >= 0.35) continue;
      c.translate(Math.sin(u * 90) * 9 * (1 - u / 0.35), Math.cos(u * 75) * 7 * (1 - u / 0.35));
    }
  }
  // 清單靠左對齊，整組置中
  let left: number | undefined;
  if (page.rows.length > 1 && page.rows.every((r) => r.some((k) => k.act === 'list'))) {
    left = Math.min(...page.rows.map((r) => row(r, cx, 0, base, s.maxWidth, page.end, fps)[0]!.b.x));
  }
  // 平講的字最後畫：泡泡、碎屑、光暈、對話框的尾巴跑過來時，都在字的後面
  const calm: (() => void)[] = [];
  const crowd = page.rows.length > 1 || s.carried === true;
  page.rows.forEach((r, i) => {
    const times = rowTimes(r);
    const skip = typeof s.probe?.row === 'number' && s.probe.row !== i;
    let n = 0;
    for (const [j, { k, b }] of (skip ? [] : row(r, cx, y + hs[i]! / 2, base, s.maxWidth, page.end, fps, left)).entries()) {
      const { at, stands } = times[j]!;
      const from = n;
      n += [...k.text].length;
      if (frame < at || k.act === 'step' || (trail && !(isWordFx(k.act) && ACTS[k.act].fx.ends === 'gone'))) continue;
      if (crowd && b.room) b.room.up = Math.max(0, hs[i]! / 2 - b.s * (0.46 + Math.max(face(b).sw, face(b).ow ?? 0)));
      if (stands) b.stands = true;
      if (i < page.rows.length - 1) b.below = true;
      // 還沒唸到的重點詞：先畫字，不鋪底
      const act = stands && !settled && frame < k.start ? 'big' : k.act;
      const draw = () => {
        ord = from;
        ACT[act](b, settled ? 99 : (frame - (stands ? k.start : at)) / fps);
      };
      if (k.act === 'calm') calm.push(draw);
      else draw();
    }
    y += hs[i]!;
  });
  for (const draw of calm) draw();
  return total;
}

/** 左上角的條列徽章：先在字幕位置出現，再縮到角落，標題跟著展開 */
function chip(k: FxChip, s: FxScene, frame: number, fps: number) {
  const u = s.size / 88;
  const p = io(prog(frame / fps, k.land / fps, 0.3));
  const r = lerp(150, 50, p) * u;
  const x = lerp(s.width / 2, s.safe.left + 62 * u, p);
  const y = lerp(clampY(s, s.y, 330 * u), s.chipTop + 54 * u, p);
  c.save();
  c.globalAlpha *= 1 - prog(frame / fps, k.end / fps - 0.2, 0.2);
  if (k.title && p > 0.6) {
    const q = out3(prog(frame / fps, k.land / fps + 0.2, 0.3));
    const b: Box = { str: k.title, x: 0, y: 0, w: 0, s: 50 * u, hit: false, dur: 0, left: 9, beats: [] };
    const w = (width(b) + 96 * u) * q;
    c.save();
    c.globalAlpha *= q;
    c.fillStyle = rgba(B.ink, 0.86);
    c.fill(rr(x, y - 42 * u, w, 84 * u, 42 * u));
    const m = new Path2D();
    m.rect(x, y - 60 * u, w, 120 * u);
    c.clip(m);
    text(b, x + 64 * u, y, { sw: 0, shadow: false, straight: true });
    c.restore();
  }
  BADGE[T.badge](k.n, x, y, r, (frame - k.start) / fps);
  c.restore();
}

const clampY = (s: FxScene, y: number, h: number) => fitY(y, h, s.safe.top, s.safe.bottom);

const measure = (r: FxToken[][], s: FxScene) => {
  const h = r.reduce((n, x) => n + rowHeight(x, s.size, s.tone), 0);
  return s.maxHeight ? Math.min(h, s.maxHeight) : h;
};

/** 畫字幕層的一格（人後大字另外畫，見 drawBehind） */
export function drawCaptions(ctx: Ctx, s: FxScene, fx: { pages: readonly FxPage[]; chips: readonly FxChip[]; behind: readonly FxBehind[]; maxHeight?: number }, frame: number, fps: number) {
  begin(ctx, s, frame / fps);
  for (const k of fx.chips) if (frame >= k.start && frame < k.end) chip(k, s, frame, fps);
  const page = fx.pages.find((p) => frame >= p.start && frame < p.end);
  // 上一頁炸開的碎片、火星、沙子在這一頁的字後面飛完
  const gone = fx.pages.findLast((p) => frame >= p.end && frame < p.end + TRAIL);
  if (gone && !probing && ink === null && !page?.carry) {
    trail = 1 - (frame - gone.end) / TRAIL;
    try {
      drawPage(s, fx, gone, frame, fps);
    } finally {
      trail = 0;
    }
  }
  if (page) drawPage(s, fx, page, frame, fps);
}
function drawPage(s: FxScene, fx: { behind: readonly FxBehind[]; maxHeight?: number }, page: FxPage, frame: number, fps: number) {
  faces = (page.faces ?? []).map((f) => [f[0]! * s.width, f[1]! * s.height, f[2]! * s.width, f[3]! * s.height]);
  if (page.maxHeight) s = { ...s, maxHeight: Math.min(page.maxHeight, s.maxHeight ?? Infinity) };
  // 已經放到人後面的字，字幕這裡就不重複
  const back = new Set(fx.behind.filter((b) => b.mask).map((b) => b.token.id));
  const own = page.rows.map((r) => r.filter((k) => k.act !== 'behind' || !back.has(k.id))).filter((r) => r.length);
  const want = page.y === undefined ? s.y : page.y * s.height;
  const h = own.length ? measure(own, s) : 0;
  c.save();
  if (page.carry) {
    // 對比：甲縮小變淡、讓到上面；乙一直貼在甲的下面，甲還在移動時也不會碰到
    const k = io(prog(frame / fps, page.start / fps, 0.28));
    // 上一頁留下來的那一行照原來的大小
    const sc = { ...s, maxHeight: fx.maxHeight };
    const ha = measure(page.carry, sc);
    const z = lerp(1, CARRY, k);
    const mid = clampY(s, want, h + ha * CARRY);
    const ya = lerp(clampY(s, want, ha), mid - h / 2, k);
    c.save();
    c.translate(s.width / 2, ya);
    c.scale(z, z);
    c.translate(-s.width / 2, 0);
    c.globalAlpha *= lerp(1, 0.55, k);
    if (s.probe?.row === undefined || s.probe.row === 'carry') rows({ rows: page.carry, end: page.end }, { ...sc, probe: s.probe?.ink === undefined ? undefined : { ink: s.probe.ink } }, 0, frame, fps, true);
    c.restore();
    if (own.length && s.probe?.row !== 'carry') rows({ rows: own, end: page.end }, { ...s, carried: true }, ya + (ha * z) / 2 + h / 2, frame, fps);
  } else if (own.length && s.probe?.row !== 'carry') rows({ rows: own, end: page.end }, s, clampY(s, want, h), frame, fps);
  c.restore();
}

/** 人後大字：先畫字，再用去背遮罩把人的地方挖掉，字就像在人後面。zoom 是鏡頭這時的縮放（字反向縮回來，不會被放大到出界） */
export function drawBehind(ctx: Ctx, s: FxScene, b: FxBehind, mask: CanvasImageSource, frame: number, fps: number, zoom: number, anchorX: number, anchorY: number) {
  begin(ctx, { ...s, colors: { ...s.colors, onLight: false } }, frame / fps);
  const { token: k } = b;
  const t = (frame - k.start) / fps;
  const [W, H] = [s.width, s.height];
  const y = b.y * H;
  const parts = behindLayout(k.text, W, b.em);
  c.save();
  c.translate(anchorX * W, anchorY * H);
  c.scale(1 / zoom, 1 / zoom);
  c.translate(-anchorX * W, -anchorY * H);
  c.globalAlpha *= 1 - prog(frame / fps, b.end / fps - 0.18, 0.18);
  parts.forEach((q, i) => {
    const at = t - i * 0.14;
    if (at < 0) return;
    const box: Box = { str: q.str, x: 0, y, w: 0, s: q.size, hit: true, dur: 0.3, left: 9, beats: [0], noMark: true };
    box.w = width(box);
    box.x = q.x - box.w / 2;
    if (/^\d+$/.test(q.str)) return ACT.count(box, at);
    const p = prog(at, 0, 0.14);
    const z = lerp(1.5, 1, p * p);
    c.save();
    c.globalAlpha *= clamp(p * 2);
    c.translate(q.x, y);
    c.scale(z, z);
    c.translate(-q.x, -y);
    text(box, box.x, y, { fill: parts.length > 1 && i === parts.length - 1 ? B.accent : B.paper });
    c.restore();
  });
  c.restore();
  // 人的影子落在字上，再把人挖掉
  c.save();
  c.globalCompositeOperation = 'source-atop';
  c.shadowColor = 'rgba(0,0,0,.55)';
  c.shadowBlur = 26;
  c.drawImage(mask, 0, 0, W, H);
  c.restore();
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.drawImage(mask, 0, 0, W, H);
  c.restore();
}
