// 情境引擎・推演（2026-12-24，DESIGN.md 14.15）：給「零件怎麼連」和「哪裡壞了」，算出誰會受影響、先後順序。
// 不含任何行業知識，也不管畫面（畫面在 draw.js）。行業知識都在模型檔（kit/scene/models/、models/）。
// 瀏覽器和 Node 共用：載入後是 globalThis.SCENE。用法見 kit/README.md「情境模型」。
(() => {
  // ── 詞彙：狀態只有這些，模型和分鏡都不能自己發明 ──
  const STATES = {
    // 可以指定的狀況
    block: '堵住', leak: '漏', break: '斷掉', off: '停掉', trip: '跳掉', dirty: '髒了', weak: '變弱', worn: '壞掉', ice: '結冰', hot: '過熱', overload: '過載',
    high: '水位過高', dye: '染色',
    // 推演出來的結果（規則也可以指定）
    overflow: '滿出來', gurgle: '排不掉', starved: '沒東西來', pile: '塞住堆積',
  };
  // 東西怎麼流：liquid 會往低處流、堵住會往回積；flow 有方向（風、有壓力的水）；loop 循環（冷媒）；power 電；items 一件一件的（訂單、貨）
  const ITEMS = { weak: '變慢', starved: '等不到東西' };
  const KINDS = ['liquid', 'flow', 'loop', 'power', 'items'];
  const STOP = ['block', 'break', 'off', 'trip', 'starved'];     // starved 只有規則指定的會再往下傳（推演出來的本來就是結果）
  const WEAK = ['leak', 'dirty', 'weak', 'ice'];

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, k) => a + (b - a) * k;

  // ── 圓角折線 → 密集的點（每點帶累計長度 s）──
  function sample(points, bend = 40, step = 6) {
    const P = points.filter((p, i) => !i || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 0.01);
    const out = [];
    const put = (x, y) => {
      const l = out[out.length - 1];
      const d = l ? Math.hypot(x - l.x, y - l.y) : 0;
      if (!l || d > 0.01) out.push({ x, y, s: l ? l.s + d : 0 });
    };
    const line = (x0, y0, x1, y1) => {
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
      for (let i = 0; i <= n; i++) put(lerp(x0, x1, i / n), lerp(y0, y1, i / n));
    };
    if (P.length < 2) return [{ x: P[0][0], y: P[0][1], s: 0 }, { x: P[0][0], y: P[0][1] + 1, s: 1 }];   // 兩頭同一點（build 會說是哪條線寫錯）
    let [px, py] = P[0];
    for (let i = 1; i < P.length; i++) {
      const [x, y] = P[i];
      if (i === P.length - 1) { line(px, py, x, y); break; }
      const [x0, y0] = P[i - 1], [x2, y2] = P[i + 1];
      const l1 = Math.hypot(x - x0, y - y0), l2 = Math.hypot(x2 - x, y2 - y);
      const u = [(x - x0) / l1, (y - y0) / l1], v = [(x2 - x) / l2, (y2 - y) / l2];
      const ang = Math.acos(clamp(u[0] * v[0] + u[1] * v[1], -1, 1));
      if (ang < 0.02) { line(px, py, x, y); [px, py] = [x, y]; continue; }
      // 圓角的切線長不超過兩邊各一半（頭尾那段可以用完整的長度）
      const cut = Math.min(bend * Math.tan(ang / 2), i === 1 ? l1 : l1 / 2, i === P.length - 2 ? l2 : l2 / 2);
      const r = cut / Math.tan(ang / 2);
      const a = [x - u[0] * cut, y - u[1] * cut];
      line(px, py, a[0], a[1]);
      const side = Math.sign(u[0] * v[1] - u[1] * v[0]);
      const cx = a[0] - u[1] * r * side, cy = a[1] + u[0] * r * side;
      const a0 = Math.atan2(a[1] - cy, a[0] - cx), n = Math.max(3, Math.ceil((r * ang) / step));
      for (let k = 1; k <= n; k++) { const q = a0 + (side * ang * k) / n; put(cx + Math.cos(q) * r, cy + Math.sin(q) * r); }
      [px, py] = [x + v[0] * cut, y + v[1] * cut];
    }
    return out;
  }
  const lengthOf = (pts) => pts[pts.length - 1].s;
  // 走到 s 的位置（帶方向）
  function along(pts, s) {
    s = clamp(s, 0, lengthOf(pts));
    let lo = 0, hi = pts.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].s <= s) lo = m; else hi = m; }
    const a = pts[lo], b = pts[hi], k = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0;
    return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), a: Math.atan2(b.y - a.y, b.x - a.x) };
  }
  // 平常就會留在管子裡的水（存水彎）：每一點的水面＝左右兩邊最高點裡比較低的那個，低於水面就有水
  function standing(pts) {
    const n = pts.length, L = new Array(n), R = new Array(n);
    for (let i = 0, m = Infinity; i < n; i++) L[i] = m = Math.min(m, pts[i].y);
    for (let i = n - 1, m = Infinity; i >= 0; i--) R[i] = m = Math.min(m, pts[i].y);
    const runs = [];
    for (let i = 0; i < n; i++) {
      const y = Math.max(L[i], R[i]);
      if (pts[i].y - y < 1) continue;
      const last = runs[runs.length - 1];
      if (last && last.to === i - 1) { last.to = i; last.deep = Math.max(last.deep, pts[i].y - y); } else runs.push({ from: i, to: i, y, deep: pts[i].y - y });
    }
    return runs.filter((r) => r.deep > 12);
  }

  // ── 模型：整理成引擎用的樣子；寫錯的地方丟出看得懂的說明 ──
  function build(raw, art = {}) {
    const bad = [];
    const parts = {}, links = {}, media = {};
    for (const [id, m] of Object.entries(raw.media ?? {})) {
      if (!KINDS.includes(m.kind)) bad.push(`media.${id} 的 kind「${m.kind}」不認得，可用：${KINDS.join('、')}`);
      media[id] = { id, ...m };
    }
    for (const [id, p] of Object.entries(raw.parts ?? {})) {
      if (!Array.isArray(p.at)) bad.push(`parts.${id} 沒寫 at: [x, y]`);
      if (!p.name && p.art) bad.push(`parts.${id} 沒寫 name（畫面標籤要用）`);
      parts[id] = { id, type: 'part', scale: 1, ...p, at: p.at ?? [0, 0] };
    }
    const joints = raw.joints ?? {};
    for (const id of Object.keys(joints)) if (parts[id]) bad.push(`joints.${id} 和 parts 同名`);
    const end = (ref, who) => {
      const [id, port] = String(ref ?? '').split('.');
      if (joints[id]) return { id, xy: joints[id] };
      const p = parts[id];
      if (!p) { bad.push(`${who} 接到不存在的「${ref}」`); return { id, xy: [0, 0] }; }
      const o = port ? (p.ports ?? raw.art?.[p.art]?.ports ?? art[p.art]?.ports)?.[port] : [0, 0];
      if (!o) { bad.push(`${who} 接到 ${id} 沒有的接口「${port}」`); return { id, xy: p.at }; }
      return { id, xy: [p.at[0] + o[0] * p.scale, p.at[1] + o[1] * p.scale] };
    };
    for (const [id, l] of Object.entries(raw.links ?? {})) {
      if (parts[id] || joints[id]) bad.push(`links.${id} 和別的零件同名`);
      const medium = media[l.medium];
      if (!medium) bad.push(`links.${id} 的 medium「${l.medium}」沒有寫在 media`);
      const a = end(l.from, `links.${id}.from`), b = end(l.to, `links.${id}.to`);
      const pts = sample([a.xy, ...(l.via ?? []), b.xy], l.bend ?? 40);
      if (lengthOf(pts) < 10) bad.push(`links.${id} 兩頭在同一個位置，畫不出來`);
      links[id] = { width: 56, pin: 0.5, ...l, id, type: 'link', from: a.id, to: b.id, kind: medium?.kind ?? 'flow', pts, len: lengthOf(pts) };
      links[id].seal = links[id].kind === 'liquid' ? standing(pts) : [];
    }
    const rules = (raw.rules ?? []).map((r, i) => {
      for (const side of ['when', 'then']) {
        for (const [id, s] of Object.entries(r[side] ?? {})) {
          if (!parts[id] && !links[id]) bad.push(`rules 第 ${i + 1} 條的 ${side} 提到不存在的「${id}」`);
          if (!STATES[String(s).split('@')[0]]) bad.push(`rules 第 ${i + 1} 條的狀態「${s}」不認得，可用：${Object.keys(STATES).join('、')}`);
        }
        if (!Object.keys(r[side] ?? {}).length) bad.push(`rules 第 ${i + 1} 條沒寫 ${side}`);
      }
      return { after: 0.5, ...r };
    });
    const any = (id) => parts[id] ?? links[id];
    const nodes = {};   // 節點 → 接在上面的線
    for (const l of Object.values(links)) for (const n of [l.from, l.to]) (nodes[n] ??= []).push(l);
    for (const [id, p] of Object.entries(parts)) {
      if (nodes[id]?.some((l) => l.kind === 'liquid' && l.from === id && !nodes[id].some((q) => q.kind === 'liquid' && q.to === id)) && p.rim === undefined)
        bad.push(`parts.${id} 會排水，但沒寫 rim（水滿到哪個高度會溢出來，用畫布的 y）`);
    }
    return { raw, id: raw.id, name: raw.name ?? raw.id, parts, links, joints, media, rules, nodes, any, bad };
  }
  const nameOf = (m, id) => m.any(id)?.name ?? id;
  const pinOf = (m, id) => {
    const q = m.any(id);
    if (!q) return null;
    if (q.type === 'link') return along(q.pts, q.len * q.pin);
    const o = q.pin ?? [0, 0];
    return { x: q.at[0] + o[0] * q.scale, y: q.at[1] + o[1] * q.scale, a: 0 };
  };

  // ── 推演：faults = { 零件: 'block' 或 ['dirty', …] 或 { block: 'hair' } }，use = 正在用（正在排水）的零件 ──
  function solve(m, faults = {}, use = []) {
    const st = {};       // id → { 狀態: { by, delay, why, via } }
    const floods = [];   // 往回積水：{ origin, base, rim, links: {id: 到哪個長度}, parts, spill, delay }
    const chain = [];
    const has = (id, s) => {
      const [name, via] = String(s).split('@');
      const x = st[id]?.[name];
      return x && (!via || x.via === via) ? x : null;
    };
    const set = (id, s, info) => {
      if (st[id]?.[s]) return false;
      (st[id] ??= {})[s] = { delay: 0, ...info };
      chain.push({ id, state: s, ...info });
      return true;
    };
    for (const [id, f] of Object.entries(faults)) {
      if (!m.any(id)) continue;
      const list = typeof f === 'string' ? { [f]: true } : Array.isArray(f) ? Object.fromEntries(f.map((s) => [s, true])) : f;
      for (const [s, stuff] of Object.entries(list ?? {})) set(id, s, { by: null, delay: 0, stuff: stuff === true ? undefined : stuff });
    }
    // 會往下傳的原因：出事的本身、規則指定的結果。某一種流動推演出來的「變弱、沒東西來」只屬於那一種（風變弱不會讓冷媒也變弱）；
    // 只有停電會影響別種流動（風扇沒電，風就停了）
    const spreads = (x, s, md) => x && (!x.via || (x.via !== md && s === 'off' && m.media[x.via]?.kind === 'power'));
    const first = (id, list, md) => list.map((s) => [s, has(id, s)]).filter(([s, x]) => x && (md === undefined || spreads(x, s, md))).map(([, x]) => x).sort((a, b) => a.delay - b.delay)[0];
    const kindLinks = (md) => Object.values(m.links).filter((l) => l.medium === md);

    for (let round = 0, changed = true; changed && round < 20; round++) {
      changed = false;
      const mark = (...a) => { if (set(...a)) changed = true; };
      for (const md of Object.values(m.media)) {
        const L = kindLinks(md.id);
        if (!L.length) continue;
        const ids = new Set(L.flatMap((l) => [l.from, l.to]));
        if (md.kind === 'liquid') {
          for (const x of [...L, ...[...ids].map((i) => m.parts[i]).filter(Boolean)]) {
            const why = has(x.id, 'block');
            if (!why || floods.some((f) => f.origin === x.id)) continue;
            // 從堵住的地方往回找：碰得到的都會積水（含接在一起的通氣管）；找得到別的出口就不會積
            const start = x.type === 'link' ? x.from : x.id;
            const seen = new Set([start]), reach = {}, q = [start];
            if (x.type === 'link') reach[x.id] = x.len * x.pin;
            let escape = false;
            while (q.length) {
              const n = q.pop();
              if (m.parts[n]?.outfall && n !== x.id) escape = true;
              for (const l of m.nodes[n] ?? []) {
                if (l === x || (l.kind !== 'liquid' && !l.floods) || reach[l.id] !== undefined) continue;
                if (x.type === 'part' && l.from === x.id) continue;       // 堵在零件：下游不會積
                if (has(l.id, 'block')) continue;
                reach[l.id] = l.len;
                const o = l.from === n ? l.to : l.from;
                if (!seen.has(o)) { seen.add(o); q.push(o); }
              }
            }
            if (escape) continue;
            const open = [...seen].map((i) => m.parts[i]).filter((p) => p && p.rim !== undefined);
            const base = x.type === 'link' ? along(x.pts, x.len * x.pin).y : x.at[1];
            const spill = open.sort((a, b) => b.rim - a.rim)[0];       // 最低的出口先滿出來
            const rim = spill?.rim ?? base - 200;
            floods.push({ origin: x.id, base, rim, links: reach, parts: [...seen].filter((i) => m.parts[i]), spill: spill?.id, delay: why.delay });
            changed = true;
            if (spill) mark(spill.id, 'overflow', { by: x.id, delay: why.delay + 0.75, why: `${nameOf(m, x.id)}堵住，水從最低的出口出來` });
            for (const p of open) if (p !== spill) mark(p.id, 'gurgle', { by: x.id, delay: why.delay + 0.55, why: `${nameOf(m, x.id)}堵住，排不掉` });
          }
          continue;
        }
        // 有方向的（風、電、一件一件的）和循環的：算「健康時到得了、現在到不了」
        if (md.kind === 'power') {
          for (const i of ids) {
            const o = has(i, 'overload');
            if (!o) continue;
            // 往上游找最近的斷路器
            for (let n = i, guard = 0; guard < 50; guard++) {
              if (m.parts[n]?.breaker) { mark(n, 'trip', { by: i, delay: o.delay + 0.5, why: `${nameOf(m, i)}過載，${nameOf(m, n)}跳掉保護` }); break; }
              const up = L.find((l) => l.to === n);
              if (!up) break;
              n = up.from;
            }
          }
        }
        const all = [...L.map((l) => l.id), ...ids];
        const SLOW = md.kind === 'items' ? [...WEAK, 'overload'] : WEAK;      // 顧不來（過載）：前面塞住，後面變慢
        if (md.kind === 'loop') {
          const stop = all.map((i) => [i, first(i, STOP, md.id)]).filter((x) => x[1]).sort((a, b) => a[1].delay - b[1].delay)[0];
          const weak = all.map((i) => [i, first(i, WEAK.filter((s) => s !== 'dirty' && s !== 'ice'), md.id)]).filter((x) => x[1]).sort((a, b) => a[1].delay - b[1].delay)[0];
          const src = stop ?? weak;
          if (src) for (const i of all) if (i !== src[0]) mark(i, stop ? 'starved' : 'weak', { by: src[0], via: md.id, delay: src[1].delay + 0.4, why: `${nameOf(m, src[0])}${STATES[Object.keys(st[src[0]])[0]]}，${md.name ?? md.id}${stop ? '不流了' : '不夠'}` });
          continue;
        }
        const roots = [...ids].filter((i) => m.parts[i]?.source || !L.some((l) => l.to === i));
        const walk = (cut) => {
          const seen = new Set(), q = roots.filter((r) => !cut(r));
          q.forEach((r) => seen.add(r));
          while (q.length) {
            const n = q.pop();
            for (const l of L) {
              if (l.from !== n || cut(l.id) || seen.has(l.id)) continue;
              seen.add(l.id);
              // needs: all 的零件要每一條進來的都到齊（組裝、打包、出餐）
              if (m.parts[l.to]?.needs === 'all' && !L.every((q) => q.to !== l.to || seen.has(q.id))) continue;
              if (!seen.has(l.to) && !cut(l.to)) { seen.add(l.to); q.push(l.to); }
            }
          }
          return seen;
        };
        const full = walk(() => false);
        const now = walk((i) => first(i, STOP, md.id));
        const strong = walk((i) => first(i, [...STOP, ...SLOW], md.id));
        const causes = (list) => all.map((i) => [i, first(i, list, md.id)]).filter((x) => x[1]);
        // 是誰造成的：往上游找最近的原因
        const blame = (i, list) => {
          const c = causes(list), seen = new Set([i]), q = [i];
          while (q.length) {
            const n = q.shift();
            const hit = n !== i && c.find((x) => x[0] === n);
            if (hit) return hit;
            for (const p of m.links[n] ? [m.links[n].from] : L.filter((l) => l.to === n).map((l) => l.id)) if (!seen.has(p)) { seen.add(p); q.push(p); }
          }
          return c[0];
        };
        const steps = (from, to) => {   // 隔幾段，越遠越晚
          let n = 0, set0 = new Set([from]);
          while (!set0.has(to) && n < 12) { n++; for (const l of L) if (set0.has(l.from) || set0.has(l.id)) { set0.add(l.id); set0.add(l.to); } }
          return n;
        };
        for (const i of full) {
          if (!now.has(i) && !first(i, STOP, md.id)) {
            const c = blame(i, STOP);
            if (c) mark(i, md.kind === 'power' ? 'off' : 'starved', { by: c[0], via: md.id, delay: c[1].delay + 0.15 + 0.12 * steps(c[0], i), why: `${nameOf(m, c[0])}${STATES[Object.keys(st[c[0]])[0]]}` });
          } else if (now.has(i) && !strong.has(i) && !first(i, [...STOP, ...SLOW], md.id)) {
            const c = blame(i, SLOW);
            if (c) mark(i, 'weak', { by: c[0], via: md.id, delay: c[1].delay + 0.15 + 0.12 * steps(c[0], i), why: `${nameOf(m, c[0])}${STATES[Object.keys(st[c[0]])[0]]}` });
          }
        }
        if (md.kind === 'items') {
          for (const [i, c] of causes(['block', 'off', 'break', 'overload'])) {
            for (const l of L.filter((q) => q.to === i || q.id === i)) {
              const p = l.id === i ? l.from : l.id;
              mark(p, 'pile', { by: i, via: md.id, delay: c.delay + 0.4, why: `${nameOf(m, i)}${STATES[Object.keys(st[i])[0]]}，前面塞住` });
            }
          }
        }
      }
      for (const r of m.rules) {
        const hit = Object.entries(r.when).map(([id, s]) => [id, has(id, s)]);
        if (!hit.every((h) => h[1])) continue;
        const [by, c] = hit.sort((a, b) => b[1].delay - a[1].delay)[0];
        for (const [id, s] of Object.entries(r.then)) mark(id, s, { by, delay: c.delay + r.after, why: r.why, rule: true, src: r.src });
      }
    }

    // 已經完全沒有了，就不用再說變弱
    for (const s of Object.values(st)) if (s.weak?.by && (s.starved || s.off)) delete s.weak;
    for (let i = chain.length - 1; i >= 0; i--) if (!st[chain[i].id][chain[i].state]) chain.splice(i, 1);

    // 正在用的零件：水往下游流到出口或堵住的地方
    const running = {};
    for (const u of use) {
      for (let n = u, g = 0; g < 50; g++) {
        const l = (m.nodes[n] ?? []).find((q) => q.from === n && q.kind === 'liquid');
        if (!l || running[l.id]) break;
        running[l.id] = true;
        if (has(l.id, 'block')) break;
        n = l.to;
      }
    }
    // 每條線流多少：液體只有在用的時候流；其他平常就在流
    const flow = {};
    for (const l of Object.values(m.links)) {
      const s = st[l.id] ?? {};
      const stopped = STOP.some((x) => s[x]) || s.starved || s.pile;
      const flooded = floods.some((f) => f.links[l.id] !== undefined);
      flow[l.id] = l.kind === 'liquid' ? (running[l.id] && !flooded ? 1 : 0) : stopped ? 0 : WEAK.some((x) => s[x]) ? 0.35 : 1;
    }
    return { st, floods, chain: chain.sort((a, b) => a.delay - b.delay), flow };
  }

  // 用中文講一次推演的結果，給人對照「他講的是不是這樣」
  function explain(m, sol) {
    const given = sol.chain.filter((c) => !c.by), rest = sol.chain.filter((c) => c.by && (m.any(c.id)?.name || (c.state === 'pile' && m.links[c.id])));
    const things = (id) => m.media[m.any(id)?.medium ?? m.nodes[id]?.find((l) => l.kind === 'items')?.medium];      // 一件一件的東西換個說法才像人話
    const say = (c) => {
      const md = things(c.id);
      if (c.state === 'pile' && md) return m.links[c.id] ? `${md.name ?? md.id}塞在${nameOf(m, m.links[c.id].to)}前面` : `${md.name ?? md.id}塞在${nameOf(m, c.id)}`;
      return `${nameOf(m, c.id)}${md?.kind === 'items' && c.by && ITEMS[c.state] ? ITEMS[c.state] : STATES[c.state]}`;
    };
    if (!given.length) return '一切正常';
    return `${given.map(say).join('、')}${rest.length ? ' → ' + [...new Set(rest.map(say))].join(' → ') : '（沒有影響到別的零件）'}`;
  }

  // 沿著線走過去：從 a 到 b 的路線（給帶路的主角用），回傳點
  function route(m, a, b) {
    const at = (id) => { const q = m.any(id); return q?.type === 'link' ? { link: q, nodes: [q.from, q.to] } : { nodes: [id] }; };
    const A = at(a), B = at(b);
    const pin = (q) => q.len * q.pin;
    const cut = (l, s0, s1) => {
      const n = Math.max(2, Math.ceil(Math.abs(s1 - s0) / 8));
      return Array.from({ length: n + 1 }, (_, i) => along(l.pts, lerp(s0, s1, i / n)));
    };
    if (A.link && A.link === B.link) return cut(A.link, 0, pin(A.link));
    const prev = {}, dist = {}, q = [];
    for (const n of A.nodes) { dist[n] = A.link ? (n === A.link.from ? pin(A.link) : A.link.len - pin(A.link)) : 0; q.push(n); }
    while (q.length) {
      q.sort((x, y) => dist[x] - dist[y]);
      const n = q.shift();
      for (const l of m.nodes[n] ?? []) {
        const o = l.from === n ? l.to : l.from, d = dist[n] + l.len;
        if (dist[o] === undefined || d < dist[o]) { dist[o] = d; prev[o] = { l, n }; q.push(o); }
      }
    }
    const goal = B.nodes.filter((n) => dist[n] !== undefined).sort((x, y) => dist[x] + (B.link ? (x === B.link.from ? pin(B.link) : B.link.len - pin(B.link)) : 0) - dist[y] - (B.link ? (y === B.link.from ? pin(B.link) : B.link.len - pin(B.link)) : 0))[0];
    if (!goal) return null;
    const segs = [];
    let n = goal;
    while (prev[n]) { const { l, n: p } = prev[n]; segs.unshift(cut(l, l.from === p ? 0 : l.len, l.from === p ? l.len : 0)); n = p; }
    if (A.link) segs.unshift(cut(A.link, pin(A.link), n === A.link.from ? 0 : A.link.len));
    if (B.link) segs.push(cut(B.link, goal === B.link.from ? 0 : B.link.len, pin(B.link)));
    const out = [];
    for (const p of segs.flat()) { const l = out[out.length - 1], d = l ? Math.hypot(p.x - l.x, p.y - l.y) : 0; if (!l || d > 0.5) out.push({ x: p.x, y: p.y, s: l ? l.s + d : 0 }); }
    return out.length > 1 ? out : null;
  }

  // ── 分鏡：一拍一拍的狀況 → 每一拍的推演結果。每一拍從上一拍的樣子慢慢變過去，render(t) 只看 t ──
  // beat = { t, fault, fix, use, look, say, text, go, check, over, tool }
  function compile(m, beats) {
    let faults = {}, use = [];
    const out = [];
    beats.forEach((b, i) => {
      if (b.fix) for (const id of [].concat(b.fix)) { if (id === 'all') faults = {}; else { faults = { ...faults }; delete faults[id]; } }
      if (b.fault) faults = { ...faults, ...b.fault };
      if (b.use !== undefined) use = [].concat(b.use ?? []).filter(Boolean);
      const same = i && !b.fix && !b.fault && b.use === undefined;
      out.push({ ...b, i, base: same ? out[i - 1].base : i, sol: same ? out[i - 1].sol : solve(m, faults, use) });
    });
    // 講到才發生：後面的拍子才講到（say）的零件，它的結果等講到那一刻才出現，再往後的影響跟著延
    for (const b of out.filter((x) => x.base === x.i && !x.already)) {
      const told = {};
      for (const x of out) if (x.base === b.i && x.i > b.i && x.say && told[x.say] === undefined) told[x.say] = x.t - b.t + 0.25;
      if (!Object.keys(told).length) continue;
      const shift = {}, last = {};       // 一個零件有好幾個結果（先變弱再結冰）：講到的那一刻是最後那個，前面的照原本的間隔往前排
      for (const x of b.sol.chain) if (x.by) last[x.id] = Math.max(last[x.id] ?? 0, x.delay);
      for (const x of b.sol.chain) {     // chain 已照先後排好；原因一定排在結果前面
        const base = x.delay + (x.by ? shift[x.by] ?? 0 : 0), wait = x.by && told[x.id] !== undefined ? Math.max(base, told[x.id] - (last[x.id] - x.delay)) : base;
        shift[x.id] = Math.max(shift[x.id] ?? 0, wait - x.delay);
        b.sol.st[x.id][x.state].delay = wait; x.delay = wait;
      }
      b.sol.chain.sort((p, q) => p.delay - q.delay);
    }
    return out;
  }
  const RISE = 0.95;   // 水位漲上來的秒數
  // 慢慢修好（fix 帶 over 秒數）：動手修的那個零件花這麼久退掉，它害到的別人等它好了才跟著好
  const healing = (b, id) => {
    if (!b.fix || !b.over) return null;
    const ids = [].concat(b.fix);
    return ids.includes('all') || ids.includes(id) ? { wait: 0, dur: b.over } : { wait: b.over, dur: null };
  };
  // 第 k 拍、時間 t 時，某個數值是多少（0–1）；get(sol) 回傳 { v, delay }
  function value(tl, k, t, get, dur = 0.35, id) {
    k = tl[k].base;      // 狀況沒變的拍子，接著同一個變化繼續算
    const now = get(tl[k].sol);
    if (!k && tl[0].already) return now.v;   // 一開場就已經是這個狀況
    if (!k) return now.v ? clamp((t - tl[0].t - now.delay) / dur) * now.v : 0;
    const before = value(tl, k - 1, tl[k].t, get, dur, id);
    if (before === now.v) return now.v;
    const h = now.v < before ? healing(tl[k], id) : null;
    const p = clamp((t - tl[k].t - (now.v > before ? now.delay : h?.wait ?? 0)) / (h?.dur ?? dur));
    return lerp(before, now.v, p);
  }
  const beatAt = (tl, t) => { let k = 0; while (k < tl.length - 1 && tl[k + 1].t <= t + 1e-6) k++; return k; };
  const stateAt = (tl, t, id, s, dur) => value(tl, beatAt(tl, t), t, (sol) => ({ v: sol.st[id]?.[s] ? 1 : 0, delay: sol.st[id]?.[s]?.delay ?? 0 }), dur, id);
  const flowAt = (tl, t, id) => {
    // 第一拍之前就在流的（風、電）不要從 0 開始
    const k = beatAt(tl, t);
    const rec = (j, tt) => {
      j = tl[j].base;
      const v = tl[j].sol.flow[id] ?? 0;
      if (!j && (tl[0].already || v >= 1 || !tl[0].sol.st[id])) return v;
      const before = j ? rec(j - 1, tl[j].t) : 1, wait = v > before && tl[j].fix && tl[j].over ? tl[j].over : 0;      // 慢慢修好的，好了才開始流
      const p = clamp((tt - tl[j].t - wait - (tl[j].sol.st[id] && v < 1 ? Math.min(...Object.values(tl[j].sol.st[id]).map((x) => x.delay)) : 0)) / 0.4);
      return lerp(before, v, p);      // 第一拍才出事的，出事之前照常在流
    };
    return rec(k, t);
  };
  // 這個狀況已經多久了（秒）；還沒發生是 0。堆積會越積越多靠這個
  const sinceAt = (tl, t, id, s) => {
    let k = tl[beatAt(tl, t)].base;
    if (!tl[k].sol.st[id]?.[s]) return 0;
    while (k && tl[tl[k - 1].base].sol.st[id]?.[s]) k = tl[k - 1].base;
    return Math.max(0, t - tl[k].t - tl[k].sol.st[id][s].delay) + (!k && tl[0].already ? 3 : 0);
  };
  const floodAt = (tl, t, origin) => value(tl, beatAt(tl, t), t, (sol) => { const f = sol.floods.find((x) => x.origin === origin); return { v: f ? 1 : 0, delay: f?.delay ?? 0 }; }, RISE, origin);
  const floodOf = (tl, origin) => tl.map((b) => b.sol.floods.find((f) => f.origin === origin)).find(Boolean);

  globalThis.SCENE = { STATES, KINDS, sample, along, standing, build, solve, explain, route, compile, stateAt, sinceAt, flowAt, floodAt, floodOf, beatAt, nameOf, pinOf, clamp, lerp, lengthOf };
})();
