import { describe, expect, it } from 'vitest';
import { ACTS, cardNeeds, cardTurn, isWordFx, settleShots, ACT_IDS } from '../src/model/capfx.ts';
import { applyOp } from '../src/model/dispatch.ts';
import { buildPops, effectLines } from '../src/model/effects.ts';
import { pictureParts } from '../src/model/picture-keys.ts';
import { clearY } from '../src/model/reframe.ts';
import { planAutoSfx } from '../src/model/sfx.ts';
import { blockSpan, plainLines } from '../src/model/textmetrics.ts';
import { layersOf, trackLines } from '../src/model/tracks.ts';
import type { Project, Transcript } from '../src/model/types.ts';
import { DEFAULT_LOOK, DEFAULT_PROPS, DEFAULT_TEXT_LOOK, type ShortProps } from '../src/remotion/props.ts';
import { templateSpec } from '../src/remotion/styles.ts';
import { cardBox } from '../src/server/layout.ts';
import { fixture } from './fixture.ts';

// fixture（fps 100，10 秒）：大家 好。｜今天 來 聊｜嗯 那 個 AI tools
const { p, t } = fixture();
const run = (q: Project, op: string, args: object, ts: Transcript[] = [t]) => applyOp(q, ts, op as never, args as never, 'claude').project;
const titled = (fx?: string) => run(run(p, 'tracks', { add: [{ role: 'title' }] }), 'items', { add: [{ track: 'T2', at: 'start', durationMs: 2400, text: '開頭', template: 'hook', ...(fx && { fx }) }] });
const card = (q: Project) => layersOf(q).find((x) => x.id === 'T2')!.items[0]!;
const FX = ACT_IDS.filter(isWordFx);

describe('字卡、爆字的特效', () => {
  it('加上、換掉、拿掉；清單看得到；亂填會擋', () => {
    const q = titled('shatter');
    expect(card(q).fx).toBe('shatter');
    expect(trackLines(q, [t]).join('\n')).toContain('特效 碎裂');
    expect(card(run(q, 'items', { update: [{ item: card(q).id, fx: 'burn' }] })).fx).toBe('burn');
    expect(card(run(q, 'items', { update: [{ item: card(q).id, fx: null }] })).fx).toBeUndefined();
    // 改別的欄位不會弄丟
    expect(card(run(q, 'items', { update: [{ item: card(q).id, text: '換字' }] })).fx).toBe('shatter');
    expect(() => titled('mark')).toThrow(/字的特效/);
    expect(() => run(p, 'effects', { addPops: [{ word: 'W00009', fx: 'boom' }] })).toThrow(/字的特效/);
  });
  it('爆字有特效就多停一下，看得清楚才演', () => {
    const plain = buildPops(run(p, 'effects', { addPops: [{ word: 'W00003' }] }), [t])[0]!;
    for (const fx of FX) {
      const q = run(p, 'effects', { addPops: [{ word: 'W00003', fx }] });
      const pop = buildPops(q, [t])[0]!;
      expect(pop.fx).toBe(fx);
      expect((pop.end - pop.start) / p.fps).toBeGreaterThanOrEqual(cardNeeds(fx));
      expect(pop.end).toBeGreaterThanOrEqual(plain.end);
      expect(effectLines(q, [t]).join('\n')).toContain(ACTS[fx].name);
      expect(buildPops(run(q, 'effects', { updatePops: [{ pop: 'X1', fx: null }] }), [t])[0]!.fx).toBeUndefined();
    }
  });
  it('先讀得到字，再開始變；會不見的在收掉之前演完主要的部分', () => {
    for (const fx of FX) {
      const { at, rush } = cardTurn(fx, '水龍頭滴水\n別【亂修】', 2.5);
      expect(at).toBeGreaterThanOrEqual(0);
      expect(at + ACTS[fx].fx.core / rush).toBeLessThanOrEqual(2.5 + 1e-6);
      if (ACTS[fx].fx.ends !== 'now') expect(at).toBeGreaterThanOrEqual(0.4);
    }
  });
  it('音效：砸下來、故障只放自己的音；會不見的進場、變化各一個，剪輯改了跟著走', () => {
    const plan = (fx: string, start = 0) => planAutoSfx(titled(fx), [t], { kinds: ['hook', 'act'], maxPerMinute: 60, cards: [{ id: card(titled(fx)).id, start, end: 240, text: '開頭', fx: fx as never }] });
    expect(plan('impact').map((x) => [x.kind, x.role])).toEqual([['act', ACTS.impact.sfx[0]!.role]]);
    const two = plan('shatter');
    expect(two.map((x) => x.kind)).toEqual(['hook', 'act']);
    expect(two[1]!.at).toBe('start');
    expect(two[1]!.offsetMs).toBe(Math.round(cardTurn('shatter', '開頭', 2.4).at * 100) * 10);
    // 沒說要配特效的音，就照原本的
    expect(planAutoSfx(titled('impact'), [t], { kinds: ['hook'], maxPerMinute: 60 }).map((x) => x.kind)).toEqual(['hook']);
  });
  it('只有字卡那段（含碎片飛完）要重畫', () => {
    const v = (fx?: string) => ({ ...DEFAULT_PROPS, durationInFrames: 900, visuals: [{ kind: 'text', id: 'a', start: 300, end: 390, text: '開頭', template: 'hook', ...(fx && { fx }) }] }) as unknown as ShortProps;
    const [a, b] = [v(), v('shatter')].map((x) => pictureParts(x, []).map((k) => JSON.stringify(k)));
    const diff = b!.filter((x, i) => x !== a![i]);
    expect(diff.length).toBeGreaterThan(0);
    expect(diff.length).toBeLessThan(b!.length);
  });
});

describe('字幕讓開手動擺好的字卡', () => {
  const o = { want: 0.66, H: 1920, W: 1080, top: 0.15, bottom: 0.833, size: 88, tone: 'craft' as const, maxWidth: 864 };
  const page = { id: 'A', start: 0, end: 60, rows: [[{ id: 'a', text: '多半是', act: 'calm' as const, start: 0, end: 10, beats: [0], size: 0.95 }]] };
  it('開頭大字擺在字幕的位置：字幕換地方，不疊在一起', () => {
    const look = { ...DEFAULT_LOOK, safeLeft: 60 / 1080, safeRight: 120 / 1080, safeEdge: 60 / 1080 };
    const b = cardBox({ kind: 'text', id: 'h', start: 0, end: 60, text: '水管又漏水\n別再等明天', template: 'hook', pos: { x: 0.5, y: 0.66 } } as never, DEFAULT_TEXT_LOOK, look as never, 1080, 1920);
    const box = [b.x - b.w / 2, b.y - b.h / 2, b.w, b.h];
    const g = settleShots([{ page, shot: 's｜h', faces: [], labels: [box] }], o)[0]!;
    const half = 0.03;
    expect(g.y! - half >= box[1]! + box[3]! || g.y! + half <= box[1]!).toBe(true);
    // 沒有字卡的頁留在原本的高度
    expect(settleShots([{ page, shot: 's', faces: [], labels: [] }], o)[0]!.y).toBeCloseTo(0.66, 5);
  });
  it('一般字幕：選最近、又不壓到的高度；都放不下就不動', () => {
    const box = [0.1, 0.6, 0.8, 0.12];
    const y = clearY([box], 0.66, 0.035, 0.08, 0.83)!;
    expect(y + 0.035 <= 0.6 || y - 0.035 >= 0.72).toBe(true);
    expect(Math.abs(y - 0.66)).toBeLessThan(0.12);
    expect(clearY([box], 0.3, 0.035, 0.08, 0.83)).toBe(0.3);
    expect(clearY([[0, 0.08, 1, 0.76]], 0.5, 0.035, 0.08, 0.83)).toBeUndefined();
    // 下面會蓋到臉就往上
    expect(clearY([box], 0.67, 0.035, 0.08, 0.83, (at) => (at > 0.7 ? 0.5 : 0))!).toBeLessThan(0.6);
  });
});

describe('大字用自己匯入的字型', () => {
  it('照字型自己的寬度縮小，【】不算字', () => {
    const spec = templateSpec('title', DEFAULT_TEXT_LOOK, DEFAULT_LOOK as never);
    expect(plainLines('別【亂修】\n好嗎')).toEqual(['別亂修', '好嗎']);
    expect(blockSpan('別【亂修】', spec, [4.5])).toBeGreaterThan(blockSpan('別【亂修】', spec) + 1);
  });
});
