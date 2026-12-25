import { describe, expect, it } from 'vitest';
// @ts-expect-error kit 是純 JS 模組（沒有型別）
import { FINISH, MOTION, beatProblems, listModels, loadModel, lookFor, modelProblems, snapCuts, thinSfx, timing } from '../../kit/render-scene.mjs';

import { sourceFrames } from '../../kit/person.mjs';

const S = (globalThis as any).SCENE;
const ART = { box: { box: [-50, -50, 50, 50], draw: [{ rect: [-50, -50, 100, 100], fill: 'body' }] } };
const states = (sol: any) => Object.fromEntries(Object.entries(sol.st).map(([id, s]: any) => [id, Object.keys(s)]));
const model = (id: string) => S.build(loadModel(id).raw, {});

// 測試用的小模型：電、一件一件的東西（引擎不能只會水和風）
const POWER = {
  id: 'p', name: '電', say: ['跳電'], media: { e: { kind: 'power', name: '電' } }, art: ART,
  parts: { panel: { name: '總開關', at: [0, 0], art: 'box' }, br: { name: '無熔絲開關', at: [200, 0], art: 'box', breaker: true }, kettle: { name: '快煮壺', at: [400, 0], art: 'box' }, oven: { name: '烤箱', at: [400, 200], art: 'box' }, light: { name: '電燈', at: [200, 400], art: 'box' } },
  links: { a: { from: 'panel', to: 'br', medium: 'e' }, b: { from: 'br', to: 'kettle', medium: 'e' }, c: { from: 'br', to: 'oven', medium: 'e' }, d: { from: 'panel', to: 'light', medium: 'e' } },
};
const ITEMS = {
  id: 'i', name: '出貨', say: ['訂單'], media: { o: { kind: 'items', name: '訂單' } }, art: ART,
  parts: { shop: { name: '接單', at: [0, 0], art: 'box' }, pick: { name: '撿貨', at: [300, 0], art: 'box' }, ship: { name: '出貨', at: [600, 0], art: 'box' } },
  links: { x: { from: 'shop', to: 'pick', medium: 'o' }, y: { from: 'pick', to: 'ship', medium: 'o' } },
};

describe('情境引擎的推演（kit/scene/solve.js）', () => {
  it('範例模型都沒有寫錯', () => {
    const own = listModels().filter((m: any) => !m.mine);
    expect(own.map((m: any) => m.id).sort()).toEqual(['aircon-leak', 'bath-drain']);
    for (const m of own) expect(modelProblems(loadModel(m.file).raw), m.id).toEqual([]);
  });

  it('水：堵在自己的管子只影響自己；堵在共用的，最低的出口滿出來，其他排不掉', () => {
    const m = model('bath-drain');
    expect(states(S.solve(m, { trap: 'block' }))).toEqual({ trap: ['block'], floor: ['overflow'] });
    expect(states(S.solve(m, { main: 'block' }))).toEqual({ main: ['block'], floor: ['overflow'], sink: ['gurgle'], toilet: ['gurgle'] });
  });

  it('存水彎平常就有水，直管沒有', () => {
    const m = model('bath-drain');
    expect(Object.values(m.links).filter((l: any) => l.seal.length).map((l: any) => l.id)).toEqual(['trap']);
  });

  it('冷氣：風變弱不會讓冷媒變弱；冷排結冰才滴水', () => {
    const st = states(S.solve(model('aircon-leak'), { filter: 'dirty' }));
    expect(st.coil).toEqual(['weak', 'ice']);
    expect(st.pan).toEqual(['overflow']);
    expect(st.cold_pipe).toBeUndefined();
    expect(st.outdoor).toBeUndefined();
  });

  it('染色：規則把染色一路帶到下游；水位過高不會被當成堵住', () => {
    const m = S.build({
      id: 'd', name: '測漏', say: ['測漏'], media: { w: { kind: 'liquid', name: '水' } }, art: ART,
      parts: { tank: { name: '水箱', at: [0, 0], art: 'box' }, seal: { name: '墊片', at: [0, 60], art: 'box', rim: 0 }, bowl: { name: '下面', at: [300, 300], art: 'box' } },
      links: { duct: { from: 'seal', to: 'bowl', medium: 'w' }, drip: { from: 'seal', to: 'bowl', via: [[300, 60]], medium: 'w', look: 'drip' } },
      rules: [{ when: { tank: 'dye', seal: 'worn' }, then: { duct: 'dye' }, why: '墊片壞了會漏', src: 'known' }, { when: { duct: 'dye' }, then: { bowl: 'dye' }, why: '流下去', src: 'known' }],
    });
    expect(m.bad).toEqual([]);
    expect(states(S.solve(m, { tank: 'dye' }))).toEqual({ tank: ['dye'] });
    const sol = S.solve(m, { tank: 'dye', seal: 'worn' });
    expect(states(sol)).toMatchObject({ duct: ['dye'], bowl: ['dye'] });
    expect(sol.st.bowl.dye.delay).toBeGreaterThan(sol.st.duct.dye.delay);
    expect(S.solve(m, { tank: 'high' }).floods).toEqual([]);
  });

  it('冷媒漏了，整個循環都不夠；排水管堵住只有水盤滿', () => {
    const m = model('aircon-leak');
    expect(states(S.solve(m, { cold_pipe: 'leak' }))).toMatchObject({ outdoor: ['weak'], back_pipe: ['weak'], pan: ['overflow'] });
    expect(states(S.solve(m, { hose: 'block' }))).toEqual({ hose: ['block'], pan: ['overflow'] });
  });

  it('電：過載跳最近的開關，同一個開關後面的都沒電，別的迴路不受影響', () => {
    const st = states(S.solve(S.build(POWER), { kettle: 'overload' }));
    expect(st.br).toEqual(['trip']);
    expect(st.oven).toEqual(['off']);
    expect(st.light).toBeUndefined();
    expect(st.panel).toBeUndefined();
  });

  it('沒電會讓別種流動停下來', () => {
    const m = S.build({ ...POWER, media: { ...POWER.media, air: { kind: 'flow', name: '風' } }, parts: { ...POWER.parts, vent: { name: '出風口', at: [700, 0], art: 'box' } }, links: { ...POWER.links, w: { from: 'oven', to: 'vent', medium: 'air' } } });
    expect(states(S.solve(m, { br: 'off' })).vent).toEqual(['starved']);
  });

  it('一件一件的：卡住的前面會堆起來，後面沒東西來', () => {
    const st = states(S.solve(S.build(ITEMS), { pick: 'block' }));
    expect(st.x).toEqual(['pile']);
    expect(st.ship).toEqual(['starved']);
    expect(st.shop).toBeUndefined();
  });

  it('顧不來（過載）：前面塞住、後面變慢；要到齊才能做的，少一邊就停', () => {
    const line = (needs?: string) => S.build({ ...ITEMS, parts: { ...ITEMS.parts, drink: { name: '飲料', at: [300, 300], art: 'box' }, ship: { ...ITEMS.parts.ship, needs } }, links: { ...ITEMS.links, d1: { from: 'shop', to: 'drink', medium: 'o' }, d2: { from: 'drink', to: 'ship', medium: 'o' } } });
    const slow = states(S.solve(line('all'), { pick: 'overload' }));
    expect(slow.x).toEqual(['pile']);
    expect(slow.ship).toEqual(['weak']);
    expect(states(S.solve(line(), { pick: 'block' })).ship).toBeUndefined();
    expect(states(S.solve(line('all'), { pick: 'block' })).ship).toEqual(['starved']);
  });

  it('規則指定的「沒東西來」會再往下傳，而且不會又說它變弱', () => {
    const m = S.build({ ...ITEMS, rules: [{ when: { shop: 'overload' }, then: { pick: 'starved' }, why: '測試', src: 'said' }] });
    const st = states(S.solve(m, { shop: 'overload' }));
    expect(st.pick).toEqual(['starved']);
    expect(st.ship).toEqual(['starved']);
  });

  it('推演的文字：沒取名的線塞住也講得出來，同一件事只講一次', () => {
    const m = S.build(ITEMS);
    expect(S.explain(m, S.solve(m, { pick: 'overload' }))).toBe('撿貨過載 → 出貨變慢 → 訂單塞在撿貨前面');
  });

  it('第一拍才出事的，出事之前照常在流；一開場就這樣的沒有這段', () => {
    const m = S.build(ITEMS), beats = [{ t: 0, fault: { pick: 'block' } }, { t: 3, say: 'x' }];
    expect(S.flowAt(S.compile(m, beats), 1, 'x')).toBe(1);
    expect(S.flowAt(S.compile(m, beats), 5, 'x')).toBe(0);
    expect(S.flowAt(S.compile(m, [{ ...beats[0], already: true }]), 0, 'x')).toBe(0);
  });

  it('堆積越久越多（算得出已經多久）', () => {
    const tl = S.compile(S.build(ITEMS), [{ t: 1, fault: { pick: 'block' } }, { t: 4, look: 'all' }]);
    const d = tl[0].sol.st.x.pile.delay;
    expect(S.sinceAt(tl, 0.5, 'x', 'pile')).toBe(0);
    expect(S.sinceAt(tl, 5, 'x', 'pile')).toBeCloseTo(4 - d);
  });

  it('講到才發生：後面才講到的零件，結果等講到那一刻；沒講的照自然的先後', () => {
    const m = model('aircon-leak');
    const at = (tl: any) => tl[0].sol.st.pan.overflow.delay;
    const plain = S.compile(m, [{ t: 0, fault: { filter: 'dirty' } }]);
    const told = S.compile(m, [{ t: 0, fault: { filter: 'dirty' } }, { t: 3, say: 'coil' }, { t: 6, say: 'pan' }]);
    expect(at(plain)).toBeLessThan(3);
    expect(told[0].sol.st.coil.ice.delay).toBeCloseTo(3.25);
    expect(at(told)).toBeCloseTo(6.25);
    expect(S.stateAt(told, 5, 'pan', 'overflow')).toBe(0);
    expect(S.stateAt(told, 7, 'pan', 'overflow')).toBe(1);
  });

  it('修好之後退回去；同一個時間不管從哪裡開始算都一樣（平行算圖要靠這個）', () => {
    const tl = S.compile(model('bath-drain'), [{ t: 0, fault: { trap: 'block' }, already: true }, { t: 2, fix: 'all' }]);
    expect(S.stateAt(tl, 0, 'floor', 'overflow')).toBe(1);
    expect(S.stateAt(tl, 4, 'floor', 'overflow')).toBe(0);
    expect(S.stateAt(tl, 2.1, 'floor', 'overflow')).toBe(S.stateAt(tl, 2.1, 'floor', 'overflow'));
  });
});

describe('模型和分鏡寫錯時（kit/render-scene.mjs）', () => {
  it('慢慢修好（fix 帶 over）：動手修的那個慢慢退，它害到的等它好了才好；沒寫 over 的照舊', () => {
    const m = model('bath-drain'), at = (over?: number) => S.compile(m, [{ t: 0, fault: { main: 'block' }, already: true }, { t: 2, fix: 'main', over }]);
    const slow = at(1), fast = at();
    expect(S.stateAt(slow, 2.5, 'main', 'block')).toBeCloseTo(0.5);
    expect(S.stateAt(slow, 2.9, 'sink', 'gurgle')).toBe(1);
    expect(S.stateAt(slow, 3.5, 'sink', 'gurgle')).toBe(0);
    expect(S.stateAt(fast, 2.5, 'main', 'block')).toBe(0);
    expect(S.stateAt(fast, 2.5, 'sink', 'gurgle')).toBe(0);
  });

  it('工具（tool）：零件、圖、欄位寫錯都講得出來', () => {
    const m = model('bath-drain'), raw = { name: 'x', art: { dryer: {} } }, bad = (tool: any) => beatProblems(m, [{ tool }], raw);
    expect(bad({ art: 'dryer', at: 'floor', blow: 'accent' })).toEqual([]);
    expect(bad({ art: 'dryer', at: 'nowhere' })[0]).toContain('nowhere');
    expect(bad({ art: 'saw', at: 'floor' })[0]).toContain('saw');
    expect(bad({ art: 'dryer', at: 'floor', size: 2 })[0]).toContain('size');
    expect(beatProblems(m, [{ tool: false }], raw)).toEqual([]);
  });

  it('講得出哪裡錯', () => {
    const bad = modelProblems({ id: 'x', name: 'x', media: { w: { kind: 'steam' } }, parts: { a: { name: 'A', at: [0, 0], art: 'nope' } }, links: { l: { from: 'a', to: 'b', medium: 'q' } }, rules: [{ when: { a: 'boom' }, then: { a: 'ice' } }] }, {}).join('\n');
    for (const s of ['steam', '不存在的「b」', '「q」沒有寫在 media', 'boom', '沒有這張圖', '沒寫 why', '沒寫 src', '沒寫 say']) expect(bad).toContain(s);
  });

  it('分鏡的欄位、零件、狀態都對照模型', () => {
    const m = model('bath-drain');
    expect(beatProblems(m, [{ at: 0, fault: { trap: { block: 'hair' } }, look: 'all', say: 'trap' }], { name: 'x' })).toEqual([]);
    const bad = beatProblems(m, [{ at: 0, zoomm: 2, look: 'bathtub', fault: { trap: 'explode' } }], { name: 'x' }).join('\n');
    for (const s of ['zoomm', 'bathtub', 'explode']) expect(bad).toContain(s);
  });
});

describe('分鏡的時間', () => {
  const words = ['如果', '只有', '排水孔', '倒灌', '先看', '排水孔'].map((text, i) => ({ id: `W${i}`, text, start: 30 + i * 15, end: 44 + i * 15, until: 45 + i * 15 }));
  it('照講到的字往後找，同一個詞第二次出現算第二次', () => {
    const r = timing({ span: ['W1', 'W5'], beats: [{ at: '只有' }, { at: '排水孔' }, { at: '排水孔' }] }, words, 30);
    expect(r.start).toBeCloseTo(1.5);
    expect(r.seconds).toBeCloseTo(2.5);
    expect(r.beats.map((b: any) => b.t)).toEqual([0, 0.5, 2]);
  });
  it('找不到的字、剪掉的字、順序錯都擋', () => {
    expect(() => timing({ span: ['W1', 'W5'], beats: [{ at: '馬桶' }] }, words, 30)).toThrow('馬桶');
    expect(() => timing({ span: ['W1', 'W99'], beats: [{ at: '只有' }] }, words, 30)).toThrow('W99');
    expect(() => timing({ span: ['W0', 'W5'], beats: [{ at: '先看' }, { at: 0.2 }] }, words, 30)).toThrow('比前一拍早');
    expect(() => timing({ seconds: 3, beats: [{ at: '只有' }] }, [], 30)).toThrow('沒有逐字稿');
  });
});

describe('和主軌的剪接對齊', () => {
  const seg = [{ src: 'a', from: 0, duration: 100, trimBefore: 10 }, { src: 'a', from: 100, duration: 60, trimBefore: 200 }, { src: 'b', from: 160, duration: 90, trimBefore: 0, playbackRate: 2 }];
  it('頭尾離剪接點很近就貼齊，講到字的拍子跟著平移，寫秒數的不動', () => {
    const r = snapCuts({ start: 102 / 30, seconds: 60 / 30, words: [], beats: [{ at: '甲', t: 0 }, { at: '乙', t: 1 }, { at: 1.5, t: 1.5 }] }, seg, 30);
    expect(r.start * 30).toBeCloseTo(100);
    expect((r.start + r.seconds) * 30).toBeCloseTo(160);
    expect(r.beats.map((b: any) => Math.round(b.t * 30))).toEqual([0, 32, 45]);
    expect(r.shift * 30).toBeCloseTo(-2);
  });
  it('離剪接點遠就照字的時間', () => {
    const r = snapCuts({ start: 1, seconds: 1.5, words: [], beats: [{ at: '甲', t: 0 }] }, seg, 30);
    expect([r.start, r.seconds]).toEqual([1, 1.5]);
  });
  it('成片的每一格對到素材的哪一格（跨剪接點、變速）', () => {
    expect(sourceFrames(seg, 90, 80)).toEqual([
      { src: 'a', at: 0, count: 10, frame: 100, rate: 1 },
      { src: 'a', at: 10, count: 60, frame: 200, rate: 1 },
      { src: 'b', at: 70, count: 10, frame: 0, rate: 2 },
    ]);
  });
});

describe('長相和音效', () => {
  it('同一個品牌每次一樣，都在可用的清單裡', () => {
    const a = lookFor('framed-talk'), b = lookFor('framed-talk');
    expect(a).toEqual(b);
    expect(FINISH).toContain(a.finish);
    expect(MOTION).toContain(a.motion);
    expect(() => lookFor(null, { finish: 'glitter' })).toThrow('glitter');
  });
  it('太密的音效只留重要的', () => {
    expect(thinSfx([{ t: 1, role: 'pop' }, { t: 1.4, role: 'notify' }, { t: 3, role: 'pop' }, { t: 3.2, role: 'pop' }])).toEqual([{ t: 1.4, role: 'notify' }, { t: 3, role: 'pop' }]);
  });
});
