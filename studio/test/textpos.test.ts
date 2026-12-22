import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { trackLines } from '../src/model/tracks.ts';
import type { Project } from '../src/model/types.ts';
import { fixture } from './fixture.ts';

describe('字卡位置與大小', () => {
  const setup = () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'tracks', { add: [{ role: 'title' }] }, 'claude').project;
    const track = q.layers![0]!.id;
    q = applyOp(q, [t], 'items', { add: [{ track, at: 'W00001', text: '重點', template: 'title' }] }, 'claude').project;
    return { q, t, item: q.layers![0]!.items[0]!.id };
  };
  const itemOf = (q: Project) => q.layers![0]!.items[0]!;

  it('設定中心點和大小，Claude 讀得到；設 null／1 回到範本', () => {
    const { q, t, item } = setup();
    let r = applyOp(q, [t], 'items', { update: [{ item, pos: { x: 0.31234567, y: 0.8 }, scale: 1.4 }] }, 'you').project;
    expect(itemOf(r).pos).toEqual({ x: 0.3123, y: 0.8 });
    expect(itemOf(r).scale).toBe(1.4);
    expect(trackLines(r, [t]).join('\n')).toContain('位置 (0.3123, 0.8)、大小 ×1.4');
    r = applyOp(r, [t], 'items', { update: [{ item, pos: null, scale: 1 }] }, 'you').project;
    expect(itemOf(r).pos).toBeUndefined();
    expect(itemOf(r).scale).toBeUndefined();
  });

  it('超出畫面或大小不合理時說明怎麼給', () => {
    const { q, t, item } = setup();
    expect(() => applyOp(q, [t], 'items', { update: [{ item, pos: { x: 1.2, y: 0.5 } }] }, 'you')).toThrow('pos 要有 x、y');
    expect(() => applyOp(q, [t], 'items', { update: [{ item, scale: 5 }] }, 'you')).toThrow('scale 要在 0.3 到 3 之間');
  });
});
