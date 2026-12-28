// 照片放進直式畫面時裁哪裡：避開路人、同一張照片第二次出現一定換構圖。純函式，只算比例，不碰檔案。
// 座標：照片裡的位置都是 0–1（左上角為原點）；範圍 { x, y, w } 是照片裡一塊 9:16，高度由寬度算。
const OUT = 9 / 16;
export const LIMIT = {
  /** 同一張照片兩次出現：共同的部分 ÷ 兩塊合起來，要低於這個 */
  overlap: 0.6,
  /** 最多放大幾倍（再大就糊了） */
  upscale: 2.4,
  /** 路人佔畫面多少以下不用提醒 */
  stranger: 0.006,
};
/** 重點放在畫面的這一段：上面會有開頭大字，下面是字幕 */
const CLEAR = [0.16, 0.68];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** 這塊範圍佔照片多高。ratio 是照片的寬 ÷ 高 */
export const heightOf = (w, ratio) => (w * ratio) / OUT;
const rect = (win, ratio) => (win.whole ? [0, 0, 1, 1] : [win.x, win.y, win.w, heightOf(win.w, ratio)]);
const cross = (a, b) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));

/** 兩個範圍重疊多少（0–1） */
export function overlap(a, b, ratio) {
  const [p, q] = [rect(a, ratio), rect(b, ratio)], both = cross(p, q);
  return both / (p[2] * p[3] + q[2] * q[3] - both);
}

/** 這個人佔畫面多少（0–1） */
export function share(person, win, ratio) {
  const r = rect(win, ratio), rows = person.cells.length, cols = person.cells[0].length;
  let sum = 0;
  person.cells.forEach((row, i) => row.forEach((v, j) => { if (v) sum += v * cross([j / cols, i / rows, 1 / cols, 1 / rows], r); }));
  return sum / (r[2] * r[3]);
}

const union = (boxes) => {
  const x = Math.min(...boxes.map((b) => b[0])), y = Math.min(...boxes.map((b) => b[1]));
  return [x, y, Math.max(...boxes.map((b) => b[0] + b[2])) - x, Math.max(...boxes.map((b) => b[1] + b[3])) - y];
};
/** 要拍到這個人：頭上留一點，到上半身 */
const bust = (p) => { const top = p.head[1] - p.box[3] * 0.06; return [p.box[0], top, p.box[2], p.box[1] + p.box[3] * 0.62 - top]; };
const plain = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** show 寫的東西（照片上的字、人名、[x, y, w, h]）在照片的哪裡 */
export function find(what, photo) {
  if (Array.isArray(what)) return what;
  const who = photo.people.find((p) => p.name === what);
  if (who) return bust(who);
  const hit = photo.texts.filter((t) => plain(t.text) && (plain(t.text).includes(plain(what)) || plain(what).includes(plain(t.text))));
  return hit.length ? union(hit.map((t) => t.box)) : null;
}

/** 推近、拉遠、平移：同一張照片每次換一種 */
const MOVES = ['push', 'pull', 'pan'];
function path(win, move, ratio, still, much = 1.12) {
  const fit = (w, cx, cy) => { const h = heightOf(w, ratio); return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w }; };
  const cx = win.x + win.w / 2, cy = win.y + heightOf(win.w, ratio) / 2;
  if (still) return [win, win];
  const wide = Math.min(win.w * much, 1, 1 / heightOf(1, ratio));
  if (move === 'pan') { const d = win.w * (much - 1) * 0.6, a = fit(win.w, cx - d, cy), b = fit(win.w, cx + d, cy); return [a, b]; }
  return move === 'pull' ? [win, fit(wide, cx, cy)] : [fit(wide, cx, cy), win];
}

/** 有路人的扣分：佔越大、看得到臉扣越多 */
const crowd = (win, photo, ratio) => photo.people.reduce((n, p) => (p.stranger ? n + share(p, win, ratio) * 45 + (p.face && cross(p.face, rect(win, ratio)) > 0 ? 0.6 : 0) : n), 0);
/** 這一塊好不好：分數越低越好 */
function cost(win, must, photo, ratio) {
  const r = rect(win, ratio), on = (b) => [(b[0] - r[0]) / r[2], (b[1] - r[1]) / r[3], b[2] / r[2], b[3] / r[3]];
  let n = Math.max(0, 1080 / (win.w * photo.width) - 1.4) * 0.3;
  if (must) {
    const [x, y, w, h] = on(must);
    n += Math.abs(Math.log(Math.max(w, h * 0.9) / 0.78)) * 0.7 + Math.abs(x + w / 2 - 0.5) * 1.2 + Math.abs(y + h / 2 - 0.42) * 0.8;
    n += Math.max(0, CLEAR[0] - y) * 3 + Math.max(0, y + h - CLEAR[1]) * 3;
  } else n += (1 - win.w) * 0.6 + Math.abs(r[0] + r[2] / 2 - 0.5) * 0.4;
  for (const p of photo.people) {
    if (!p.stranger && p.face) { const c = cross(p.face, r) / (p.face[2] * p.face[3]); if (c > 0.02 && c < 0.98) n += 1; }
  }
  for (const t of photo.texts) {
    const c = cross(t.box, r) / (t.box[2] * t.box[3]);
    if (c > 0.05 && c < 0.95) n += Math.min(0.35, t.box[3] * 5);
  }
  return n;
}

/**
 * 一張照片在這支片裡的每一次出現（照順序）各裁哪裡。
 * photo：media_ai.photo 的結果，people 加上 name；沒有名字的當成路人。shots：[{ id, show?, light?, fit?, move?, window? }]
 */
export function planPhoto(photo, shots) {
  const ratio = photo.width / photo.height, top = Math.min(1, 1 / heightOf(1, ratio));
  const people = photo.people.map((p) => ({ ...p, stranger: !p.name })), seen = { ...photo, people };
  const jobs = shots.map((s, i) => {
    const lit = (s.light ?? []).flatMap((n) => (n === 'all' ? people.filter((p) => p.name).map((p) => p.name) : [n]));
    const boxes = [...new Set([...(s.show ?? []), ...lit])].map((w) => {
      const b = find(w, seen);
      if (!b) throw new Error(`${s.id} 的「${w}」在照片裡找不到。${photo.texts.length ? `讀得到的字：${photo.texts.map((t) => t.text).join('、')}；` : ''}人名：${people.map((p) => p.name).filter(Boolean).join('、') || '還沒寫'}。找不到就用 look 看照片，改寫位置 [左, 上, 寬, 高]（0–1）`);
      return b;
    });
    const must = boxes.length ? union(boxes) : null;
    const fits = !must || (must[2] <= top && must[3] <= heightOf(top, ratio));
    return { shot: s, i, must, still: lit.length > 0, whole: s.fit === 'whole' || (s.fit !== 'cover' && !s.window && !fits) };
  });
  const done = [];
  const clash = (ends) => Math.max(0, ...done.flatMap((d) => d.ends.flatMap((a) => ends.map((b) => overlap(a, b, ratio)))));
  // 沒得選的先放（整張、自己指定的），其他的再避開它們
  const order = [...jobs].sort((a, b) => Number(b.whole || Boolean(b.shot.window)) - Number(a.whole || Boolean(a.shot.window)) || a.i - b.i);
  for (const j of order) {
    // 運鏡每次輪流換；另一種能避開路人的話就用另一種
    const moves = j.shot.move ? [j.shot.move] : MOVES.map((_, k) => MOVES[(j.i + k) % MOVES.length]);
    let ends, move = moves[0];
    if (j.whole) ends = [{ whole: true }, { whole: true }];
    else if (j.shot.window) { const [x, y, w] = j.shot.window; ends = path({ x, y, w }, move, ratio, j.still); }
    else {
      const least = Math.min(top, Math.max(1080 / (photo.width * LIMIT.upscale), j.must ? j.must[2] * 1.04 : 0, j.must ? (j.must[3] * 1.04) / heightOf(1, ratio) : 0));
      let best = null;
      for (let a = 0; a < 14; a++) {
        const w = least * (top / least) ** (a / 13), h = heightOf(w, ratio);
        for (let b = 0; b <= 24; b++) for (let c = 0; c <= 24; c++) {
          const win = { x: ((1 - w) * b) / 24, y: ((1 - h) * c) / 24, w };
          if (j.must && cross(j.must, rect(win, ratio)) < j.must[2] * j.must[3] * 0.995) continue;
          const own = cost(win, j.must, seen, ratio);
          if (best && own >= best.n) continue;
          for (const [k, [m, much]] of (j.still ? [[moves[0], 1]] : moves.flatMap((m) => [[m, 1.12], [m, 1.06]])).entries()) {
            const e = path(win, m, ratio, j.still, much), over = clash(e);
            const n = own + k * 0.06 + (over >= LIMIT.overlap ? 20 + over * 10 : 0) + Math.max(...e.map((x) => crowd(x, seen, ratio)));
            if (!best || n < best.n) best = { n, e, m };
          }
        }
        if (top - least < 1e-6) break;
      }
      ends = best.e; move = best.m;
    }
    const over = clash(ends), warn = [];
    const strangers = people.map((p, k) => ({ n: k + 1, share: p.stranger ? Math.max(...ends.map((e) => share(p, e, ratio))) : 0 })).filter((s) => s.share > LIMIT.stranger);
    if (strangers.length) warn.push(`避不開沒寫名字的人：${strangers.map((s) => `第 ${s.n} 個（佔畫面 ${(s.share * 100).toFixed(1)}%）`).join('、')}。是主角就在 people 寫名字；是路人就換 show 的範圍、換一張照片，或先問使用者能不能公開`);
    if (over >= LIMIT.overlap) warn.push(`和這張照片另一次出現的範圍重疊 ${Math.round(over * 100)}%（要低於 ${LIMIT.overlap * 100}%）：把其中一次改成局部（show 寫小一點的範圍），或少用一次`);
    done.push({ ...j, ends, move: j.whole || j.still ? 'still' : move, over, strangers, warn });
  }
  return done.sort((a, b) => a.i - b.i).map((d) => ({ id: d.shot.id, from: d.ends[0], to: d.ends[1], move: d.move, strangers: d.strangers, warn: d.warn }));
}

/** 整張放進畫面：滿版寬（太高就滿版高），上下空的地方墊模糊的底；讓開下面的字幕 */
export function wholeAt(ratio) {
  const k = Math.min(1080, 1920 * ratio), h = k / ratio;
  return { x: (1080 - k) / 2, y: h > 1640 ? (1920 - h) / 2 : (1640 - h) / 2, w: k, h };
}
/** 照片裡的一點在畫面的哪裡（0–1） */
export function onScreen(win, ratio, [x, y]) {
  if (win.whole) { const b = wholeAt(ratio); return [(b.x + x * b.w) / 1080, (b.y + y * b.h) / 1920]; }
  return [(x - win.x) / win.w, (y - win.y) / heightOf(win.w, ratio)];
}
