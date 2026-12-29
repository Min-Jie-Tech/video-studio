import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { DEFAULT_FRAME, frameBox, frameGuides } from '../src/model/layout.ts';
import { textElements } from '../src/model/overlap.ts';
import { blockSpan, fitSize } from '../src/model/textmetrics.ts';
import { DEFAULT_EFFECT_LOOK, DEFAULT_LOOK, DEFAULT_TEXT_LOOK, type ShortProps } from '../src/remotion/props.ts';
import { cardBand, HOOK_RATIO, templateSpec } from '../src/remotion/styles.ts';
import { arrangeLayout, cardBox, clearOfFaces, onFaces } from '../src/server/layout.ts';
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

describe('字卡不蓋臉', () => {
  const zone = { top: 0.148, bottom: 0.167, left: 0.056, right: 0.056, column: { from: 0.44, width: 0.111 } };
  const wm = { x: 0.076, y: 0.16, width: 0.24, opacity: 0.9, src: 'logo.png' };
  const props = (over: Partial<ShortProps> = {}): ShortProps => ({
    fps: 30, width: 1080, height: 1920, durationInFrames: 900, look: { ...DEFAULT_LOOK, safeLeft: 0.056, safeRight: 0.111, safeEdge: 0.056 }, textLook: DEFAULT_TEXT_LOOK, effectLook: DEFAULT_EFFECT_LOOK, pops: [], watermark: wm,
    visuals: [{ kind: 'text', id: 'i2', start: 0, end: 900, text: 'AI剪片\n【品牌一致】更重要', template: 'headline' }], ...over,
  }) as ShortProps;
  const card = (p: ShortProps) => p.visuals[0] as Extract<ShortProps['visuals'][number], { kind: 'text' }>;
  const near = [[0.03, 0.35, 0.56, 0.32]], tight = [[0.1, 0.16, 0.8, 0.5]];
  it('臉上面被 logo 佔住：標題放到 logo 右邊，不疊 logo、不蓋臉、在安全區裡', () => {
    const p = arrangeLayout(props(), zone, () => near), v = card(p), b = cardBox(v, p.textLook, p.look, 1080, 1920);
    expect(onFaces(near, b)).toBe(0);
    expect(b.x - b.w / 2).toBeGreaterThan(wm.x + wm.width);
    expect(b.x + b.w / 2).toBeLessThanOrEqual(1 - zone.right + 0.001);
    expect(b.y - b.h / 2).toBeGreaterThanOrEqual(zone.top - 0.001);
    expect(p.layoutIssues).toEqual([]);
  });
  it('沒有臉、臉不在那裡、自己擺過位置：照原本的', () => {
    const plain = card(arrangeLayout(props(), zone));
    expect(plain.pos).toBeUndefined();
    expect(card(arrangeLayout(props(), zone, () => [[0.2, 0.55, 0.5, 0.2]]))).toEqual(plain);
    const mine = props({ visuals: [{ ...card(props()), pos: { x: 0.5, y: 0.4 } }] });
    expect(card(arrangeLayout(mine, zone, () => near)).pos).toEqual({ x: 0.5, y: 0.4 });
  });
  it('開頭大字：logo 佔住臉上面，大字先用那裡，退場後 logo 才出現；不縮小', () => {
    const opener = { visuals: [{ kind: 'text', id: 'i1', start: 0, end: 75, text: '剪了10支片\n【風格一致】嗎？', template: 'hook' }] } as Partial<ShortProps>;
    const at = (p: ShortProps) => { const v = card(p); return { ...cardBox(v, p.textLook, p.look, 1080, 1920), y: v.y ?? p.textLook.hook.y }; };
    const before = arrangeLayout(props(opener), zone), p = arrangeLayout(props(opener), zone, () => near);
    expect(before.watermark).toEqual(wm);                       // 沒有臉：logo 從頭到尾，和以前一樣
    expect(onFaces(near, at(before))).toBe(1);                  // 以前的位置會蓋到
    expect(onFaces(near, at(p))).toBe(0);
    expect(at(p).size).toBe(at(before).size);
    expect(p.watermark).toEqual({ ...wm, from: 75 });
    expect(p.layoutIssues).toEqual(before.layoutIssues);
    expect(textElements(p).find((e) => e.id === 'logo')!.start).toBe(75);
    expect(arrangeLayout(props(opener), zone, () => [[0.2, 0.55, 0.5, 0.2]]).watermark).toEqual(wm);   // 臉不在那裡
    expect(arrangeLayout(props(opener), zone, () => [[0.1, 0.05, 0.8, 0.6]]).watermark).toEqual(wm);   // 讓了也沒用，就不動 logo
  });
  it('臉貼到最上面，哪裡都放不下：講出來；只停幾秒不算', () => {
    expect(arrangeLayout(props(), zone, () => tight).layoutIssues?.map((i) => i.message).join()).toContain('蓋到臉約 30 秒');
    const short = props({ visuals: [{ ...card(props()), end: 75 }] });
    expect(arrangeLayout(short, zone, () => tight).layoutIssues).toEqual([]);
  });
});
