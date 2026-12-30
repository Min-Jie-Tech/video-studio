import { describe, expect, it } from 'vitest';
import { buildCaptionPages, DEFAULT_RULES } from '../src/model/captions.ts';
import { applyOp } from '../src/model/dispatch.ts';
import { timelineDuration } from '../src/model/ops.ts';
import { createProject } from '../src/model/project.ts';
import { levelRuns, orderedRuns, readingLines, reorderJoins } from '../src/model/reorder.ts';
import { buildTranscript } from '../src/model/transcript.ts';
import type { Project, Transcript } from '../src/model/types.ts';

// fps 100：一格 = 10ms。四句話，每句兩個字、每個字 0.5 秒；句子之間停 1 秒
const LINES = [['大家好', '我是阿明'], ['水管一直', '在漏水'], ['十次有九次', '不是管子壞'], ['記得', '先關水']];
function film(): { p: Project; t: Transcript } {
  const p = createProject('t', '測試', { fps: 100, settings: { padHeadMs: 60, padTailMs: 90, maxGapMs: 250, endHoldMs: 600 } });
  p.media.m1 = { id: 'm1', path: '/tmp/a.mp4', name: 'a.mp4', durationFrames: 1000, srcFps: 30, width: 1080, height: 1920, hasAudio: true, status: 'ready', transcript: 'ready' };
  p.counters.media = 1;
  p.counters.clip = 1;
  p.tracks.V1 = [{ id: 'c1', media: 'm1', in: 0, out: 1000, by: 'system' }];
  const segments = LINES.map((ws, i) => {
    const at = 0.5 + i * 2;
    return { start: at, end: at + 1, text: ws.join(''), words: ws.map((text, k) => ({ text, start: at + k * 0.5, end: at + k * 0.5 + 0.5 })) };
  });
  return { p, t: buildTranscript('m1', { model: 'x', language: 'zh', segments }, p.counters) };
}
const tight = () => {
  const { p, t } = film();
  return { t, p: applyOp(p, [t], 'remove_silence', {}, 'claude').project };
};
const go = (p: Project, t: Transcript, order: string[], args = {}) => applyOp(p, [t], 'arrange', { order, ...args }, 'claude');
const says = (p: Project, t: Transcript) => readingLines(p, [t]).filter((l) => l.startsWith('S')).map((l) => l.slice(0, 4));

describe('arrange：調整講話的順序', () => {
  it('最強的一句搬到最前面，其他的順序不變', () => {
    const { p, t } = tight();
    const r = go(p, t, ['S003']);
    expect(r.changed).toBe(true);
    expect(says(r.project, t)).toEqual(['S003', 'S001', 'S002', 'S004']);
    expect(timelineDuration(r.project)).toBe(timelineDuration(p));
    // 接點：S003→S001 往回跳、S002→S004 跳過搬走的那句；S001→S002 本來就連著
    expect(reorderJoins(r.project, [t]).map((j) => j.index)).toEqual([1, 3]);
  });

  it('招呼往後移', () => {
    const { p, t } = tight();
    expect(says(go(p, t, ['S002-S003', 'S001']).project, t)).toEqual(['S002', 'S003', 'S001', 'S004']);
  });

  it('改回錄影原本的順序：片段和沒搬過一樣', () => {
    const { p, t } = tight();
    const plain = (q: Project) => q.tracks.V1.map((c) => [c.media, c.in, c.out]);
    const moved = go(go(p, t, ['S004', 'S003']).project, t, ['S002']).project;
    expect(plain(go(moved, t, ['m1']).project)).toEqual(plain(p));
    // 停頓還沒收的時候也一樣，切開的會接回一整段
    const raw = film();
    expect(plain(go(go(raw.p, t, ['S003']).project, t, ['m1']).project)).toEqual([['m1', 0, 1000]]);
    expect(go(p, t, ['m1']).changed).toBe(false);
  });

  it('真的片：停頓剪過、片段邊緣沒有對在停頓正中間，也不會切出幾格的碎片', () => {
    const { p, t } = tight();
    // 第一、二句連成一段，尾巴多留 60 格（超過停頓正中間 10 格），後面的停頓剪掉
    p.tracks.V1 = [{ id: 'c1', media: 'm1', in: 44, out: 410, by: 'claude' }, { id: 'c2', media: 'm1', in: 444, out: 559, by: 'claude' }, { id: 'c3', media: 'm1', in: 644, out: 810, by: 'claude' }];
    const r = go(p, t, ['S003', 'S002']).project;
    expect(r.tracks.V1.map((c) => [c.in, c.out])).toEqual([[444, 559], [200, 410], [44, 200], [644, 810]]);
    expect(go(r, t, ['m1']).project.tracks.V1.map((c) => [c.in, c.out])).toEqual([[44, 410], [444, 559], [644, 810]]);
  });

  it('本來就切開的地方（推近在那裡換），改回原本的順序也還是切開的', () => {
    const { p, t } = tight();
    const cut = applyOp(p, [t], 'clip_split', { clip: p.tracks.V1[0]!.id, at: 56 }, 'claude').project;
    const plain = (q: Project) => q.tracks.V1.map((c) => [c.id, c.in, c.out]);
    expect(plain(go(go(cut, t, ['S002']).project, t, ['m1']).project)).toEqual(plain(cut));
  });

  it('招呼和痛點被聽成同一句時，用字的 ID 搬', () => {
    const { p, t } = film();
    const r = go(p, t, ['W00002-W00003']).project;
    expect(readingLines(r, [t]).filter((l) => /^S/.test(l)).map((l) => l.replace(/ \[.*?\]/, ''))).toEqual(['S001 我是阿明', 'S002 水管一直', 'S001 大家好', 'S002 在漏水', 'S003 十次有九次不是管子壞', 'S004 記得先關水']);
    // 再用句子的 ID 排：同一句裡照錄影的先後接回來
    expect(says(go(r, t, ['S001']).project, t)).toEqual(['S001', 'S002', 'S003', 'S004']);
  });

  it('剪掉的句子、寫兩次、找不到都會說清楚', () => {
    const { p, t } = tight();
    const cut = applyOp(p, [t], 'cut', { remove: ['S003'] }, 'claude').project;
    expect(() => go(cut, t, ['S003'])).toThrow('已經剪掉');
    expect(() => go(p, t, ['S002', 'S001-S003'])).toThrow('重複');
    expect(() => go(p, t, ['S099'])).toThrow('找不到');
    expect(() => go(p, t, [])).toThrow('空的');
  });

  it('使用者鎖定的片段不搬，使用者自己可以', () => {
    const { p, t } = tight();
    p.tracks.V1[2]!.locked = true;
    expect(() => go(p, t, ['S003'])).toThrow('鎖定');
    expect(says(go(p, t, ['S002']).project, t)).toEqual(['S002', 'S001', 'S003', 'S004']);
    expect(applyOp(p, [t], 'arrange', { order: ['S003'] }, 'you').changed).toBe(true);
  });

  it('最後一句搬到前面：它後面不留長停頓，新的最後一句有停留時間', () => {
    const { p, t } = tight();
    const hold = p.tracks.V1.at(-1)!.out;
    const v1 = go(p, t, ['S004']).project.tracks.V1;
    expect(v1[0]!.out).toBe(hold - 51); // 60 格的停留收成 9 格
    expect(v1.at(-1)!.out).toBe(550 + 60);
    // 後面接片尾：新的最後一句只多留 0.25 秒
    p.settings.brand = { outro: true };
    expect(go(p, t, ['S004']).project.tracks.V1.at(-1)!.out).toBe(550 + 25);
  });

  it('先放預告：另外切出來的一小段（m2）排到最前面，正片一句不少', () => {
    const { p, t } = tight();
    p.media.m2 = { ...p.media.m1!, id: 'm2', path: '/tmp/b.mp4', name: 'b.mp4', durationFrames: 115 };
    const teaser = buildTranscript('m2', { model: 'x', language: 'zh', segments: [{ start: 0.05, end: 1.05, text: '十次有九次不是管子壞', words: [{ text: '十次有九次', start: 0.05, end: 0.55 }, { text: '不是管子壞', start: 0.55, end: 1.05 }] }] }, p.counters);
    p.tracks.V1.push({ id: 'c99', media: 'm2', in: 0, out: 115, by: 'claude' });
    const r = applyOp(p, [t, teaser], 'arrange', { order: ['m2'] }, 'claude').project;
    expect(readingLines(r, [t, teaser]).map((l) => l.replace(/ \[.*?\]/, ''))).toEqual(['S005 十次有九次不是管子壞', '  ── 接點（片段 c1 前面）', 'S001 大家好我是阿明', 'S002 水管一直在漏水', 'S003 十次有九次不是管子壞', 'S004 記得先關水']);
  });

  it('預告和正片中間是接點（要拉平音量、放轉場）；素材照匯入的順序接就不是', () => {
    const { p, t } = tight();
    p.media.m2 = { ...p.media.m1!, id: 'm2', path: '/tmp/b.mp4', name: 'b.mp4', durationFrames: 115 };
    p.tracks.V1.push({ id: 'c99', media: 'm2', in: 0, out: 115, by: 'claude' });
    expect(reorderJoins(p, [t])).toEqual([]);
    const r = go(p, t, ['m2']).project;
    expect(reorderJoins(r, [t])).toEqual([{ clip: r.tracks.V1[1]!.id, index: 1 }]);
    expect(orderedRuns(r, [t]).map((x) => x.media)).toEqual(['m2', 'm1']);
  });

  it('照秒數放的音效會提醒重放', () => {
    const { p, t } = tight();
    const q = applyOp(p, [t], 'tracks', { add: [{ role: 'title' }] }, 'claude').project;
    const track = q.layers!.at(-1)!.id;
    const r = applyOp(q, [t], 'items', { add: [{ track, at: '1.5s', text: '字卡', template: 'title', durationMs: 500 }] }, 'claude').project;
    expect(go(r, t, ['S003']).summary).toContain('照秒數放的');
  });
});

describe('接點', () => {
  it('短的字幕頁不會跨過接點合併；沒調過順序的照舊', () => {
    const { p, t } = film();
    // 每句只剩很短的一個字，停頓收得很緊：一般會合併成一頁
    const raw = [0, 1, 2].map((i) => ({ start: i * 0.35, end: i * 0.35 + 0.3, text: '好', words: [{ text: ['關水', '漏水', '通管'][i]!, start: i * 0.35, end: i * 0.35 + 0.3 }] }));
    const short = buildTranscript('m1', { model: 'x', language: 'zh', segments: raw }, { clip: 1, word: 0, sentence: 0, media: 1 } as Project['counters']);
    const rules = { ...DEFAULT_RULES, phrasing: true };
    const pages = (q: Project) => buildCaptionPages(q, [short], rules).map((g) => g.words.map((w) => w.text).join(''));
    expect(pages(p).length).toBeLessThan(3);
    expect(pages(go(p, short, ['S003']).project)[0]).toBe('通管');
    expect(t.words.length).toBe(8);
  });

  it('差 2 dB 以上才調，跟最長的那段一樣大聲，最多 6 dB', () => {
    const runs = [{ media: 'm1', from: 400, to: 500, frames: 100 }, { media: 'm1', from: 0, to: 300, frames: 300 }, { media: 'm1', from: 600, to: 700, frames: 100 }, { media: 'm1', from: 800, to: 900, frames: 100 }];
    expect(levelRuns(runs, [-16.6, -20, -21, -35]).map((g) => [g.from, g.gainDb])).toEqual([[400, -3.4], [800, 6]]);
    expect(levelRuns(runs, [null, null, null, null])).toEqual([]);
  });

  it('音量記在片段上，改回原本的順序就拿掉', () => {
    const { p, t } = tight();
    const plan = go(p, t, ['S003']).project;
    const runs = orderedRuns(plan, [t]);
    expect(runs.length).toBe(3);
    expect(runs[1]!.kept).toEqual([[44, 159], [244, 359]]); // S001、S002，中間剪掉的停頓不算
    const q = go(p, t, ['S003'], { gains: levelRuns(runs, [-15, -20, -20.5]) }).project;
    expect(q.tracks.V1.map((c) => c.gainDb)).toEqual([-5, undefined, undefined, undefined]);
    expect(go(q, t, ['m1']).project.tracks.V1.some((c) => c.gainDb)).toBe(false);
  });
});
