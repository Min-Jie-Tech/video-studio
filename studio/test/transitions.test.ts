import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { buildTransitions } from '../src/model/effects.ts';
import { fixture } from './fixture.ts';

// fixture（fps 100）去停頓後：c1 [0,90)、c2 [90,210)、c3 [210,380)（時間軸）
function silenced() {
  const { p, t } = fixture();
  return { p: applyOp(p, [t], 'remove_silence', {}, 'claude').project, t };
}

describe('切點轉場', () => {
  it('掛在切點後面的片段；換類型會取代；片段被刪就消失', () => {
    const { p, t } = silenced();
    let q = applyOp(p, [t], 'effects', { addTransitions: [{ clip: 'c2', type: 'flash' }, { clip: 'c3', type: 'whip', frames: 12 }] }, 'claude').project;
    expect(buildTransitions(q)).toEqual([
      { clip: 'c2', type: 'flash', at: 90, frames: 8 },
      { clip: 'c3', type: 'whip', at: 210, frames: 12 },
    ]);
    q = applyOp(q, [t], 'effects', { addTransitions: [{ clip: 'c2', type: 'zoom' }] }, 'you').project;
    expect(buildTransitions(q).map((x) => x.type)).toEqual(['whip', 'zoom']);
    q = applyOp(q, [t], 'clip_delete', { clip: 'c3' }, 'you').project;
    expect(buildTransitions(q).map((x) => x.clip)).toEqual(['c2']);
  });

  it('第一段前面沒有切點、未知類型、移除不存在的轉場都會被擋', () => {
    const { p, t } = silenced();
    expect(() => applyOp(p, [t], 'effects', { addTransitions: [{ clip: 'c1', type: 'flash' }] }, 'you')).toThrow(/第一段/);
    expect(() => applyOp(p, [t], 'effects', { addTransitions: [{ clip: 'c2', type: 'spin' }] }, 'you')).toThrow(/轉場只能是/);
    expect(() => applyOp(p, [t], 'effects', { removeTransitions: ['c2'] }, 'you')).toThrow(/沒有轉場/);
  });

  it('顆粒與暗角 0–1，0 或 null 移除', () => {
    const { p, t } = silenced();
    let q = applyOp(p, [t], 'effects', { grain: 0.4, vignette: 0.6 }, 'you').project;
    expect(q.effects).toMatchObject({ grain: 0.4, vignette: 0.6 });
    q = applyOp(q, [t], 'effects', { grain: 0 }, 'you').project;
    expect(q.effects!.grain).toBeUndefined();
    expect(() => applyOp(p, [t], 'effects', { vignette: 2 }, 'you')).toThrow(/0 到 1/);
  });
});
