import { describe, expect, it } from 'vitest';
import { snapEdges, snapMove, type SnapPoint, snapResize, snapTextPos } from '../src/model/snap.ts';

const points: SnapPoint[] = [
  { frame: 0, kind: 'cut' },
  { frame: 60, kind: 'playhead' },
  { frame: 64, kind: 'cut' },
  { frame: 120, kind: 'item' },
];

describe('拖曳吸附', () => {
  it('開始邊緣靠近播放頭就對齊到播放頭', () => {
    expect(snapMove(57.6, 30, points, 4)).toEqual({ start: 60, point: { frame: 60, kind: 'playhead' } });
  });

  it('播放頭優先：附近同時有切點時，即使切點比較近也吸到播放頭', () => {
    // 開始邊緣 63：離切點 64 一格、離播放頭 60 三格
    expect(snapMove(63, 30, points, 4).point?.kind).toBe('playhead');
  });

  it('結束邊緣也會吸附（項目的尾巴對齊下一個項目的開頭）', () => {
    // 開始 88.5、長度 30 → 結束 118.5，靠近 120
    expect(snapMove(88.5, 30, points, 4)).toEqual({ start: 90, point: { frame: 120, kind: 'item' } });
  });

  it('音效打點對齊播放頭：開始比播放頭早「打點」那麼多格', () => {
    // 打點在開始後 9 格；拖到開始 50.5 → 打點 59.5，吸到播放頭 60 → 開始 51
    expect(snapMove(50.5, 36, points, 4, 9)).toEqual({ start: 51, point: { frame: 60, kind: 'playhead' } });
  });

  it('背景音樂的拍點：比其他項目的頭尾優先，和切點一樣取最近的', () => {
    const pts: SnapPoint[] = [
      { frame: 200, kind: 'item' },
      { frame: 204, kind: 'beat' },
      { frame: 210, kind: 'cut' },
    ];
    expect(snapEdges([201], pts, 10).point?.kind).toBe('beat');
    expect(snapEdges([209], pts, 10).point?.kind).toBe('cut');
  });

  it('太遠不吸附，只取整數格', () => {
    expect(snapMove(30.4, 10, points, 4)).toEqual({ start: 30, point: null });
    expect(snapEdges([200], points, 4)).toEqual({ delta: 0, point: null });
  });

  it('拖右邊緣：結束對齊吸附點，但不會吸到開始之前的點、不會短於 1 格', () => {
    expect(snapResize(40, 62.5, points, 4)).toEqual({ end: 60, point: { frame: 60, kind: 'playhead' } });
    expect(snapResize(62, 62.3, points, 4)).toEqual({ end: 64, point: { frame: 64, kind: 'cut' } });
    expect(snapResize(100, 99, [], 4)).toEqual({ end: 101, point: null });
  });
});

describe('畫面上拖曳字卡的吸附', () => {
  const zone = { top: 0.08, bottom: 0.22, left: 0.05, right: 0.15 };
  it('靠近中線就置中，顯示參考線', () => {
    expect(snapTextPos(0.507, 0.3, 0.2, 0.03, zone, 0.012)).toEqual({ x: 0.5, y: 0.3, guideX: 0.5 });
  });
  it('字卡上緣對齊安全區上緣、下緣對齊安全區下緣', () => {
    // 半高 0.03：中心 0.115 → 上緣 0.085，吸到上緣 0.08 → 中心 0.11
    expect(snapTextPos(0.3, 0.115, 0.1, 0.03, zone, 0.012)).toMatchObject({ y: 0.11, guideY: 0.08 });
    expect(snapTextPos(0.3, 0.745, 0.1, 0.03, zone, 0.012)).toMatchObject({ y: 0.75, guideY: 0.78 });
  });
  it('太遠不吸附；拖出畫面時中心點留在畫面內', () => {
    expect(snapTextPos(0.3, 0.4, 0.1, 0.03, zone, 0.012)).toEqual({ x: 0.3, y: 0.4 });
    expect(snapTextPos(-0.2, 1.3, 0.1, 0.03, undefined, 0.012)).toEqual({ x: 0.02, y: 0.98 });
  });
});
