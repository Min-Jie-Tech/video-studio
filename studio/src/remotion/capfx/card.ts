// 開頭大字、字卡、爆字的特效：照 Styled.tsx 的樣子把整塊字畫成一張圖，再交給 wordfx.ts 演。
// 有底框的（黃底標籤這類）：碎裂、燒掉這幾種是整塊牌子一起；金屬、結冰、故障只動字，牌子留著。
import { ACTS, cardTurn, TRAIL, type WordFxAct } from '../../model/capfx.ts';
import { contrast, parseColor } from '../../model/color.ts';
import { tracking } from '../../model/textmetrics.ts';
import type { TextStyleSpec } from '../../model/textstyle.ts';
import { splitHighlight } from '../Cover.tsx';
import { canvas, flat, type Word, WORD_FX, wordShape } from './wordfx.ts';

type Ctx = CanvasRenderingContext2D;
const ctxOf = (cv: OffscreenCanvas, read = false) => cv.getContext('2d', { willReadFrequently: read }) as unknown as Ctx;

export interface CardText {
  text: string;
  spec: TextStyleSpec;
  size: number;
  lineHeight: number;
  /** 字型（CSS 寫法）、粗細 */
  font: string;
  weight: number;
  /** 自己匯入的字型每個字多加的字距（em） */
  extra: number;
}
/** 這塊字現在擺在哪裡（畫面 px、度） */
export interface CardPose {
  x: number;
  y: number;
  /** 旋轉、縮放的中心 */
  ox: number;
  /** 靠左的小標籤：x 是左緣 */
  left?: boolean;
  /** 停住時就有的傾斜；rotate 是進出場、循環多轉的 */
  tilt: number;
  rotate: number;
  tx: number;
  ty: number;
  scale: number;
  opacity: number;
}
interface Art {
  word: Word;
  /** 只動字的特效：底框另外畫 */
  plate?: OffscreenCanvas;
  /** 這塊字（含底框）多大、對話框尾巴另外佔多高 */
  w: number;
  h: number;
  tail: number;
  pad: number;
}

const LETTERS: readonly WordFxAct[] = ['metal', 'freeze', 'glitch'];
/** 只動字的時候，沒有描邊的字補一圈底框的顏色：平常看不出來，結冰、錯位時才有邊 */
const RIM = 0.07;

const solid = (css: string, spare: string) => {
  const k = parseColor(css);
  return k ? `rgb(${k[0]},${k[1]},${k[2]})` : spare;
};
/** 深色的字（或牌子）：陰影、裂縫的顏色要反過來 */
const dark = (css: string) => (contrast(css, '#000000') ?? 21) < 6;

/** CSS 漸層 → 畫布的漸層（和網頁同一個算法） */
export function paintOf(g: Ctx, css: string, x: number, y: number, w: number, h: number): string | CanvasGradient {
  const m = /^\s*linear-gradient\((.*)\)\s*$/s.exec(css);
  if (!m) return css;
  const parts: string[] = [];
  let [depth, from] = [0, 0];
  const body = m[1]!;
  for (let i = 0; i <= body.length; i++) {
    const ch = body[i];
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === undefined || (ch === ',' && !depth)) {
      parts.push(body.slice(from, i).trim());
      from = i + 1;
    }
  }
  let deg = 180;
  const head = parts[0]!;
  if (/^-?[\d.]+deg$/.test(head)) deg = parseFloat(parts.shift()!);
  else if (/^to /.test(head)) deg = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270, 'to top right': 45, 'to bottom right': 135, 'to bottom left': 225, 'to top left': 315 }[parts.shift()!] ?? 180;
  const a = (deg * Math.PI) / 180;
  const [sx, sy] = [Math.sin(a), -Math.cos(a)];
  const half = (Math.abs(w * sx) + Math.abs(h * sy)) / 2;
  const [cx, cy] = [x + w / 2, y + h / 2];
  const out = g.createLinearGradient(cx - sx * half, cy - sy * half, cx + sx * half, cy + sy * half);
  let last = 0;
  parts.forEach((p, i) => {
    const stop = /\s(-?[\d.]+)%$/.exec(p);
    const at = stop ? parseFloat(stop[1]!) / 100 : i / Math.max(1, parts.length - 1);
    last = Math.min(1, Math.max(last, at));
    out.addColorStop(last, stop ? p.slice(0, stop.index).trim() : p);
  });
  return out;
}

const arts = new Map<string, Art>();
const KEPT = 4;
/** 整塊字畫好的樣子；位置、行高、描邊、底框都和 Styled.tsx 一樣 */
export function cardArt(k: CardText, act: WordFxAct): Art {
  const { spec, size: s } = k;
  const letters = LETTERS.includes(act);
  const set = (g: Ctx) => {
    g.font = `${k.weight} ${s}px ${k.font}`;
    g.letterSpacing = `${(tracking(spec) + k.extra) * s}px`;
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    // 網頁的描邊是尖角
    g.lineJoin = 'miter';
    g.miterLimit = 4;
  };
  const ruler = ctxOf(canvas(1, 1));
  set(ruler);
  const rows = k.text.split('\n').map((l) => splitHighlight(l).map((p) => ({ ...p, w: ruler.measureText(p.text).width })));
  const m = ruler.measureText('國');
  // 字型載好之前畫的不能留著用：把量到的大小也算進去
  const key = JSON.stringify([k, act, rows.map((r) => r.map((p) => p.w)), m.fontBoundingBoxAscent, m.actualBoundingBoxAscent, m.actualBoundingBoxLeft]);
  const hit = arts.get(key);
  if (hit) return hit;

  const box = spec.box;
  const [padX, padY] = [(box?.padX ?? 0) * s, (box?.padY ?? 0) * s];
  const line = k.lineHeight * s;
  const span = rows.map((r) => r.reduce((n, p) => n + p.w, 0));
  const inner = Math.max(...span);
  const [w, h] = [inner + padX * 2, rows.length * line + padY * 2];
  const pad = Math.ceil(s * (spec.glow ? 0.62 : 0.36));
  const [cw, ch] = [Math.ceil(w) + pad * 2, Math.ceil(h) + pad * 2];
  // 基線：一行的正中間是字型上下緣的中間
  // （瀏覽器排版時把上下緣取整數，這裡跟著取才不會差一點點）
  const [up, down] = [Math.round(m.fontBoundingBoxAscent), Math.round(m.fontBoundingBoxDescent)];
  const base = (line - up - down) / 2 + up;
  const runs = rows.flatMap((r, i) => {
    let x = pad + padX + (inner - span[i]!) / 2;
    const top = pad + padY + i * line;
    return r.map((p) => {
      const run = { ...p, x, top, y: top + base, fill: p.hl ? spec.highlight : spec.fill };
      x += p.w;
      return run;
    });
  });
  const layer = (paint: (g: Ctx) => void, read = false) => {
    const cv = canvas(cw, ch);
    const g = ctxOf(cv, read);
    set(g);
    paint(g);
    return cv;
  };
  const around = (g: Ctx, width: number, color: string) => {
    g.strokeStyle = color;
    g.lineWidth = Math.max(0.5, width * s) * 2;
    for (const r of runs) if (r.fill !== 'transparent') g.strokeText(r.text, r.x, r.y);
  };
  const fill = (g: Ctx, hollow: boolean) => {
    for (const r of runs) {
      if (r.fill !== 'transparent' || !hollow) {
        g.fillStyle = r.fill === 'transparent' ? (spec.stroke?.color ?? '#FFFFFF') : paintOf(g, r.fill, r.x, r.top, r.w, line);
        g.fillText(r.text, r.x, r.y);
      } else if (spec.stroke) {
        g.strokeStyle = spec.stroke.color;
        g.lineWidth = Math.max(0.5, spec.stroke.width * s);
        g.strokeText(r.text, r.x, r.y);
      }
    }
  };
  const board = (g: Ctx) => {
    if (!box) return;
    if (box.tail) {
      const z = s * 0.42;
      g.save();
      g.translate(pad + w * 0.22 + z / 2, pad + h + s * 0.18 - z / 2);
      g.rotate(Math.PI / 4);
      g.fillStyle = solid(box.color, '#FFFFFF');
      g.beginPath();
      g.roundRect(-z / 2, -z / 2, z, z, s * 0.06);
      g.fill();
      g.restore();
    }
    g.fillStyle = paintOf(g, box.color, pad, pad, w, h);
    g.beginPath();
    g.roundRect(pad, pad, w, h, Math.min(s * box.radius, h / 2, w / 2));
    g.fill();
  };
  const plain = layer((g) => fill(g, false), true);
  const ring = letters && box && !spec.stroke ? { color: solid(box.color, '#FFFFFF'), width: RIM } : spec.stroke;
  const words = layer((g) => {
    if (spec.outer) around(g, spec.outer.width, spec.outer.color);
    if (ring) around(g, ring.width, ring.color);
    fill(g, true);
  });
  // 立體、光暈：和 Styled.tsx 的 drop-shadow 一層一層疊的結果一樣（iPhone 的畫布沒有濾鏡，不用 filter）
  let lit = words;
  if (spec.depth) {
    const step = Math.floor(Math.max(0.5, 0.02 * s));
    const [front, side] = [lit, flat(lit, spec.depth)];
    lit = layer((g) => {
      for (let i = 6; i > 0; i--) g.drawImage(side, i * step, i * step);
      g.drawImage(front, 0, 0);
    });
  }
  if (spec.glow) {
    for (const r of [0.08, 0.22]) {
      const front = lit;
      lit = layer((g) => {
        g.shadowColor = spec.glow!;
        g.shadowBlur = Math.max(0.5, r * s) * 2;
        g.drawImage(front, 0, 0);
      });
    }
  }
  const full = layer((g) => {
    if (!letters) board(g);
    g.drawImage(lit, 0, 0);
  }, true);
  const sign = Boolean(box) && !letters;
  const main = sign ? solid(box!.color, '#FFFFFF') : solid(spec.fill === 'transparent' ? (spec.stroke?.color ?? '#FFFFFF') : spec.fill, '#FFFFFF');
  const word: Word = {
    w: cw, h: ch, s, full, fill: act === 'glitch' ? layer((g) => fill(g, true)) : plain, text: main, edge: ring?.color ?? '#000000', light: dark(main),
    // 整塊牌子的面積大，取樣疏一點
    ...wordShape(sign ? full : plain, s, sign ? Math.ceil(Math.sqrt((w * h) / 24000)) : undefined),
    cells: new Map([
      // 印在牌子上的字沒有陰影
      ...(letters && box ? [['shade', canvas(1, 1)] as const] : []),
      // 故障：外描邊、立體、光暈照原本的顏色留著
      ...(act === 'glitch' ? [['line', full] as const] : []),
    ]),
  };
  const plate = letters && box ? layer((g) => {
    if (spec.shadow) {
      g.shadowColor = 'rgba(0,0,0,0.35)';
      g.shadowBlur = s * 0.36;
      g.shadowOffsetY = s * 0.12;
    }
    board(g);
  }) : undefined;
  const made: Art = { word, ...(plate && { plate }), w, h, tail: box?.tail ? s * 0.25 : 0, pad };
  arts.set(key, made);
  if (arts.size > KEPT) arts.delete(arts.keys().next().value!);
  return made;
}

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));

/** 砸下來：放大著落地，震一下（和字幕的「蓋下去」同一個節奏）。第一格就看得到字，開頭大字的第一格是滑到時的畫面 */
function slam(c: Ctx, t: number, s: number, most: number) {
  const p = clamp(t / 0.12);
  const q = Math.max(0, t - 0.12);
  const sh = p < 1 ? 0 : Math.exp(-q * 16) * Math.sin(q * 70);
  const from = Math.max(1, Math.min(1.35, most));
  const z = from - (from - 1) * p * p;
  c.translate(0, sh * s * 0.07);
  c.rotate((1 - p) * -0.2 * (from - 1) + sh * 0.012);
  c.scale(z + Math.max(0, sh) * 0.03, z - Math.max(0, sh) * 0.06);
}

/** 畫一格。t：出現之後幾秒；left：總共停幾秒，過了之後只剩碎屑飛完；keep：碎屑不能蓋到的地方（臉、別的字） */
export function drawCard(c: Ctx, k: CardText, act: WordFxAct, o: CardPose, t: number, left: number, fps: number, keep: readonly (readonly number[])[]) {
  const over = t >= left - 1e-6;
  const trail = over ? 1 - ((t - left) * fps) / TRAIL : 1;
  if (over && (ACTS[act].fx.ends !== 'gone' || trail <= 0)) return;
  const { word, plate, w, h, tail, pad } = cardArt(k, act);
  const fx = WORD_FX[act];
  const { at, rush } = cardTurn(act, k.text, left);
  const when = { t, at, left, rush, still: false };
  // 圖的左上角，從旋轉中心算
  const [x, y] = [(o.left ? o.x : o.x - w / 2) - o.ox - pad, -(h + tail) / 2 - pad];
  const deg = Math.PI / 180;
  const loose = (draw: (typeof fx)['fly']) => {
    if (!draw) return;
    c.save();
    c.globalAlpha *= o.opacity * trail;
    for (const [a, b, u, v, face] of keep) {
      const hole = new Path2D();
      hole.rect(-1e4, -1e4, 3e4, 3e4);
      if (face) hole.ellipse(a! + u! / 2, b! + v! * 0.45, u! * 0.56, v! * 0.58, 0, 0, Math.PI * 2);
      else hole.rect(a!, b!, u!, v!);
      c.clip(hole, 'evenodd');
    }
    c.translate(o.ox, o.y);
    c.rotate(o.tilt * deg);
    c.translate(x, y);
    draw(c, word, when);
    c.restore();
  };
  if (!over) {
    loose(fx.back);
    c.save();
    c.globalAlpha *= o.opacity;
    c.translate(o.ox + o.tx, o.y + o.ty);
    c.rotate((o.tilt + o.rotate) * deg);
    c.scale(o.scale, o.scale);
    // 放大的那幾格左右也不能超出畫面
    if (act === 'impact') slam(c, t, k.size, (c.canvas.width * 0.97) / w);
    c.translate(x, y);
    if (plate) {
      c.save();
      if (act === 'metal') c.globalAlpha *= clamp(t / 0.1);
      c.drawImage(plate, 0, 0);
      c.restore();
    }
    fx.body(c, word, when);
    c.restore();
  }
  loose(fx.fly);
}
