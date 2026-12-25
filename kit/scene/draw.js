// 情境引擎・畫面（2026-12-24，DESIGN.md 14.15）：把 solve.js 的推演結果畫出來。不含行業知識，也不含品牌：
//   行業在模型檔，品牌在 look（色票、材質 finish、動法 motion、帶路的主角 guide），由 kit/render-scene.mjs 整理好放在 window.SCENE_DATA。
// render(t) 只看 t（kit/render-html.mjs 分段平行算圖）；window.sceneReport() 回傳版面問題和音效事件。
(() => {
  const S = globalThis.SCENE, D = window.SCENE_DATA;
  const { clamp, lerp, along } = S;
  const W = D.width, H = D.height;
  const cv = document.querySelector('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const FONT = "'SC Noto', 'Noto Sans TC', sans-serif";
  const m = S.build(D.model, D.art);
  const tl = S.compile(m, D.beats);
  const K = Math.min(W, H) / 1080;          // 1080 寬的畫布上的 1 像素

  // ── 工具 ──
  const rnd = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const hash = (s) => [...String(s)].reduce((h, ch) => (h * 31 + ch.codePointAt(0)) % 9973, 7);
  const pr = (t, a, d) => clamp((t - a) / d);
  const out3 = (k) => 1 - (1 - clamp(k)) ** 3;
  const inOut = (k) => { k = clamp(k); return k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2; };
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const hex = (v) => '#' + v.map((x) => Math.round(clamp(x, 0, 255)).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, k) => { const p = rgb(a), q = rgb(b); return hex(p.map((v, i) => lerp(v, q[i], k))); };
  const alpha = (h, a) => `rgba(${rgb(h).join(',')},${a})`;
  const lum = (h) => { const f = rgb(h).map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const best = (bg, ...list) => list.sort((a, b) => contrast(b, bg) - contrast(a, bg))[0];

  // ── 品牌 → 顏色角色 ──
  const L = D.look, B = L.colors, dark = L.tone !== 'light';
  const WHITE = '#FFFFFF', BLACK = '#000000';
  const P = dark
    ? { wall: mix(B.navy, B.sky, 0.1), below: mix(B.navy, BLACK, 0.34), slab: mix(B.navy, B.sky, 0.28), ink: mix(B.navy, BLACK, 0.55), body: WHITE, shade: mix(WHITE, B.sky, 0.3), metal: mix(B.sky, B.navy, 0.35), dark: mix(B.navy, BLACK, 0.2), line: B.sky, medium: B.sky, accent: B.sky }
    : { wall: mix(WHITE, B.navy, 0.14), below: mix(WHITE, B.navy, 0.24), slab: mix(WHITE, B.navy, 0.4), ink: B.navy, body: WHITE, shade: mix(WHITE, B.navy, 0.2), metal: mix(WHITE, B.navy, 0.42), dark: mix(B.navy, WHITE, 0.15), line: mix(B.teal, WHITE, 0.25), medium: contrast(B.teal, WHITE) > 2.2 ? mix(B.teal, B.sky, 0.35) : B.teal, accent: B.teal };
  P.alert = B.alert ?? '#E0453A';
  P.label = dark ? B.sky : B.teal;
  P.labelText = best(P.label, B.navy, WHITE);
  P.alertText = contrast(P.alert, WHITE) >= 2.6 ? WHITE : P.ink;   // 標籤字很大，白字夠清楚就用白字
  P.dye = '#8A5A2B';
  P.rust = '#B5623A'; P.copper = '#C9814A'; P.lit = dark ? '#FFE9A8' : '#FFC94D';      // 東西本身的顏色（鐵鏽、銅、亮著的燈），不是品牌色
  Object.assign(P, L.roles ?? {});
  let DIM = 0;      // 停掉的零件整個暗下來（照它自己的形狀，不是蓋一個方塊）
  const col = (name) => { const h = name?.startsWith?.('#') ? name : D.model.colors?.[name] ?? P[name] ?? P.body; return DIM ? mix(h, dark ? P.below : mix(WHITE, B.navy, 0.5), DIM) : h; };
  const mediumColor = (md) => col(m.media[md]?.color ?? 'medium');

  // ── 動法：同一個動作，每個品牌的個性不一樣 ──
  const MOTION = {
    // k 0–1 → 大小、上下位移（字高的倍數）、扁或長、角度
    liquid: { dur: 0.62, cam: 0.72, pop: (k) => { const w = Math.exp(-5 * k) * Math.sin(k * 15); return { s: out3(k * 2.2), y: 0, sx: 1 + w * 0.32, sy: 1 - w * 0.32, r: 0 }; } },
    snap: { dur: 0.28, cam: 0.45, pop: (k) => ({ s: k <= 0 ? 0 : 1 + 3.2 * (k - 1) ** 3 + 2.2 * (k - 1) ** 2, y: 0, sx: 1, sy: 1, r: 0 }) },
    grow: { dur: 0.6, cam: 0.8, pop: (k) => ({ s: out3(k), y: (1 - out3(k)) * 0.9, sx: lerp(0.55, 1, out3(k * 1.3)), sy: 1 + Math.sin(clamp(k) * Math.PI) * 0.12, r: (1 - out3(k)) * -0.08 }) },
    heavy: { dur: 0.5, cam: 0.55, pop: (k) => { const f = k < 0.45 ? (k / 0.45) ** 2 : 1 - Math.abs(Math.sin(((k - 0.45) / 0.55) * Math.PI * 2)) * 0.12 * (1 - k); return { s: k <= 0 ? 0 : 1, y: -(1 - f) * 3.2, sx: 1 + (k > 0.42 && k < 0.6 ? 0.1 : 0), sy: 1 - (k > 0.42 && k < 0.6 ? 0.12 : 0), r: 0 }; } },
  };
  const M = MOTION[L.motion] ?? MOTION.snap;
  const FIN = L.finish ?? 'flat';

  // ── 材質：flat 平塗、blueprint 線稿藍圖、paper 剪紙 ──
  const LINE = mix(P.line, WHITE, dark ? 0.35 : 0);
  let hatch, grain;
  function textures() {
    const h = document.createElement('canvas'); h.width = h.height = 22;
    const x = h.getContext('2d'); x.strokeStyle = alpha(LINE, 0.4); x.lineWidth = 2.5; x.beginPath();
    for (const o of [-22, 0, 22]) { x.moveTo(o, 22); x.lineTo(o + 22, 0); } x.stroke();
    hatch = c.createPattern(h, 'repeat');
    const g = document.createElement('canvas'); g.width = 540; g.height = 960;
    const y = g.getContext('2d'), im = y.createImageData(540, 960);
    for (let i = 0; i < 540 * 960; i++) { const v = 128 + (rnd(i) - 0.5) * 120 + (rnd(Math.floor(i / 3) + 9e5) - 0.5) * 70; im.data.set([v, v, v, 255], i * 4); }
    y.putImageData(im, 0, 0); grain = g;
  }
  const paperShadow = (z = 1) => { c.shadowColor = alpha(P.ink, dark ? 0.55 : 0.28); c.shadowBlur = 16 * z * K; c.shadowOffsetY = 9 * z * K; c.shadowOffsetX = 4 * z * K; };
  const noShadow = () => { c.shadowColor = 'transparent'; c.shadowBlur = c.shadowOffsetX = c.shadowOffsetY = 0; };
  function shape(p, { fill, stroke, width = 6, z = 1 } = {}) {
    c.lineJoin = 'round';
    if (FIN === 'blueprint') {
      if (fill) {
        c.fillStyle = fill === 'medium' ? alpha(P.medium, 0.55) : fill === 'accent' || fill === 'alert' || fill === 'lit' ? alpha(col(fill), 0.6) : mix(P.below, P.wall, 0.5); c.fill(p);
        if (fill === 'shade' || fill === 'metal' || fill === 'dark') { c.fillStyle = hatch; c.fill(p); }
        c.strokeStyle = LINE; c.lineWidth = 4.5; c.stroke(p);
      } else {
        c.lineCap = 'round'; c.strokeStyle = LINE; c.lineWidth = width; c.stroke(p);
        if (width > 12) { c.strokeStyle = P.wall; c.lineWidth = width - 9; c.stroke(p); }
        c.lineCap = 'butt';
      }
      return;
    }
    if (FIN === 'paper') paperShadow(z);
    if (fill) { c.fillStyle = col(fill); c.fill(p); }
    if (stroke) { c.strokeStyle = col(stroke); c.lineWidth = width; c.lineCap = 'round'; c.stroke(p); c.lineCap = 'butt'; }
    noShadow();
  }
  const line = (pts, a = 0, b = pts.length - 1) => { const p = new Path2D(); p.moveTo(pts[a].x, pts[a].y); for (let i = a + 1; i <= b; i++) p.lineTo(pts[i].x, pts[i].y); return p; };
  const strokePts = (p, w, color, cap = 'butt') => { c.lineWidth = w; c.strokeStyle = color; c.lineJoin = 'round'; c.lineCap = cap; c.stroke(p); c.lineCap = 'butt'; };
  const rrect = (x, y, w, h, r) => { const p = new Path2D(); p.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2)); return p; };

  // ── 背景 ──
  const FAR = 5000;
  function stage() {
    c.fillStyle = P.wall; c.fillRect(-FAR, -FAR, FAR * 2, FAR * 2);
    for (const z of D.model.stage ?? []) {
      const [x0, y0, x1, y1] = [z.box[0] ?? -FAR, z.box[1] ?? -FAR, z.box[2] ?? FAR, z.box[3] ?? FAR];
      const w = x1 - x0, h = y1 - y0;
      c.save();
      if (FIN === 'paper' && z.kind !== 'tile') paperShadow(2.2);
      c.fillStyle = z.color ? col(z.color) : { tile: P.wall, plain: P.wall, below: P.below, slab: P.slab, outside: mix(P.wall, dark ? P.below : P.slab, 0.5), panel: mix(P.wall, dark ? WHITE : P.ink, 0.06) }[z.kind] ?? P.wall;
      if (z.kind === 'panel') c.fill(rrect(x0, y0, w, h, z.r ?? 36)); else c.fillRect(x0, y0, w, h);
      noShadow();
      c.beginPath(); if (z.kind === 'panel') c.roundRect(x0, y0, w, h, z.r ?? 36); else c.rect(x0, y0, w, h); c.clip();
      const gx = z.box[0] ?? -1600, gx1 = z.box[2] ?? 2600, gy = z.box[1] ?? -1600, gy1 = z.box[3] ?? 3200;
      if (z.kind === 'tile' && FIN !== 'blueprint') {
        c.strokeStyle = alpha(P.line, dark ? 0.14 : 0.2); c.lineWidth = 4; c.beginPath();
        const oy = z.box[3] ?? 0, ox = z.box[0] ?? 0;
        for (let x = ox; x < gx1; x += 130) { c.moveTo(x, gy); c.lineTo(x, gy1); } for (let x = ox; x > gx; x -= 130) { c.moveTo(x, gy); c.lineTo(x, gy1); }
        for (let y = oy; y > gy; y -= 130) { c.moveTo(gx, y); c.lineTo(gx1, y); }
        c.stroke();
        if (FIN === 'paper') for (let i = 0; i < 26; i++) { c.fillStyle = alpha(i % 2 ? WHITE : P.ink, 0.035); c.fillRect(ox - 1300 + Math.floor(rnd(i) * 26) * 130 + 2, oy - 130 - Math.floor(rnd(i + 50) * 9) * 130 + 2, 126, 126); }
      }
      if (FIN === 'blueprint') {
        const step = 40; c.lineWidth = 1.5; c.strokeStyle = alpha(LINE, z.kind === 'below' ? 0.07 : 0.13); c.beginPath();
        for (let x = Math.ceil(gx / step) * step; x < gx1; x += step) { c.moveTo(x, gy); c.lineTo(x, gy1); } for (let y = Math.ceil(gy / step) * step; y < gy1; y += step) { c.moveTo(gx, y); c.lineTo(gx1, y); } c.stroke();
        if (z.kind === 'slab') { c.fillStyle = hatch; c.fillRect(gx, gy, gx1 - gx, gy1 - gy); }
      }
      if (z.kind === 'slab' && FIN !== 'blueprint') { c.fillStyle = alpha(P.ink, 0.35); for (let i = 0; i < 110; i++) { c.beginPath(); c.arc(gx + rnd(i) * (gx1 - gx), y0 + 10 + rnd(i + 80) * (Math.min(h, 400) - 20), 3 + rnd(i + 9) * 4, 0, 7); c.fill(); } }
      c.restore();
      if (z.kind === 'slab') { c.fillStyle = FIN === 'blueprint' ? LINE : P.line; if (w > h) c.fillRect(x0, y0 - 4, w, FIN === 'blueprint' ? 5 : 10); else { c.fillRect(x0 - 4, y0, 8, h); c.fillRect(x1 - 4, y0, 8, h); } }
      if (z.label) { c.fillStyle = alpha(LINE, 0.75); c.font = `900 34px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'top'; c.fillText(z.label, (z.box[0] ?? 0) + 26, (z.box[1] ?? 0) + 22); }
    }
  }

  // ── 線（水管、電線、風管、輸送帶）──
  const LOOKS = { liquid: 'pipe', loop: 'pipe', flow: 'air', power: 'wire', items: 'belt' };
  const lookOf = (l) => l.look ?? m.media[l.medium]?.look ?? (l.floods ? 'pipe' : LOOKS[l.kind]);
  const bore = (l) => l.width * 0.68;
  const links = Object.values(m.links);
  const pathOf = {}; for (const l of links) pathOf[l.id] = line(l.pts);
  const st = (t, id, s, d) => S.stateAt(tl, t, id, s, d);

  // 接頭：畫圓把兩條線的轉角補起來
  const elbows = Object.entries(m.joints).map(([id, [x, y]]) => ({ id, x, y, ls: (m.nodes[id] ?? []).filter((l) => lookOf(l) === 'pipe') })).filter((j) => j.ls.length > 1).map((j) => ({ ...j, l: j.ls.reduce((a, b) => (a.width < b.width ? a : b)) }));
  const discs = (w, color) => { c.fillStyle = color; for (const j of elbows) { c.beginPath(); c.arc(j.x, j.y, w(j.l) / 2, 0, 7); c.fill(); } };
  function pipes(t) {
    const G = links.filter((l) => lookOf(l) === 'pipe');
    // 先畫全部的外框，再畫全部的管壁，再畫全部的內部：接頭才會連成一體
    if (FIN === 'blueprint') { const soft = mix(P.below, LINE, 0.45); for (const [w, color] of [[(l) => l.width + 6, LINE], [(l) => l.width - 4, P.below], [(l) => bore(l) + 5, soft], [bore, P.below]]) { for (const l of G) strokePts(pathOf[l.id], w(l), color); discs(w, color); } }
    else {
      if (FIN === 'paper') { paperShadow(1.5); for (const l of G) strokePts(pathOf[l.id], l.width, P.shade); noShadow(); } else { for (const l of G) strokePts(pathOf[l.id], l.width + 10, P.ink); discs((l) => l.width + 10, P.ink); }
      for (const l of G) strokePts(pathOf[l.id], l.width, l.color ? col(l.color) : FIN === 'paper' ? P.body : P.shade);
      discs((l) => l.width, FIN === 'paper' ? P.body : P.shade);
      for (const l of G) strokePts(pathOf[l.id], bore(l), FIN === 'paper' ? mix(P.below, BLACK, 0.2) : P.below);
      discs(bore, FIN === 'paper' ? mix(P.below, BLACK, 0.2) : P.below);
    }
    for (const l of G) {
      const worn = st(t, l.id, 'worn', 0.8);
      if (worn > 0) { c.save(); c.globalAlpha = worn; strokePts(pathOf[l.id], l.width, P.rust); strokePts(pathOf[l.id], bore(l), P.below); c.restore(); }
    }
  }
  // 出問題的那一段變警示色（從出事的點往兩邊長出去）
  function hot(t) {
    for (const l of links) {
      const v = Math.max(st(t, l.id, 'block'), st(t, l.id, 'break'), st(t, l.id, 'leak'));
      if (v <= 0) continue;
      const mid = l.len * l.pin, r = Math.min(l.len, 230) * out3(v), a = Math.max(0, l.pts.findIndex((p) => p.s >= mid - r));
      let b = l.pts.findIndex((p) => p.s > mid + r); if (b < 0) b = l.pts.length - 1;
      if (b - a < 2) continue;
      const p = line(l.pts, a, b), pul = 0.78 + 0.22 * Math.sin(t * 9);
      c.save(); c.globalAlpha = pul * v; strokePts(p, l.width + (FIN === 'blueprint' ? 8 : 12), P.alert); c.globalAlpha = 1; strokePts(p, l.width - 6, FIN === 'blueprint' ? P.below : P.shade); c.restore(); strokePts(pathOf[l.id], bore(l), FIN === 'paper' ? mix(P.below, BLACK, 0.2) : P.below);
    }
  }
  // 染色（滴墨水測漏、換了別種液體）：慢慢變成模型 colors.dye 的顏色
  const dyed = (color, id, t) => { const v = st(t, id, 'dye', 1.1); return v > 0 ? mix(color, col('dye'), v) : color; };
  const wave = (x, t) => Math.sin(x * 0.09 + t * 5) * 2.2 + Math.sin(x * 0.05 - t * 3.1) * 1.8;
  // 裝水：把低於水面的那幾段畫滿，水面是平的（微微晃）
  function water(l, surface, to, color, t, a = 1) {
    const w = bore(l) * (FIN === 'paper' ? 0.94 : 0.9);
    c.save(); c.globalAlpha *= a;
    const clip = new Path2D(); const x0 = -FAR, x1 = FAR;
    clip.moveTo(x0, FAR); clip.lineTo(x0, surface);
    const xs = l.pts.map((p) => p.x), lo = Math.min(...xs) - 60, hi = Math.max(...xs) + 60;
    for (let x = lo; x <= hi; x += 8) clip.lineTo(x, surface + wave(x, t)); clip.lineTo(x1, surface); clip.lineTo(x1, FAR); clip.closePath();
    c.clip(clip);
    const n = to === undefined ? l.pts.length - 1 : Math.max(1, l.pts.findIndex((p) => p.s >= to - 1));
    const ink = FIN === 'blueprint' ? mix(P.below, color, 0.62) : color;
    strokePts(line(l.pts, 0, n), w, ink);
    c.fillStyle = ink; for (const [id, i] of [[l.from, 0], [l.to, l.pts.length - 1]]) if (m.joints[id] && (i === 0 || to === undefined)) { c.beginPath(); c.arc(l.pts[i].x, l.pts[i].y, w / 2, 0, 7); c.fill(); }
    if (FIN !== 'blueprint') { c.globalAlpha *= 0.35; strokePts(line(l.pts, 0, n), w * 0.18, WHITE); }
    c.restore();
  }
  function contents(t, air) {
    for (const l of links) {
      if ((lookOf(l) === 'air') !== !!air) continue;
      const kind = lookOf(l), base = mediumColor(l.medium), color = kind === 'pipe' && l.kind === 'liquid' ? dyed(base, l.id, t) : base, f = S.flowAt(tl, t, l.id);
      if (kind === 'pipe' && l.kind === 'liquid') {
        for (const r of l.seal) {      // 存水彎裡本來就有的水
          c.save(); const p = new Path2D(); p.rect(Math.min(...l.pts.slice(r.from, r.to + 1).map((q) => q.x)) - l.width / 2, r.y - 8, Math.max(...l.pts.slice(r.from, r.to + 1).map((q) => q.x)) - Math.min(...l.pts.slice(r.from, r.to + 1).map((q) => q.x)) + l.width, FAR); c.clip(p);
          const sub = { ...l, pts: l.pts.slice(Math.max(0, r.from - 3), r.to + 4) }; water(sub, r.y, undefined, color, t); c.restore();
        }
        if (f > 0.01) { c.save(); c.globalAlpha = f; strokePts(pathOf[l.id], bore(l) * 0.62, FIN === 'blueprint' ? alpha(color, 0.6) : color); c.setLineDash([26, 60]); c.lineDashOffset = -t * 460; strokePts(pathOf[l.id], bore(l) * 0.2, WHITE, 'round'); c.restore(); }
      } else if (kind === 'pipe' && l.kind === 'loop') {
        c.save(); c.globalAlpha = 0.25 + 0.75 * f; strokePts(pathOf[l.id], bore(l), FIN === 'blueprint' ? alpha(color, 0.55) : color); c.globalAlpha = f; c.setLineDash([10, 44]); c.lineDashOffset = -t * 260; strokePts(pathOf[l.id], bore(l) * 0.34, WHITE, 'round'); c.restore();
      } else if (kind === 'stream' || kind === 'drip') {      // 沒有管子的水：一道流下來，或一滴一滴掉
        if (f > 0.01 && kind === 'drip') drips(l.pts[0].x, l.pts[0].y, f, t, l.color ? col(l.color) : dyed(color, l.id, t), hash(l.id), l.len, l.drops ?? 2);
        else if (f > 0.01) { const ink = l.color ? col(l.color) : dyed(color, l.id, t); c.save(); c.globalAlpha = f; strokePts(pathOf[l.id], l.width, ink, 'round'); c.globalAlpha = f * 0.6; c.setLineDash([16, 38]); c.lineDashOffset = -t * 420; strokePts(pathOf[l.id], l.width * 0.24, WHITE, 'round'); c.restore(); }
      } else if (kind === 'wire') {
        const off = 1 - f;
        strokePts(pathOf[l.id], 22, P.ink); strokePts(pathOf[l.id], 12, mix(color, P.slab, off));
        if (f > 0.01) { c.save(); c.globalAlpha = f; c.shadowColor = WHITE; c.shadowBlur = 16; c.setLineDash([22, 110]); c.lineDashOffset = -t * 620; strokePts(pathOf[l.id], 9, WHITE, 'round'); c.restore(); }
      } else if (kind === 'air') {
        // 風：幾排往前跑的箭頭，越弱越少越小
        const cols = Math.max(1, Math.round(l.width / 84)), n = Math.max(2, Math.round(l.len / 80)), tint = FIN === 'blueprint' ? LINE : mix(color, WHITE, 0.45);
        for (let j = 0; j < cols; j++) for (let i = 0; i < n; i++) {
          const off = ((j + 0.5) / cols - 0.5) * l.width * 0.86, u = (i / n + (t * 170) / l.len + rnd(j * 7 + 1)) % 1, q = along(l.pts, u * l.len), a = Math.sin(u * Math.PI) ** 0.6 * f * (rnd(i * 5 + j) < 0.35 + f * 0.65 ? 0.85 : 0);
          if (a < 0.03) continue;
          c.save(); c.globalAlpha = a; c.translate(q.x - Math.sin(q.a) * off, q.y + Math.cos(q.a) * off); c.rotate(q.a); c.strokeStyle = tint; c.lineWidth = 6; c.lineCap = c.lineJoin = 'round'; const h = 11 + 6 * f; c.beginPath(); c.moveTo(-h * 2.2, 0); c.lineTo(h * 0.5, 0); c.moveTo(-h * 0.5, -h * 0.8); c.lineTo(h * 0.5, 0); c.lineTo(-h * 0.5, h * 0.8); c.stroke(); c.restore();
        }
      } else if (kind === 'belt') {
        c.save(); strokePts(pathOf[l.id], 10, alpha(P.line, 0.35), 'round'); c.setLineDash([2, 30]); c.lineDashOffset = -t * 90 * f; strokePts(pathOf[l.id], 10, alpha(LINE, 0.9), 'round'); c.restore();
        const n = Math.max(1, Math.round(l.len / 150)), pile = st(t, l.id, 'pile', 0.6);
        for (let i = 0; i < n; i++) { const u = (i / n + (t * 120) / l.len) % 1, q = along(l.pts, u * l.len), a = f * Math.min(1, u * 8, (1 - u) * 8); if (a > 0.02) item(q.x, q.y, a, color, l); }
        if (pile > 0) { const grow = 3 + S.sinceAt(tl, t, l.id, 'pile') * 3.2, k = Math.min(16, Math.floor((l.len - 40) / 30), Math.ceil(grow)); for (let i = 0; i < k; i++) { const e = out3(Math.min(pile * 1.6 - i * 0.1, i < 3 ? 1 : grow - i)); if (e > 0) { const q = along(l.pts, l.len - 34 - i * 30); item(q.x + (rnd(i) - 0.5) * 8, lerp(q.y - 120, q.y - (i % 2) * 16, e), e, color, l, (rnd(i + 4) - 0.5) * 0.4); } } }
      }
    }
    if (air) return;
    // 往回積的水
    const origins = new Set(tl.flatMap((b) => b.sol.floods.map((f) => f.origin)));
    for (const o of origins) {
      const v = S.floodAt(tl, t, o); if (v <= 0) continue;
      const f = S.floodOf(tl, o), y = lerp(f.base, f.rim - 4, 1 - (1 - v) ** 1.6);
      for (const [id, to] of Object.entries(f.links)) { const l = m.links[id]; if (lookOf(l) === 'pipe') water(l, y, id === o ? to : undefined, mediumColor(m.any(o).type === 'link' ? m.any(o).medium : l.medium), t); }
    }
  }
  function item(x, y, a, color, l, r = 0) {
    c.save(); c.globalAlpha *= a; c.translate(x, y - 30); c.rotate(r); const s = m.media[l.medium]?.item;
    if (s) { c.scale(s.scale ?? 1, s.scale ?? 1); for (const d of s.draw) shape(shapePath(d), d); } else { shape(rrect(-26, -32, 52, 64, 8), { fill: 'body', z: 0.6 }); c.fillStyle = color; c.fillRect(-15, -18, 30, 6); c.fillRect(-15, -4, 22, 6); c.fillRect(-15, 10, 26, 6); }
    c.restore();
  }
  // 堵住的東西
  const STUFF = { hair: ['#2B1A12', '#5A3A28', '#F4EFE2'], sludge: ['#6B4A34', '#8A6244', '#54382A'], dust: ['#8D8A84', '#A9A59C', '#6F6C66'], scale: ['#D9D2C0', '#B9B09A', '#F0EBDD'], paper: ['#F3F1EA', '#DAD6CA', '#FFFFFF'], leaf: ['#4E7A3A', '#6C5B2E', '#88953F'] };
  function lump(x, y, a, r, k, stuff, seed) {
    const cs = STUFF[stuff] ?? STUFF.sludge; k = out3(k);
    c.save(); c.translate(x, y); c.rotate(a); c.scale(k, k);
    if (stuff === 'hair') {
      for (let i = 0; i < 6; i++) { c.fillStyle = cs[2]; c.beginPath(); c.arc((rnd(i + seed) - 0.5) * r * 2.6, (rnd(i + seed + 9) - 0.5) * r * 0.9, r * (0.35 + rnd(i) * 0.2), 0, 7); c.fill(); }
      c.lineCap = 'round'; for (let i = 0; i < 34; i++) { c.strokeStyle = cs[i % 3 ? 0 : 1]; c.lineWidth = 2.6; c.beginPath(); const q = rnd(i + seed) * 6.28, d = r * (0.5 + rnd(i + 7) * 1.1); c.moveTo(Math.cos(q) * d * 1.5, Math.sin(q) * d * 0.62); c.bezierCurveTo((rnd(i + 1) - 0.5) * r * 3, (rnd(i + 2) - 0.5) * r * 1.5, (rnd(i + 3) - 0.5) * r * 3, (rnd(i + 4) - 0.5) * r * 1.5, Math.cos(q + 2.4) * d * 1.5, Math.sin(q + 2.4) * d * 0.62); c.stroke(); }
    } else for (let i = 0; i < 18; i++) { c.fillStyle = cs[i % 3]; c.beginPath(); c.arc((rnd(i + seed) - 0.5) * r * 3.2, (rnd(i + seed + 5) - 0.5) * r * 1.1, r * (0.34 + rnd(i + 9) * 0.26), 0, 7); c.fill(); if (FIN === 'blueprint') { c.strokeStyle = LINE; c.lineWidth = 2; c.stroke(); } }
    c.restore();
  }
  function drop(x, y, s, color, a = 1) { c.save(); c.globalAlpha *= a; c.translate(x, y); c.scale(s, s); const p = new Path2D('M0 -22 C6 -10 15 0 15 9 A15 15 0 0 1 -15 9 C-15 0 -6 -10 0 -22Z'); if (FIN === 'paper') paperShadow(0.5); c.fillStyle = color; c.fill(p); noShadow(); c.strokeStyle = FIN === 'blueprint' ? LINE : alpha(P.ink, 0.5); c.lineWidth = 2.5; c.stroke(p); c.restore(); }
  function drips(x, y, k, t, color, seed, fall = 260, n = 4) {
    for (let i = 0; i < n; i++) { const per = 0.8 + rnd(i + seed) * 0.35, u = (t / per + rnd(i * 3 + seed)) % 1; if (u < 0.22) drop(x + (rnd(i + seed + 2) - 0.5) * 16, y + 6, (u / 0.22) * 0.95 * k, color); else { const q = (u - 0.22) / 0.78; drop(x + (rnd(i + seed + 2) - 0.5) * 16, y + 6 + fall * q * q, 0.95 * k, color, 1 - q ** 4); } }
  }
  function troubles(t) {
    for (const l of links) {
      const b = st(t, l.id, 'block'), lk = st(t, l.id, 'leak'), br = st(t, l.id, 'break'), q = along(l.pts, l.len * l.pin);
      if (b > 0) { const stuff = tl.map((x) => x.sol.st[l.id]?.block?.stuff).find(Boolean) ?? l.stuff ?? 'sludge'; lump(q.x, q.y, q.a, bore(l) * 0.55, b, stuff, hash(l.id)); }
      if (lk > 0) {
        const nx = Math.abs(Math.cos(q.a)) > 0.5 ? 0 : 1, ny = nx ? 0 : 1, w = l.width / 2;
        c.save(); c.translate(q.x + nx * w, q.y + ny * w); c.scale(out3(lk), out3(lk)); c.fillStyle = P.ink; c.beginPath(); for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.28, r = 15 * (0.7 + rnd(i + 3) * 0.6); c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.fill(); c.restore();
        if (l.kind === 'liquid' || lookOf(l) === 'pipe' && l.kind !== 'loop') drips(q.x + nx * w, q.y + ny * w, lk, t, mediumColor(l.medium), hash(l.id));
        else for (let i = 0; i < 7; i++) { const u = (t * 0.9 + i / 7) % 1; c.save(); c.globalAlpha = lk * (1 - u) * 0.7; c.fillStyle = mix(mediumColor(l.medium), WHITE, 0.5); c.beginPath(); c.arc(q.x + nx * w + nx * u * 120 + (rnd(i) - 0.5) * 60 * u, q.y + ny * w + ny * u * 90 - nx * u * 40 + (rnd(i + 3) - 0.5) * 60 * u, 8 + u * 30, 0, 7); c.fill(); c.restore(); }
      }
      if (br > 0) { c.save(); c.translate(q.x, q.y); c.rotate(q.a); c.fillStyle = P.wall; c.fillRect(-20 * br, -l.width * 0.7, 40 * br, l.width * 1.4); c.strokeStyle = P.alert; c.lineWidth = 6; c.beginPath(); for (const sx of [-1, 1]) { c.moveTo(sx * 20 * br, -l.width * 0.6); c.lineTo(sx * 10 * br, -l.width * 0.1); c.lineTo(sx * 24 * br, l.width * 0.2); c.lineTo(sx * 14 * br, l.width * 0.6); } c.stroke(); c.restore(); }
    }
  }

  // ── 零件 ──
  const ART = {}, cache = new Map();
  for (const p of Object.values(m.parts)) if (p.art) { const a = D.model.art?.[p.art] ?? D.art[p.art]; if (a) ART[p.id] = a; }
  function shapePath(d) {
    if (cache.has(d)) return cache.get(d);
    let p;
    if (d.path) p = new Path2D(d.path); else if (d.rect) p = rrect(...d.rect, ...(d.rect.length < 5 ? [0] : [])); else { p = new Path2D(); p.arc(...d.circle, 0, 7); }
    cache.set(d, p); return p;
  }
  const localBox = (p) => ART[p.id]?.box ?? [-40, -40, 40, 40];
  const partBox = (p) => { const b = localBox(p), s = p.scale; return [p.at[0] + b[0] * s, p.at[1] + b[1] * s, p.at[0] + b[2] * s, p.at[1] + b[3] * s]; };
  function parts(t, pass) {
    for (const p of Object.values(m.parts)) {
      const a = ART[p.id]; if (!a || (p.behind ? 'behind' : p.front ? 'front' : 'back') !== pass) continue;
      const s = (x, d) => st(t, p.id, x, d), off = p.fade === false ? 0 : Math.max(s('off'), s('trip'), s('starved') * 0.6), b = localBox(p);
      const spinning = Math.max(0, ...(m.nodes[p.id] ?? []).map((l) => S.flowAt(tl, t, l.id)), m.nodes[p.id] ? 0 : 1);
      c.save(); c.translate(...p.at); c.scale(p.scale, p.scale);
      const shake = Math.max(s('hot'), s('overload')) * Math.sin(t * 60) * 2.4; c.translate(shake, 0);
      if (FIN === 'blueprint') c.globalAlpha *= 1 - off * 0.55; else DIM = off * 0.55;
      for (const d of a.draw) {
        const on = (d.if ? s(d.if, 0.2) : 1) * (d.unless ? 1 - s(d.unless, 0.2) : 1); if (on <= 0.01) continue;
        c.save(); c.globalAlpha *= on;
        if (d.spin) { const w = (1 - off) * (spinning > 0.05 ? 1 : 0); c.translate(...d.spin); c.rotate(t * 7 * w); c.translate(-d.spin[0], -d.spin[1]); }
        shape(shapePath(d), d); c.restore();
      }
      DIM = 0; c.globalAlpha = 1;
      if (a.tank) tank(t, p, a);
      // 狀態畫在零件的外框裡
      const [x0, y0, x1, y1] = b, w = x1 - x0, h = y1 - y0, seed = hash(p.id), area = (w * h) / 9000;
      const dirty = s('dirty', 0.9), ice = s('ice', 1.1), hotv = Math.max(s('hot', 0.6), s('overload', 0.6)), block = s('block', 0.5);
      if (dirty > 0) for (let i = 0, n = Math.min(120, 26 + area * 7); i < n; i++) { const k = clamp(dirty * 1.8 - rnd(i) * 0.8); if (k > 0) { c.fillStyle = STUFF.dust[i % 3]; c.globalAlpha = 0.9; c.beginPath(); c.ellipse(x0 + rnd(i + seed) * w, y0 + rnd(i * 2 + seed) * h, (5 + rnd(i + 3) * 10) * k, (4 + rnd(i + 4) * 7) * k, rnd(i) * 3, 0, 7); c.fill(); } } c.globalAlpha = 1;
      if (ice > 0) frost(x0, y0, w, h, ice, seed);
      const thaw = ice > 0 && ice < 1 && healed(t, p.id) ? Math.min(1, (1 - ice) * 5, ice * 5) : 0;      // 正在化：水一滴一滴掉
      if (thaw > 0) for (let i = 0; i < 3; i++) drips(x0 + w * (0.2 + i * 0.3), y1 + 14, thaw, t, WATER, seed + i * 7, 150, 2);
      if (hotv > 0) { const g = c.createRadialGradient((x0 + x1) / 2, (y0 + y1) / 2, 0, (x0 + x1) / 2, (y0 + y1) / 2, Math.max(w, h) * 0.75); g.addColorStop(0, alpha(P.alert, 0.6 * hotv * (0.8 + 0.2 * Math.sin(t * 9)))); g.addColorStop(1, alpha(P.alert, 0)); c.fillStyle = g; c.fillRect(x0 - w, y0 - h, w * 3, h * 3); c.strokeStyle = alpha(P.alert, 0.85 * hotv); c.lineWidth = 7; c.lineCap = 'round'; for (let i = -1; i <= 1; i++) { c.beginPath(); for (let y = 0; y <= 70; y += 5) c.lineTo((x0 + x1) / 2 + i * w * 0.26 + Math.sin(y * 0.13 + t * 7) * 9, y0 - 20 - y); c.stroke(); } }
      if (block > 0) lump((x0 + x1) / 2, (y0 + y1) / 2, 0, Math.min(w, h) * 0.24, block, tl.map((x) => x.sol.st[p.id]?.block?.stuff).find(Boolean) ?? p.stuff ?? 'sludge', seed);
      c.restore();
    }
  }
  function frost(x, y, w, h, k, seed) {
    c.save(); const e = out3(k);
    c.globalAlpha = 0.5 * e; c.fillStyle = '#DDF3FF'; c.fill(rrect(x - 6, y - 6, w + 12, h + 12, 16)); c.globalAlpha = 1;
    const n = Math.round((w + h) / 13);
    for (let i = 0; i < n; i++) {
      const q = clamp(e * 1.7 - rnd(i + seed) * 0.7); if (q <= 0) continue;
      const u = rnd(i * 5 + seed), top = i % 3 === 0, px = x + rnd(i * 7 + seed) * w, py = top ? y + u * h * 0.5 : y + h, len = (16 + rnd(i + 11) * 34) * q, wd = 9 + rnd(i + 2) * 9;
      if (top) { c.save(); c.translate(px, py); c.rotate(u * 3); c.strokeStyle = '#FFFFFF'; c.lineWidth = 3.5; c.lineCap = 'round'; for (let r = 0; r < 3; r++) { c.rotate(1.047); c.beginPath(); c.moveTo(0, -len * 0.55); c.lineTo(0, len * 0.55); c.stroke(); } c.restore(); }
      else { c.fillStyle = i % 2 ? '#FFFFFF' : '#BFE6FA'; c.beginPath(); c.moveTo(px - wd, py - 4); c.lineTo(px + wd, py - 4); c.lineTo(px, py + len); c.fill(); }
    }
    c.restore();
  }
  function tank(t, p, a) {      // 零件裡會積水的地方（水盤、水槽）
    const path = shapePath(a.tank), y0 = a.tank.bottom ?? localBox(p)[3], y1 = a.tank.top ?? localBox(p)[1];
    let v = a.tank.rest ?? 0;
    for (const o of new Set(tl.flatMap((b) => b.sol.floods.map((f) => f.origin)))) { const f = S.floodOf(tl, o); if (f.parts.includes(p.id)) v = Math.max(v, lerp(a.tank.rest ?? 0, 1, S.floodAt(tl, t, o) ** 1.5)); }
    v = Math.max(v, lerp(a.tank.rest ?? 0, 1, inOut(st(t, p.id, 'high', 0.9))));
    if (v <= 0) return;
    c.save(); c.clip(path); const y = lerp(y0, y1, v), color = dyed(mediumColor(a.tank.medium ?? (m.nodes[p.id] ?? []).find((l) => l.kind === 'liquid')?.medium), p.id, t);
    c.beginPath(); c.moveTo(-2000, 2000); c.lineTo(-2000, y); for (let x = localBox(p)[0]; x <= localBox(p)[2]; x += 8) c.lineTo(x, y + wave(x, t)); c.lineTo(2000, y); c.lineTo(2000, 2000); c.fillStyle = FIN === 'blueprint' ? alpha(color, 0.62) : color; c.fill(); c.restore();
  }
  function bubble(x, y, r, color, a) { if (r <= 0) return; c.save(); c.globalAlpha *= a * 0.6; c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.globalAlpha = a; c.strokeStyle = FIN === 'blueprint' ? LINE : WHITE; c.lineWidth = Math.max(2.5, r * 0.14); c.stroke(); c.beginPath(); c.arc(x - r * 0.3, y - r * 0.35, r * 0.2, 0, 7); c.fillStyle = WHITE; c.fill(); c.restore(); }
  function bubbles(x, y, t, k, color, { n = 10, w = 110, h = 170, r = 17, s = 0 } = {}) {
    if (k <= 0) return;
    for (let i = 0; i < n; i++) { const q = i * 3 + s, per = 0.8 + rnd(q) * 0.6, u = (t / per + rnd(q + 1)) % 1, R = r * (0.5 + rnd(q + 2) * 0.8) * k, bx = x + (rnd(q + 3) - 0.5) * w + Math.sin(u * 7 + i) * r * 0.5, by = y - h * (0.5 + rnd(q + 5) * 0.6) * u; if (u < 0.86) bubble(bx, by, R * Math.min(1, u * 4), color, 1); else { const e = (u - 0.86) / 0.14; c.save(); c.globalAlpha = 1 - e; c.strokeStyle = WHITE; c.lineWidth = 3; c.beginPath(); for (let j = 0; j < 6; j++) { const a = j * 1.05; c.moveTo(bx + Math.cos(a) * R * (1 + e * 0.4), by + Math.sin(a) * R * (1 + e * 0.4)); c.lineTo(bx + Math.cos(a) * R * (1.2 + e * 0.6), by + Math.sin(a) * R * (1.2 + e * 0.6)); } c.stroke(); c.restore(); } }
  }
  function spills(t) {
    for (const p of Object.values(m.parts)) {
      const o = st(t, p.id, 'overflow', 0.6), g = st(t, p.id, 'gurgle', 0.5); if (o <= 0 && g <= 0) continue;
      const L0 = (m.nodes[p.id] ?? []).find((l) => l.kind === 'liquid'), color = L0 ? mediumColor(L0.medium) : P.medium, b = partBox(p), cx = p.at[0], w = b[2] - b[0], seed = hash(p.id), rim = p.rim ?? b[1];
      const pts = ART[p.id]?.drip;
      if (o > 0 && pts) for (const [i, [x, y]] of pts.entries()) drips(p.at[0] + x * p.scale, p.at[1] + y * p.scale, o, t, color, seed + i * 11, p.fall ?? 420, 5);
      else if (o > 0) {
        const r = lerp(40, p.puddle ?? 200, out3(o)) + Math.min(60, Math.max(0, t - tl[S.beatAt(tl, t)].t) * 14);
        c.save(); if (FIN === 'paper') paperShadow(0.8); c.fillStyle = FIN === 'blueprint' ? alpha(color, 0.62) : color; c.beginPath(); c.ellipse(cx, rim + 4, r, 8 + r * 0.1, 0, Math.PI, 0); c.fill(); noShadow(); c.fillStyle = alpha(WHITE, 0.55); c.fill(rrect(cx - r * 0.6, rim - 4 - r * 0.05, r * 0.5, 5, 3)); c.restore();
      }
      if (rim !== undefined && !pts) bubbles(cx, rim - 6, t, Math.max(o, g * 0.85), color, { n: o > 0 ? 13 : 8, w: Math.min(130, w * 0.8), h: 170, r: 18, s: seed });
      // 管子裡往上的小泡泡
      for (const l of (m.nodes[p.id] ?? []).filter((x) => x.kind === 'liquid' && lookOf(x) === 'pipe' && x.from === p.id)) for (let i = 0; i < 6; i++) { const u = (t * 0.55 + i / 6) % 1, q = along(l.pts, Math.min(l.len, 300) * (1 - u)); bubble(q.x + Math.sin(u * 9 + i) * bore(l) * 0.2, q.y, 5 + rnd(i) * 4, color, Math.max(o, g) * Math.sin(u * 3.14)); }
    }
  }
  function piles(t) {
    for (const p of Object.values(m.parts)) { const v = st(t, p.id, 'pile', 0.8); if (v <= 0) continue; const b = partBox(p), l = (m.nodes[p.id] ?? []).find((x) => x.kind === 'items'); for (let i = 0; i < 6; i++) { const e = out3(v * 1.8 - i * 0.14); if (e > 0) item(b[2] + 30 + (rnd(i) - 0.5) * 14, lerp(b[1] - 100, b[3] - i * 18, e), e, mediumColor(l?.medium), l ?? {}, (rnd(i + 2) - 0.5) * 0.3); } }
  }

  // ── 鏡頭：照這一拍的重點自動取景 ──
  const cap = D.captions ?? null;
  const safe = D.safe ?? { top: 0.148, bottom: 0.167, left: 0.056, right: 0.056 };
  const capTop = cap ? cap.y * H - cap.size * 0.72 : H * (1 - safe.bottom);
  const R = { x0: Math.max(safe.left * W, 40), x1: W - Math.max(safe.left, safe.right) * W, y0: safe.top * H + 14 * K, y1: Math.min(capTop - 36 * K, H * (1 - safe.bottom)) };
  // 講話的人（kit/person.mjs 去好背的）站在前面下方：動畫放在頭的上方，標籤可以放人旁邊的空位
  const man = D.person ? (() => {
    const p = D.person, hy = p.bands[0][0], head = p.bands.filter((b) => b[0] < hy + 0.16), hx = head.reduce((n, b) => n + (b[2] + b[3]) / 2, 0) / head.length;
    const z = clamp((p.size ?? 0.5) / (1 - hy), 0.42, 0.74), X = { left: 0.31, center: 0.5, right: 0.66 }[p.side ?? 'left'] * W;
    const x = X - hx * W * z, y = H - H * z;
    return { ...p, z, x, y, hx, top: y + hy * z * H, boxes: p.bands.map((b) => [x + b[2] * W * z - 16 * K, y + b[0] * H * z - 12 * K, x + b[3] * W * z + 16 * K, y + b[1] * H * z]) };
  })() : null;
  const LZ = { x0: R.x0, x1: R.x1, y0: R.y0, y1: R.y1 };       // 標籤可以放的範圍
  if (man) R.y1 = Math.min(R.y1, man.top + 6 * K);
  const END = man ? D.seconds - 0.24 : D.seconds;               // 有人的時候，結束前要放大接回原畫面，標籤先收掉
  const colSafe = safe.column ? { y: safe.column.from * H, x: W * (1 - safe.column.width) } : null;
  const boxOf = (id, reach) => {
    const q = m.any(id); if (!q) return null;
    if (q.type === 'part') { const b = partBox(q), mk = ART[q.id]?.mark; return [b[0], Math.min(b[1], mk ? q.at[1] + mk[1] * q.scale - 40 : b[1]), b[2], b[3]]; }
    const mid = q.len * q.pin, near = q.pts.filter((p) => Math.abs(p.s - mid) <= (reach ?? Math.max(150, Math.min(q.len, 520) / 2)));
    return [Math.min(...near.map((p) => p.x)) - q.width / 2, Math.min(...near.map((p) => p.y)) - q.width / 2, Math.max(...near.map((p) => p.x)) + q.width / 2, Math.max(...near.map((p) => p.y)) + q.width / 2];
  };
  const union = (bs) => bs.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
  const whole = D.model.view ?? union([...Object.values(m.parts).filter((p) => ART[p.id]).map((p) => boxOf(p.id)), ...links.filter((l) => l.name).map((l) => boxOf(l.id, 90))]);
  const fit = (b, pad) => { const w = b[2] - b[0] + pad * 2, h = b[3] - b[1] + pad * 2, s = Math.min((R.x1 - R.x0) / w, (R.y1 - R.y0) / h); return { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, s }; };
  const BASE = fit(whole, 10);
  const isBad = ['overflow', 'gurgle', 'starved', 'off', 'trip', 'pile'];
  function viewOf(b) {
    let ids = b.look === undefined ? null : [].concat(b.look);
    if (ids?.includes('all')) return BASE;
    if (!ids && b.fault) { const hit = b.sol.chain.filter((x) => m.any(x.id)?.name && (ART[x.id] || m.links[x.id])).map((x) => x.id); ids = [...Object.keys(b.fault), ...hit]; }
    if (!ids) return null;
    const bs = ids.map((id) => boxOf(id)).filter(Boolean); if (!bs.length) return BASE;
    const v = fit(union(bs), 70), s = clamp(v.s, BASE.s, BASE.s * (b.zoom ?? 2.5));
    return { x: v.x, y: v.y, s };
  }
  let prev = null;
  for (const b of tl) {
    let v = viewOf(b);
    if (!v && b.say) {       // 沒指定鏡頭：要講的東西在畫面外才移過去
      const p = S.pinOf(m, b.say), k = prev ?? BASE, x = p && sx(p.x, k), y = p && sy(p.y, k);
      if (p && (x < R.x0 || x > R.x1 || y < R.y0 || y > R.y1)) { const u = fit(union([boxOf(b.say), whole]), 10); v = u; }
    }
    b.view = prev = v ?? prev ?? BASE;
  }
  function sx(x, v) { return (R.x0 + R.x1) / 2 + (x - v.x) * v.s; }
  function sy(y, v) { return (R.y0 + R.y1) / 2 + (y - v.y) * v.s; }
  function camera(t, k = S.beatAt(tl, t)) {
    const b = tl[k], drift = (v) => ({ ...v, s: v.s * (1 + Math.min(0.05, Math.max(0, t - b.t) * 0.013)) });
    if (!k) return drift(b.view);
    const a = camera(b.t, k - 1), e = inOut(pr(t, b.t, M.cam)), z = drift(b.view);
    return { x: lerp(a.x, z.x, e), y: lerp(a.y, z.y, e), s: a.s * (z.s / a.s) ** e };
  }

  // ── 標籤：字幕的關鍵字飛到零件上；位置自動找空的地方 ──
  const measure = (s, px) => { c.font = `900 ${px}px ${FONT}`; return c.measureText(s).width; };
  const labels = [], FLY = 0.46;   // 飛行最多 0.46 秒；標籤停留很短時飛快一點
  const wordWidth = (s) => [...s].reduce((w, ch) => w + (/\s/.test(ch) ? 0.3 : /[\x21-\x7e]/.test(ch) ? 0.55 : 1), 0);
  function captionSpot(text, t) {      // 這幾個字在字幕的哪裡（studio 的字幕是置中的一行）
    if (!cap) return null;
    const pg = cap.pages.find((p) => t >= p.from - 0.05 && t < p.to); if (!pg) return null;
    const i = pg.text.indexOf(text); if (i < 0) return null;
    const px = Math.min(cap.size, Math.floor(cap.width / (wordWidth(pg.text) * 1.04 + 0.2))), full = wordWidth(pg.text), x = W / 2 + (wordWidth(pg.text.slice(0, i)) + wordWidth(text) / 2 - full / 2) * px * 1.02;
    return { x, y: cap.y * H, px };
  }
  function layout() {
    const inter = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
    tl.forEach((b, i) => {
      if (!b.say) return;
      const pin = S.pinOf(m, b.say); if (!pin) return;
      const text = b.text ?? S.nameOf(m, b.say), badNow = !!b.sol.st[b.say] && Object.keys(b.sol.st[b.say]).some((s) => s !== 'weak');
      const next = tl.find((x, j) => j > i && (x.say || x.hush));
      const end = Math.min(END, b.keep ? END : next ? next.t : END);
      let px = (b.px ?? 78) * K; while (measure(text, px) > W * 0.62 && px > 40 * K) px -= 2;
      const w = measure(text, px) + px * 1.1, h = px * 1.6, v = b.view, X = sx(pin.x, v), Y = sy(pin.y, v);
      // 會擋到的東西：零件、線、記號、其他標籤
      const busy = [];
      for (const p of Object.values(m.parts)) if (ART[p.id]) { const q = partBox(p); busy.push([[sx(q[0], v), sy(q[1], v), sx(q[2], v), sy(q[3], v)], p.id === b.say ? 5 : 2.4]); const mk = ART[p.id].mark; if (mk) { const mx = sx(p.at[0] + mk[0] * p.scale, v), my = sy(p.at[1] + mk[1] * p.scale, v); busy.push([[mx - 50, my - 50, mx + 50, my + 50], 3]); } }
      const dots = links.filter((l) => lookOf(l) !== 'air').flatMap((l) => l.pts.filter((_, j) => j % 4 === 0).map((p) => [sx(p.x, v), sy(p.y, v), l.id === b.say ? 1.6 : 1]));
      const others = labels.filter((q) => q.to > b.t + 0.2).map((q) => [q.x - q.w / 2, q.y - q.h / 2, q.x + q.w / 2, q.y + q.h / 2]);
      let bestSpot = null;
      const tryAt = (x, y) => {
        const r = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
        if (r[0] < LZ.x0 || r[2] > LZ.x1 || r[1] < LZ.y0 || r[3] > LZ.y1) return;
        if (man && man.boxes.some((q) => inter(r, q) > 0)) return;
        if (colSafe && r[3] > colSafe.y && r[2] > colSafe.x) return;
        const d = Math.hypot(x - X, y - Y), edge = Math.hypot(Math.max(0, Math.abs(x - X) - w / 2), Math.max(0, Math.abs(y - Y) - h / 2));
        let cost = d / (330 * K) + (edge < 26 * K ? 4 : edge < 46 * K ? 0.5 : 0) + Math.max(0, edge / (300 * K) - 1) * 2 + Math.max(0, 1 - (LZ.y1 - r[3]) / (110 * K)) * 0.7;
        for (const [q, wt] of busy) { const k = inter(r, q) / (w * h); if (k > 0) cost += k * wt * 4 + (wt === 3 ? 4 : 0.6); }
        for (const q of others) cost += inter(r, q) > 0 ? 20 : 0;
        cost += dots.filter((q) => q[0] > r[0] - 8 && q[0] < r[2] + 8 && q[1] > r[1] - 8 && q[1] < r[3] + 8).reduce((n, q) => n + q[2], 0) * 0.16;
        // 線不要穿過別的東西
        for (let j = 2; j < 9; j++) { const lx = lerp(X, x, j / 10), ly = lerp(Y, y, j / 10); if (lx > r[0] && lx < r[2] && ly > r[1] && ly < r[3]) break; if (man?.boxes.some((q) => lx > q[0] && lx < q[2] && ly > q[1] && ly < q[3])) cost += 1.5; for (const [q, wt] of busy) if (lx > q[0] && lx < q[2] && ly > q[1] && ly < q[3]) cost += wt === 5 ? 0.05 : 0.35; }
        if (!bestSpot || cost < bestSpot.cost) bestSpot = { x, y, cost };
      };
      if (b.pos) { const x = b.pos[0] * W, y = b.pos[1] * H; tryAt(x, y); bestSpot = { x, y, cost: bestSpot ? Math.min(bestSpot.cost, 6) : 99, off: !bestSpot, fixed: true }; }      // 自己指定的位置：出了安全區、壓到人才算問題
      else for (let y = LZ.y0 + h / 2; y <= LZ.y1 - h / 2; y += 22 * K) for (let x = R.x0 + w / 2; x <= R.x1 - w / 2; x += 26 * K) tryAt(x, y);
      if (!bestSpot) bestSpot = { x: clamp(X, R.x0 + w / 2, R.x1 - w / 2), y: clamp(Y - 200 * K, R.y0 + h / 2, R.y1 - h / 2), cost: 99 };
      const from = b.fly === false || end - b.t < 0.85 ? null : captionSpot(b.flyText ?? text, b.t);      // 停留太短就不飛，直接出現
      labels.push({ fly: clamp((end - b.t) * 0.32, 0.24, FLY), beat: i, id: b.say, text, t: b.t, to: end, x: bestSpot.x, y: bestSpot.y, w, h, px, cost: bestSpot.cost, fixed: bestSpot.fixed, bad: b.alert ?? badNow, from, pin });
    });
  }
  function tag(l, k, x, y) {
    const q = M.pop(k); if (q.s <= 0) return;
    c.save(); c.translate(x, y + q.y * l.px); c.rotate(q.r + (FIN === 'paper' ? (rnd(hash(l.text)) - 0.5) * 0.09 : 0)); c.scale(q.s * q.sx, q.s * q.sy);
    const bg = l.bad ? P.alert : P.label, fg = l.bad ? P.alertText : P.labelText, w = l.w, h = l.h;
    if (FIN === 'blueprint') {
      c.fillStyle = mix(P.below, bg, 0.16); c.fillRect(-w / 2, -h / 2, w, h); c.strokeStyle = bg; c.lineWidth = 6 * K; c.strokeRect(-w / 2, -h / 2, w, h);
      c.lineWidth = 12 * K; for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { c.beginPath(); c.moveTo(a * (w / 2) - a * 26 * K, b * (h / 2)); c.lineTo(a * (w / 2), b * (h / 2)); c.lineTo(a * (w / 2), b * (h / 2) - b * 26 * K); c.stroke(); }
      word(l.text, 0, 0, l.px, best(mix(P.below, bg, 0.16), WHITE, P.ink));
    } else if (FIN === 'paper') {
      const p = new Path2D(), n = 9; p.moveTo(-w / 2, -h / 2); p.lineTo(w / 2, -h / 2 + 4); for (let i = 1; i < n; i++) p.lineTo(w / 2 + (i % 2 ? 9 : -5) * K, -h / 2 + (h * i) / n); p.lineTo(w / 2, h / 2); p.lineTo(-w / 2, h / 2 - 3); for (let i = n - 1; i > 0; i--) p.lineTo(-w / 2 + (i % 2 ? -9 : 5) * K, -h / 2 + (h * i) / n); p.closePath();
      paperShadow(1.6); c.fillStyle = bg; c.fill(p); noShadow(); word(l.text, 0, 0, l.px, fg);
    } else { c.shadowColor = alpha(P.ink, 0.4); c.shadowBlur = 24 * K; c.shadowOffsetY = 8 * K; c.fillStyle = bg; c.fill(rrect(-w / 2, -h / 2, w, h, h / 2)); noShadow(); word(l.text, 0, 0, l.px, fg); }
    c.restore();
  }
  function word(s, x, y, px, color, stroke) { c.font = `900 ${px}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; if (stroke) { c.lineJoin = 'round'; c.strokeStyle = stroke; c.lineWidth = px * 0.26; c.strokeText(s, x, y); } c.fillStyle = color; c.fillText(s, x, y + px * 0.03); }
  function drawLabels(t, v) {
    for (const l of labels) {
      if (t < l.t || t >= l.to) continue;
      const fly = l.from ? pr(t, l.t, l.fly) : 1, land = l.t + (l.from ? l.fly * 0.8 : 0), k = pr(t, land, M.dur), gone = 1 - pr(t, l.to - 0.14, 0.14) * (l.to < D.seconds ? 1 : 0);
      const X = sx(l.pin.x, v), Y = sy(l.pin.y, v), color = l.bad ? P.alert : P.label;
      c.save(); c.globalAlpha = gone;
      const e = out3(pr(t, land + 0.02, 0.24));
      if (e > 0) {       // 線從標籤長到零件上；貼住零件的點有一圈漣漪
        const x = lerp(l.x, X, e), y = lerp(l.y, Y, e); c.strokeStyle = color; c.lineWidth = 9 * K; c.lineCap = 'round'; if (FIN === 'blueprint') { c.lineWidth = 6 * K; c.setLineDash([16 * K, 12 * K]); }
        c.beginPath(); c.moveTo(l.x, l.y); c.lineTo(x, y); c.stroke(); c.setLineDash([]);
        const rp = pr(t, land + 0.22, 0.5); if (rp > 0 && rp < 1) { c.globalAlpha = gone * (1 - rp); c.lineWidth = 6 * K; c.beginPath(); c.arc(X, Y, (16 + rp * 80) * K, 0, 7); c.stroke(); c.globalAlpha = gone; }
        // 帶路的主角剛好停在這裡時，它就是那個點
        if (!trips.some((g) => g.target === l.id && t >= g.t && t <= g.to)) { c.fillStyle = WHITE; c.beginPath(); c.arc(x, y, 14 * K, 0, 7); c.fill(); c.lineWidth = 6 * K; c.stroke(); }
      }
      if (l.from && fly < 1) {
        const q = inOut(fly), mx = (l.from.x + l.x) / 2 + (l.x > l.from.x ? -1 : 1) * 120 * K, my = Math.min(l.from.y, l.y) + Math.abs(l.from.y - l.y) * 0.35, bx = (a, b, d) => (1 - q) ** 2 * a + 2 * q * (1 - q) * b + q * q * d;
        for (let g = 3; g >= 0; g--) { const qq = Math.max(0, q - g * 0.07), X1 = (1 - qq) ** 2 * l.from.x + 2 * qq * (1 - qq) * mx + qq * qq * l.x, Y1 = (1 - qq) ** 2 * l.from.y + 2 * qq * (1 - qq) * my + qq * qq * l.y; c.save(); c.globalAlpha = (g ? 0.16 : 1) * (g && q < 0.05 ? 0 : 1); word(l.text, X1, Y1, lerp(l.from.px, l.px, qq) * (1 + Math.sin(qq * Math.PI) * 0.18), WHITE, P.ink); c.restore(); }
      } else tag(l, l.from ? 0.3 + k * 0.7 : k, l.x, l.y);
      c.restore();
    }
  }
  // 記號：出事的零件一個驚嘆號；check 那一拍，沒事的打勾
  function marks(t, v) {
    const k = S.beatAt(tl, t);
    if (tl[k].marks === false) return;
    let i = 0;
    for (const p of Object.values(m.parts)) {
      const mk = ART[p.id]?.mark; if (!mk || !p.name) continue;
      const bad = Math.max(...isBad.map((s) => st(t, p.id, s, 0.4))), good = tl[k].check && !bad && !Object.keys(tl[k].sol.st[p.id] ?? {}).length ? pr(t, tl[k].t + 0.15 + 0.12 * i++, M.dur) : 0;
      if (bad <= 0 && good <= 0) continue;
      const px = sx(p.at[0], v), py = sy(p.at[1], v); if (px < -60 || px > W + 60 || py < -60 || py > R.y1 + 80 * K) continue;   // 零件不在畫面裡就不標
      const x = clamp(sx(p.at[0] + mk[0] * p.scale, v), 60 * K, W - 60 * K), y = clamp(sy(p.at[1] + mk[1] * p.scale, v), R.y0 - 40 * K, R.y1 - 40 * K), q = M.pop(bad > 0 ? bad : good), r = 40 * K;
      c.save(); c.translate(x, y + q.y * 40 * K); c.scale(q.s * q.sx, q.s * q.sy); if (FIN === 'paper') paperShadow(1.2);
      c.fillStyle = bad > 0 ? P.alert : P.label; c.beginPath(); if (FIN === 'blueprint' && bad > 0) { c.moveTo(0, -r * 1.2); c.lineTo(r * 1.2, r * 0.85); c.lineTo(-r * 1.2, r * 0.85); c.closePath(); } else c.arc(0, 0, r, 0, 7); c.fill(); noShadow(); c.strokeStyle = FIN === 'blueprint' ? LINE : P.ink; c.lineWidth = 6 * K; c.stroke();
      c.strokeStyle = bad > 0 ? P.alertText : P.labelText; c.lineWidth = 11 * K; c.lineCap = c.lineJoin = 'round'; c.beginPath(); const oy = FIN === 'blueprint' && bad > 0 ? 6 * K : 0; if (bad > 0) { c.moveTo(0, -18 * K + oy); c.lineTo(0, 3 * K + oy); c.moveTo(0, 18 * K + oy); c.lineTo(0, 18.5 * K + oy); } else { c.moveTo(-16 * K, 2 * K); c.lineTo(-4 * K, 14 * K); c.lineTo(17 * K, -12 * K); } c.stroke(); c.restore();
    }
  }

  // ── 工具：拿東西來處理某個零件（tool）。圖照「往右」畫，tip 是出口；blow 是吹出去的顏色 ──
  const WATER = '#9ADCFF';
  const healed = (t, id) => { const b = tl[tl[S.beatAt(tl, t)].base]; return !!b.fix && !!b.over && [].concat(b.fix).some((x) => x === id || x === 'all'); };
  const tools = [];
  tl.forEach((b, i) => { if (!b.tool) return; const next = tl.slice(i + 1).find((x) => x.tool !== undefined); tools.push({ ...b.tool, t: b.t, to: next?.t ?? D.seconds + 1 }); });
  function tool(t) {
    for (const g of tools) {
      const a = D.model.art?.[g.art] ?? D.art[g.art], p = m.parts[g.at], here = out3(pr(t, g.t, 0.34)) * (1 - inOut(pr(t, g.to, 0.3)));
      if (!a || !p || here <= 0) continue;
      const box = partBox(p), side = g.side === 'right' ? -1 : 1, k = g.scale ?? 1, gap = g.gap ?? 70, tip = a.tip ?? [a.box[2], 0], tilt = ((g.tilt ?? 0) * Math.PI) / 180;
      const x0 = side > 0 ? box[0] - gap : box[2] + gap, y0 = (box[1] + box[3]) / 2 + (g.dy ?? 0), on = pr(t, g.t + 0.3, 0.2) * (1 - pr(t, g.to - 0.05, 0.15)), sway = Math.sin((t - g.t) * 7) * 0.05 * on;
      c.save(); c.translate(x0 - side * (1 - here) * 760, y0); c.scale(side, 1); c.rotate(tilt + sway);
      if (g.blow && on > 0) {      // 吹出去的風：從出口往零件散開、一直往前跑
        const color = col(g.blow), reach = gap + (box[2] - box[0]) * 0.7, f = c.createLinearGradient(0, 0, reach, 0);
        f.addColorStop(0, alpha(color, 0.5 * on)); f.addColorStop(1, alpha(color, 0)); c.fillStyle = f; c.beginPath(); c.moveTo(0, -26 * k); c.lineTo(reach, -74 * k); c.lineTo(reach, 74 * k); c.lineTo(0, 26 * k); c.fill();
        c.lineCap = 'round'; c.lineWidth = 9 * k; c.strokeStyle = color;
        for (let i = 0; i < 9; i++) { const u = (t * 2.4 + i / 9) % 1, x = u * reach, y = ((i % 3) - 1) * lerp(16, 46, u) * k; c.globalAlpha = on * Math.sin(u * Math.PI); c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + 14, y - 9, x + 28, y); c.quadraticCurveTo(x + 42, y + 9, x + 56, y); c.stroke(); }
        c.globalAlpha = 1;
      }
      c.scale(k, k); c.translate(-tip[0], -tip[1]); if (FIN === 'paper') paperShadow(1.4);
      for (const d of a.draw) shape(shapePath(d), d);
      noShadow(); c.restore();
    }
  }

  // ── 帶路的主角（從客戶的 logo 來；沒有就是一顆亮點）──
  const trips = [];
  { let here = null; tl.forEach((b, i) => { if (!b.go) return; const from = b.from ?? here ?? Object.keys(m.parts).find((id) => ART[id] && S.route(m, id, b.go)); const pts = from && S.route(m, from, b.go); here = b.go; if (!pts) return; const next = tl[i + 1]?.t ?? D.seconds, dur = b.over ?? clamp((next - b.t) * 0.92, 0.5, 1.5); trips.push({ target: b.go, t: b.t, dur, pts, to: Math.min(D.seconds, (tl.slice(i + 1).find((x) => x.go || x.say !== b.go)?.t ?? D.seconds) + 0.1) }); }); }
  function guide(t) {
    for (const g of trips) {
      if (t < g.t || t > g.to) continue;
      const k = inOut(pr(t, g.t, g.dur)), len = S.lengthOf(g.pts), q = along(g.pts, k * len), v = Math.sin(pr(t, g.t, g.dur) * Math.PI), s = Math.min(1, pr(t, g.t, 0.18) * 1.1) * (1 - pr(t, g.to - 0.14, 0.14));
      for (let i = 1; i <= 6; i++) { const b = along(g.pts, Math.max(0, k * len - i * 30 * v)); c.save(); c.globalAlpha = 0.3 * v * (1 - i / 7) * s; c.fillStyle = P.accent; c.beginPath(); c.arc(b.x, b.y, 20 - i * 2, 0, 7); c.fill(); c.restore(); }
      c.save(); c.translate(q.x, q.y); c.scale(s, s);
      if (L.guide?.draw) { const [x0, y0, x1, y1] = L.guide.box, z = 92 / Math.max(x1 - x0, y1 - y0), lean = Math.cos(q.a) * v * 0.35; c.shadowColor = alpha(P.ink, 0.6); c.shadowBlur = 20; c.rotate(lean); c.translate(0, Math.sin(t * 6) * 3); c.scale(z * (1 - v * 0.08), z * (1 + v * 0.08)); c.translate(-(x0 + x1) / 2, -(y0 + y1) / 2); for (const [i, d] of L.guide.draw.entries()) { const p = new Path2D(d.path); c.fillStyle = col(d.fill ?? 'accent'); if (i) noShadow(); else { c.strokeStyle = WHITE; c.lineWidth = 9 / z; c.stroke(p); noShadow(); } c.fill(p); } }
      else { c.shadowColor = WHITE; c.shadowBlur = 36; c.fillStyle = WHITE; c.beginPath(); c.arc(0, 0, 19, 0, 7); c.fill(); c.shadowBlur = 0; c.fillStyle = P.accent; c.beginPath(); c.arc(0, 0, 10, 0, 7); c.fill(); }
      c.restore();
    }
  }

  // ── 講話的人：從滿版縮進動畫，結束前放大接回原畫面（和主軌同一格、同樣的跳剪推近，頭尾接得起來）──
  let face = null, faceAt = -1;
  const mc = document.createElement('canvas'), mx = mc.getContext('2d');
  async function loadMan(t) {
    const i = clamp(Math.round(t * D.fps), 0, man.count - 1) + 1; if (i === faceAt) return;
    const load = async (src) => { const im = new Image(); im.src = src; try { await im.decode(); } catch { throw new Error(`讀不到去背的第 ${i} 格`); } return im; }, n = String(i).padStart(5, '0');
    face = await Promise.all([load(`${man.dir}/${n}.jpg`), load(`${man.mask}/${n}.png`)]); faceAt = i;
  }
  function person(t) {
    const k = out3(pr(t, 0, 0.36)) * (1 - inOut(pr(t, D.seconds - 0.32, 0.3)));
    const f = Math.round((t + D.start) * D.fps), s = man.framing.find((q) => f >= q.from && f < q.from + q.duration)?.scale ?? 1, z1 = man.z * (1 + (s - 1) * 0.55);
    const z = lerp(s, z1, k), x = lerp((W * (1 - s)) / 2, man.x - man.hx * W * (z1 - man.z), k), y = lerp(H * man.anchorY * (1 - s), H - H * z1, k), w = W * z, h = H * z;
    // 原畫面切齊的邊縮進來會變成一刀切：柔化掉
    mc.width = man.w; mc.height = man.h; mx.drawImage(face[0], 0, 0, man.w, man.h); mx.globalCompositeOperation = 'destination-in'; mx.drawImage(face[1], 0, 0, man.w, man.h); mx.globalCompositeOperation = 'destination-out';
    const fade = (x0, y0, x1, y1) => { const g = mx.createLinearGradient(x0, y0, x1, y1), a = Math.min(1, k * 3.5); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.55, `rgba(0,0,0,${0.45 * a})`); g.addColorStop(1, `rgba(0,0,0,${a})`); mx.fillStyle = g; mx.fillRect(0, 0, man.w, man.h); };
    if (man.right && x + w < W + 40) fade(man.w * 0.8, 0, man.w * 0.99, 0);
    if (man.left && x > -40) fade(man.w * 0.2, 0, man.w * 0.01, 0);
    mx.globalCompositeOperation = 'source-over';
    c.save();
    if (FIN === 'flat') { c.shadowColor = alpha(P.label, 0.55 * k); c.shadowBlur = 34 * K * k; c.drawImage(mc, x, y, w, h); }
    else if (k > 0.02) {            // 紙：剪下來的白邊；藍圖：一圈線
      const e = document.createElement('canvas'), q = e.getContext('2d'); e.width = man.w; e.height = man.h; q.drawImage(mc, 0, 0); q.globalCompositeOperation = 'source-in'; q.fillStyle = FIN === 'paper' ? WHITE : LINE; q.fillRect(0, 0, man.w, man.h);
      const r = (FIN === 'paper' ? 11 : 5) * K * k; if (FIN === 'paper') paperShadow(2); for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.2832; c.drawImage(e, x + Math.cos(a) * r, y + Math.sin(a) * r, w, h); if (!i) noShadow(); }
    }
    c.shadowColor = alpha(P.ink, 0.6 * k); c.shadowBlur = FIN === 'flat' ? 16 * K : 0; c.drawImage(mc, x, y, w, h); c.restore();
    const g = c.createLinearGradient(0, H * 0.8, 0, H); g.addColorStop(0, alpha(P.below, 0)); g.addColorStop(1, alpha(P.below, 0.6 * k)); c.fillStyle = g; c.fillRect(0, H * 0.8, W, H * 0.2);
  }

  // ── 一格 ──
  let ready = false;
  async function setup() { if (ready) return; await document.fonts.load(`900 40px ${FONT}`, '字'); await document.fonts.ready; textures(); layout(); ready = true; }
  window.render = async (t) => {
    await setup(); if (man) await loadMan(t);
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; noShadow();
    const v = camera(t);
    c.save(); c.translate((R.x0 + R.x1) / 2, (R.y0 + R.y1) / 2); c.scale(v.s, v.s); c.translate(-v.x, -v.y);
    stage(); parts(t, 'behind'); pipes(t); hot(t); contents(t); troubles(t); parts(t, 'back'); contents(t, true); spills(t); parts(t, 'front'); piles(t); tool(t); guide(t);
    c.restore();
    if (!man) { marks(t, v); drawLabels(t, v); }
    if (FIN === 'paper') { c.save(); c.globalCompositeOperation = 'overlay'; c.globalAlpha = 0.32; c.imageSmoothingEnabled = false; c.drawImage(grain, 0, 0, W, H); c.restore(); }
    if (man) { c.save(); c.globalAlpha = 1 - pr(t, END, 0.12); marks(t, v); c.restore(); person(t); drawLabels(t, v); }
    if (D.stamp) { const k = S.beatAt(tl, t); c.fillStyle = alpha(BLACK, 0.55); c.fillRect(0, 0, W, 92 * K); c.font = `900 ${46 * K}px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillStyle = WHITE; c.fillText(`${k + 1}　${D.beats[k].at ?? ''}　${t.toFixed(1)} 秒`, 30 * K, 47 * K); }      // 看圖用：第幾拍
    if (D.showCaptions && cap) { const pg = cap.pages.find((p) => t >= p.from && t < p.to); if (pg) word(pg.text, W / 2, cap.y * H, Math.min(cap.size, Math.floor(cap.width / (wordWidth(pg.text) * 1.04 + 0.2))), WHITE, P.ink); }
  };

  // ── 給工具看的：版面問題、音效事件、推演結果 ──
  window.sceneReport = async () => {
    await setup();
    const issues = [], ev = [];
    for (const l of labels) {
      const dur = l.to - l.t - (l.from ? l.fly : 0.15);
      if (l.fixed && l.cost > 6) issues.push(`標籤「${l.text}」（${l.t.toFixed(1)} 秒）指定的 pos 出了安全區或壓到人：拿掉 pos 讓系統自己找`);
      else if (l.cost > 6) issues.push(`標籤「${l.text}」（${l.t.toFixed(1)} 秒）找不到空的地方，會壓到別的東西：換鏡頭（look）或用 pos 指定位置`);
      if (dur < 0.45) issues.push(`標籤「${l.text}」只看得到 ${dur.toFixed(1)} 秒：提早出現或把下一拍往後`);
      const v = tl[l.beat].view, X = sx(l.pin.x, v), Y = sy(l.pin.y, v);
      if (!(X >= 0 && X <= W && Y >= 0 && Y <= H)) issues.push(`標籤「${l.text}」指的零件在畫面外：這一拍加 look: ${l.id}`);
    }
    tl.forEach((b, i) => {
      if (![b.view.x, b.view.y, b.view.s].every(Number.isFinite)) issues.push(`第 ${i + 1} 拍的鏡頭算不出來（引擎的問題，不是分鏡）`);
      const prevV = i ? tl[i - 1].view : null;
      if (prevV && (Math.abs(Math.log(b.view.s / prevV.s)) > 0.25 || Math.hypot(b.view.x - prevV.x, b.view.y - prevV.y) * b.view.s > 260)) ev.push({ t: b.t + M.cam * 0.4, role: 'whoosh' });
      if (b.go || b.tool) ev.push({ t: b.t + 0.05, role: 'swipe' });
      if (b.fault && !b.already) { const first = b.sol.chain.find((x) => x.by && isBad.includes(x.state)); if (first) ev.push({ t: b.t + first.delay + 0.05, role: 'notify' }); }
    });
    for (const l of labels) ev.push({ t: l.t + (l.from ? l.fly * 0.85 : 0.08), role: 'pop' });
    return { issues, events: ev.filter((e) => e.t < D.seconds), labels: labels.map((l) => ({ text: l.text, t: l.t, fly: !!l.from, x: Math.round(l.x), y: Math.round(l.y) })), bad: m.bad, story: tl.map((b) => ({ t: b.t, text: S.explain(m, b.sol), chain: b.sol.chain.map((x) => ({ id: x.id, state: x.state, by: x.by, why: x.why, rule: !!x.rule, src: x.src })) })) };
  };
})();
