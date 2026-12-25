import { describe, expect, it } from 'vitest';
import type { FxPage, FxToken } from '../src/model/capfx.ts';
import { overlapFindings, probeMoments, textElements } from '../src/model/overlap.ts';
import { DEFAULT_PROPS, type ShortProps, type VisualLayer } from '../src/remotion/props.ts';
import { count } from '../src/server/overlap.ts';

const tok = (id: string, text: string, start: number): FxToken => ({ id, text, act: 'calm', start, end: start + 10, size: 1, beats: [0] });
const page = (id: string, start: number, rows: string[]): FxPage => ({ id, start, end: start + 60, rows: rows.map((t, i) => [tok(`${id}${i}`, t, start + i * 10)]) });
const card = (id: string, text: string, start: number, end: number): VisualLayer => ({ kind: 'text', id, text, start, end, template: 'title' });
const props = (pages: FxPage[], visuals: VisualLayer[] = [], more: Partial<ShortProps> = {}): ShortProps =>
  ({ ...DEFAULT_PROPS, durationInFrames: 300, visuals, captions: { style: 'smart', pages: [], fx: { pages, chips: [], behind: [] } }, ...more }) as unknown as ShortProps;

/** 一張小圖：每個字母一個像素，R、G、B、Y（紅＋綠）、M（紅＋藍）、C（綠＋藍）、點是黑 */
const image = (rows: string[]) => Uint8Array.from(rows.join('').split('').flatMap((c) => ({ '.': [0, 0, 0], R: [255, 0, 0], G: [0, 255, 0], B: [0, 0, 255], Y: [255, 255, 0], M: [255, 0, 255], C: [0, 255, 255] })[c]!));

describe('字不能重疊', () => {
  it('同時在畫面上的每兩樣字都會比到，錯開的不比', () => {
    const p = props([page('P1', 0, ['還倒灌']), page('P2', 60, ['冒泡'])], [card('a', '第【1】點', 30, 90), card('b', '遠處', 200, 260)]);
    const seen = new Set(probeMoments(textElements(p), 30).filter((m) => m.parts[0]!.ink === undefined).map((m) => m.parts.map((x) => x.id).toSorted().join('+')));
    expect([...seen].toSorted()).toEqual(['P1+a', 'P2+a']);
  });
  it('每一頁字幕都檢查相鄰的字、被蓋掉的筆畫和上下兩行', () => {
    const m = probeMoments(textElements(props([page('P1', 0, ['很容易被', '咬壞'])])), 30);
    expect(m.some((x) => x.parts.map((q) => q.ink).join() === '0,1,seen')).toBe(true);
    expect(m.some((x) => x.parts.map((q) => q.row).join() === '0,1')).toBe(true);
    expect(m.every((x) => x.parts.length <= 3 && x.frame >= 0 && x.frame < 60)).toBe(true);
  });
  it('詞剛彈進來的頭兩格也看：重點詞是放大著進來的，會頂到上一行', () => {
    const m = probeMoments(textElements(props([page('P1', 0, ['止水皮都是', '消耗品'])])), 30);
    const rows = m.filter((x) => x.parts[0]!.row !== undefined).map((x) => x.frame);
    expect(rows).toEqual(expect.arrayContaining([11, 12]));      // 第二行在第 10 格出現
    expect(rows.every((f) => f > 10)).toBe(true);      // 只有一行在的時候不用比
    expect(m.filter((x) => x.parts[0]!.ink !== undefined).map((x) => x.frame)).toEqual(expect.arrayContaining([1, 2, 11, 12]));
  });
  it('結尾卡之後的字不看；放到人後面的字算另一樣', () => {
    const p = props([page('P1', 0, ['九成', '不是'])], [card('a', '晚', 100, 200)], { outro: { from: 90 } as never });
    p.captions!.fx!.behind = [{ token: tok('P10', '九成', 0), end: 60, y: 0.3, mask: { base: '', first: 0, count: 60 } }] as never;
    expect(textElements(p).map((e) => `${e.name}:${e.text}`)).toEqual(['字幕:不是', '人後大字:九成']);
  });
  it('數混色的像素；太少（剛好碰到邊）不算', () => {
    const hit = count(image(['RRRRGGGG', 'RRYYYYGG', 'RRYYYYGG', '........']), 8, 0);
    expect(hit).toMatchObject([{ i: 0, j: 1, px: 8 }]);
    expect(count(image(['RRRYGGGG', 'RRRYGGGG']), 8, 0)).toEqual([]);
  });
  it('筆畫被描邊蓋掉：連成塊才算，單點的邊緣不算', () => {
    const bitten = image(['MMMRRR', 'MMMRRR', 'MMMRRR', 'MMMRRR']);
    expect(count(bitten, 6, 0, true)).toMatchObject([{ i: 0, j: 2 }]);
    expect(count(image(['MMMR..', 'MMMM..', 'MMMR..', 'MRMM..']), 6, 0, true)).toEqual([]);
  });
  it('同樣兩個只回報最嚴重的那一格，寫明是哪兩樣、第幾秒', () => {
    const p = props([page('P1', 0, ['還倒灌'])], [card('a', '先關水！', 0, 60)]);
    const els = textElements(p);
    const moments = [{ frame: 6, parts: [{ id: 'P1' }, { id: 'a' }] }, { frame: 30, parts: [{ id: 'P1' }, { id: 'a' }] }, { frame: 45, parts: [{ id: 'P1', ink: 0 as const }, { id: 'P1', ink: 1 as const }, { id: 'P1', ink: 'seen' as const }] }];
    const r = overlapFindings(els, moments, [{ moment: 0, i: 0, j: 1, px: 10, area: [1000, 100] }, { moment: 1, i: 0, j: 1, px: 50, area: [1000, 100] }, { moment: 2, i: 0, j: 2, px: 20, area: [400, 400] }], 30);
    expect(r.map((x) => x.message)).toEqual(['字幕「還倒灌」和標題字卡「先關水！」疊在一起（1.0 秒，約 50%）', '字幕「還倒灌」有字被旁邊的描邊蓋到（1.5 秒，約 5%）']);
  });
});
