import { describe, expect, it } from 'vitest';
import { arrange, type LayoutElement } from '../src/model/arrange.ts';
import { blockedBy, PLATFORM_ZONES, unionZone, zoneFor } from '../src/model/safezone.ts';

const zone = { top: 0.06, bottom: 0.17, left: 0.05, right: 0.04, column: { from: 0.5, width: 0.11 } };
const el = (o: Partial<LayoutElement> & Pick<LayoutElement, 'id' | 'kind'>): LayoutElement => ({
  text: o.id,
  start: 0,
  end: 100,
  x: 0.5,
  y: 0.5,
  w: 0.6,
  h: 0.05,
  movable: true,
  ...o,
});

describe('安全區', () => {
  it('全部平台取聯集：上下取最寬、按鈕欄取最早開始和最寬', () => {
    const all = zoneFor('all');
    expect(all).toEqual(unionZone(Object.values(PLATFORM_ZONES)));
    // 上方最嚴的是 Threads（動態牆裁成 4:5），下方是 TikTok
    expect(all.top).toBe(PLATFORM_ZONES.threads.top);
    expect(all.top).toBeGreaterThan(PLATFORM_ZONES.instagram.top);
    expect(all.bottom).toBe(PLATFORM_ZONES.tiktok.bottom);
    expect(Math.abs(all.top * 1920 - 285)).toBeLessThan(2);
    expect(all.column).toEqual({ from: 0.44, width: PLATFORM_ZONES.tiktok.column!.width });
    expect(zoneFor('tiktok', { top: 0.1, bottom: 0.2, left: 0.05, right: 0.05 }).top).toBe(0.1);
  });

  it('判斷被哪些介面擋住：右側按鈕只擋中間以下', () => {
    expect(blockedBy(zone, { x: 0.5, y: 0.03, w: 0.5, h: 0.04 })).toEqual(['top']);
    expect(blockedBy(zone, { x: 0.5, y: 0.9, w: 0.5, h: 0.04 })).toEqual(['bottom']);
    // 寬到右邊緣、在中間以下 → 按鈕；在中間以上 → 只是太靠邊
    expect(blockedBy(zone, { x: 0.55, y: 0.7, w: 0.8, h: 0.04 })).toEqual(['buttons']);
    expect(blockedBy(zone, { x: 0.55, y: 0.3, w: 0.84, h: 0.04 })).toEqual(['edge']);
    expect(blockedBy(zone, { x: 0.5, y: 0.6, w: 0.6, h: 0.05 })).toEqual([]);
  });
});

describe('版面排列', () => {
  it('同時出現的標題字卡和常駐標題重疊：字卡（優先順序低）移到最近的空位', () => {
    const r = arrange([el({ id: 'h', kind: 'headline', y: 0.15, h: 0.1 }), el({ id: 't', kind: 'title', y: 0.16, h: 0.05 })], zone);
    expect(r.y.get('h')).toBe(0.15);
    // 常駐標題 0.10–0.20 → 字卡放在下面：0.20 + 0.025 + 間距
    expect(r.y.get('t')).toBeCloseTo(0.15 + 0.075 + 0.012, 5);
    expect(r.issues).toEqual([]);
  });

  it('不同時間出現就不用移；爆字比字卡優先', () => {
    const r = arrange(
      [el({ id: 't', kind: 'title', y: 0.45 }), el({ id: 'p', kind: 'pop', y: 0.45, h: 0.08 }), el({ id: 'later', kind: 'title', y: 0.45, start: 200, end: 300 })],
      zone,
    );
    expect(r.y.get('p')).toBe(0.45);
    expect(r.y.get('t')).not.toBe(0.45);
    expect(r.y.get('later')).toBe(0.45);
  });

  it('沒指定位置的字卡在下方遮擋區：移回安全區', () => {
    const r = arrange([el({ id: 'l', kind: 'label', y: 0.9, h: 0.04 })], zone);
    expect(r.y.get('l')).toBeCloseTo(1 - 0.17 - 0.02, 5);
    expect(r.issues).toEqual([]);
  });

  it('手動指定位置的不移動，只回報重疊和遮擋', () => {
    const r = arrange(
      [el({ id: 'P01', kind: 'caption', y: 0.7, h: 0.06 }), el({ id: 'cta', kind: 'title', text: '追蹤我', y: 0.71, movable: false }), el({ id: 'low', kind: 'label', text: '小提醒', y: 0.92, movable: false })],
      zone,
    );
    expect(r.y.get('cta')).toBe(0.71);
    expect(r.issues.map((i) => [i.kind, i.ids.join(',')])).toEqual([
      ['overlap', 'cta,P01'],
      ['unsafe', 'low'],
    ]);
    expect(r.issues[0]!.message).toContain('手動指定');
    expect(r.issues[1]!.message).toContain('下方會被帳號名稱');
  });

  it('每一頁字幕都壓到按鈕：只回報一次，附上頁數', () => {
    const pages = [0, 1, 2].map((i) => el({ id: `P0${i}`, kind: 'caption', text: `第${i}頁`, x: 0.55, y: 0.72, w: 0.85, start: i * 30, end: i * 30 + 30, movable: false }));
    const r = arrange(pages, zone);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]!.message).toContain('右下會被按讚');
    expect(r.issues[0]!.message).toContain('共 3 頁');
  });
});

describe('版面問題歸類', () => {
  it('一個字卡壓到好幾頁字幕：歸成一筆', () => {
    const pages = [0, 1].map((i) => el({ id: `P0${i}`, kind: 'caption', text: `頁${i}`, y: 0.7, start: i * 50, end: i * 50 + 50, movable: false }));
    const r = arrange([...pages, el({ id: 'i9', kind: 'title', text: '壓到字幕', y: 0.7, movable: false })], zone);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]!.message).toContain('和字幕重疊（共 2 頁）');
  });
});
