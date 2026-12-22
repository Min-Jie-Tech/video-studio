import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { retroDiff, retroText } from '../src/model/retro.ts';
import type { Project } from '../src/model/types.ts';
import { fixture } from './fixture.ts';

describe('回顧（retro）', () => {
  it('找出使用者在 Claude 剪完之後改了什麼', () => {
    const { p, t } = fixture();
    const T = [t];
    const op = (q: Project, name: string, args: Record<string, unknown>, by: 'claude' | 'you') => applyOp(q, T, name, args, by).project;
    // Claude：剪掉贅詞「嗯那個」和「來」、放一個爆字
    let claude = op(p, 'cut', { remove: ['W00006-W00008', 'W00004'] }, 'claude');
    claude = op(claude, 'effects', { addPops: [{ word: 'W00003' }] }, 'claude');
    // 使用者：救回「來」、剪掉「好」、字幕改字、強調、換爆字、推近一段
    let you = op(claude, 'cut', { restore: ['W00004'], remove: ['W00002'] }, 'you');
    you = op(you, 'captions', { edits: [{ word: 'W00009-W00010', text: 'AI 工具' }, { word: 'W00001', highlight: true }] }, 'you');
    you = op(you, 'effects', { removePops: ['X1'], addPops: [{ word: 'W00009-W00010' }] }, 'you');
    you = op(you, 'effects', { clipZoom: [{ clip: you.tracks.V1[0]!.id, zoom: 1.25 }] }, 'you');

    const r = retroDiff(claude, you, T);
    expect(r.restored.map((x) => [x.ref, x.text])).toEqual([['W00004', '來']]);
    expect(r.restored[0]!.sentenceText).toBe('今天來聊');
    expect(r.removed.map((x) => [x.ref, x.text])).toEqual([['W00002', '好。']]);
    expect(r.captionFixes).toEqual([{ ref: 'W00009-W00010', from: 'AI tools', to: 'AI 工具' }]);
    // 改字順便隱藏的後面幾個字，不算成「隱藏字幕」
    expect(r.hidden.added).toEqual([]);
    expect(r.highlights.added).toEqual(['大家']);
    expect(r.pops).toEqual({ added: ['AI tools'], removed: ['今天'] });
    expect(r.clips.some((c) => c.includes('縮放 自動 → 1.25'))).toBe(true);

    const text = retroText(r);
    expect(text).toContain('使用者救回來的字');
    expect(text).toContain('「AI tools」→「AI 工具」');
  });

  it('救回字讓片段起點改變、或分割片段時，不會誤報轉場和縮放', () => {
    const { p, t } = fixture();
    const T = [t];
    const op = (q: Project, name: string, args: Record<string, unknown>, by: 'claude' | 'you') => applyOp(q, T, name, args, by).project;
    let claude = op(p, 'cut', { remove: ['W00002-W00004'] }, 'claude');
    const second = claude.tracks.V1[1]!.id;
    claude = op(claude, 'effects', { addTransitions: [{ clip: second, type: 'whip' }], clipZoom: [{ clip: second, zoom: 1.25 }] }, 'claude');
    // 使用者救回第二段前面的字（第二段起點往前）、再把它切成兩段
    let you = op(claude, 'cut', { restore: ['W00004'] }, 'you');
    const c = you.tracks.V1.find((x) => x.id === second)!;
    you = op(you, 'clip_split', { clip: second, at: c.in + 20 }, 'you');
    const r = retroDiff(claude, you, T);
    expect(r.restored.map((x) => x.text)).toEqual(['來']);
    expect(r.clips).toEqual([]);
  });

  it('沒有修改時直接說沒有', () => {
    const { p, t } = fixture();
    expect(retroText(retroDiff(p, p, [t]))).toBe('使用者沒有修改 Claude 的剪輯。');
  });
});
