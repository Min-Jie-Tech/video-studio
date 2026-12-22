// OneClick 動畫元件・第二批（2026-11-27）：排行、數字成長、環繞關鍵字、通知疊加、圓環進度、以前 vs 現在滑桿、動態大標、功能清單、單元標籤、追蹤卡、留言框。
// 每個元件回傳 DOM 元素，元素上有 update(t)：t 是從這個元件開始算的秒數（負的＝還沒出現），逐格算圖時每格呼叫一次。
// 先載入 tokens.js、oc.js，再載入這支。用法見 kit/README.md「品牌設計系統」，長相見 kit/motion/board-fx.png。
(() => {
  const { T, clamp, seg, ease, at, pop, enter, make, place } = window.OC;
  const D = T.duration;
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const fmt = (n, dec = 0) => Number(n).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const hide = (el, t) => { el.style.display = t < 0 ? 'none' : ''; return t >= 0; };

  // 左上角的單元標籤：「01/03 ＋ 標題」（整支片固定在左上，安全區內 y ≥ 285）
  const pill = (i, n, text, opt = {}) => {
    const el = make(`<div class="oc-abs oc-pill"><b>${String(i).padStart(2, '0')}/${String(n).padStart(2, '0')}</b>${esc(text)}</div>`, opt.parent);
    el.set = (k) => { el.firstElementChild.textContent = `${String(k).padStart(2, '0')}/${String(n).padStart(2, '0')}`; };
    el.update = (t) => { if (hide(el, t)) enter(el, at(t, 0, D.enter), -30); };
    return el;
  };

  // 功能清單：items 一項一項打勾；update(t, done) 的 done 是已完成的項目數（可以帶小數，小數部分＝正在打勾）
  const checklist = (title, items, opt = {}) => {
    const el = make(`<div class="oc-abs oc-fx-card oc-check"><div class="hd"><b>${esc(title)}</b><span class="oc-fx-num">0/${items.length}</span></div>${items.map((x) => `<div class="it"><i>✓</i>${esc(x)}</div>`).join('')}</div>`, opt.parent);
    const rows = [...el.querySelectorAll('.it')], cnt = el.querySelector('.hd span');
    el.update = (t, done = 0) => {
      if (!hide(el, t)) return;
      pop(el, at(t, 0));
      rows.forEach((r, i) => { r.classList.toggle('done', i < Math.floor(done)); r.classList.toggle('now', i === Math.floor(done)); r.classList.toggle('on', i <= done); });
      cnt.textContent = `${Math.min(items.length, Math.floor(done))}/${items.length}`;
    };
    return el;
  };

  // 排行長條：rows = [{ label, value, max? }]，依序長出來，最大的那條用深藍
  const tierList = (title, rows, opt = {}) => {
    const max = Math.max(...rows.map((r) => r.max ?? r.value));
    const best = opt.best ?? rows.reduce((b, r, i) => (r.value > rows[b].value ? i : b), 0);   // 要強調的那條（例：OneClick 那一列），沒給就是最大的
    const el = make(`<div class="oc-abs oc-fx-card oc-tier"><div class="hd"><b>${esc(title)}</b><span>${esc(opt.note ?? '')}</span></div>${rows.map((r, i) => `<div class="row${i === best ? ' best' : ''}"><span>${esc(r.label)}</span><div class="bar"><i></i></div><span class="v">0</span></div>`).join('')}</div>`, opt.parent);
    const bars = [...el.querySelectorAll('.bar i')], vals = [...el.querySelectorAll('.v')];
    el.update = (t) => {
      if (!hide(el, t)) return;
      pop(el, at(t, 0));
      rows.forEach((r, i) => { const k = ease.out(seg(t, 0.25 + i * D.stagger * 2, 0.9 + i * D.stagger * 2)); bars[i].style.width = `${(r.value / max) * 100 * k}%`; vals[i].textContent = fmt(r.value * k, r.dec ?? 0) + (r.unit ?? ''); });
    };
    return el;
  };

  // 數字成長＋折線：from → to（unit 例：「小時」「%」），points 是折線的相對高度（0–1）
  const growth = (label, from, to, opt = {}) => {
    const pts = opt.points ?? [0.05, 0.12, 0.1, 0.28, 0.35, 0.55, 0.62, 0.86, 1];
    const el = make(`<div class="oc-abs oc-fx-card oc-growth"><div class="hd"><b>${esc(label)}</b><span>${esc(opt.note ?? '')}</span></div><div class="big"><span>0</span><small>${esc(opt.unit ?? '')}</small></div><svg viewBox="0 0 836 200"><path class="ln" fill="none" stroke="${T.colors.teal}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/><circle class="dt" r="14" fill="${T.colors.navy}"/></svg></div>`, opt.parent);
    const num = el.querySelector('.big span'), path = el.querySelector('.ln'), dot = el.querySelector('.dt');
    const P = pts.map((v, i) => [10 + (i / (pts.length - 1)) * 816, 190 - v * 170]);
    path.setAttribute('d', P.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' '));
    el.update = (t) => {
      if (!hide(el, t)) return;
      pop(el, at(t, 0));
      const k = ease.inout(seg(t, 0.25, 1.6));
      num.textContent = (opt.prefix ?? '') + fmt(from + (to - from) * k, opt.dec ?? 0);
      const len = path.getTotalLength();
      path.style.strokeDasharray = `${len}`; path.style.strokeDashoffset = `${len * (1 - k)}`;
      const q = path.getPointAtLength(len * k); dot.setAttribute('cx', q.x); dot.setAttribute('cy', q.y);
    };
    return el;
  };

  // 環繞的關鍵字：繞著 (cx, cy) 的橢圓慢慢轉，一個個彈出來；hl 是要特別亮的那個字的索引
  const orbit = (words, cx, cy, opt = {}) => {
    const rx = opt.rx ?? 360, ry = opt.ry ?? 260;
    const chips = words.map((w, i) => make(`<div class="oc-abs oc-orbit-chip${i === opt.hl ? ' hl' : ''}">${esc(w)}</div>`, opt.parent));
    const el = chips[0];
    el.chips = chips;   // 連線（orbitLinks）要知道每個字在哪
    el.update = (t) => {
      chips.forEach((c, i) => {
        if (!hide(c, t)) return;
        const a = (i / chips.length) * Math.PI * 2 + t * (opt.speed ?? 0.35) - Math.PI / 2;
        const x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * ry;
        c.style.left = `${x - c.offsetWidth / 2}px`; c.style.top = `${y - c.offsetHeight / 2}px`;
        c.style.zIndex = Math.sin(a) > 0 ? 13 : 11;
        pop(c, at(t, i * D.stagger * 2), `scale(${0.85 + 0.15 * (Math.sin(a) + 1) / 2})`);
      });
    };
    return el;
  };

  // 通知一則則從上面疊下來：items = [{ app, title, text, icon, tone: teal|navy|alert, time }]；每則間隔 gap 秒
  const notifStack = (items, x, y, opt = {}) => {
    const gap = opt.gap ?? 0.45, h = 136;
    const els = items.map((n) => make(`<div class="oc-abs oc-notif"><div class="ic ${n.tone ?? ''}">${esc(n.icon ?? '●')}</div><div class="tx"><small>${esc(n.app ?? '')}</small><b>${esc(n.title)}</b><small>${esc(n.text ?? '')}</small></div><div class="tm">${esc(n.time ?? '剛剛')}</div></div>`, opt.parent));
    const el = els[0];
    el.update = (t) => {
      els.forEach((e, i) => {
        if (!hide(e, t - i * gap)) return;
        const shown = items.filter((_, j) => t - j * gap >= 0).length;
        const slot = shown - 1 - i;   // 最新的在最上面
        const k = ease.out(at(t - i * gap, 0, D.enter));
        place(e, x, y + slot * h - (1 - k) * 120);
        e.style.opacity = clamp(k * 2) * (slot > 4 ? 0 : 1 - slot * 0.12);
        e.style.transform = `scale(${1 - slot * 0.03})`;
      });
    };
    return el;
  };

  // 圓環進度：0 → to %
  const ring = (label, opt = {}) => {
    const r = 140, C = 2 * Math.PI * r;
    const el = make(`<div class="oc-abs oc-ring"><svg viewBox="0 0 320 320"><circle cx="160" cy="160" r="${r}" fill="${T.colors.white}" stroke="${T.colors.frost}" stroke-width="22"/><circle class="arc" cx="160" cy="160" r="${r}" fill="none" stroke="${T.colors.teal}" stroke-width="22" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg><div class="c"><b>0%</b><small>${esc(label)}</small></div></div>`, opt.parent);
    const arc = el.querySelector('.arc'), num = el.querySelector('b');
    el.update = (t) => {
      if (!hide(el, t)) return;
      pop(el, at(t, 0));
      const k = ease.inout(seg(t, 0.2, 1.5)) * (opt.to ?? 100) / 100;
      arc.setAttribute('stroke-dashoffset', C * (1 - k)); num.textContent = `${Math.round(k * 100)}%`;
      el.style.filter = k >= 0.999 ? `drop-shadow(0 0 24px rgba(${getComputedStyle(document.documentElement).getPropertyValue('--oc-sky-rgb')}, .9))` : 'none';
    };
    return el;
  };

  // 以前 vs 現在：before、after 是 HTML（圖片、影片影格、元件都可以）；滑桿從右往左掃，露出「現在」
  const beforeAfter = (beforeHtml, afterHtml, w, h, opt = {}) => {
    const el = make(`<div class="oc-abs oc-ba" style="width:${w}px;height:${h}px"><div class="side before">${beforeHtml}</div><div class="side after">${afterHtml}</div><div class="knob"></div><div class="lb l">${esc(opt.left ?? '以前')}</div><div class="lb r">${esc(opt.right ?? '現在')}</div></div>`, opt.parent);
    const after = el.querySelector('.after'), knob = el.querySelector('.knob');
    el.update = (t) => {
      if (!hide(el, t)) return;
      pop(el, at(t, 0));
      const k = ease.inout(seg(t, opt.wait ?? 0.6, (opt.wait ?? 0.6) + (opt.sweep ?? 1.2)));
      const cut = 100 - 100 * k * (opt.to ?? 0.5);   // to：滑到哪裡（0.5＝停在中間，1＝整個換成「現在」）
      after.style.setProperty('--cut', `${cut}%`); knob.style.left = `${cut}%`;
    };
    return el;
  };

  // 動態大標：lines 每行的字依序掉下來，最後一行用主色；sub 是下面的英文小標。onVideo：疊在影片上（白字深藍描邊）；stagger：每個字的間隔秒數
  const kinetic = (lines, opt = {}) => {
    const el = make(`<div class="oc-abs oc-kin${opt.onVideo ? ' on-video' : ''}">${lines.map((l, i) => `<div class="ln${i === lines.length - 1 && lines.length > 1 ? ' accent' : ''}">${[...l].map((c) => `<span>${esc(c)}</span>`).join('')}</div>`).join('')}${opt.sub ? `<div class="sub">${esc(opt.sub)}</div>` : ''}</div>`, opt.parent);
    const chars = [...el.querySelectorAll('.ln span')], sub = el.querySelector('.sub');
    el.update = (t) => {
      if (!hide(el, t)) return;
      // stagger：每個字隔幾秒掉下來（預設 0.09）；段落短的時候調小，整句才打得完（2026-12-01 審片：1.2 秒的段落打不完 19 個字）
      const st = opt.stagger ?? 0.09;
      chars.forEach((c, i) => { const k = at(t, i * st, D.pop); c.style.opacity = clamp(k * 3); c.style.transform = `translateY(${(1 - ease.back(k)) * -80}px) scale(${0.6 + 0.4 * ease.back(k)})`; });
      if (sub) enter(sub, at(t, chars.length * st + 0.1, D.enter), 20);
    };
    return el;
  };

  // 追蹤卡：大頭貼、名稱、追蹤鈕；tap 秒時游標點下去，按鈕變「已追蹤」
  const followCard = (name, handle, opt = {}) => {
    const el = make(`<div class="oc-abs oc-fx-card oc-follow"><div class="av">${opt.logo ? `<img src="${opt.logo}">` : ''}</div><div class="nm"><b>${esc(name)}</b><small>${esc(handle)}</small></div><div class="btn">＋ 追蹤</div></div>`, opt.parent);
    const btn = el.querySelector('.btn');
    const cur = window.OC.cursor({ parent: opt.parent });
    el.update = (t) => {
      if (!hide(el, t)) { cur.style.display = 'none'; return; }
      pop(el, at(t, 0));
      const tap = opt.tap ?? 1.0;
      const r = btn.getBoundingClientRect(), pr = (opt.parent ?? document.body).getBoundingClientRect();
      const tx = r.left - pr.left + r.width * 0.6, ty = r.top - pr.top + r.height * 0.5;
      const k = ease.inout(seg(t, tap - 0.5, tap - 0.05));
      cur.style.display = t > tap - 0.6 ? '' : 'none';
      cur.style.transform = `translate(${tx + (1 - k) * 160}px, ${ty + (1 - k) * 120}px) scale(${t >= tap && t < tap + 0.12 ? 0.85 : 1})`;
      const done = t >= tap;
      btn.classList.toggle('done', done); btn.textContent = done ? '已追蹤' : '＋ 追蹤';
      btn.style.transform = t >= tap && t < tap + 0.25 ? `scale(${1 + 0.12 * Math.sin(seg(t, tap, tap + 0.25) * Math.PI)})` : '';
    };
    return el;
  };

  // 留言框：打出 keyword（例：「照片」）→ 按送出；bullets 是下面一條條打勾的好處
  const commentBox = (keyword, bullets = [], opt = {}) => {
    const el = make(`<div class="oc-abs oc-fx-card oc-comment"><div class="box"><span class="in ph">留言……</span><span class="send">發佈</span></div>${bullets.map((b) => `<div class="li"><i>✓</i>${esc(b)}</div>`).join('')}</div>`, opt.parent);
    const input = el.querySelector('.in'), send = el.querySelector('.send'), lis = [...el.querySelectorAll('.li')];
    el.update = (t) => {
      if (!hide(el, t)) return;
      pop(el, at(t, 0));
      const typed = Math.round(seg(t, 0.4, 0.4 + [...keyword].length * 0.18) * [...keyword].length);
      input.textContent = typed ? [...keyword].slice(0, typed).join('') : '留言……';
      input.classList.toggle('ph', !typed);
      const sendAt = 0.6 + [...keyword].length * 0.18;
      send.style.transform = t >= sendAt && t < sendAt + 0.2 ? 'scale(0.9)' : '';
      lis.forEach((li, i) => enter(li, at(t, sendAt + 0.3 + i * 0.25, D.enter), 20));
    };
    return el;
  };

  Object.assign(window.OC, { pill, checklist, tierList, growth, orbit, notifStack, ring, beforeAfter, kinetic, followCard, commentBox });
})();

// ── 第三批（2026-12-01，橫式品牌介紹片 DESIGN.md 14.9）：真的系統畫面卡片、掃描光、重點框、環繞連線 ──
(() => {
  const { T, clamp, ease, at, pop, make, place } = window.OC;
  const D = T.duration;

  // 真的系統畫面卡片：影格是錄影切出來的 JPG（intro/clips.py），每格 await load(網址)。
  // cam：{ cx, cy, z } 對準原始影格的比例位置（0–1），z 是放大倍數（1＝整張寬剛好塞滿卡片）；卡片不會露出影格外面
  const shot = (w, h, opt = {}) => {
    const el = make(`<div class="oc-abs oc-shot${opt.phone ? ' phone' : ''}" style="width:${w}px;height:${h}px"><img></div>`, opt.parent);
    const img = el.querySelector('img');
    const inner = opt.phone ? 16 * 2 : 0;   // 手機外框的寬度
    el.load = async (src, cam = {}) => {
      if (img.getAttribute('src') !== src) { img.src = src; await img.decode().catch(() => {}); }
      const nw = img.naturalWidth || 1, nh = img.naturalHeight || 1;
      const W = w - inner, H = h - inner;
      const k = Math.max(W / nw, H / nh) * (cam.z ?? 1);
      let tx = W / 2 - (cam.cx ?? 0.5) * nw * k, ty = H / 2 - (cam.cy ?? 0.5) * nh * k;
      tx = Math.min(0, Math.max(W - nw * k, tx)); ty = Math.min(0, Math.max(H - nh * k, ty));
      Object.assign(img.style, { width: `${nw}px`, height: `${nh}px`, transform: `translate(${tx}px, ${ty}px) scale(${k})` });
    };
    return el;
  };

  // 掃描光：update(t) 的 t 是從開始掃算的秒數；dur 秒從上掃到下（發票辨識）
  const scan = (w, h, opt = {}) => {
    const el = make(`<div class="oc-abs oc-scan" style="width:${w}px;height:${h}px"><div class="tint"></div><div class="beam"></div></div>`, opt.parent);
    const beam = el.querySelector('.beam'), tint = el.querySelector('.tint');
    const dur = opt.dur ?? 0.8;
    el.update = (t) => {
      el.style.display = t < 0 || t > dur + D.exit * 2 ? 'none' : '';
      const p = ease.inout(clamp(t / dur));
      beam.style.top = `${p * (h + 120)}px`;
      tint.style.height = `${p * h}px`;
      el.style.opacity = 1 - clamp((t - dur) / (D.exit * 2));
    };
    return el;
  };

  // 重點框：圈住畫面上的結果；update(t, [x, y, w, h])，t 從出現開始算
  const spot = (opt = {}) => {
    const el = make('<div class="oc-abs oc-spot"></div>', opt.parent);
    el.update = (t, r) => {
      el.style.display = t < 0 ? 'none' : '';
      if (t < 0) return;
      const pad = opt.pad ?? 10;
      place(el, r[0] - pad, r[1] - pad);
      el.style.width = `${r[2] + pad * 2}px`; el.style.height = `${r[3] + pad * 2}px`;
      const k = ease.out(at(t, 0, D.pop));
      el.style.opacity = clamp(k * 2);
      el.style.transform = `scale(${1.25 - 0.25 * k})`;
    };
    return el;
  };

  // 環繞關鍵字的連線：從中心連到每個字，跟著字彈出來時一條條長出來（字用 OC.orbit 做，傳它回傳的元素進來）
  const orbitLinks = (orbitEl, cx, cy, opt = {}) => {
    const n = orbitEl.chips.length;
    const el = make(`<svg class="oc-abs oc-orbit-links" style="left:0;top:0" width="1" height="1">${'<line/>'.repeat(n)}${'<circle r="7"/>'.repeat(n)}</svg>`, opt.parent);
    const lines = [...el.querySelectorAll('line')], dots = [...el.querySelectorAll('circle')];
    el.update = (t) => {
      el.style.display = t < 0 ? 'none' : '';
      orbitEl.chips.forEach((c, i) => {
        const k = ease.out(at(t, i * D.stagger * 2 + 0.05, D.enter * 2));
        const x = c.offsetLeft + c.offsetWidth / 2, y = c.offsetTop + c.offsetHeight / 2;
        const ex = cx + (x - cx) * k, ey = cy + (y - cy) * k;
        lines[i].setAttribute('x1', cx); lines[i].setAttribute('y1', cy); lines[i].setAttribute('x2', ex); lines[i].setAttribute('y2', ey);
        dots[i].setAttribute('cx', ex); dots[i].setAttribute('cy', ey);
        dots[i].style.opacity = k;
      });
    };
    return el;
  };

  Object.assign(window.OC, { shot, scan, spot, orbitLinks });
})();
