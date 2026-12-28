import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { DEFAULT_FRAME, frameBox, frameGuides } from '../src/model/layout.ts';
import { blockSpan, fitSize } from '../src/model/textmetrics.ts';
import { DEFAULT_LOOK, DEFAULT_TEXT_LOOK } from '../src/remotion/props.ts';
import { cardBand, HOOK_RATIO, templateSpec } from '../src/remotion/styles.ts';
import { clearOfFaces } from '../src/server/layout.ts';
import { fixture } from './fixture.ts';

const zone = { top: 0.08, bottom: 0.22 };

describe('框式版型', () => {
  it('4:3 滿寬框：1080×810，中心在 45% 高度；字幕在框下方、標題在框上方空間中間、爆字在框中央', () => {
    const box = frameBox(DEFAULT_FRAME, 16 / 9, 1080, 1920);
    expect(box).toEqual({ x: 0, y: 459, w: 1080, h: 810 });
    const g = frameGuides(box, 1920, zone);
    expect(g.captionY).toBeCloseTo((459 + 810) / 1920 + 0.065, 5);
    expect(g.titleY).toBeCloseTo((0.08 + 459 / 1920) / 2, 5);
    expect(g.popY).toBeCloseTo((459 + 405) / 1920, 5);
  });

  it('原始比例、窄框；直式素材框太高時縮小到畫面 90%；位置不超出畫面', () => {
    expect(frameBox({ ...DEFAULT_FRAME, aspect: 'source', width: 0.8 }, 16 / 9, 1080, 1920)).toEqual({ x: 108, y: 621, w: 864, h: 486 });
    const tall = frameBox({ ...DEFAULT_FRAME, aspect: 'source' }, 9 / 16, 1080, 1920);
    expect(tall.h).toBe(1728);
    expect(tall.w).toBe(972);
    expect(frameBox({ ...DEFAULT_FRAME, aspect: '1:1', y: 0.8 }, 1, 1080, 1920).y).toBe(1920 - 1080);
  });

  it('字幕預設高度不會掉進下方安全區', () => {
    const box = frameBox({ ...DEFAULT_FRAME, aspect: '1:1', y: 0.6 }, 1, 1080, 1920);
    expect(frameGuides(box, 1920, zone).captionY).toBe(1 - 0.22 - 0.03);
  });

  it('settings 操作：部分欄位補齊預設、驗證範圍、null 回到全螢幕', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'settings', { layout: { aspect: '1:1', background: 'black' } }, 'you').project;
    expect(q.settings.layout).toEqual({ ...DEFAULT_FRAME, aspect: '1:1', background: 'black' });
    q = applyOp(q, [t], 'settings', { layout: { width: 0.9 } }, 'you').project;
    expect(q.settings.layout?.aspect).toBe('1:1');
    expect(q.settings.layout?.width).toBe(0.9);
    expect(() => applyOp(q, [t], 'settings', { layout: { background: 'pink' } }, 'you')).toThrow('background 只能是');
    expect(() => applyOp(q, [t], 'settings', { layout: { width: 0.3 } }, 'you')).toThrow('width 要在 0.6 到 1 之間');
    q = applyOp(q, [t], 'settings', { layout: null }, 'you').project;
    expect(q.settings.layout).toBeUndefined();
  });
});

describe('開頭大字', () => {
  it('兩行、每行 7 個字以內，放得下字幕的 1.3 倍以上', () => {
    const look = { ...DEFAULT_LOOK, safeLeft: 60 / 1080, safeRight: 120 / 1080, safeEdge: 60 / 1080 };
    const spec = { ...templateSpec('hook', DEFAULT_TEXT_LOOK, look), box: { color: '#000', radius: 0.2, padX: 0.4, padY: 0.14 } };
    const size = (text: string) => fitSize(88 * HOOK_RATIO.make, cardBand('hook', look).fit * 1080, () => blockSpan(text, spec));
    expect(size('洗衣機排水時\n【陽台】冒水') / 88).toBeGreaterThanOrEqual(HOOK_RATIO.min);
    expect(size('一二三四五六七\n一二三') / 88).toBeGreaterThanOrEqual(HOOK_RATIO.min);
    expect(size('洗衣機排水陽台冒水') / 88).toBeLessThan(HOOK_RATIO.min);
  });
  it('不蓋臉：臉上面放得下就放上面，左右錯開的臉不用讓', () => {
    const at = (faces: number[][]) => clearOfFaces(faces, 0.2, 0.5, 0.8, 0.15, 0.148, 0.44);
    expect(at([[0.2, 0.34, 0.6, 0.34]]) + 0.075).toBeLessThanOrEqual(0.34);
    expect(at([[0.2, 0.05, 0.6, 0.23]]) - 0.075).toBeGreaterThanOrEqual(0.28 - 0.005);
    expect(clearOfFaces([[0.92, 0.1, 0.08, 0.3]], 0.24, 0.4, 0.8, 0.15, 0.148, 0.44)).toBeCloseTo(0.24, 2);
  });
});
