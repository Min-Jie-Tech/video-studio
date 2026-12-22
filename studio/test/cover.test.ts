import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { resolveAnchor } from '../src/model/tracks.ts';
import { splitHighlight } from '../src/remotion/Cover.tsx';
import { fixture } from './fixture.ts';

describe('封面', () => {
  it('掛在字上：剪輯後畫面跟著走，再改標題時保留畫面', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'cover', { at: 'W00003', title: '3 步驟【自動剪片】' }, 'claude').project;
    expect(q.cover).toEqual({ at: { type: 'word', word: 'W00003' }, title: '3 步驟【自動剪片】' });
    q = applyOp(q, [t], 'cut', { remove: ['S001'] }, 'claude').project;
    expect(resolveAnchor(q, [t], q.cover!.at, 'snap').frame).toBe(50);
    q = applyOp(q, [t], 'cover', { title: '新標題', subtitle: '副標' }, 'you').project;
    expect(q.cover).toEqual({ at: { type: 'word', word: 'W00003' }, title: '新標題', subtitle: '副標' });
  });

  it('沒有畫面、標題太長會被擋', () => {
    const { p, t } = fixture();
    expect(() => applyOp(p, [t], 'cover', { title: 'x' }, 'you')).toThrow(/需要 at/);
    expect(() => applyOp(p, [t], 'cover', { at: 'start', title: '很'.repeat(31) }, 'you')).toThrow(/太長/);
  });

  it('【】標示強調字', () => {
    expect(splitHighlight('3 步驟【自動剪片】超快')).toEqual([
      { text: '3 步驟', hl: false },
      { text: '自動剪片', hl: true },
      { text: '超快', hl: false },
    ]);
    expect(splitHighlight('沒有強調')).toEqual([{ text: '沒有強調', hl: false }]);
  });
});
