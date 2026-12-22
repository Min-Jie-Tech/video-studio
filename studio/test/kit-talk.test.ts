import { describe, expect, it } from 'vitest';
// @ts-expect-error kit 是純 JS 模組（沒有型別）
import { sfxEvents } from '../../kit/render-talk.mjs';

type Ev = { t: number; role: string };

describe('真人版的音效事件表（kit/render-talk.mjs）', () => {
  it('版型切換配咻、卡片配啵、開場大字配啵、舊做法的標籤配啵和故障', () => {
    const ev: Ev[] = sfxEvents({
      segments: [
        { from: 0, to: 4, layout: 'hook', title: 'a\nb' },
        { from: 4, to: 12, layout: 'compare', old: 'photos-chat-files', beats: [4, 7, 10, 12] },
        { from: 12, to: 15, layout: 'full' },
        { from: 15, to: 18, layout: 'card', side: 'right' },
        { from: 18, to: 21, layout: 'card', side: 'left' },
        { from: 21, to: 30, layout: 'full' },
      ],
    });
    expect(ev).toEqual([
      { t: 0.1, role: 'pop' },
      { t: 4.17, role: 'whoosh' },
      { t: 5.6, role: 'pop' },
      { t: 7.9, role: 'glitch' },
      { t: 10.4, role: 'glitch' },
      { t: 12.17, role: 'whoosh' },
      { t: 15.17, role: 'whoosh' },
      { t: 15.18, role: 'pop' },
      { t: 18.17, role: 'whoosh' },
      { t: 18.18, role: 'pop' },
      { t: 21.17, role: 'whoosh' },
    ]);
  });

  it('動畫元件照 brand/motion.yaml 的 fx_sfx 配，功能清單每打一個勾一個音；超過片長的不放；同一點最多兩個', () => {
    const ev: Ev[] = sfxEvents(
      {
        segments: [
          { from: 0, to: 5, layout: 'full', widgets: [{ kind: 'checklist', steps: [0.5, 1, 1.5] }, { kind: 'ring', at: 0 }, { kind: 'growth', at: 0 }] },
          { from: 5, to: 9, layout: 'full', fx: { kind: 'anime' }, widgets: [{ kind: 'kinetic', at: 0.1 }, { kind: 'orbit', at: 0.1 }, { kind: 'pill', at: 0.1 }] },
          { from: 9, to: 20, layout: 'full', fx: 'freeze' },
        ],
      },
      9.5,
    );
    expect(ev.filter((e) => e.role === 'tap').map((e) => e.t)).toEqual([0.5, 1, 1.5]);
    expect(ev).toContainEqual({ t: 1.5, role: 'ding' });
    expect(ev).toContainEqual({ t: 1.6, role: 'riser' });
    expect(ev).toContainEqual({ t: 5.1, role: 'impact' });
    expect(ev).toContainEqual({ t: 9.02, role: 'shutter' });
    expect(ev.filter((e) => Math.abs(e.t - 5.1) < 0.1).length).toBeLessThanOrEqual(2);
    expect(ev.every((e) => e.t < 9.5)).toBe(true);
  });
});
