import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { buildFocus, focusAt, type FocusSpan } from '../src/model/focus.ts';
import { fixture } from './fixture.ts';

const span = (o: Partial<FocusSpan> = {}): FocusSpan => ({ id: 'Z1', start: 100, end: 200, x: 0.8, y: 0.3, zoom: 2, ease: 10, from: 'W1', to: 'W2', ...o });

describe('區域放大', () => {
  it('從講第一個字開始推近、講完最後一個字後拉回；剪輯後跟著字走', () => {
    const { p, t } = fixture();
    // fps 100：「今天來聊」W00003–W00005 在 2.0–3.0 秒
    let q = applyOp(p, [t], 'effects', { addFocus: [{ word: 'W00003-W00005', x: 0.7, y: 0.4, zoom: 2.5 }] }, 'you').project;
    expect(q.effects?.focus).toEqual([{ id: 'Z1', from: 'W00003', to: 'W00005', x: 0.7, y: 0.4, zoom: 2.5 }]);
    const [s] = buildFocus(q, [t]);
    expect(s).toMatchObject({ id: 'Z1', start: 200, end: 340, ease: 40 });
    // 剪掉前面的「大家好」：放大跟著往前
    q = applyOp(q, [t], 'cut', { remove: ['W00001-W00002'] }, 'you').project;
    expect(buildFocus(q, [t])[0]!.start).toBeLessThan(200);
    // 字全部剪掉就不出現
    q = applyOp(q, [t], 'cut', { remove: ['W00003-W00005'] }, 'you').project;
    expect(buildFocus(q, [t])).toEqual([]);
  });

  it('推近、停住、拉回：平滑曲線，前後回到原樣', () => {
    const s = [span()];
    expect(focusAt(99, s)).toEqual({ scale: 1, tx: 0, ty: 0 });
    expect(focusAt(100, s).scale).toBe(1);
    expect(focusAt(105, s).scale).toBeCloseTo(1.5, 5);
    const hold = focusAt(150, s);
    expect(hold.scale).toBe(2);
    expect(focusAt(195, s).scale).toBeCloseTo(1.5, 5);
    expect(focusAt(200, s).scale).toBe(1);
    // 放大 2 倍、中心 (0.8, 0.3)：視窗不超出畫面 → x 中心夾到 0.75；位移 = -2 × (中心 - 0.5)
    expect(hold.tx).toBeCloseTo(-0.5, 5);
    expect(hold.ty).toBeCloseTo(0.4, 5);
  });

  it('慢慢推近：整句一直靠近臉，臉留在原地；前後是剪接點就直接切，不是就平順接回', () => {
    const { p, t } = fixture();
    const q = applyOp(p, [t], 'effects', { addFocus: [{ word: 'W00003-W00005', x: 0.6, y: 0.3, push: true }] }, 'you').project;
    const s = buildFocus(q, [t]);
    expect(s[0]).toMatchObject({ start: 200, end: 340, zoom: 1.1, push: { open: 1, back: 40 } });
    const at = (f: number) => focusAt(f, s);
    expect(at(200).scale).toBe(1);
    for (let f = 201; f < 300; f++) expect(at(f).scale).toBeGreaterThan(at(f - 1).scale);
    expect(at(299).scale).toBeCloseTo(1.1, 5);
    expect(at(339).scale).toBeLessThan(1.002);
    // 臉（0.6, 0.3）放大後還在同一個位置
    const z = at(290);
    expect(0.5 + (0.6 - 0.5) * z.scale + z.tx).toBeCloseTo(0.6, 6);
    expect(0.5 + (0.3 - 0.5) * z.scale + z.ty).toBeCloseTo(0.3, 6);
    // 前後的字剪掉：變成從剪接點開始、在剪接點結束
    const cut = applyOp(q, [t], 'cut', { remove: ['W00001-W00002', 'W00006-W00007'] }, 'you').project;
    const c = buildFocus(cut, [t])[0]!;
    expect(c.push).toEqual({ open: 1.02, back: 0 });
    expect(focusAt(c.start, [c]).scale).toBeCloseTo(1.02, 5);
    expect(focusAt(c.end - 1, [c]).scale).toBeCloseTo(1.1, 5);
    expect(focusAt(c.end, [c]).scale).toBe(1);
  });

  it('參數檢查：倍率、位置範圍', () => {
    const { p, t } = fixture();
    expect(() => applyOp(p, [t], 'effects', { addFocus: [{ word: 'W00003', x: 0.5, y: 0.5, zoom: 6 }] }, 'you')).toThrow('zoom 要在 1.1 到 4 之間');
    expect(() => applyOp(p, [t], 'effects', { addFocus: [{ word: 'W00003', x: 1.5, y: 0.5 }] }, 'you')).toThrow('x 要在 0 到 1 之間');
    const q = applyOp(p, [t], 'effects', { addFocus: [{ word: 'W00003', x: 0.5, y: 0.5 }] }, 'you').project;
    expect(q.effects?.focus?.[0]?.zoom).toBe(2);
    expect(applyOp(q, [t], 'effects', { removeFocus: ['Z1'] }, 'you').project.effects?.focus).toBeUndefined();
  });
});
