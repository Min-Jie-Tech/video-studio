// 真人出鏡模板的去背特效（2026-11-27）：人像遮罩由 kit/segment（macOS Vision）產生，render-talk.mjs 會自動跑。
// 段落加 fx 就會套用（人物要是滿版的段落）：
//   text_behind { text }   背後大字：大字在人後面、背景前面
//   halo                   光芒：柔和光束從人頭後面放射
//   anime { text }         動漫衝擊：背景換成天空藍＋速度線，人物在前面，旁邊大字（例：「轟！」）
//   neon                   霓虹描邊：人物輪廓發光
//   clone                  分身同框：兩邊各多一個縮小的分身
//   echo                   動作殘影：人物動的時候，後面拖著主色的殘影
//   freeze { name, title } 定格介紹：畫面定格、背景換深藍、人物加白邊、旁邊名牌
// 顏色只用品牌色（tokens），不用其他顏色。
(() => {
  const { T, clamp, seg, ease, at } = window.OC;
  const C = T.colors;
  const rgb = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
  const rnd = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const FX = ['text_behind', 'halo', 'anime', 'neon', 'clone', 'echo', 'freeze'];

  let built = false, el = {};
  function build(person) {
    person.insertAdjacentHTML('beforeend', `
      <div class="fx-l" id="fxBg"></div>
      <canvas class="fx-l" id="fxCv" width="1080" height="1920"></canvas>
      <div class="fx-l" id="fxText"></div>
      <div class="fx-l" id="fxEcho"></div>
      <div class="fx-l" id="fxClones"><canvas class="fx-cut" width="1080" height="1920"></canvas><canvas class="fx-cut" width="1080" height="1920"></canvas></div>
      <canvas class="fx-l fx-cut" id="fxCut" width="1080" height="1920"></canvas>
      <div class="fx-l" id="fxFront"></div>`);
    const st = document.createElement('style');
    st.textContent = `
      .fx-l { position: absolute; inset: 0; pointer-events: none; }
      #fxCv { width: 100%; height: 100%; }
      .fx-cut { position: absolute; inset: 0; width: 100%; height: 100%; }
      #fxText { display: flex; align-items: flex-start; justify-content: center; padding-top: 330px; }
      #fxText b { font-family: var(--oc-font); font-weight: normal; font-size: 260px; line-height: 1; color: var(--oc-white); text-shadow: 0 10px 40px rgba(var(--oc-navy-rgb), .45); white-space: nowrap; letter-spacing: 6px; }
      #fxText b em { font-style: normal; color: var(--oc-sky); }
      #fxFront .boom { position: absolute; left: 70px; top: 330px; font-size: 230px; color: var(--oc-navy); -webkit-text-stroke: 16px var(--oc-white); paint-order: stroke fill; transform-origin: 30% 70%; }
      #fxFront .nm { position: absolute; left: 70px; top: 330px; color: var(--oc-white); }
      #fxFront .nm b { display: block; font-size: 110px; font-weight: normal; line-height: 1.1; }
      #fxFront .nm small { display: block; font-size: 40px; color: var(--oc-sky); margin-top: 10px; }
      #fxFront .nm i { display: block; width: 120px; height: 8px; border-radius: 4px; background: var(--oc-teal); margin-top: 22px; }
      .fx-echo { position: absolute; inset: 0; width: 100%; height: 100%; }`;
    document.head.appendChild(st);
    el = { bg: document.getElementById('fxBg'), cv: document.getElementById('fxCv'), text: document.getElementById('fxText'), echo: document.getElementById('fxEcho'), clones: [...document.querySelectorAll('#fxClones .fx-cut')], cut: document.getElementById('fxCut'), front: document.getElementById('fxFront') };
    el.g = el.cv.getContext('2d');
    for (let i = 0; i < 3; i++) el.echo.insertAdjacentHTML('beforeend', '<canvas class="fx-echo" width="1080" height="1920"></canvas>');
    el.echos = [...el.echo.children];
    built = true;
  }
  // 去背：畫影格，再用遮罩裁（destination-in）；本機檔案不能當 CSS mask，所以用 canvas 合成
  const drawCut = (cv, img, mask) => { const c = cv.getContext('2d'); c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, 1080, 1920); c.drawImage(img, 0, 0, 1080, 1920); c.globalCompositeOperation = 'destination-in'; c.drawImage(mask, 0, 0, 1080, 1920); c.globalCompositeOperation = 'source-over'; };
  const drawSilhouette = (cv, mask, color) => { const c = cv.getContext('2d'); c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, 1080, 1920); c.fillStyle = color; c.fillRect(0, 0, 1080, 1920); c.globalCompositeOperation = 'destination-in'; c.drawImage(mask, 0, 0, 1080, 1920); c.globalCompositeOperation = 'source-over'; };
  const show = (node, on) => { node.style.display = on ? '' : 'none'; };

  function rays(g, t, k) {
    const CX = 540, CY = 640, n = 14, rot = (t / 3) * (Math.PI * 2 / n);
    const glow = g.createRadialGradient(CX, CY, 0, CX, CY, 700);
    glow.addColorStop(0, rgb(C.white, 0.7 * k)); glow.addColorStop(0.35, rgb(C.sky, 0.35 * k)); glow.addColorStop(1, rgb(C.sky, 0));
    g.fillStyle = glow; g.fillRect(0, 0, 1080, 1920);
    g.filter = 'blur(16px)';
    for (let i = 0; i < n; i++) {
      const a = rot + (i / n) * Math.PI * 2 + rnd(i) * 0.2, w = 0.04 + 0.05 * rnd(i + 3), len = (700 + rnd(i + 9) * 800) * (0.4 + 0.6 * k);
      const al = (0.3 + rnd(i + 5) * 0.45) * k;
      const grd = g.createLinearGradient(CX, CY, CX + Math.cos(a) * len, CY + Math.sin(a) * len);
      grd.addColorStop(0, rgb(C.white, al)); grd.addColorStop(0.5, rgb(C.sky, al * 0.5)); grd.addColorStop(1, rgb(C.sky, 0));
      g.fillStyle = grd; g.beginPath(); g.moveTo(CX, CY);
      g.lineTo(CX + Math.cos(a - w) * len, CY + Math.sin(a - w) * len); g.lineTo(CX + Math.cos(a + w) * len, CY + Math.sin(a + w) * len); g.closePath(); g.fill();
    }
    g.filter = 'none';
  }
  function speed(g, t) {
    const CX = 540, CY = 900, phase = Math.floor(t * 15);
    for (let i = 0; i < 110; i++) {
      const a = (i / 110) * Math.PI * 2 + rnd(i + phase * 0.37) * 0.05;
      const r0 = 380 + rnd(i * 3 + phase) * 300, r1 = 1600, wd = 3 + rnd(i * 7 + phase) * 12;
      g.strokeStyle = rgb(C.navy, 0.25 + rnd(i + phase) * 0.5); g.lineWidth = wd;
      g.beginPath(); g.moveTo(CX + Math.cos(a) * r0, CY + Math.sin(a) * r0 * 1.3); g.lineTo(CX + Math.cos(a) * r1, CY + Math.sin(a) * r1 * 1.3); g.stroke();
    }
  }
  const WHITE_EDGE = [[6, 0], [-6, 0], [0, 6], [0, -6], [4, 4], [-4, 4], [4, -4], [-4, -4]].map(([x, y]) => `drop-shadow(${x}px ${y}px 0 ${C.white})`).join(' ');

  // 每格呼叫（async）：s 是目前段落；frame(i)、mask(i) 回傳第 i 格的影格、遮罩網址；fi 是目前格數；load(url) 回傳載入好的 Image
  window.TALKFX = {
    names: FX,
    async render(person, s, t, fi, frame, mask, load) {
      if (!built) build(person);
      const fx = s && s.fx ? s.fx : null;
      const kind = fx && (typeof fx === 'string' ? fx : fx.kind);
      const lt = s ? t - s.from : 0, span = s ? s.to - s.from : 1;
      const inK = ease.out(seg(lt, 0, 0.3)), outK = seg(lt, span - 0.25, span);
      const vis = kind ? inK * (1 - outK) : 0;
      [el.bg, el.cv, el.text, el.echo, el.cut, el.front, ...el.clones].forEach((n) => show(n, false));
      el.cut.style.filter = 'none'; el.cut.style.transform = '';
      if (!kind || vis <= 0.001) return;
      const useFi = kind === 'freeze' ? Math.round(s.from * 30) : fi;
      const [fimg, mimg] = await Promise.all([load(frame(useFi)), load(mask(useFi))]);
      drawCut(el.cut, fimg, mimg); show(el.cut, true);
      const g = el.g; g.clearRect(0, 0, 1080, 1920);
      switch (kind) {
        case 'text_behind': {
          const words = (fx.text ?? '').split('\n');
          el.text.innerHTML = `<div style="text-align:center">${words.map((w, i) => `<b style="display:block">${i === words.length - 1 && words.length > 1 ? `<em>${w}</em>` : w}</b>`).join('')}</div>`;
          show(el.text, true);
          el.text.style.opacity = vis; el.text.firstElementChild.style.transform = `scale(${0.7 + 0.3 * ease.back(seg(lt, 0, 0.35))})`;
          break;
        }
        case 'halo': show(el.cv, true); el.cv.style.mixBlendMode = 'screen'; rays(g, t, vis); break;
        case 'anime': {
          show(el.bg, true); el.bg.style.background = C.sky; el.bg.style.opacity = vis;
          show(el.cv, true); el.cv.style.mixBlendMode = 'normal'; el.cv.style.opacity = vis; speed(g, t);
          show(el.front, true); el.front.innerHTML = `<div class="boom">${fx.text ?? '轟！'}</div>`;
          const b = el.front.firstElementChild, k = at(lt, 0.1, 0.3);
          b.style.opacity = clamp(k * 3) * (1 - outK); b.style.transform = `rotate(-8deg) scale(${0.3 + 0.7 * ease.back(k)})`;
          el.cut.style.transform = `scale(${1 + 0.04 * Math.sin(Math.min(1, lt / 0.2) * Math.PI)})`;
          break;
        }
        case 'neon': {
          const p = 0.75 + 0.25 * Math.sin(t * 9);
          el.cut.style.filter = `drop-shadow(0 0 ${4 * vis}px ${C.white}) drop-shadow(0 0 ${14 * vis * p}px ${C.sky}) drop-shadow(0 0 ${34 * vis * p}px ${C.teal}) drop-shadow(0 0 ${60 * vis * p}px ${C.teal})`;
          break;
        }
        case 'clone': {
          el.clones.forEach((c, i) => {
            const cc = c.getContext('2d'); cc.clearRect(0, 0, 1080, 1920); cc.drawImage(el.cut, 0, 0); show(c, true);
            const k = ease.back(at(lt, 0.1 + i * 0.12, 0.35)), d = i ? 1 : -1;
            c.style.opacity = clamp(k) * (1 - outK) * 0.95;
            c.style.transform = `translate(${d * 330 * k}px, 60px) scale(${0.78})`;
          });
          break;
        }
        case 'echo': {
          show(el.echo, true);
          const trail = [[5, C.teal, 0.55], [10, C.sky, 0.4], [15, C.pale, 0.28]];
          const ms = await Promise.all(trail.map(([back]) => load(mask(Math.max(Math.round(s.from * 30), fi - back)))));
          trail.forEach(([, col, a], i) => {
            const e = el.echos[i];
            drawSilhouette(e, ms[i], col);
            e.style.opacity = a * vis; e.style.transform = `translate(${(i + 1) * 6}px, 0)`;
          });
          break;
        }
        case 'freeze': {
          show(el.bg, true); el.bg.style.background = C.navy; el.bg.style.opacity = vis;
          el.cut.style.filter = WHITE_EDGE;
          el.cut.style.transform = `translate(${80 * ease.out(seg(lt, 0, 0.4))}px, 0) scale(${1 + 0.06 * ease.out(seg(lt, 0, 0.4))})`;
          show(el.front, true);
          el.front.innerHTML = `<div class="nm"><b>${fx.name ?? ''}</b><small>${fx.title ?? ''}</small><i></i></div>`;
          const nm = el.front.firstElementChild; OC.enter(nm, at(lt, 0.2, 0.3), 40); nm.style.opacity = clamp(at(lt, 0.2, 0.3) * 2) * (1 - outK);
          break;
        }
      }
    },
  };
})();
