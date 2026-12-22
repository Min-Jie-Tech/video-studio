import { describe, expect, it } from 'vitest';
import { buildCaptionPages } from '../src/model/captions.ts';
import { applyOp } from '../src/model/dispatch.ts';
import { layout, sourceToTimeline, timelineDuration, timelineToSource } from '../src/model/ops.ts';
import { resolveItems } from '../src/model/tracks.ts';
import { fixture } from './fixture.ts';

// fixture（fps 100）：一個片段 c1 = 素材 [0, 1000)
describe('變速', () => {
  it('2 倍速：時間軸長度減半，位置換算跟著改', () => {
    const { p, t } = fixture();
    const q = applyOp(p, [t], 'clip_speed', { clip: 'c1', speed: 2 }, 'you').project;
    expect(timelineDuration(q)).toBe(500);
    expect(sourceToTimeline(q, 'm1', 400)).toBe(200);
    expect(timelineToSource(q, 200)?.frame).toBe(400);
  });

  it('慢動作 0.5 倍：時間軸長度加倍', () => {
    const { p, t } = fixture();
    const q = applyOp(p, [t], 'clip_speed', { clip: 'c1', speed: 0.5 }, 'you').project;
    expect(layout(q)[0]).toMatchObject({ start: 0, end: 2000 });
    expect(timelineToSource(q, 1999)?.frame).toBe(999);
  });

  it('字幕和掛在字上的項目跟著速度移動', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'tracks', { add: [{ role: 'title' }] }, 'claude').project;
    q = applyOp(q, [t], 'items', { add: [{ track: 'T2', at: 'W00003', text: 'x', durationMs: 100 }] }, 'claude').project;
    q = applyOp(q, [t], 'clip_speed', { clip: 'c1', speed: 2 }, 'you').project;
    // 「今天」素材 200 → 時間軸 100
    expect(buildCaptionPages(q, [t])[1]!.start).toBe(100);
    expect(resolveItems(q, [t])[0]!.start).toBe(100);
  });

  it('分割時依速度換算切點，兩段都保留速度；1 倍時移除欄位', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'clip_speed', { clip: 'c1', speed: 2 }, 'you').project;
    q = applyOp(q, [t], 'clip_split', { clip: 'c1', at: 100 }, 'you').project;
    expect(q.tracks.V1.map((c) => [c.in, c.out, c.speed])).toEqual([
      [0, 200, 2],
      [200, 1000, 2],
    ]);
    q = applyOp(q, [t], 'clip_speed', { clip: 'c1', speed: 1 }, 'you').project;
    expect(q.tracks.V1[0]!.speed).toBeUndefined();
  });

  it('速度範圍 0.25–4', () => {
    const { p, t } = fixture();
    expect(() => applyOp(p, [t], 'clip_speed', { clip: 'c1', speed: 8 }, 'you')).toThrow(/0.25 到 4/);
  });
});
