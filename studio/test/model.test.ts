import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import {
  addRanges,
  deleteClip,
  layout,
  moveClip,
  OpError,
  sourceToTimeline,
  splitClip,
  subtractRanges,
  timelineDuration,
  timelineToSource,
  trimClip,
} from '../src/model/ops.ts';
import { resolvePosition } from '../src/model/position.ts';
import { createProject } from '../src/model/project.ts';
import {
  applyCorrections,
  buildTranscript,
  findFillers,
  isWordKept,
  parseRefs,
  type RawTranscript,
  sentenceText,
  aloneSounds,
  silenceRanges,
  transcriptLines,
} from '../src/model/transcript.ts';
import { fixture } from './fixture.ts';

describe('buildTranscript', () => {
  it('依句尾標點分句並編上專案內唯一的 ID', () => {
    const { t } = fixture();
    expect(t.words.map((w) => w.id)).toEqual([
      'W00001', 'W00002', 'W00003', 'W00004', 'W00005', 'W00006', 'W00007', 'W00008', 'W00009', 'W00010',
    ]);
    expect(t.sentences.map((s) => [s.id, sentenceText(t, s)])).toEqual([
      ['S001', '大家好。'],
      ['S002', '今天來聊'],
      ['S003', '嗯那個AI tools'],
    ]);
  });

  it('同一段裡超過 0.6 秒的停頓也會分句', () => {
    const p = createProject('t', 't');
    const t = buildTranscript(
      'm1',
      {
        model: 'x',
        language: 'zh',
        segments: [{ start: 0, end: 3, text: '甲乙', words: [{ text: '甲', start: 0, end: 0.5 }, { text: '乙', start: 1.5, end: 2 }] }],
      },
      p.counters,
    );
    expect(t.sentences.map((s) => [s.from, s.to])).toEqual([[0, 1], [1, 2]]);
  });
});

describe('applyCorrections', () => {
  it('合併橫跨多個字的錯字，時間取頭尾；沒對齊字邊界的不動', () => {
    const raw: RawTranscript = {
      model: 'x',
      language: 'zh',
      segments: [
        {
          start: 0,
          end: 2,
          text: '我用克勞德寫',
          words: [
            { text: '我用', start: 0, end: 0.4 },
            { text: '克', start: 0.4, end: 0.6 },
            { text: '勞', start: 0.6, end: 0.8 },
            { text: '德寫', start: 0.8, end: 1.2 },
          ],
        },
        {
          start: 2,
          end: 3,
          text: '克勞德',
          words: [
            { text: '克', start: 2, end: 2.2 },
            { text: '勞', start: 2.2, end: 2.4 },
            { text: '德', start: 2.4, end: 2.6 },
          ],
        },
      ],
    };
    const { raw: fixed, count } = applyCorrections(raw, { 克勞德: 'Claude' });
    expect(count).toBe(1);
    expect(fixed.segments[0]!.words.map((w) => w.text)).toEqual(['我用', '克', '勞', '德寫']);
    expect(fixed.segments[1]!.words).toEqual([{ text: 'Claude', start: 2, end: 2.6 }]);
    expect(fixed.segments[1]!.text).toBe('Claude');
  });
});

describe('subtractRanges / addRanges', () => {
  it('從中間剪掉會分割片段，時間軸自動補位', () => {
    const { p } = fixture();
    const r = subtractRanges(p, 'm1', [[100, 200]], 'claude');
    expect(r.project.tracks.V1.map((c) => [c.id, c.in, c.out])).toEqual([
      ['c1', 0, 100],
      ['c2', 200, 1000],
    ]);
    expect(timelineDuration(r.project)).toBe(900);
    expect(sourceToTimeline(r.project, 'm1', 250)).toBe(150);
    expect(timelineToSource(r.project, 150)?.frame).toBe(250);
    expect(r.project.tracks.V1[1]!.by).toBe('claude');
  });

  it('加回相鄰範圍會把兩個片段接回一個', () => {
    const { p } = fixture();
    const cut = subtractRanges(p, 'm1', [[100, 200]], 'claude').project;
    const back = addRanges(cut, 'm1', [[100, 200]], 'you').project;
    expect(back.tracks.V1.map((c) => [c.in, c.out])).toEqual([[0, 1000]]);
  });

  it('沒有相鄰片段時，依原始時間順序插入', () => {
    const { p } = fixture();
    let q = subtractRanges(p, 'm1', [[100, 200], [400, 500]], 'claude').project;
    // c1:0-100 c2:200-400 c3:500-1000，再把 c3 移到最前面
    q = moveClip(q, 'c3', 0, 'claude').project;
    q = addRanges(q, 'm1', [[440, 460]], 'claude').project;
    const ranges = q.tracks.V1.map((c) => [c.in, c.out]);
    expect(ranges).toEqual([[500, 1000], [0, 100], [200, 400], [440, 460]]);
  });

  it('Claude 的剪接會略過鎖定片段，使用者可以剪', () => {
    const { p } = fixture();
    p.tracks.V1[0]!.locked = true;
    const byClaude = subtractRanges(p, 'm1', [[100, 200]], 'claude');
    expect(byClaude.changed).toBe(false);
    expect(byClaude.summary).toContain('略過鎖定片段：c1');
    expect(subtractRanges(p, 'm1', [[100, 200]], 'you').changed).toBe(true);
  });
});

describe('片段操作', () => {
  it('分割、修剪、刪除', () => {
    const { p } = fixture();
    let q = splitClip(p, 'c1', 300, 'claude').project;
    expect(q.tracks.V1.map((c) => [c.id, c.in, c.out])).toEqual([['c1', 0, 300], ['c2', 300, 1000]]);
    q = trimClip(q, 'c2', { in: 350 }, 'you').project;
    expect(layout(q).map((c) => [c.start, c.end])).toEqual([[0, 300], [300, 950]]);
    expect(() => trimClip(q, 'c1', { out: 400 }, 'you')).toThrow(OpError);
    q = deleteClip(q, 'c1', 'claude').project;
    expect(layout(q)[0]).toMatchObject({ id: 'c2', start: 0, end: 650 });
  });

  it('鎖定片段不能被 Claude 修改', () => {
    const { p } = fixture();
    p.tracks.V1[0]!.locked = true;
    expect(() => deleteClip(p, 'c1', 'claude')).toThrow(/鎖定/);
    expect(() => deleteClip(p, 'nope', 'you')).toThrow(/找不到片段 nope/);
  });
});

describe('逐字稿剪輯', () => {
  it('解析單一 ID、範圍、句子，並合併重疊', () => {
    const { t } = fixture();
    expect(parseRefs([t], ['S002'])).toEqual([{ media: 'm1', from: 2, to: 5 }]);
    expect(parseRefs([t], ['W00002-W00003', 'S002'])).toEqual([{ media: 'm1', from: 1, to: 5 }]);
    expect(() => parseRefs([t], ['S999'])).toThrow(/找不到 S999。可用範圍：S001 – S003/);
  });

  it('剪掉一個字：從它的前緣剪到下一個字的前緣', () => {
    const { p, t } = fixture();
    // 「好。」0.9–1.2；前緣 = max(前字結尾 0.9, 0.9-0.08) = 0.9 → 90
    // 下一字「今天」2.0；前緣 = max(1.2, 1.92) = 1.92 → 192
    const r = applyOp(p, [t], 'cut', { remove: ['W00002'] }, 'claude');
    expect(r.project.tracks.V1.map((c) => [c.in, c.out])).toEqual([[0, 90], [192, 1000]]);
    expect(isWordKept(r.project, t, t.words[1]!)).toBe(false);
    expect(isWordKept(r.project, t, t.words[2]!)).toBe(true);
  });

  it('還原後回到原狀', () => {
    const { p, t } = fixture();
    const cut = applyOp(p, [t], 'cut', { remove: ['S002'] }, 'claude').project;
    const back = applyOp(cut, [t], 'cut', { restore: ['S002'] }, 'you').project;
    expect(back.tracks.V1.map((c) => [c.in, c.out])).toEqual([[0, 1000]]);
  });

  it('去停頓：超過 maxGap 的空白剪到只剩 padTail + padHead', () => {
    const { p, t } = fixture();
    expect(silenceRanges(t, p.fps, p.settings, 1000)).toEqual([
      [0, 42], // 開頭到 0.5-0.08
      [132, 192], // 1.2+0.12 到 2.0-0.08
      [312, 342], // 3.0+0.12 到 3.5-0.08
      [512, 1000], // 結尾
    ]);
    const r = applyOp(p, [t], 'remove_silence', {}, 'claude');
    expect(r.project.tracks.V1.map((c) => [c.in, c.out])).toEqual([[42, 132], [192, 312], [342, 512]]);
    expect(r.summary).toContain('移除');
  });

  it('單獨出現的「嗯」和停頓一起剪；接在句尾的「喔」留著', () => {
    const { p, t: raw } = fixture(), t = structuredClone(raw);
    const w = t.words[2]!, shift = 0.8;
    // 第三個字變成前後都停 0.8 秒的「嗯」；最後一個字變成接在句尾的「喔」
    w.text = '嗯';
    for (const [i, x] of t.words.entries()) if (i >= 2) { const by = i > 2 ? shift * 2 : shift; x.start += by; x.end += by; }
    const end = t.words.at(-1)!;
    end.text = '喔';
    end.start = t.words.at(-2)!.end;
    end.end = end.start + 0.2;
    expect(aloneSounds(t)).toEqual([w.id]);
    const r = applyOp(p, [t], 'remove_silence', {}, 'claude');
    expect([isWordKept(r.project, t, w), isWordKept(r.project, t, end)]).toEqual([false, true]);
    expect(r.summary).toContain(`${w.id}「嗯」`);
    expect(isWordKept(applyOp(p, [t], 'remove_silence', { alone: false }, 'claude').project, t, w)).toBe(true);
    expect(isWordKept(applyOp(r.project, [t], 'cut', { restore: [w.id] }, 'you').project, t, w)).toBe(true);
  });

  it('精簡逐字稿標出保留狀態', () => {
    const { p, t } = fixture();
    const q = applyOp(p, [t], 'cut', { remove: ['W00006', 'S001'] }, 'claude').project;
    expect(transcriptLines(q, t)).toEqual([
      'S001 [0:00.5] ✗ 大家好。',
      'S002 [0:02.0] ✓ 今天來聊',
      'S003 [0:03.5] ◐ [-嗯-]那個AI tools',
    ]);
    expect(transcriptLines(q, t, { hideRemoved: true })).toHaveLength(2);
    expect(transcriptLines(q, t, { from: 'S003', words: true })[0]).toBe(
      'S003 [0:03.5] ◐ W00006✗:嗯 W00007:那 W00008:個 W00009:AI W00010:tools',
    );
  });

  it('贅詞候選：跨字的「那個」也找得到，已剪掉的不再列出', () => {
    const { p, t } = fixture();
    const hits = findFillers(p, t, ['嗯', '那個']);
    expect(hits.map((h) => h.ref)).toEqual(['W00006', 'W00007-W00008']);
    expect(hits[1]!.context).toBe('S003：…嗯【那個】AItools…');
    const q = applyOp(p, [t], 'cut', { remove: ['W00006'] }, 'claude').project;
    expect(findFillers(q, t, ['嗯']).length).toBe(0);
  });

  it('贅詞和錯字比對會忽略字尾標點', () => {
    const p = createProject('t', 't', { fps: 100 });
    p.media.m1 = { ...fixture().p.media.m1! };
    p.tracks.V1 = [{ id: 'c1', media: 'm1', in: 0, out: 1000, by: 'system' }];
    const raw: RawTranscript = {
      model: 'x',
      language: 'zh',
      segments: [
        {
          start: 0,
          end: 2,
          text: '嗯，用克勞德，',
          words: [
            { text: '嗯，', start: 0, end: 0.3 },
            { text: '用', start: 0.4, end: 0.5 },
            { text: '克勞', start: 0.5, end: 0.8 },
            { text: '德，', start: 0.8, end: 1 },
          ],
        },
      ],
    };
    const fixed = applyCorrections(raw, { 克勞德: 'Claude' }).raw;
    expect(fixed.segments[0]!.words.map((w) => w.text)).toEqual(['嗯，', '用', 'Claude，']);
    const t = buildTranscript('m1', fixed, p.counters);
    expect(findFillers(p, t, ['嗯']).map((h) => h.ref)).toEqual(['W00001']);
  });

  it('位置：ID 取字的中間；時間碼與影格換算；剪掉的字要加 source', () => {
    const { p, t } = fixture();
    // 「今天」2.0–2.4 → 中間 2.2s → 220
    expect(resolvePosition(p, [t], 'W00003')).toEqual({ media: 'm1', srcFrame: 220, timeline: 220 });
    expect(resolvePosition(p, [t], 'S002').srcFrame).toBe(220);
    const q = applyOp(p, [t], 'cut', { remove: ['S001'] }, 'claude').project;
    expect(() => resolvePosition(q, [t], 'W00001')).toThrow(/已被剪掉/);
    expect(resolvePosition(q, [t], 'W00001', { source: true }).timeline).toBeNull();
    expect(resolvePosition(p, [t], '0:01.5').timeline).toBe(150);
    expect(resolvePosition(p, [t], '2.5s').timeline).toBe(250);
    expect(resolvePosition(p, [t], 99999).timeline).toBe(999);
    expect(() => resolvePosition(p, [t], '明天')).toThrow(/無法解析/);
  });

  it('settings 可以切換裁切模式，非法值會被擋', () => {
    const { p, t } = fixture();
    expect(applyOp(p, [t], 'settings', { fit: 'fit' }, 'you').project.settings.fit).toBe('fit');
    expect(() => applyOp(p, [t], 'settings', { fit: 'stretch' }, 'you')).toThrow(/fill/);
  });

  it('未知操作會列出可用操作', () => {
    const { p, t } = fixture();
    expect(() => applyOp(p, [t], 'explode', {}, 'claude')).toThrow(/可用：cut/);
  });
});

describe('結尾保留', () => {
  it('去停頓時最後一個字後面多留 endHoldMs（預設 0.6 秒），字幕和動畫不會被切掉', async () => {
    const { fixture } = await import('./fixture.ts');
    const { silenceRanges } = await import('../src/model/transcript.ts');
    const { p, t } = fixture();
    // 最後一個字 tools 在 5.0 秒結束（fps 100）；素材 10 秒
    const tail = (endHoldMs?: number) => silenceRanges(t, 100, { ...p.settings, endHoldMs }, 1000).at(-1);
    expect(tail(0)).toEqual([512, 1000]);
    expect(tail(undefined)).toEqual([560, 1000]);
  });

  it('後面接片尾就少留（0.25 秒），才不會錄到人起身；自己設得更短的照設定', async () => {
    const { fixture } = await import('./fixture.ts');
    const { silenceRanges } = await import('../src/model/transcript.ts');
    const { p, t } = fixture();
    const tail = (endHoldMs: number | undefined, brand: { outro?: boolean; watermark?: boolean }) => silenceRanges(t, 100, { ...p.settings, endHoldMs, brand }, 1000).at(-1);
    expect(tail(600, { outro: true })).toEqual([525, 1000]);
    expect(tail(undefined, { outro: true })).toEqual([525, 1000]);
    expect(tail(200, { outro: true })).toEqual([520, 1000]);
    expect(tail(600, { watermark: true })).toEqual([560, 1000]);
  });
});
