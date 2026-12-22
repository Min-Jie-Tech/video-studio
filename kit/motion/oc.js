// OneClick 動畫元件的動作（2026-11-23）。時間、緩動、彈出幅度都從 tokens.js（brand/motion.yaml）來，頁面裡不要自己寫緩動曲線。
// 頁面提供 window.render(t, ...args)，給 kit/render-html.mjs 逐格算圖。用法見 kit/README.md「品牌設計系統」。
(() => {
  const T = window.OC_TOKENS;
  if (!T) throw new Error('先載入 kit/motion/tokens.js');
  const D = T.duration;

  // ── 時間與緩動 ──
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const lerp = (a, b, x) => a + (b - a) * x;
  const ease = {
    out: (x) => 1 - Math.pow(1 - clamp(x), 3),
    inout: (x) => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; },
    back: (x) => { x = clamp(x); const c = T.overshoot; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); },
  };
  // 從 start 開始、長度 dur（預設 pop 的秒數）的進度
  const at = (t, start, dur = D.pop) => seg(t, start, start + dur);
  // 停留時的輕微晃動（度）
  const wiggle = (t, seed = 0, base = 0) => base + Math.sin(t * Math.PI * 2 * T.wiggle.hz + seed * 1.7) * T.wiggle.deg;

  // ── 動作 ──
  // 彈出：x 是進度（0–1）；extra 是額外的 transform（例如旋轉）
  const pop = (el, x, extra = '') => {
    el.style.opacity = clamp(x * 3);
    el.style.transform = `${extra} scale(${0.3 + 0.7 * ease.back(x)})`;
  };
  // 進場：從下面滑上來
  const enter = (el, x, dy = 60, extra = '') => {
    el.style.opacity = clamp(x * 2);
    el.style.transform = `${extra} translateY(${(1 - ease.out(x)) * dy}px)`;
  };
  // 依時間顯示一段：in 開始、out 消失（秒），中間停留時可晃動
  const show = (el, t, tin, tout = Infinity, opt = {}) => {
    const p = at(t, tin, opt.dur ?? D.pop), q = seg(t, tout, tout + D.exit);
    pop(el, p, `${opt.extra ?? ''} rotate(${opt.still ? opt.rot ?? 0 : wiggle(t, opt.seed ?? 0, opt.rot ?? 0)}deg)`);
    el.style.opacity = clamp(p * 3) * (1 - q);
  };
  const place = (el, x, y) => { el.style.left = `${x}px`; el.style.top = `${y}px`; return el; };

  // ── 建元件（回傳 DOM 元素，已放進 parent） ──
  const make = (html, parent = document.body) => {
    const box = document.createElement('div');
    box.innerHTML = html.trim();
    const el = box.firstElementChild;
    parent.appendChild(el);
    return el;
  };
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

  const chip = (text, opt = {}) => make(`<div class="oc-abs oc-chip${opt.teal ? ' teal' : ''}">${esc(text)}</div>`, opt.parent);
  const tag = (text, opt = {}) => make(`<div class="oc-abs oc-tag">${esc(text)}</div>`, opt.parent);
  const name = (text, opt = {}) => make(`<div class="oc-abs oc-name${opt.teal ? ' teal' : ''}">${esc(text)}</div>`, opt.parent);
  const label = (text, opt = {}) => make(`<div class="oc-abs oc-label">${esc(text)}</div>`, opt.parent);
  // 大標題：text 裡用 [ ] 包起來的字用主色（例：'電腦版開[電子發票]'）
  const title = (text, opt = {}) => make(`<div class="oc-abs oc-title">${esc(text).replace(/\[([^\]]*)\]/g, '<em>$1</em>')}</div>`, opt.parent);
  // 步驟卡：n 是編號，text 是標題，sub 是小字
  const step = (n, text, sub = '', opt = {}) =>
    make(`<div class="oc-abs oc-step"><div class="n">${esc(n)}</div><div><div class="t">${esc(text)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ''}</div></div>`, opt.parent);
  const counter = (i, n, opt = {}) => make(`<div class="oc-abs oc-counter"><b>${String(i).padStart(2, '0')}</b> / ${String(n).padStart(2, '0')}</div>`, opt.parent);

  // 視窗：title 是標題列的字；inner 是內容的 HTML
  const win = (title, inner = '', opt = {}) =>
    make(`<div class="oc-abs oc-window" style="width:${opt.w ?? 900}px;height:${opt.h ?? 800}px"><div class="oc-tb"><i></i><i></i><i></i>&nbsp;${esc(title)}</div>${inner}</div>`, opt.parent);
  // 試算表：rows 是二維陣列；第一列當表頭；cols 是欄寬比例；數字欄用 opt.num（欄的索引）
  const sheet = (rows, opt = {}) => {
    const cols = opt.cols ?? rows[0].map(() => '1fr');
    const num = new Set(opt.num ?? []);
    const cells = rows.map((r, i) => r.map((c, j) => `<div class="${i === 0 ? 'h' : ''}${num.has(j) && i ? ' n' : ''}${i === rows.length - 1 && opt.total ? ' tot' : ''}">${esc(c)}</div>`).join('')).join('');
    return `<div class="oc-grid" style="grid-template-columns:${cols.join(' ')}">${cells}</div>`;
  };
  // 文件：{ title, badge, lines（灰條數）, total: [左, 右], sign }
  const doc = (d, opt = {}) =>
    make(
      `<div class="oc-abs oc-doc" style="width:${opt.w ?? 460}px;height:${opt.h ?? 620}px">${d.badge ? `<div class="badge">${esc(d.badge)}</div>` : ''}<h2>${esc(d.title ?? '')}</h2>${'<div class="ln"></div>'.repeat(d.lines ?? 5)}${d.total ? `<div class="tot"><span>${esc(d.total[0])}</span><span>${esc(d.total[1])}</span></div>` : ''}${d.sign ? `<div class="sign">${esc(d.sign)}</div>` : ''}</div>`,
      opt.parent,
    );
  // 手機聊天：msgs = [{ who?, me?, text? , html? , pic? (背景圖網址) }]，由下往上排
  const phone = (title, msgs = [], opt = {}) => {
    const items = msgs
      .map((m) => {
        const who = m.who && !m.me ? `<div class="oc-who"><i></i>${esc(m.who)}</div>` : '';
        const body = m.html ?? (m.pic ? `<div class="oc-ph" style="width:${m.w ?? 290}px;height:${m.h ?? 218}px;background-image:url(${m.pic})"></div>` : esc(m.text ?? ''));
        return `${who}<div class="oc-bub${m.me ? ' me' : ''}${m.pic ? ' pic' : ''}">${body}</div>`;
      })
      .join('');
    const el = make(`<div class="oc-abs oc-phone" style="width:${opt.w ?? 500}px;height:${opt.h ?? 1000}px"><div class="oc-screen"><div class="oc-bar"><i></i>${esc(title)}</div><div class="oc-feed">${items}</div></div></div>`, opt.parent);
    el.bubbles = [...el.querySelectorAll('.oc-bub')];
    el.whos = [...el.querySelectorAll('.oc-who')];
    return el;
  };
  const cursor = (opt = {}) =>
    make(`<svg class="oc-abs oc-cursor" viewBox="0 0 26 36"><path d="M2 2 L2 28 L9 21 L14 33 L19 31 L14 19 L24 19 Z" fill="${T.colors.navy}" stroke="${T.colors.white}" stroke-width="2.4" stroke-linejoin="round"/></svg>`, opt.parent);
  const mag = (opt = {}) => make('<div class="oc-abs oc-mag"></div>', opt.parent);
  const stamp = (text, opt = {}) => make(`<div class="oc-abs oc-stamp">${esc(text)}</div>`, opt.parent);
  // 真人模板：圍著人彈出的卡片（src 是圖片、或 html）
  const card = (src, opt = {}) =>
    make(`<div class="oc-abs oc-card" style="width:${opt.w ?? 420}px;height:${opt.h ?? 300}px"><div class="media" ${src && !opt.html ? `style="background-image:url(${src})"` : ''}>${opt.html ?? ''}</div>${opt.cap ? `<div class="oc-label oc-card-cap">${esc(opt.cap)}</div>` : ''}</div>`, opt.parent);

  // ── 舞台：背景點綴＋結尾的品牌色圓圈轉場 ──
  const stage = (opt = {}) => {
    document.body.classList.add('oc-stage');
    if (opt.wide) document.body.classList.add('oc-wide');   // 橫式 1920×1080
    if (opt.dark) document.body.classList.add('oc-dark');   // 深色舞台（橫式品牌介紹片，2026-12-01）
    if (opt.blobs !== false) {
      make('<div class="oc-abs oc-blob1"></div>');
      make('<div class="oc-abs oc-blob2"></div>');
    }
    const a = make('<div class="oc-abs oc-wipe a"></div>'), b = make('<div class="oc-abs oc-wipe b"></div>');
    // 結尾轉場：end 是動畫總長；teal 圓先蓋、cloud 圓再蓋（接到真的系統畫面）
    // 深色舞台的第二個圓是深色；toLight：最後接到亮色畫面（例如品牌結尾）時改回 cloud
    const wipe = (t, end, wopt = {}) => {
      b.classList.toggle('to-light', !!wopt.toLight);
      const w1 = ease.out(seg(t, end - D.wipe, end - D.wipe * 0.3)), w2 = ease.out(seg(t, end - D.wipe * 0.6, end - 0.02));
      a.style.transform = `scale(${1 + w1 * 240})`; a.style.opacity = w1 > 0 ? 1 : 0;
      b.style.transform = `scale(${1 + w2 * 240})`; b.style.opacity = w2 > 0 ? 1 : 0;
    };
    return { wipe };
  };

  window.OC = { T, clamp, seg, lerp, ease, at, wiggle, pop, enter, show, place, make, stage, chip, tag, name, label, title, step, counter, win, sheet, doc, phone, cursor, mag, stamp, card };
})();
