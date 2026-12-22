import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { buildPops, computeFraming, DEFAULT_EFFECT_RULES, effectLines } from '../src/model/effects.ts';
import { appendMedia } from '../src/model/ops.ts';
import { fixture } from './fixture.ts';

// fixture（fps 100）：大家 好。｜今天 來 聊｜嗯 那 個 AI tools
// 去停頓後：c1 [42,132)、c2 [192,312)、c3 [342,512)，長度 0.9s、1.2s、1.7s
function silenced() {
  const { p, t } = fixture();
  return { p: applyOp(p, [t], 'remove_silence', {}, 'claude').project, t };
}
const scales = (f: ReturnType<typeof computeFraming>) => f.map((x) => x.scale);

describe('跳剪交替推近', () => {
  it('同一段素材的切點交替 1.0 / 1.12', () => {
    const { p } = silenced();
    expect(scales(computeFraming(p))).toEqual([1, 1.12, 1]);
  });

  it('太短的片段沿用前一段的縮放', () => {
    const { p } = silenced();
    // c2 只有 1.2 秒 < 1.3 秒：不換；c3 1.7 秒：換
    expect(scales(computeFraming(p, { ...DEFAULT_EFFECT_RULES, minClipMs: 1300 }))).toEqual([1, 1, 1.12]);
  });

  it('換到另一段素材（真的換鏡頭）回到基本縮放', () => {
    const { p } = silenced();
    p.media.m2 = { ...p.media.m1!, id: 'm2' };
    const q = appendMedia(p, 'm2', 'claude').project;
    expect(scales(computeFraming(q))).toEqual([1, 1.12, 1, 1]);
  });

  it('手動指定的縮放優先，後面的自動交替接著它', () => {
    const { p, t } = silenced();
    const q = applyOp(p, [t], 'effects', { clipZoom: [{ clip: 'c2', zoom: 1.3 }] }, 'you').project;
    const f = computeFraming(q);
    expect(scales(f)).toEqual([1, 1.3, 1]);
    expect(f[1]!.manual).toBe(true);
    const back = applyOp(q, [t], 'effects', { clipZoom: [{ clip: 'c2', zoom: null }] }, 'you').project;
    expect(scales(computeFraming(back))).toEqual([1, 1.12, 1]);
  });

  it('關閉後全部 1.0（手動指定的保留）', () => {
    const { p, t } = silenced();
    let q = applyOp(p, [t], 'effects', { jumpZoom: false }, 'you').project;
    expect(scales(computeFraming(q))).toEqual([1, 1, 1]);
    q = applyOp(q, [t], 'effects', { clipZoom: [{ clip: 'c3', zoom: 1.2 }] }, 'you').project;
    expect(scales(computeFraming(q))).toEqual([1, 1, 1.2]);
  });
});

describe('爆字', () => {
  it('依字 ID 產生事件：文字預設用字幕文字，時間至少 0.8 秒', () => {
    const { p, t } = fixture();
    const q = applyOp(p, [t], 'effects', { addPops: [{ word: 'W00009-W00010' }] }, 'claude').project;
    const [e] = buildPops(q, [t]);
    // 「AI」4.1s → 410；「tools」5.0s 結束 + 0.25s = 525
    expect(e).toMatchObject({ id: 'X1', start: 410, end: 525, text: 'AI tools', zoom: true });
  });

  it('自訂文字、字幕改字會反映在爆字上', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'captions', { edits: [{ word: 'W00007-W00008', text: '那個' }] }, 'you').project;
    q = applyOp(q, [t], 'effects', { addPops: [{ word: 'W00007-W00008', zoom: false }, { word: 'S001', text: '哈囉！' }] }, 'you').project;
    expect(buildPops(q, [t]).map((e) => [e.text, e.zoom])).toEqual([
      ['哈囉！', true],
      ['那個', false],
    ]);
  });

  it('字被剪掉：只剩保留的部分；全剪掉就不出現，清單會註明', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'effects', { addPops: [{ word: 'W00009-W00010' }, { word: 'S001' }] }, 'claude').project;
    q = applyOp(q, [t], 'cut', { remove: ['W00009', 'S001'] }, 'claude').project;
    const events = buildPops(q, [t]);
    expect(events.map((e) => e.text)).toEqual(['tools']);
    expect(effectLines(q, [t]).join('\n')).toContain('1 個的字已被剪掉');
  });

  it('移除爆字、不合法的參數會被擋', () => {
    const { p, t } = fixture();
    const q = applyOp(p, [t], 'effects', { addPops: [{ word: 'W00003' }] }, 'claude').project;
    expect(applyOp(q, [t], 'effects', { removePops: ['X1'] }, 'you').project.effects!.pops).toEqual([]);
    expect(() => applyOp(q, [t], 'effects', { removePops: ['X9'] }, 'you')).toThrow(/找不到爆字 X9。目前有：X1/);
    expect(() => applyOp(q, [t], 'effects', { clipZoom: [{ clip: 'c1', zoom: 3 }] }, 'you')).toThrow(/1 到 2/);
    q.tracks.V1[0]!.locked = true;
    expect(() => applyOp(q, [t], 'effects', { clipZoom: [{ clip: 'c1', zoom: 1.2 }] }, 'claude')).toThrow(/鎖定/);
  });

  it('分割片段時，兩段都帶著手動縮放', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'effects', { clipZoom: [{ clip: 'c1', zoom: 1.25 }] }, 'you').project;
    q = applyOp(q, [t], 'cut', { remove: ['W00003'] }, 'claude').project;
    expect(q.tracks.V1.map((c) => c.zoom)).toEqual([1.25, 1.25]);
  });
});
