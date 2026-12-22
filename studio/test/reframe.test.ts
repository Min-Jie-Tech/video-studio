import { describe, expect, it } from 'vitest';
import { avoidY, cropLeft, cropXExpr, focusX, objectPositionPct, reframeKeys, type TrackData, visibleFraction, xAt } from '../src/model/reframe.ts';

describe('自動轉直式', () => {
  it('關注點：最大的人臉優先，低信心的人臉不算，沒有就用顯著區，再沒有就置中', () => {
    expect(focusX({ t: 0, faces: [[0.1, 0.2, 0.1, 0.1, 0.9], [0.6, 0.2, 0.2, 0.2, 0.9]], focus: [0.3, 0.5] })).toBeCloseTo(0.7);
    expect(focusX({ t: 0, faces: [[0.6, 0.2, 0.2, 0.2, 0.2]], focus: [0.3, 0.5] })).toBe(0.3);
    expect(focusX({ t: 0, faces: [], focus: null })).toBe(0.5);
  });

  it('平滑並限制鏡頭速度：人突然跳到右邊，鏡頭每秒最多移動 0.25', () => {
    const samples = Array.from({ length: 16 }, (_, i) => ({ t: i / 4, faces: [], focus: [i < 8 ? 0.2 : 0.8, 0.5] }));
    const keys = reframeKeys({ rate: 4, width: 1920, height: 1080, samples }, { windowSec: 0.5, stepSec: 0.25 });
    for (let i = 1; i < keys.length; i++) expect(Math.abs(keys[i]![1] - keys[i - 1]![1])).toBeLessThanOrEqual(0.0625 + 0.001); // 每 0.25 秒最多 0.0625，加上四捨五入誤差
    expect(keys[0]![1]).toBeCloseTo(0.2);
    expect(keys.at(-1)![1]).toBeGreaterThan(0.5);
  });

  it('內插、可見寬度、裁切位置、object-position', () => {
    expect(xAt([[0, 0.2], [2, 0.6]], 1)).toBeCloseTo(0.4);
    expect(xAt([[0, 0.2], [2, 0.6]], 9)).toBe(0.6);
    const v = visibleFraction(1920, 1080, 1080, 1920); // 16:9 → 9:16
    expect(v).toBeCloseTo(0.3164, 3);
    expect(cropLeft(0.05, v)).toBe(0); // 不會超出左邊
    expect(cropLeft(0.99, v)).toBeCloseTo(1 - v); // 不會超出右邊
    expect(objectPositionPct(0.5, v)).toBeCloseTo(50);
    expect(objectPositionPct(0.5, 1)).toBe(50);
    expect(visibleFraction(1080, 1920, 1080, 1920)).toBe(1); // 直式素材不用裁
  });

  it('ffmpeg 運算式和 xAt 算出一樣的位置', () => {
    const keys: [number, number][] = [[0, 0.3], [1, 0.5], [2, 0.7]];
    const expr = cropXExpr(keys, { start: 0.5, duration: 1, speed: 1, scaledW: 3413, outW: 1080 });
    // 用 JS 模擬 ffmpeg 的運算式，t = 0.25 → 素材時間 0.75
    const js = expr.replace(/lt\(/g, 'lt(').replace(/\bt\b/g, '0.25');
    const evalExpr = new Function('lt', 'max', 'min', 'iff', `return ${js.replace(/if\(/g, 'iff(')};`);
    const got = evalExpr((a: number, b: number) => a < b, Math.max, Math.min, (c: boolean, a: number, b: number) => (c ? a : b));
    const expected = Math.max(0, Math.min(3413 - 1080, xAt(keys, 0.75) * 3413 - 540));
    expect(got).toBeCloseTo(expected, 1);
  });

  it('字幕避開人臉：臉在字幕上方就往下移，臉在下方就往上移，沒壓到不動', () => {
    expect(avoidY([[0.3, 0.55, 0.3, 0.15]], 0.66)).toBe(0.76);
    expect(avoidY([[0.3, 0.6, 0.3, 0.3]], 0.66)).toBe(0.45);
    expect(avoidY([[0.3, 0.1, 0.3, 0.2]], 0.66)).toBeUndefined();
  });
});

export type { TrackData };
