import { describe, expect, it } from 'vitest';
import { faceExtent, faceFocus, faceFraming, PERSON_ZOOM_MAX, steadyPoint } from '../src/model/face-room.ts';
import { focusAt, type FocusSpan } from '../src/model/focus.ts';

const face = (left: number, right: number, top = 0.37, bottom = 0.75) => ({ left, right, top, bottom });
/** 跳剪推近之後，畫面上的位置 */
const at = (v: number, f: { scale: number; x?: number }, punch = 0) => (f.x ?? 0.5) + (v - (f.x ?? 0.5)) * f.scale * (1 + punch);

describe('推近時臉不出畫面', () => {
  it('人在中間：和以前一樣往正中間放大', () => {
    expect(faceFraming(1.12, false, face(0.25, 0.7))).toEqual({ scale: 1.12 });
    expect(faceFraming(1.12, false, null)).toEqual({ scale: 1.12 });
    expect(faceFraming(1, false, face(0.01, 0.6))).toEqual({ scale: 1 });
  });

  it('人靠左、靠右：往那一邊放大，照樣推近，臉不會多切掉', () => {
    const left = faceFraming(1.12, false, face(0.03, 0.6));
    expect(left.scale).toBe(1.12);
    expect(at(0.03, left)).toBeGreaterThanOrEqual(0.019);
    const right = faceFraming(1.12, false, face(0.4, 0.96));
    expect(at(0.96, right)).toBeLessThanOrEqual(0.981);
  });

  it('臉本來就有一點在畫面外：不會被推出去更多', () => {
    const f = faceFraming(1.12, false, face(-0.07, 0.6));
    expect(f.x).toBe(0);
    expect(at(-0.07, f)).toBeGreaterThan(-0.08); // 往正中間放大會變成 -0.14
  });

  it('爆字同時推近的也算進去', () => {
    const f = faceFraming(1, false, face(0.05, 0.6), 0.15);
    expect(at(0.05, f, 0.15)).toBeGreaterThanOrEqual(0.019);
  });

  it('臉大到兩邊都放不下：自動的少推一點，手動指定的照指定的', () => {
    const big = face(0.05, 0.95);
    const f = faceFraming(1.12, false, big);
    expect(f.scale).toBeLessThan(1.12);
    expect(at(0.05, f)).toBeGreaterThanOrEqual(0.018);
    expect(at(0.95, f)).toBeLessThanOrEqual(0.982);
    expect(faceFraming(1.4, true, big).scale).toBe(1.4);
    expect(steadyPoint(0.05, 0.95, 1.4, 0.5)).toBeCloseTo(0.5, 5);
  });

  it('後面小小的路人不算', () => {
    expect(faceExtent([[0.3, 0.3, 0.4, 0.3], [0.01, 0.3, 0.05, 0.04]])).toEqual({ left: 0.3, right: 0.7, top: 0.3, bottom: 0.6 });
    expect(faceExtent([])).toBeNull();
  });
});

describe('推近臉', () => {
  const span = (x: Partial<FocusSpan>): FocusSpan => ({ id: 'Z1', start: 0, end: 200, x: 0.38, y: 0.45, zoom: 1.22, ease: 10, from: 'W1', to: 'W2', ...x });
  const seen = (v: [number, number], f: FocusSpan) => {
    const { scale, tx, ty } = focusAt(100, [f]);
    return [0.5 + (v[0] - 0.5) * scale + tx, 0.5 + (v[1] - 0.5) * scale + ty] as const;
  };

  it('雲端那支片的實況：1.22 倍疊上跳剪 1.12 倍，收到臉在畫面裡、頭頂和下巴都不太動', () => {
    const b = face(-0.02, 0.6, 0.37, 0.76);
    const f = faceFocus(span({}), b, 1.12);
    expect(f.zoom * 1.12).toBeLessThanOrEqual(PERSON_ZOOM_MAX);
    expect(seen([b.left, b.bottom], f)[0]).toBeGreaterThan(-0.03);
    expect(seen([b.right, b.bottom], f)[1]).toBeLessThanOrEqual(0.791);
    // 沒有疊上跳剪推近也一樣：頭頂不會頂到標題
    const alone = faceFocus(span({}), b, 1);
    expect(alone.zoom).toBeLessThan(1.17);
    expect(seen([b.right, b.top], alone)[1]).toBeGreaterThanOrEqual(0.339);
    expect(seen([b.right, b.bottom], alone)[1]).toBeLessThanOrEqual(0.791);
    // 沒有收的話，下巴會掉到這裡
    expect(seen([b.left, b.bottom], span({}))[1]).toBeGreaterThan(0.85);
  });

  it('慢慢推近也一樣：不動的那一點往臉靠的那一邊移', () => {
    const f = faceFocus(span({ push: { open: 1, back: 0 }, zoom: 1.1, x: 0.3 }), face(0.02, 0.6), 1);
    expect(f.zoom).toBe(1.1);
    expect(f.x).toBeLessThan(0.05);
  });

  it('推近按鈕、手上的東西、角落的小視訊：照指定的', () => {
    const button = span({ x: 0.8, y: 0.9, zoom: 2 });
    expect(faceFocus(button, face(0.1, 0.5, 0.2, 0.5), 1)).toBe(button);
    const webcam = span({ x: 0.85, y: 0.12, zoom: 2 });
    expect(faceFocus(webcam, face(0.8, 0.9, 0.08, 0.16), 1)).toBe(webcam);
    expect(faceFocus(button, null, 1.12)).toBe(button);
  });
});
