import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { effectSettings } from '../src/model/effects.ts';
import { timelineDuration } from '../src/model/ops.ts';
import { buildStages, countiesOf, parseStage, STAGE_ART_IDS } from '../src/model/stage.ts';
import type { StageFace, StageLook } from '../src/remotion/stage/engine.ts';
import { createStage, STAGE_WALL, stageTones } from '../src/remotion/stage/engine.ts';
import { fixture } from './fixture.ts';

const look: StageLook = { base: '#25264A', accent: '#F6D164', alert: '#FF7A59', paper: '#FFFFFF', family: 'x' };

describe('示意動畫', () => {
  it('地名：縣市、區域、臺和台都認得，亂寫的不認', () => {
    expect(countiesOf('臺中')).toEqual(['台中市']);
    expect(countiesOf('新竹')).toEqual(['新竹市', '新竹縣']);
    expect(countiesOf('中彰投')).toHaveLength(3);
    expect(countiesOf('全台灣')).toHaveLength(22);
    expect(countiesOf('火星')).toEqual([]);
  });
  it('寫錯會說要改什麼', () => {
    const { t } = fixture(), s = t.sentences[0]!, [a, b] = [t.words[s.from]!.id, t.words[s.from + 1]!.id], other = t.words[t.sentences[2]!.from]!.id;
    const bad = (x: Record<string, unknown>, why: RegExp) => expect(() => parseStage({ word: s.id, ...x }, [t], 'G1')).toThrow(why);
    bad({ kind: 'maps', items: [] }, /map（台灣地圖）/);
    bad({ kind: 'map', items: [{ word: a, art: 'house' }] }, /第一項要寫 place/);
    bad({ kind: 'map', items: [{ word: a, place: '火星' }] }, /不認得/);
    bad({ kind: 'list', items: [{ word: a, art: 'house', text: '家' }] }, /2–6 項/);
    bad({ kind: 'list', items: [{ word: a, art: 'house', text: '家' }, { word: other, art: 'shop', text: '店' }] }, /不在這一段裡/);
    bad({ kind: 'change', items: [{ word: a, art: 'paper' }, { word: b, art: 'paper' }] }, /不能一樣/);
    bad({ kind: 'flow', items: [{ word: a, art: 'cat', text: '貓' }, { word: b, art: 'shop', text: '店' }] }, /沒有。可用/);
  });
  it('跟著字走：前面剪掉東西，動畫跟著提早；整段剪掉就不出現，並說明', () => {
    const { p, t } = fixture(), s = t.sentences[2]!, w = t.words;
    const items = [{ word: w[s.from]!.id, art: 'house', text: '家' }, { word: w[s.from + 2]!.id, art: 'shop', text: '店' }];
    const on = applyOp(p, [t], 'effects', { stages: [{ word: s.id, kind: 'list', items }] }, 'claude').project, a = buildStages(on, [t]).spans[0]!;
    expect(a.items[1]!.at).toBeGreaterThan(a.items[0]!.at);
    const cut = applyOp(on, [t], 'cut', { remove: [t.sentences[0]!.id] }, 'claude').project, b = buildStages(cut, [t]).spans[0]!;
    expect(a.start - b.start).toBeGreaterThan(0);
    expect(b.items[1]!.at).toBe(a.items[1]!.at);
    const gone = buildStages(applyOp(on, [t], 'cut', { remove: [s.id] }, 'claude').project, [t]);
    expect(gone.spans).toEqual([]);
    expect(gone.issues[0]).toMatch(/剪掉/);
    // 一樣的內容再給一次不算修改；給空的就拿掉
    expect(applyOp(on, [t], 'effects', { stages: [{ word: s.id, kind: 'list', items }] }, 'claude').changed).toBe(false);
    expect(effectSettings(applyOp(on, [t], 'effects', { stages: [] }, 'claude').project).stages).toBeUndefined();
  });
  it('不會超出影片；太短會提醒', () => {
    const { p, t } = fixture(), s = t.sentences.at(-1)!, q = applyOp(p, [t], 'remove_silence', { maxGapMs: 250 }, 'claude').project;
    const r = buildStages(applyOp(q, [t], 'effects', { stages: [{ word: t.words[s.to - 1]!.id, kind: 'pile', items: [{ word: t.words[s.to - 1]!.id, art: 'box' }] }] }, 'claude').project, [t]);
    expect(r.spans[0]!.end).toBeLessThanOrEqual(timelineDuration(q));
    expect(r.issues.join()).toMatch(/來不及看懂/);
  });
  it('人：第一格是原本的畫面，之後縮小站在牆後面；內容不會壓到頭', () => {
    for (const kind of ['map', 'list', 'grow'] as const) for (const face of [null, { x: 0.53, y: 0.54, h: 0.28 }, { x: 0.3, y: 0.3, h: 0.12 }, { x: 0.6, y: 0.45, h: 0.5 }] as StageFace[]) {
      const s = createStage({ id: 'G1', start: 0, end: 120, kind, cut: true, face, items: [{ at: 0, art: 'house', text: '家', counties: ['台中市'] }] }, look), a = s.person(0), z = s.person(60);
      expect([a.x, a.y, a.z, a.k]).toEqual([0, 0, 1, 0]);
      expect(z.r).toBeNull();
      expect(z.y + 1920 * z.z).toBeGreaterThan(STAGE_WALL);
      expect(z.z).toBeGreaterThan(0.3);
      expect(z.z).toBeLessThan(1.2);
      if (face && kind !== 'map') expect(s.area.y + s.area.h).toBeLessThanOrEqual(Math.max(s.hair, 720));
    }
  });
  it('不是在剪接點結束的：最後收回原本的畫面', () => {
    const s = createStage({ id: 'G1', start: 0, end: 120, kind: 'pile', cut: false, face: null, items: [{ at: 0, art: 'box' }] }, look);
    expect(s.person(119).z).toBeGreaterThan(0.97);
  });
  it('色票跟著品牌走，每張插圖都有說明', () => {
    expect(stageTones(look).sun).toBe('#F6D164');
    expect(stageTones({ ...look, accent: '#204080' }).sun).not.toBe('#204080');
    expect(STAGE_ART_IDS.length).toBeGreaterThan(35);
  });
});
