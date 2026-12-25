import { describe, expect, it } from 'vitest';
import { bakedText, looksLikeText, mediaIdOf, type TextScan } from '../src/model/baked.ts';
import { labelMoments, overlapFindings } from '../src/model/overlap.ts';
import { inside } from '../src/server/overlap.ts';
import type { VisualLayer } from '../src/remotion/props.ts';

const o = { fps: 30, width: 1080, height: 1920 };
const line = (text: string, box: number[], confidence = 1) => ({ text, box, confidence });
const scan = (frames: TextScan['frames'][number]['lines'][], width = 1080, height = 1920): TextScan => ({ width, height, rate: 4, frames: frames.map((lines, i) => ({ t: i / 4, lines })) });
const insert = (more: Partial<Extract<VisualLayer, { kind: 'video' }>> = {}): VisualLayer => ({ kind: 'video', id: 'i1', start: 300, end: 360, src: '/media/a/m9', image: false, trimBefore: 0, ...more });
const tag = [0.5, 0.6, 0.3, 0.04];

describe('插入畫面裡的字', () => {
  it('預覽、調色、完整輸出的網址都認得是哪個素材', () => {
    for (const src of ['/media/a%20b/m15', 'http://localhost:7788/media/a/m15?v=2', '/media-graded/a/m15/abc123', 'http://127.0.0.1:7788/media-original/a/m15']) expect(mediaIdOf(src)).toBe('m15');
    expect(mediaIdOf('/library/sfx/pop.wav')).toBeUndefined();
  });
  it('圖案被誤讀成符號、數字的不算字', () => {
    expect(['0000', '。。。', '•●', '0go'].filter((x) => looksLikeText(x, 0.5))).toEqual(['0go']);
    expect(looksLikeText('0go', 0.3)).toBe(false);
    expect(looksLikeText('破洞漏水', 0.3)).toBe(true);
    expect(looksLikeText('LINE', 1)).toBe(true);
  });
  it('換算到時間軸：前後各多留一張，中間漏讀的補起來', () => {
    const got = bakedText([insert()], () => scan([[], [], [line('破洞漏水', tag)], [], [line('破洞漏水', tag)], [], [], []]), o);
    expect(got).toEqual([{ id: 'i1#0', text: '破洞漏水', start: 308, end: 338, box: [0.5, 0.6, expect.closeTo(0.3), expect.closeTo(0.04)] }]);
  });
  it('從素材中間開始放的，時間要扣掉；太小的字不管', () => {
    const got = bakedText([insert({ trimBefore: 15 })], () => scan([[], [], [line('破洞漏水', tag), line('很小的註解', [0.1, 0.1, 0.3, 0.01])], []]), o);
    expect(got.map((x) => [x.start, x.end])).toEqual([[300, 308]]);
  });
  it('被另一個滿版畫面蓋住就看不到；橫式素材鋪滿後照裁切換算', () => {
    const s = () => scan([[line('標題大字', [0.4, 0.5, 0.2, 0.1])]], 1920, 1080);
    const under = insert({ image: true });
    expect(bakedText([under, insert({ id: 'i2', src: '/library/x.png', image: true })], s, o)).toEqual([]);
    const [x] = bakedText([under], s, o);
    expect(x!.box[0]).toBeCloseTo(0.5 - (0.2 * 1920 * (1920 / 1080)) / 1080 / 2, 3);
    expect([x!.start, x!.end]).toEqual([300, 360]);
  });
  it('字幕的筆畫落在標籤範圍裡就是問題', () => {
    const els = [{ id: 'P1', name: '字幕', text: '很容易被', start: 310, end: 350 }];
    const m = labelMoments(els, [{ id: 'i1#0', text: '破洞漏水', start: 308, end: 338, box: [0.5, 0.6, 0.3, 0.04] }], 30);
    expect(m.map((x) => x.frame)).toEqual([314, 324, 335]);
    expect(overlapFindings(els, [], [], 30, m).map((x) => x.message)).toEqual(['字幕「很容易被」壓到插入畫面裡的字「破洞漏水」（10.5 秒）']);
    const px = new Uint8Array(10 * 10 * 3);
    px[(6 * 10 + 5) * 3 + 1] = 255;
    expect([inside(px, 10, 10, [0.5, 0.6, 0.3, 0.1]), inside(px, 10, 10, [0, 0, 1, 0.5])]).toEqual([1, 0]);
  });
});
