import { describe, expect, it } from 'vitest';
// @ts-expect-error kit 是純 JS 模組（沒有型別）
import { LIMIT, find, heightOf, onScreen, overlap, planPhoto, share } from '../../kit/photo/plan.mjs';

/** 照片 1000×1333（3:4）。人用一塊長方形代表 */
const person = (x: number, y: number, w: number, h: number, name: string | null = null, face = true) => ({
  name,
  box: [x, y, w, h],
  head: [x + w / 2, y],
  face: face ? [x + w * 0.3, y + 0.02, w * 0.4, 0.06] : null,
  cells: Array.from({ length: 48 }, (_, i) => Array.from({ length: 36 }, (_, j) => (j / 36 >= x - 1e-9 && (j + 1) / 36 <= x + w + 1e-9 && i / 48 >= y - 1e-9 && (i + 1) / 48 <= y + h + 1e-9 ? 1 : 0))),
});
const photo = (people: any[], texts: any[] = []) => ({ width: 1000, height: 1333, people, texts });
const ratio = 1000 / 1333;
const worst = (a: any, b: any) => Math.max(...[a.from, a.to].flatMap((p) => [b.from, b.to].map((q) => overlap(p, q, ratio))));

describe('照片的構圖（kit/photo/plan.mjs）', () => {
  it('同一張照片出現兩次、三次，重疊都低於六成，範圍不超出照片', () => {
    const p = photo([], [{ text: 'OPEN', box: [0.3, 0.4, 0.3, 0.1] }]);
    for (const n of [2, 3]) {
      const plan = planPhoto(p, Array.from({ length: n }, (_, i) => ({ id: `s${i}` })));
      plan.forEach((a: any, i: number) => {
        expect(a.warn, a.id).toEqual([]);
        for (const w of [a.from, a.to]) {
          expect(Math.min(w.x, w.y)).toBeGreaterThanOrEqual(-1e-9);
          expect(w.x + w.w).toBeLessThanOrEqual(1 + 1e-9);
          expect(w.y + heightOf(w.w, ratio)).toBeLessThanOrEqual(1 + 1e-9);
        }
        plan.slice(i + 1).forEach((b: any) => expect(worst(a, b)).toBeLessThan(LIMIT.overlap));
      });
    }
  });

  it('路人站在一邊：裁到另一邊，不會出現', () => {
    const p = photo([person(1 / 12, 0.4, 1 / 6, 0.4)], [{ text: '12.26', box: [0.6, 0.45, 0.15, 0.05] }]);
    const [a] = planPhoto(p, [{ id: 'a', show: ['12.26'] }]);
    expect(a.strangers).toEqual([]);
    expect(a.warn).toEqual([]);
  });

  it('路人擋在一定要拍的東西前面：照拍，但要提醒', () => {
    const p = photo([person(1 / 3, 0.4, 1 / 6, 0.4)], [{ text: 'WE ARE OPEN', box: [0.25, 0.42, 0.5, 0.1] }]);
    const [a] = planPhoto(p, [{ id: 'a', show: ['open'] }]);
    expect(a.strangers.map((s: any) => s.n)).toEqual([1]);
    expect(a.warn.join()).toMatch(/避不開/);
    // 寫了名字就是主角，不用提醒
    const named = planPhoto(photo([person(1 / 3, 0.4, 1 / 6, 0.4, '小明')], p.texts), [{ id: 'a', show: ['open'] }]);
    expect(named[0].warn).toEqual([]);
  });

  it('打亮一個人：拍得到他的頭，畫面停住（名牌才對得準）；另一段要拍三個人就整張放', () => {
    const p = photo([person(1 / 18, 0.33, 1 / 4, 0.6, '甲'), person(7 / 18, 0.36, 1 / 6, 0.55, '乙'), person(11 / 18, 0.34, 1 / 4, 0.45, '丙')]);
    const [a, b] = planPhoto(p, [{ id: 'a', light: ['甲'] }, { id: 'b', light: ['丙', 'all'] }]);
    expect(a.from).toEqual(a.to);
    const [x, y] = onScreen(a.to, ratio, p.people[0]!.head);
    expect(x).toBeGreaterThan(0.1);
    expect(x).toBeLessThan(0.9);
    expect(y).toBeGreaterThan(0.1);
    expect(b.to.whole).toBe(true);
    expect(worst(a, b)).toBeLessThan(LIMIT.overlap);
  });

  it('同一張照片兩次都整張：做不到就提醒', () => {
    const plan = planPhoto(photo([]), [{ id: 'a', fit: 'whole' }, { id: 'b', fit: 'whole' }]);
    expect(plan[1].warn.join()).toMatch(/重疊 100%/);
  });

  it('找不到要拍的字會說有哪些', () => {
    expect(find('open!', photo([], [{ text: 'OPEN', box: [0, 0, 0.1, 0.1] }]))).toEqual([0, 0, 0.1, 0.1]);
    expect(() => planPhoto(photo([], [{ text: 'OPEN', box: [0, 0, 0.1, 0.1] }]), [{ id: 'a', show: ['關門'] }])).toThrow(/OPEN/);
    expect(share(person(0, 0, 1, 1), { whole: true }, ratio)).toBeCloseTo(1);
  });
});
