// 月光麵包（虛構的品牌）的專屬片尾「麵包出爐」。6 秒：
// 晚上的烤箱亮著，麵團慢慢膨起來 → 烤箱門掉下來、熱氣衝出來 → 麵包跳出來彈兩下，胸前的包裝紙上就是 logo → 那句話 → 掛牌晃進來，寫著 LINE → 叮一聲，麵包眨眼、冒星星
const { W, H, part, scene, colors, clamp, lerp, rnd, font } = E;
let c = null;
const sm = (t, a, d) => { const k = clamp((t - a) / d); return k * k * (3 - 2 * k); };
const out = (t, a, d) => 1 - (1 - clamp((t - a) / d)) ** 3;
const pop = (t, a, d, s = 1.7) => { const k = clamp((t - a) / d); return k <= 0 ? 0 : 1 + (s + 1) * (k - 1) ** 3 + s * (k - 1) ** 2; };
const ring = (t, a, f, d) => (t < a ? 0 : Math.exp(-(t - a) * d) * Math.sin((t - a) * f));   // 晃幾下慢慢停
const box = (x, y, w, h, r, col) => { c.fillStyle = col; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); };
const keep = (f) => { c.save(); f(); c.restore(); };
const once = {};   // 不會動的東西先畫好（只存「畫法固定」的圖，不存跟時間有關的）
const still = (key, w, h, f) => { if (!once[key]) { const el = document.createElement('canvas'); el.width = w; el.height = h; const was = c; c = el.getContext('2d'); f(); c = was; once[key] = el; } return once[key]; };

// 品牌色從 colors 拿：ink 一定夠深，上面放白字；麵包、烤箱是東西本身的顏色
const CRUST = '#D88B3F', CRUST_LO = '#B4662A', CRUST_HI = '#F2B66B', PAPER = '#FFF8EC', STEEL = '#3B3F46', STEEL_HI = '#5A606A';
const T = { grow: 0.3, open: 1.1, jump: 1.3, land: 1.75, say: 2.15, tag: 2.95, ding: 4.6 };

function room(t) {
  const lit = sm(t, T.open, 0.35), y = 700;
  c.fillStyle = colors.ink; c.fillRect(0, 0, W, H);
  keep(() => {   // 磚牆，很淡
    c.globalAlpha = 0.05;
    c.drawImage(still('brick', W, H, () => { c.fillStyle = '#FFFFFF'; for (let r = 0; r < 26; r++) for (let i = -1; i < 7; i++) c.fillRect(i * 180 + (r % 2) * 90, r * 76, 168, 64); }), 0, 0);
  });
  const g = c.createRadialGradient(540, y, 40, 540, y, lerp(420, 1250, lit));
  g.addColorStop(0, colors.accent); g.addColorStop(1, 'rgba(0,0,0,0)');
  c.globalAlpha = lerp(0.35, 0.5, lit) * (1 + 0.05 * Math.sin(t * 5)); c.fillStyle = g; c.fillRect(0, 0, W, H); c.globalAlpha = 1;
}
function loaf(x, y, w, h, eye) {   // 麵包本人：上面三個鼓起來的峰
  c.fillStyle = CRUST_LO; c.beginPath(); c.roundRect(x - w / 2, y - h * 0.42, w, h * 0.92, h * 0.2); c.fill();
  c.fillStyle = CRUST;
  for (const i of [-1, 0, 1]) { c.beginPath(); c.ellipse(x + i * w * 0.31, y - h * 0.34, w * 0.215, h * 0.27, 0, 0, 7); c.fill(); }
  c.beginPath(); c.roundRect(x - w / 2, y - h * 0.42, w, h * 0.8, h * 0.18); c.fill();
  c.strokeStyle = CRUST_HI; c.lineWidth = h * 0.045; c.lineCap = 'round';
  for (const i of [-1, 0, 1]) { c.beginPath(); c.ellipse(x + i * w * 0.31, y - h * 0.34, w * 0.13, h * 0.17, 0, 3.6, 5.2); c.stroke(); }
  if (eye > 0) keep(() => {
    c.globalAlpha = clamp(eye * 3); c.fillStyle = '#3A2413';
    for (const i of [-1, 1]) { c.beginPath(); c.ellipse(x + i * w * 0.075, y - h * 0.27, h * 0.032, h * 0.045 * eye, 0, 0, 7); c.fill(); }
    c.strokeStyle = '#3A2413'; c.lineWidth = h * 0.022; c.beginPath(); c.arc(x, y - h * 0.235, h * 0.045, 0.25, 2.9); c.stroke();
    c.fillStyle = '#F08A6B'; for (const i of [-1, 1]) { c.beginPath(); c.ellipse(x + i * w * 0.135, y - h * 0.21, h * 0.045, h * 0.026, 0, 0, 7); c.fill(); }
  });
}
function oven(t) {
  const gone = out(t, T.open + 0.12, 0.55), door = sm(t, T.open, 0.2) + ring(t, T.open + 0.2, 26, 9) * 0.06, up = clamp((t - T.grow) / 0.8);
  if (gone >= 1) return;
  keep(() => {
    c.translate(540, 760); c.scale(1 + gone * 0.9, 1 + gone * 0.9); c.globalAlpha = 1 - gone;
    box(-410, -400, 820, 760, 54, STEEL); box(-410, -400, 820, 150, 54, STEEL_HI); box(-410, -300, 820, 50, 0, STEEL_HI);
    for (const i of [-1, 0, 1]) { c.fillStyle = '#E9E4DA'; c.beginPath(); c.arc(i * 130, -325, 34, 0, 7); c.fill(); c.fillStyle = STEEL; c.save(); c.translate(i * 130, -325); c.rotate(0.5 + i + t * 0.5); c.fillRect(-4, -30, 8, 26); c.restore(); }
    box(-330, -200, 660, 480, 34, '#1D1410');
    keep(() => {
      c.beginPath(); c.roundRect(-330, -200, 660, 480, 34); c.clip();
      const g = c.createLinearGradient(0, -200, 0, 280); g.addColorStop(0, '#5A2A10'); g.addColorStop(1, '#F29A3A'); c.globalAlpha *= 0.75 + 0.1 * Math.sin(t * 9); c.fillStyle = g; c.fillRect(-330, -200, 660, 480); c.globalAlpha = 1 - gone;
      c.fillStyle = '#C9C2B6'; for (let i = 0; i < 9; i++) c.fillRect(-320 + i * 80, 196, 10, 14); c.fillRect(-330, 206, 660, 10);
      const puff = up + Math.sin(up * 20) * 0.03 * (1 - up), w = lerp(250, 440, puff), h = lerp(110, 300, puff);
      loaf(0, 200 - h * 0.48, w, h, 0);
    });
    keep(() => {   // 門往下掉開
      c.translate(0, 290); c.scale(1, lerp(1, -0.42, door)); c.globalAlpha *= door > 0.6 ? 1 : 0.92;
      c.strokeStyle = STEEL_HI; c.lineWidth = 40; c.beginPath(); c.roundRect(-345, -505, 690, 500, 40); c.stroke(); box(-230, -475, 460, 26, 13, '#E9E4DA');
    });
  });
}
function puffs(t) {   // 開門的熱氣、麵包上的煙
  for (let i = 0; i < 14; i++) {
    const k = clamp((t - T.open - rnd(i) * 0.12) / 0.9); if (k <= 0 || k >= 1) continue;
    const a = rnd(i + 40) * 6.28, r = (1 - (1 - k) ** 3) * (380 + rnd(i + 9) * 340);
    c.globalAlpha = (1 - k) * 0.55; c.fillStyle = '#FFF3DC'; c.beginPath(); c.arc(540 + Math.cos(a) * r, 760 + Math.sin(a) * r * 0.8, 60 + k * 90, 0, 7); c.fill();
  }
  c.globalAlpha = 1;
}
function hero(t) {
  if (t < T.jump) return;
  const k = clamp((t - T.jump) / (T.land - T.jump)), big = lerp(0.5, 1, out(t, T.jump, 0.42)), y = lerp(800, 640, k) - Math.sin(k * Math.PI) * 230;
  const sq = ring(t, T.land, 22, 6) * 0.14 - (k < 1 ? 0.1 * Math.sin(k * Math.PI) : 0), breathe = t > 2.6 ? Math.sin((t - 2.6) * 2.4) * 0.006 : 0;
  keep(() => {   // 影子
    c.globalAlpha = 0.3 * k; c.fillStyle = '#000'; c.beginPath(); c.ellipse(540, 868, 330 * big * (0.7 + 0.3 * k), 26, 0, 0, 7); c.fill();
  });
  for (let i = 0; i < 3; i++) keep(() => {
    const q = ((t * 0.45 + i / 3) % 1), on = sm(t, 2.1, 0.5); c.globalAlpha = on * Math.sin(q * Math.PI) * 0.35; c.strokeStyle = '#FFF3DC'; c.lineWidth = 16; c.lineCap = 'round';
    c.beginPath(); const x = 400 + i * 140, y0 = 395 - q * 60; c.moveTo(x, y0); c.bezierCurveTo(x - 34, y0 - 30, x + 34, y0 - 50, x, y0 - 82); c.stroke();
  });
  keep(() => {
    c.translate(540, y + 220); c.scale(big * (1 + sq + breathe), big * (1 - sq - breathe)); c.translate(0, -220);
    loaf(0, 0, 720, 470, pop(t, T.land + 0.1, 0.3) * (t > T.ding && t < T.ding + 0.14 ? 0.15 : 1));
    const label = pop(t, T.land - 0.12, 0.3, 1.2);
    if (label > 0) keep(() => { c.translate(0, 78); c.scale(1, label); box(-372, -96, 744, 192, 18, PAPER); c.fillStyle = colors.main; c.fillRect(-372, -80, 744, 10); c.fillRect(-372, 70, 744, 10); });
  });
  for (const [i, x, r] of [[0, 214, 30], [1, 872, 38], [2, 912, 20]]) keep(() => {   // 叮：三顆星星亮一下
    const q = clamp((t - T.ding - i * 0.07) / 0.6), z = Math.sin(q * Math.PI) * r; if (z <= 0) return;
    c.translate(x, 420 - (i % 2) * 60); c.rotate(q); c.fillStyle = colors.accent; c.beginPath();
    for (let n = 0; n < 8; n++) { const a = (n * Math.PI) / 4, d = n % 2 ? z * 0.36 : z; c.lineTo(Math.cos(a) * d, Math.sin(a) * d); }
    c.fill();
  });
  const show = out(t, T.land + 0.02, 0.18);
  if (show > 0) {   // logo：真的圖，放進包裝紙裡最大
    const img = scene.logo.dark, iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, z = Math.min(600 / iw, 124 / ih) * lerp(1.25, 1, show);
    keep(() => { c.globalAlpha = show; part('logo', () => c.drawImage(img, 540 - (iw * z) / 2, y + 78 - (ih * z) / 2 + breathe * 100, iw * z, ih * z)); });
  }
}
function words(t) {
  const px = E.fit(scene.say, 84, 800, 48), full = E.span(scene.say, px), x0 = 540 - full / 2;
  [...scene.say].forEach((ch, i) => {   // 一個字一個字跳上來
    const k = pop(t, T.say + i * 0.022, 0.24, 1.4); if (k <= 0) return;
    keep(() => { c.globalAlpha = clamp(k * 1.5); part('say', () => E.txt(ch, x0 + (i ? E.span([...scene.say].slice(0, i).join(''), px) + 0.03 * px : 0), 1010 + (1 - k) * 60, px, { col: '#FFFFFF', align: 'left' })); });
  });
}
function tag(t) {   // 掛牌：從上面晃進來，最後停正
  if (t < T.tag) return;
  const a = scene.ask, k = pop(t, T.tag, 0.34, 1), sway = ring(t, T.tag + 0.12, 13, 7) * 0.09, w = 800, h = 260;
  keep(() => {
    c.translate(540, 1130); c.rotate(sway); c.translate(0, (1 - k) * 620);
    c.shadowColor = 'rgba(0,0,0,.3)'; c.shadowBlur = 40; c.shadowOffsetY = 16; box(-w / 2, 40, w, h, 36, PAPER); c.shadowColor = 'transparent';
    c.fillStyle = colors.accent; c.beginPath(); c.roundRect(-w / 2, 40, w, 22, [36, 36, 0, 0]); c.fill();
    const z = a.line ? 132 : 0, latin = a.line ? { font: 'latin', ls: 0 } : {}, max = w - 110 - (z ? z + 34 : 0), big = E.fit(a.big, 98, max, 44, latin), small = a.small ? E.fit(a.small, 48, max, 32) : 0;
    const bw = Math.max(E.span(a.big, big, latin), a.small ? E.span(a.small, small) : 0), x = z ? -(z + 34 + bw) / 2 + z + 34 : -bw / 2, cy = 40 + 11 + h / 2;
    if (z) E.lineIcon(x - 34 - z / 2, cy, z);
    part('ask', () => E.txt(a.big, x, a.small ? cy + 32 : cy, big, { ...latin, col: '#2A1A10', align: 'left' }));
    if (a.small) part('sub', () => E.txt(a.small, x, cy - 52, small, { col: '#6B4A33', align: 'left' }));
  });
}
return {
  draw(t) {
    c = E.c;
    // 0–0.25 秒從下面蓋上來，蓋滿之前底下是影片最後一格
    const y = (1 - out(t, 0, 0.25)) * H;
    keep(() => { c.translate(0, y); room(t); oven(t); puffs(t); hero(t); words(t); tag(t); });
  },
};
