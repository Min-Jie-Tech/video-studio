import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { anchorSpec, pickSfxVariants, planAutoSfx, type SfxCandidate } from '../src/model/sfx.ts';
import type { Project, Transcript } from '../src/model/types.ts';
import { fixture } from './fixture.ts';

// fixture（fps 100，10 秒）：大家 好。｜今天 來 聊｜嗯 那 個 AI tools
function setup(): { p: Project; t: Transcript } {
  const { p, t } = fixture();
  let q = applyOp(p, [t], 'tracks', { add: [{ role: 'title' }, { role: 'sfx' }] }, 'claude').project;
  q = applyOp(q, [t], 'items', {
    add: [
      { track: 'T2', at: 'start', text: '開頭', template: 'hook' },
      { track: 'T2', at: 'W00003', text: '今天的主題', template: 'title' },
    ],
  }, 'claude').project;
  q = applyOp(q, [t], 'effects', { addPops: [{ word: 'W00009-W00010' }] }, 'claude').project;
  return { p: q, t };
}

describe('自動配音效', () => {
  it('hook、標題、爆字各配一個；附近已經有音效的位置跳過', () => {
    const { p, t } = setup();
    const q = applyOp(p, [t], 'items', { add: [{ track: 'A2', at: 'W00003', src: 'lib:sfx/x.wav', offsetMs: -200 }] }, 'claude').project;
    const plan = planAutoSfx(q, [t], { kinds: ['hook', 'title', 'pop'], maxPerMinute: 60 });
    expect(plan.map((x) => [x.kind, x.at, x.frame])).toEqual([
      ['hook', 'start', 0],
      ['pop', 'W00009', 410],
    ]);
  });

  it('依每分鐘上限控制數量，hook 優先', () => {
    const { p, t } = setup();
    // 10 秒 × 每分鐘 6 個 → 最多 1 個
    expect(planAutoSfx(p, [t], { kinds: ['hook', 'title', 'pop'], maxPerMinute: 6 }).map((x) => x.kind)).toEqual(['hook']);
  });

  it('只選指定種類；爆字的字被剪掉就不配', () => {
    const { p, t } = setup();
    expect(planAutoSfx(p, [t], { kinds: ['pop'], maxPerMinute: 60 }).map((x) => x.label)).toEqual(['爆字 X1']);
    const q = applyOp(p, [t], 'cut', { remove: ['W00009'] }, 'claude').project;
    expect(planAutoSfx(q, [t], { kinds: ['pop'], maxPerMinute: 60 })).toEqual([]);
  });

  it('錨點轉回工具參數', () => {
    expect(anchorSpec({ type: 'word', word: 'W00003', offset: -20 }, 100)).toEqual({ at: 'W00003', offsetMs: -200 });
    expect(anchorSpec({ type: 'start' }, 30)).toEqual({ at: 'start' });
    expect(anchorSpec({ type: 'time', frame: 90 }, 30)).toEqual({ at: '90' });
  });

  it('點擊：每次都配、不算每分鐘上限，同一格已有音效就不重複', () => {
    const { p, t } = setup();
    const q = applyOp(p, [t], 'items', { add: [{ track: 'A2', at: '2s', src: 'lib:sfx/x.wav' }] }, 'claude').project;
    const plan = planAutoSfx(q, [t], { kinds: ['tap'], maxPerMinute: 1, taps: [1, 2, 3.004, 3] });
    expect(plan.map((x) => [x.kind, x.at, x.frame])).toEqual([
      ['tap', '1.000s', 100],
      ['tap', '3.000s', 300],
    ]);
  });
});

describe('音效事件表（cues）', () => {
  it('照用途排、同一格已有音效或同用途重複就跳過、不算每分鐘上限', () => {
    const { p, t } = setup();
    const q = applyOp(p, [t], 'items', { add: [{ track: 'A2', at: '2s', src: 'lib:sfx/x.wav' }] }, 'claude').project;
    const plan = planAutoSfx(q, [t], {
      kinds: ['cue'],
      maxPerMinute: 1,
      cues: [{ t: 1, role: 'whoosh' }, { t: 2, role: 'pop' }, { t: 3, role: 'pop' }, { t: 3.005, role: 'pop' }, { t: 3, role: 'whoosh' }, { t: -1, role: 'pop' }, { t: 4, role: '' }],
    });
    expect(plan.map((x) => [x.kind, x.role, x.at])).toEqual([
      ['cue', 'whoosh', '1.000s'],
      ['cue', 'pop', '3.000s'],
      ['cue', 'whoosh', '3.000s'],
    ]);
  });

  it('cue 的用途轉成 role: 設定從素材庫挑', () => {
    const picks = pickSfxVariants(['role:ding', 'role:tap'], [{ id: 'lib:sfx/ding.wav', roles: ['ding'], signature: true }, { id: 'lib:sfx/tap.wav', roles: ['tap'] }]);
    expect(picks.map((x) => x.src)).toEqual(['lib:sfx/ding.wav', 'lib:sfx/tap.wav']);
  });
});

describe('音效變體', () => {
  const pool: SfxCandidate[] = [
    { id: 'lib:sfx/tap-b.wav', roles: ['tap'] },
    { id: 'lib:sfx/tap-a.wav', roles: ['tap'] },
    { id: 'lib:sfx/tap-c.wav', roles: ['tap'] },
    { id: 'lib:sfx/test-pop.wav', roles: ['tap', 'pop'], unpublishable: true },
    { id: 'lib:sfx/ding.wav', roles: ['ding'], signature: true },
  ];

  it('同用途輪流用、不連續重複，不挑不可發布的測試音', () => {
    const picks = pickSfxVariants(Array(5).fill('role:tap'), pool);
    expect(picks.map((x) => x.src)).toEqual(['lib:sfx/tap-a.wav', 'lib:sfx/tap-b.wav', 'lib:sfx/tap-c.wav', 'lib:sfx/tap-a.wav', 'lib:sfx/tap-b.wav']);
    expect(picks.every((x) => !x.warn)).toBe(true);
  });

  it('只有測試音時照用但警告；沒有這個用途就回報', () => {
    const picks = pickSfxVariants(['role:pop', 'role:pop', 'role:riser'], pool);
    expect(picks.map((x) => x.src)).toEqual(['lib:sfx/test-pop.wav', 'lib:sfx/test-pop.wav', '']);
    expect(picks.map((x) => Boolean(x.warn))).toEqual([true, true, true]);
  });

  it('招牌音每次一樣、沒有音量變化；一般音有固定序列的音量變化', () => {
    const sig = pickSfxVariants(['role:ding', 'role:ding'], pool, 1.5);
    expect(sig.map((x) => [x.src, x.jitterDb])).toEqual([['lib:sfx/ding.wav', 0], ['lib:sfx/ding.wav', 0]]);
    const taps = pickSfxVariants(Array(3).fill('role:tap'), pool, 1.5);
    expect(taps.map((x) => x.jitterDb)).toEqual([0, -1.5, 0.9]);
    expect(pickSfxVariants(Array(3).fill('role:tap'), pool, 1.5)).toEqual(taps);
  });

  it('指定檔案就照用；指定到測試音會警告', () => {
    const picks = pickSfxVariants(['lib:sfx/tap-a.wav', 'lib:sfx/test-pop.wav'], pool, 1.5);
    expect(picks.map((x) => [x.src, x.jitterDb, Boolean(x.warn)])).toEqual([['lib:sfx/tap-a.wav', 0, false], ['lib:sfx/test-pop.wav', 0, true]]);
  });
});
