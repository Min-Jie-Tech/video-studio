import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { TONE_IDS } from '../src/model/capfx.ts';
import { contrast } from '../src/model/color.ts';
import {
  actColors, actProblem, ENDING_ACT_IDS, ENDING_ACTS, ENDING_RULES, ENDING_SFX_MAX_DB, endingParts, endingSounds, type LogoShape, pickEndings, resolveAsk, textPairs,
} from '../src/model/ending.ts';
import { textElements } from '../src/model/overlap.ts';
import { DEFAULT_PROPS, type ShortProps } from '../src/remotion/props.ts';
import { brandWith, buildEnding, endingInfo, endingIssues, endingSeal, measureShape } from '../src/server/ending.ts';
import { cachedAsset } from '../src/server/library.ts';
import { BRAND_DIR, PACKS_DIR } from '../src/server/paths.ts';
import { type Brand, brandFrom, composeStyle } from '../src/server/style.ts';

const base = () => parse(readFileSync(join(BRAND_DIR, 'style.yaml'), 'utf8')) as Record<string, unknown>;
const shop = (ending?: unknown, kit: Record<string, unknown> = {}): Brand =>
  brandFrom(composeStyle(base(), { brand_kit: { name: '巷口雜貨', colors: { teal: '#C6392C', navy: '#3A2413', sky: '#F2B544' }, logo: { dark: 'brand/logo/oneclick-dark.png' }, ...kit }, ...(ending ? { ending } : {}) }));
const SOLID: LogoShape = { alpha: true, cover: 0.5, solid: 0.4, ratio: 1, width: 1200 };
const at = { fps: 30, url: (f: string) => f };

describe('片尾的演法', () => {
  it('長度、停留時間照規則排好：logo 看得到 2.5 秒、行動停 1.5 秒', () => {
    for (const id of ENDING_ACT_IDS) {
      const { at: t } = ENDING_ACTS[id];
      expect(5 - t.logo, id).toBeGreaterThanOrEqual(ENDING_RULES.logoVisible);
      expect(5 - t.ask, id).toBeGreaterThanOrEqual(ENDING_RULES.askHold);
    }
  });
  it('每一款都有自己的聲音，檔案在素材庫裡，而且剛好一個是 logo 亮相', () => {
    const all = ENDING_ACT_IDS.map((id) => ENDING_ACTS[id].sfx);
    expect(new Set(all.map((x) => JSON.stringify(x))).size).toBe(ENDING_ACT_IDS.length);
    for (const s of all) expect(s.filter((x) => x.mark)).toHaveLength(1);
    for (const x of all.flat()) if (existsSync(join(BRAND_DIR, '..', 'library', 'sfx'))) expect(cachedAsset(x.src.slice(4)), x.src).toBeTruthy();
  });
  it('什麼品牌色都讀得清楚', () => {
    for (const main of ['#FFE600', '#FFFFFF', '#000000', '#71C6D4', '#E4572E', '#192D5F', '#7FBF3F'])
      for (const accent of ['#FFD84A', '#0A0A40', '#FF8A5B'])
        for (const id of ENDING_ACT_IDS)
          for (const [name, fg, bg] of textPairs(id, actColors(id, { main, ink: main, accent }))) expect(contrast(fg, bg), `${id} ${name} ${main} ${accent}`).toBeGreaterThanOrEqual(2.95);
  });
});

describe('挑三款', () => {
  it('每一種調性都給得出三款不一樣的', () => {
    for (const tone of TONE_IDS) expect(new Set(pickEndings({ tone, logo: SOLID })).size, tone).toBe(3);
  });
  it('真人口播的品牌先給「人留下來」，沒有人就不給', () => {
    expect(pickEndings({ tone: 'craft', logo: SOLID, person: true })[0]).toBe('stay');
    expect(pickEndings({ tone: 'craft', logo: SOLID })).not.toContain('stay');
  });
  it('事務所不會配到鐵捲門、霓虹；杯子形狀的 logo 先給「注滿」', () => {
    const office = pickEndings({ tone: 'realty', logo: { ...SOLID, solid: 0.02 } });
    expect(office[0]).toBe('card');
    expect(office).not.toContain('shutter');
    expect(office).not.toContain('neon');
    expect(pickEndings({ tone: 'food', logo: SOLID })[0]).toBe('fill');
  });
  it('logo 太細不能注滿，沒去背不能蓋章', () => {
    expect(actProblem('fill', { ...SOLID, solid: 0.02 })).toMatch(/太細/);
    expect(actProblem('stamp', { ...SOLID, alpha: false })).toMatch(/去背/);
    expect(actProblem('stay', SOLID, false)).toMatch(/沒有人/);
    expect(actProblem('chat', null)).toMatch(/沒有 logo/);
  });
  it('量 logo：實心的方塊夠粗，細線不夠', () => {
    const w = 100;
    const box = measureShape((i) => (i % w > 20 && i % w < 80 && i > 2000 && i < 8000 ? 255 : 0), w, 100);
    const line = measureShape((i) => (i % w === 50 || Math.floor(i / w) === 50 ? 255 : 0), w, 100);
    expect(box.solid).toBeGreaterThan(0.8);
    expect(line.solid).toBeLessThan(0.05);
    expect(measureShape(() => 255, w, 100).alpha).toBe(false);
  });
});

describe('這支片能改的：關鍵字和小字', () => {
  const brand = { ask: '留言「{keyword}」', sub: '傳菜單給你', line: '@corner' };
  it('有關鍵字就填進品牌的句子', () => {
    expect(resolveAsk(brand, { keyword: '宵夜' })).toEqual({ ask: { big: '留言「宵夜」', small: '傳菜單給你' }, keyword: '宵夜' });
    expect(resolveAsk(brand, { keyword: '宵夜', sub: '今天限定' }).ask!.small).toBe('今天限定');
  });
  it('沒填關鍵字改放 LINE；連 LINE 都沒有就回報', () => {
    expect(resolveAsk(brand, undefined)).toMatchObject({ ask: { big: '@corner', line: true }, missing: true });
    expect(resolveAsk({ ask: '留言「{keyword}」' }, undefined)).toEqual({ missing: true });
  });
  it('整句換掉沒有用，會說明', () => {
    const b = buildEnding(shop({ act: 'stamp', say: '一句話', ask: '留言「{keyword}」' }), { keyword: '椅子', text: '快來買' }, at)!;
    expect(b.ending.ask!.big).toBe('留言「椅子」');
    expect(b.notes.join()).toMatch(/固定的/);
    expect(b.issues).toEqual([]);
  });
});

describe('品牌的片尾', () => {
  it('OneClick 是圓點長出 O，走原本的結尾', () => {
    const b = brandFrom(composeStyle(base(), {}));
    expect(endingInfo(b)).toMatchObject({ act: 'dot', problems: [], changed: false, edits: ['keyword', 'sub'] });
    expect(buildEnding(b, undefined, at)).toBeNull();
  });
  it('OneClick 的幾個風格包，片尾都對得上', () => {
    const main = endingSeal(brandFrom(composeStyle(base(), {})));
    for (const id of ['oneclick-bright', 'oneclick-demo', 'oneclick-intro', 'oneclick-tutorial']) {
      const pack = parse(readFileSync(join(PACKS_DIR, id, 'pack.yaml'), 'utf8')) as Record<string, unknown>;
      expect(endingSeal(brandFrom(composeStyle(base(), pack))), id).toBe(main);
    }
  });
  it('別的品牌不會帶到 OneClick 的 logo、slogan、招牌音、片尾', () => {
    const b = brandFrom(composeStyle(base(), { brand_kit: { name: '巷口雜貨' } }));
    expect(b.kit!.logo.dark ?? b.kit!.logo.light).toBeUndefined();
    expect(b.ending).toBeUndefined();
    expect(b.kit!.outro).toMatchObject({ style: 'card', title: '追蹤 巷口雜貨' });
    expect(JSON.stringify(b.kit!.outro)).not.toMatch(/OneClick|沒有做不到|sting/);
    expect(endingInfo(b)!.problems[0]).toMatch(/還沒選/);
    expect(shop({ act: 'dot' }).ending!.problems.join()).toMatch(/專屬/);
  });
  it('選定之後改演法、顏色、話，指紋就對不上', () => {
    const e = { act: 'shutter', say: '今天幫你留一份', line: '@corner1987', locked: '2026-12-25' };
    const seal = endingSeal(shop(e))!;
    expect(endingInfo(shop({ ...e, seal }))).toMatchObject({ changed: false, problems: [] });
    for (const x of [{ act: 'stamp' }, { say: '換一句' }, { colors: { main: '#000000' } }, { line: '@other' }]) expect(endingInfo(shop({ ...e, seal, ...x }))!.changed, JSON.stringify(x)).toBe(true);
    expect(endingInfo(shop({ ...e, seal }, { logo: { dark: 'brand/logo/oneclick-icon-dark.png' } }))!.changed).toBe(true);
  });
  it('看不懂的演法、太短的長度會說', () => {
    expect(shop({ act: '爆炸' }).ending!.problems.join()).toMatch(/看不懂/);
    expect(shop({ act: 'neon', seconds: 2 }).ending!.problems.join()).toMatch(/4–6 秒/);
    expect(shop({ act: 'fill', seconds: 4 }).ending!.problems.join()).toMatch(/至少要 4.5 秒/);
    expect(shop({ act: 'own' }).ending!.problems.join()).toMatch(/ending\.js/);
  });
  it('最後一格沒有人，「人留下來」換成備用的；還沒算過就先照原本的', () => {
    const b = shop({ act: 'stay', say: '水不通，我們通', line: '@a', fallback: 'fill' });
    expect(buildEnding(b, undefined, { ...at, person: null })!.ending.act).toBe('fill');
    expect(buildEnding(b, undefined, at)!.ending.act).toBe('stay');
    expect(buildEnding(shop({ act: 'stay', say: 'x', line: '@a' }), undefined, { ...at, person: null })!.notes.join()).toMatch(/沒有人.*名片/);
  });
  it('品牌自己的聲音只換 logo 亮相那一下', () => {
    const own = { src: 'lib:sfx/x.wav', gainDb: -1 };
    const got = endingSounds(ENDING_ACTS.stamp.sfx, own);
    expect(got.filter((x) => x.src === own.src)).toHaveLength(1);
    expect(got).toHaveLength(ENDING_ACTS.stamp.sfx.length);
  });
});

describe('片尾的品檢', () => {
  const props = (seconds = 5, patch: Partial<ShortProps['outro']> = {}): ShortProps => {
    const b = buildEnding(brandWith(shop(), { act: 'shutter', say: '今天幫你留一份', ask: '留言「{keyword}」', sub: '看今日到貨' }), { keyword: '到貨' }, at)!;
    return { ...DEFAULT_PROPS, durationInFrames: 60 + seconds * 30, outro: { from: 60, frames: seconds * 30, title: '', background: '#fff', color: '#000', accent: '#000', kind: 'act', ending: b.ending, ...patch } as ShortProps['outro'] };
  };
  const zone = { top: 0.15, bottom: 0.17, left: 0.04, right: 0.04, column: { from: 0.44, width: 0.11 } };
  it('片尾的每一樣字都進疊字檢查', () => {
    const ids = textElements(props()).map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(['ending:logo', 'ending:say', 'ending:ask', 'ending:sub']));
  });
  it('站定的樣子對、在安全區裡就過', () => {
    const boxes = endingParts(props().outro!.ending!, 30).map((x) => ({ part: x.part, text: x.text, first: 100, last: 100, box: [0.1, 0.2, 0.8, 0.4] as [number, number, number, number] }));
    expect(endingIssues(boxes, props().outro!, 30, zone, true)).toEqual([]);
  });
  it('太短、看不完、超出安全區、沒出現都會擋', () => {
    const bad = endingIssues(
      [
        { part: 'logo', text: 'logo', first: 100, last: 100, box: [0.1, 0.05, 0.8, 0.4] },
        { part: 'say', text: '一句話', first: 20, last: 100, box: [0.1, 0.5, 0.95, 0.6] },
        { part: 'ask', text: '留言', first: 0, last: 0, box: null },
      ],
      props(3).outro!, 30, zone, true,
    ).join('\n');
    for (const x of [/3 秒，要在/, /logo 只看得到/, /行動那句只停/, /logo.*上面/, /還沒出現完/, /一句話.*右邊/, /留言.*沒有出現/]) expect(bad).toMatch(x);
  });
  it('沒有行動會擋', () => {
    const p = props();
    delete p.outro!.ending!.ask;
    expect(endingIssues([], p.outro!, 30, zone, true).join()).toMatch(/沒有叫觀眾做什麼/);
  });
});

it('有寫片尾的風格包都是好的（客戶的在本機）', () => {
  for (const id of readdirSync(PACKS_DIR)) {
    const f = join(PACKS_DIR, id, 'pack.yaml');
    if (!existsSync(f) || !/^ending:/m.test(readFileSync(f, 'utf8'))) continue;
    const info = endingInfo(brandFrom(composeStyle(base(), parse(readFileSync(f, 'utf8')) as Record<string, unknown>), {}, join(PACKS_DIR, id)))!;
    expect(info.problems, id).toEqual([]);
    expect(info.changed, id).toBe(false);
  }
});

it('片尾音效不會大到撞限幅（整支片會被壓小）', () => {
  for (const [id, a] of Object.entries(ENDING_ACTS)) for (const x of a.sfx ?? []) expect(x.gainDb, `${id} ${x.src}`).toBeLessThanOrEqual(/shutter/.test(x.src) ? -6 : ENDING_SFX_MAX_DB);
});
