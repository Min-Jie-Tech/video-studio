import { describe, expect, it } from 'vitest';
import { type BeatInfo, beatEnvelope, beatGrid, beatPositions, buildBeatHits, nearestBeat, selectBeats, shiftAnchor } from '../src/model/beats.ts';
import { applyOp } from '../src/model/dispatch.ts';
import { buildPops } from '../src/model/effects.ts';
import { resolveItems } from '../src/model/tracks.ts';
import { fixture } from './fixture.ts';

// 120 BPM：0.1 秒起每 0.5 秒一拍；第二拍（0.6）是第一個重拍
const beats = Array.from({ length: 20 }, (_, i) => Math.round((0.1 + i * 0.5) * 1000) / 1000);
const info: BeatInfo = { bpm: 120, beats, downbeats: beats.filter((_, i) => i % 4 === 1), duration: 10, confidence: 10 };
const FPS = 100;

describe('拍點換算', () => {
  it('小節裡的第幾拍：重拍之前的往前倒數', () => {
    expect(beatPositions(info).slice(0, 7)).toEqual([3, 0, 1, 2, 3, 0, 1]);
    // 沒有重拍資料：每 4 拍一小節
    expect(beatPositions({ ...info, downbeats: [] }).slice(0, 5)).toEqual([0, 1, 2, 3, 0]);
  });

  it('音樂放在時間軸的位置、從音樂中間開始（trimBefore）、循環', () => {
    // 從時間軸 200 格開始、從音樂 0.5 秒開始：音樂的 0.6 秒拍點在時間軸 210 格
    const g = beatGrid([{ start: 200, end: 400, trimBefore: 50, loop: false, info }], FPS);
    expect(g[0]).toEqual({ frame: 210, pos: 0 });
    expect(g.every((b) => b.frame >= 200 && b.frame < 400)).toBe(true);
    // 2 秒的音樂循環兩次：第二輪的第一拍在 0 + 200 + 10
    const short = { ...info, beats: [0.1, 0.6, 1.1, 1.6], downbeats: [0.1], duration: 2 };
    const loop = beatGrid([{ start: 0, end: 400, trimBefore: 0, length: 200, loop: true, info: short }], FPS);
    expect(loop.map((b) => b.frame)).toEqual([10, 60, 110, 160, 210, 260, 310, 360]);
    expect(loop.map((b) => b.pos)).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
  });

  it('最近的拍點、每兩拍／每小節', () => {
    const g = beatGrid([{ start: 0, end: 1000, trimBefore: 0, loop: false, info }], FPS);
    expect(nearestBeat(g, 72, 20)?.frame).toBe(60);
    expect(nearestBeat(g, 85, 10)).toBeUndefined();
    expect(selectBeats(g, 4).map((b) => b.frame).slice(0, 3)).toEqual([60, 260, 460]);
    expect(selectBeats(g, 2, [0, 300]).map((b) => b.frame)).toEqual([60, 160, 260]);
  });

  it('拍點特效：打在拍上最強、很快衰減', () => {
    expect(beatEnvelope(99, 100, 30)).toBe(0);
    expect(beatEnvelope(100, 100, 30)).toBe(1);
    expect(beatEnvelope(103, 100, 30)).toBeLessThan(0.35);
    expect(beatEnvelope(113, 100, 30)).toBe(0);
  });

  it('錨點平移：偏移相加、歸零就拿掉', () => {
    expect(shiftAnchor({ type: 'word', word: 'W1', offset: 5 }, -5)).toEqual({ type: 'word', word: 'W1' });
    expect(shiftAnchor({ type: 'start' }, 12)).toEqual({ type: 'start', offset: 12 });
    expect(shiftAnchor({ type: 'time', frame: 10 }, -20)).toEqual({ type: 'time', frame: 0 });
  });
});

describe('卡點操作', () => {
  const grid = beatGrid([{ start: 0, end: 1000, trimBefore: 0, loop: false, info }], FPS).map((b) => b.frame);

  it('卡點特效：整支片或指定範圍（剪掉的字不算）', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'beats', { addEffects: [{ kind: 'pulse', every: 4 }, { kind: 'flash', every: 1, word: 'W00003-W00005' }] }, 'claude').project;
    expect(q.effects!.beats).toEqual([
      { id: 'B1', kind: 'pulse', every: 4 },
      { id: 'B2', kind: 'flash', every: 1, from: 'W00003', to: 'W00005' },
    ]);
    const g = beatGrid([{ start: 0, end: 1000, trimBefore: 0, loop: false, info }], FPS);
    const hits = buildBeatHits(q, [t], g);
    expect(hits.filter((h) => h.kind === 'pulse').map((h) => h.frame).slice(0, 2)).toEqual([60, 260]);
    // 「今天來聊」2.0–3.0 秒：210、260 兩拍
    expect(hits.filter((h) => h.kind === 'flash').map((h) => h.frame)).toEqual([210, 260]);
    expect(hits[0]!.amount).toBe(0.06);
    q = applyOp(q, [t], 'beats', { removeEffects: ['B1'] }, 'claude').project;
    expect(q.effects!.beats!.map((b) => b.id)).toEqual(['B2']);
    expect(() => applyOp(q, [t], 'beats', { addEffects: [{ kind: 'spin' }] }, 'claude')).toThrow('kind 只能是');
    expect(() => applyOp(q, [t], 'beats', { addEffects: [{ kind: 'pulse', every: 3 }] }, 'claude')).toThrow('every 只能是');
  });

  it('對齊拍點：字卡、音效（打點）、爆字移到最近的拍，常駐標題不動', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'tracks', { add: [{ role: 'title' }, { role: 'sfx' }] }, 'claude').project;
    const [title, sfx] = q.layers!.map((x) => x.id);
    q = applyOp(
      q,
      [t],
      'items',
      {
        add: [
          { track: title, at: 'W00003', text: '今天', durationMs: 800 }, // 200 格 → 最近的拍 210
          { track: title, at: 'start', end: 'end', text: '常駐', template: 'headline' },
          { track: sfx, at: 'W00004', src: 'lib:sfx/pop.wav', srcFrames: 50 }, // 240 格，打點 +15 → 255 → 260
        ],
      },
      'claude',
    ).project;
    q = applyOp(q, [t], 'effects', { addPops: [{ word: 'W00008' }] }, 'claude').project; // 「個」3.9 秒 → 410
    const items = q.layers!.flatMap((x) => x.items);
    const r = applyOp(q, [t], 'beats', { align: { grid, hits: { [items[2]!.id]: 15 } } }, 'claude');
    expect(r.summary).toContain('3 個對齊到最近的拍點');
    const res = resolveItems(r.project, [t]);
    const at = (id: string) => res.find((x) => x.item.id === id)!.start;
    expect(at(items[0]!.id)).toBe(210);
    expect(at(items[1]!.id)).toBe(0);
    expect(at(items[2]!.id) + 15).toBe(260);
    // 字卡的長度不變
    const card = res.find((x) => x.item.id === items[0]!.id)!;
    expect(card.end - card.start).toBe(80);
    expect(buildPops(r.project, [t])[0]!.start).toBe(410);
    expect(r.project.effects!.pops[0]!.shift).toBe(20);
    // 太遠的不動
    const far = applyOp(q, [t], 'beats', { align: { grid: [900], maxMs: 100 } }, 'claude');
    expect(far.summary).toContain('離拍點太遠');
    expect(() => applyOp(q, [t], 'beats', { align: { grid: [] } }, 'claude')).toThrow('還沒有拍點');
  });

  it('音樂結尾：音樂本身的結尾對齊影片結尾、或影片結尾落在重拍上', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'tracks', { add: [{ role: 'bgm' }] }, 'claude').project;
    const bgm = q.layers![0]!.id;
    q = applyOp(q, [t], 'items', { add: [{ track: bgm, at: 'start', end: 'end', src: 'lib:music/a.wav', srcFrames: 3000, loop: true }] }, 'claude').project;
    const item = q.layers![0]!.items[0]!.id;
    // 影片 1000 格、音樂 3000 格：從音樂 2000 格開始
    let r = applyOp(q, [t], 'beats', { bgmEnd: { item, mode: 'song_end', srcFrames: 3000 } }, 'claude').project;
    expect(r.layers![0]!.items[0]).toMatchObject({ trimBefore: 2000 });
    expect(r.layers![0]!.items[0]!.loop).toBeUndefined();
    // 影片 1000 格的結尾要落在重拍：可以從 60、260、1060、1260、1860 開始，取離目前起點（2000）最近的
    r = applyOp(r, [t], 'beats', { bgmEnd: { item, mode: 'downbeat', srcFrames: 3000, downbeats: [60, 1060, 1260, 2060, 2260, 2860] } }, 'claude').project;
    expect(r.layers![0]!.items[0]!.trimBefore).toBe(1860);
    expect(() => applyOp(q, [t], 'beats', { bgmEnd: { item, mode: 'song_end', srcFrames: 500 } }, 'claude')).toThrow('音樂比這段還短');
    // 音樂後面有靜音（實際在 2800 格結束）、成品後面還有 48 格結尾卡：音樂結尾對齊結尾卡結束
    r = applyOp(q, [t], 'beats', { bgmEnd: { item, mode: 'song_end', srcFrames: 3000, musicEnd: 2800, outroFrames: 48 } }, 'claude').project;
    expect(r.layers![0]!.items[0]!.trimBefore).toBe(2800 - 1048);
  });
});
