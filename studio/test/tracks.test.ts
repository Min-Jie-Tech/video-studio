import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { parseAnchor, resolveItems, trackLines } from '../src/model/tracks.ts';
import type { Project, Transcript } from '../src/model/types.ts';
import { fixture } from './fixture.ts';

// fixture（fps 100，時間軸 1000 格）：大家(W1) 好。(W2)｜今天(W3) 來(W4) 聊(W5)｜嗯(W6) 那(W7) 個(W8) AI(W9) tools(W10)
function withTracks() {
  const { p, t } = fixture();
  const q = applyOp(p, [t], 'tracks', { add: [{ role: 'bgm' }, { kind: 'video', name: 'B-roll' }, { role: 'title' }, { role: 'sfx' }] }, 'claude').project;
  return { p: q, t };
}
const op = (p: Project, t: Transcript, name: string, args: Record<string, unknown>, by: 'you' | 'claude' = 'claude') =>
  applyOp(p, [t], name, args, by).project;
const spans = (p: Project, t: Transcript) => resolveItems(p, [t]).map((r) => [r.item.id, r.start, r.end, r.state]);

describe('軌道', () => {
  it('依種類編號，依用途命名', () => {
    const { p } = withTracks();
    expect(p.layers!.map((x) => [x.id, x.kind, x.name, x.role])).toEqual([
      ['A2', 'audio', 'BGM', 'bgm'],
      ['V2', 'video', 'B-roll', undefined],
      ['T2', 'text', '標題字卡', 'title'],
      ['A3', 'audio', '音效', 'sfx'],
    ]);
  });

  it('用途和種類不符、未知用途會被擋', () => {
    const { p, t } = fixture();
    expect(() => op(p, t, 'tracks', { add: [{ kind: 'video', role: 'bgm' }] })).toThrow(/只能用在音訊軌/);
    expect(() => op(p, t, 'tracks', { add: [{ role: 'karaoke' }] })).toThrow(/role 只能是/);
  });

  it('設定、排序、主軌原音', () => {
    const { p, t } = withTracks();
    let q = op(p, t, 'tracks', { update: [{ track: 'A2', gainDb: -6, muted: true }, { track: 'T2', order: 0 }], mainAudio: { gainDb: -3 } });
    expect(q.layers!.map((x) => x.id)).toEqual(['T2', 'A2', 'V2', 'A3']);
    expect(q.layers![1]).toMatchObject({ gainDb: -6, muted: true });
    expect(q.mainAudio).toEqual({ gainDb: -3, muted: false });
    expect(() => op(q, t, 'tracks', { update: [{ track: 'V2', gainDb: -3 }] })).toThrow(/不是音軌/);
    q = op(q, t, 'tracks', { update: [{ track: 'A2', locked: true }] }, 'you');
    expect(() => op(q, t, 'tracks', { update: [{ track: 'A2', muted: false }] })).toThrow(/鎖定/);
    expect(() => op(q, t, 'tracks', { update: [{ track: 'A2', locked: false }] })).toThrow(/只有使用者/);
  });

  it('有項目的軌道要加 force 才能刪', () => {
    const { p, t } = withTracks();
    const q = op(p, t, 'items', { add: [{ track: 'T2', at: 'W00003', text: '重點' }] });
    expect(() => op(q, t, 'tracks', { remove: [{ track: 'T2' }] })).toThrow(/force/);
    expect(op(q, t, 'tracks', { remove: [{ track: 'T2', force: true }] }).layers!.map((x) => x.id)).toEqual(['A2', 'V2', 'A3']);
  });
});

describe('錨點：主軌怎麼剪，項目都跟著走', () => {
  it('掛在字上：剪掉前面的內容，項目跟著往前', () => {
    const { p, t } = withTracks();
    let q = op(p, t, 'items', { add: [{ track: 'T2', at: 'W00003', text: '今天的主題', durationMs: 1000 }] });
    expect(spans(q, t)).toEqual([['i1', 200, 300, 'ok']]); // 「今天」2.0s
    q = op(q, t, 'cut', { remove: ['S001'] });
    // S001 剪掉 [42, 192)：「今天」從 200 移到 50
    expect(spans(q, t)).toEqual([['i1', 50, 150, 'ok']]);
  });

  it('掛的字被剪掉：snap 貼到下一個字、drop 消失', () => {
    const { p, t } = withTracks();
    let q = op(p, t, 'items', {
      add: [
        { track: 'T2', at: 'W00003', text: 'snap', durationMs: 500 },
        { track: 'T2', at: 'W00003', text: 'drop', durationMs: 500, onCut: 'drop' },
      ],
    });
    q = op(q, t, 'cut', { remove: ['W00003'] });
    const r = resolveItems(q, [t]);
    // 「今天」剪掉 [192, 240)，貼到下一個字「來」：素材 240 → 時間軸 192
    expect(r[0]).toMatchObject({ state: 'snapped', start: 192 });
    expect(r[1]).toMatchObject({ state: 'missing' });
    expect(trackLines(q, [t]).join('\n')).toMatch(/已貼齊下一個字[\s\S]*不會出現/);
  });

  it('掛在片段上：片段被刪就不出現', () => {
    const { p, t } = withTracks();
    let q = op(p, t, 'remove_silence', {});
    q = op(q, t, 'items', { add: [{ track: 'V2', at: 'c2', src: 'm1', durationMs: 500 }] });
    expect(spans(q, t)[0]!.slice(1)).toEqual([90, 140, 'ok']); // c2 從時間軸 90 開始
    q = op(q, t, 'clip_delete', { clip: 'c2' });
    expect(spans(q, t)[0]![3]).toBe('missing');
  });

  it('BGM 預設從頭到尾循環，跟著總長度', () => {
    const { p, t } = withTracks();
    let q = op(p, t, 'items', { add: [{ track: 'A2', at: 'start', src: 'lib:music/chill.mp3', srcFrames: 300 }] });
    expect(q.layers![0]!.items[0]).toMatchObject({ loop: true, end: { type: 'end' } });
    expect(spans(q, t)).toEqual([['i1', 0, 1000, 'ok']]);
    q = op(q, t, 'remove_silence', {});
    expect(spans(q, t)).toEqual([['i1', 0, 380, 'ok']]);
  });

  it('沒有長度時用素材本身的長度；結束早於開始至少留 1 格；超出時間軸截斷', () => {
    const { p, t } = withTracks();
    const q = op(p, t, 'items', {
      add: [
        { track: 'A3', at: 'W00009', src: 'lib:sfx/pop.wav', srcFrames: 40 },
        { track: 'T2', at: 'W00009', end: 'W00003', text: '倒過來' },
        { track: 'T2', at: 'end', offsetMs: -500, text: '片尾', durationMs: 5000 },
      ],
    });
    expect(spans(q, t)).toEqual([
      ['i2', 410, 411, 'ok'],
      ['i3', 950, 1000, 'ok'],
      ['i1', 410, 450, 'ok'],
    ]);
  });
});

describe('片頭之前的錨點', () => {
  it('提前開始（音效對齊打點）時，改成從素材中段播，打點依然對準', () => {
    const { p, t } = withTracks();
    // 咻 0.8 秒、打點 0.4 秒：掛在片頭並提前 0.4 秒
    const q = op(p, t, 'items', { add: [{ track: 'A3', at: 'start', offsetMs: -400, src: 'lib:sfx/whoosh.wav', srcFrames: 80 }] });
    const [r] = resolveItems(q, [t]);
    expect([r!.start, r!.end, r!.shift]).toEqual([0, 40, 40]);
  });
});

describe('拖曳放下：改掛到最近的字', () => {
  it('掛在放下位置之前最近的字 + 偏移，之後剪輯會跟著那個字走', () => {
    const { p, t } = withTracks();
    let q = op(p, t, 'items', { add: [{ track: 'T2', at: 'start', text: '拖我', durationMs: 500 }] });
    q = op(q, t, 'items', { update: [{ item: 'i1', atFrame: 230 }] }, 'you');
    // 230 之前最近的字是「今天」（200）→ W00003 + 30 格
    expect(q.layers![2]!.items[0]!.start).toEqual({ type: 'word', word: 'W00003', offset: 30 });
    q = op(q, t, 'cut', { remove: ['S001'] });
    expect(resolveItems(q, [t])[0]!.start).toBe(80); // 「今天」移到 50，+30
  });

  it('第一個字之前就掛在開頭', () => {
    const { p, t } = withTracks();
    let q = op(p, t, 'items', { add: [{ track: 'T2', at: 'W00003', text: 'x' }] });
    q = op(q, t, 'items', { update: [{ item: 'i1', atFrame: 20 }] }, 'you');
    expect(q.layers![2]!.items[0]!.start).toEqual({ type: 'start', offset: 20 });
  });
});

describe('項目操作', () => {
  it('修改、移到同種類的軌道；不同種類會被擋', () => {
    const { p, t } = withTracks();
    let q = op(p, t, 'tracks', { add: [{ kind: 'text', name: '英文字幕' }] });
    q = op(q, t, 'items', { add: [{ track: 'T2', at: 'S002', text: 'Hi', template: 'hook' }] });
    q = op(q, t, 'items', { update: [{ item: 'i1', text: 'Hello', track: 'T3' }] });
    expect(q.layers!.find((x) => x.id === 'T3')!.items[0]).toMatchObject({ id: 'i1', text: 'Hello', template: 'hook' });
    expect(() => op(q, t, 'items', { update: [{ item: 'i1', track: 'A2' }] })).toThrow(/不能把文字項目移到音訊軌/);
    q = op(q, t, 'items', { remove: ['i1'] });
    expect(q.layers!.every((x) => x.items.length === 0)).toBe(true);
  });

  it('欄位檢查：缺 text／src、錯的模板、box、音量', () => {
    const { p, t } = withTracks();
    expect(() => op(p, t, 'items', { add: [{ track: 'T2', at: 'start' }] })).toThrow(/需要 text/);
    expect(() => op(p, t, 'items', { add: [{ track: 'V2', at: 'start' }] })).toThrow(/需要 src/);
    expect(() => op(p, t, 'items', { add: [{ track: 'T2', at: 'start', text: 'x', template: 'neon' }] })).toThrow(/template/);
    expect(() => op(p, t, 'items', { add: [{ track: 'V2', at: 'start', src: 'm1', box: { x: 0 } }] })).toThrow(/box/);
    expect(() => op(p, t, 'items', { add: [{ track: 'A3', at: 'start', src: 'lib:a.wav', gainDb: 40 }] })).toThrow(/gainDb/);
    expect(() => op(p, t, 'items', { add: [{ track: 'V2', at: 'start', src: 'm9' }] })).toThrow(/找不到素材 m9/);
    expect(() => op(p, t, 'items', { add: [{ track: 'T2', text: 'x' }] })).toThrow(/需要 at/);
  });

  it('鎖定的軌道和項目：Claude 不能動，使用者可以', () => {
    const { p, t } = withTracks();
    let q = op(p, t, 'items', { add: [{ track: 'T2', at: 'start', text: 'x' }] });
    q = op(q, t, 'items', { update: [{ item: 'i1', locked: true }] }, 'you');
    expect(() => op(q, t, 'items', { remove: ['i1'] })).toThrow(/鎖定/);
    expect(op(q, t, 'items', { remove: ['i1'] }, 'you').layers![2]!.items).toEqual([]);
  });

  it('錨點文字解析', () => {
    const { p, t } = fixture();
    expect(parseAnchor(p, [t], 'S002')).toEqual({ type: 'word', word: 'W00003' });
    expect(parseAnchor(p, [t], 'w00004', 20)).toEqual({ type: 'word', word: 'W00004', offset: 20 });
    expect(parseAnchor(p, [t], 'end', -50)).toEqual({ type: 'end', offset: -50 });
    expect(parseAnchor(p, [t], '0:01.5')).toEqual({ type: 'time', frame: 150 });
    expect(() => parseAnchor(p, [t], 'c9')).toThrow(/找不到主軌片段 c9/);
    expect(() => parseAnchor(p, [t], '明天')).toThrow(/無法解析錨點/);
  });
});
