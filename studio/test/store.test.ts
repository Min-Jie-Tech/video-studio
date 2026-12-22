import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { applyState, editState } from '../src/server/store.ts';
import { fixture } from './fixture.ts';

describe('復原快照', () => {
  it('包含字幕、特效、多軌道、封面、調色，還原後完全回到原狀', () => {
    const { p, t } = fixture();
    const before = editState(p);
    let q = applyOp(p, [t], 'captions', { edits: [{ word: 'W00003', highlight: true }] }, 'you').project;
    q = applyOp(q, [t], 'effects', { addPops: [{ word: 'W00009' }], grade: { saturation: 1.3 } }, 'you').project;
    q = applyOp(q, [t], 'tracks', { add: [{ role: 'bgm' }] }, 'you').project;
    q = applyOp(q, [t], 'cover', { at: 'start', title: 'x' }, 'you').project;
    const restored = applyState(q, before);
    for (const k of ['tracks', 'settings', 'captions', 'effects', 'layers', 'mainAudio', 'cover', 'grade'] as const) {
      expect(restored[k]).toEqual(p[k]);
    }
    // 計數器不倒退，避免 ID 重複
    expect(restored.counters.effect).toBe(1);
  });

  it('舊紀錄（只有主軌和設定）不會把字幕、特效清掉', () => {
    const { p, t } = fixture();
    const q = applyOp(p, [t], 'captions', { edits: [{ word: 'W00003', highlight: true }] }, 'you').project;
    const restored = applyState(q, { tracks: p.tracks, settings: p.settings });
    expect(restored.captions).toEqual(q.captions);
  });
});
