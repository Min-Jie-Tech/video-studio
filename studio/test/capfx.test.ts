import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACT_IDS, ACTS, behindLayout, countGhosts, countSettle, fitsFx, fxCues, guessRun, guessTone, HAND_FONT, isBright, isWordFx, lostFx, oneRow, pageBox, placeBehind, planFx, rowTimes, settleShots, shadeFaces, stepNumber, TONE_FONTS, TONE_IDS, TRAIL, turnAt } from '../src/model/capfx.ts';
import { buildCaptionPages, type CaptionPage, type CaptionWord } from '../src/model/captions.ts';
import { applyOp } from '../src/model/dispatch.ts';
import { MARGIN } from '../src/model/picture-keys.ts';
import { appendMedia } from '../src/model/ops.ts';
import { createProject } from '../src/model/project.ts';
import { STAGE_ART_IDS } from '../src/model/stage.ts';
import { buildTranscript } from '../src/model/transcript.ts';
import { drawCaptions } from '../src/remotion/capfx/engine.ts';
import { drawArt, type Tones } from '../src/remotion/stage/art.ts';

/** 「還 倒灌 上來」→ 一頁字幕；每個字 0.2 秒 */
function page(id: string, start: number, text: string, acts: Record<string, Partial<CaptionWord>> = {}): CaptionPage {
  let t = start;
  const words = text.split(' ').map((w, i) => {
    const n = [...w].length * 6;
    const word: CaptionWord = { id: `${id}-${i}`, text: w, start: t, end: t + n, highlight: false, ...acts[w] };
    t += n;
    return word;
  });
  return { id, start, end: t, words };
}
const plan = (pages: CaptionPage[], extra = {}) => planFx(pages, { fps: 30, ...extra });
const actsOf = (p: ReturnType<typeof plan>) => Object.values(p.acts).map((a) => a.map((x) => `${x.act}:${x.text}`).join());

describe('示意動畫那幾秒', () => {
  it('一頁最多兩行、重點詞只換顏色、字一個都不少', () => {
    const pages = [page('A', 0, '他們 現在 已經 第12家 了', { 第12家: { highlight: true, act: 'count' } }), page('B', 90, '我們 一起 讓 這個 裝修的 產業 更好', { 更好: { highlight: true, act: 'grow' } })];
    const text = (p: ReturnType<typeof plan>, i: number) => p.pages[i]!.rows.flat().map((k) => k.text).join('').replace(/\s/g, '');
    const normal = plan(pages), staged = plan(pages, { plain: [[0, 400]] });
    expect(Math.max(...normal.pages.map((g) => g.rows.length))).toBeGreaterThan(2);
    for (const [i, g] of staged.pages.entries()) {
      expect(g.rows.length).toBeLessThanOrEqual(2);
      expect(text(staged, i)).toBe(text(normal, i));
      expect(g.rows.flat().every((k) => k.act === 'calm' || k.act === 'mark')).toBe(true);
    }
    expect(plan(pages, { plain: [[0, 80]] }).pages[1]).toEqual(normal.pages[1]);   // 動畫以外照平常
  });
});

describe('規則備援：從字面判斷演法', () => {
  const guess = (text: string) => {
    const words = page('P', 0, text).words;
    const g = guessRun(words);
    return g && `${g.act}:${words.slice(g.from, g.to).map((w) => w.text).join('')}`;
  };
  it('抓得到明確的說法', () => {
    expect(guess('第一點')).toBe('step:第一點');
    expect(guess('先 別再 大量 沖水')).toBe('stamp:大量沖水');
    expect(guess('一次 要 3000 元')).toBe('count:3000元');
    expect(guess('根本 不是 你家 堵住')).toBe('strike:你家堵住');
    expect(guess('越沖 越 嚴重')).toBe('grow:越嚴重');
    expect(guess('馬桶 開始 冒泡')).toBe('bubble:冒泡');
    expect(guess('留言 「照片」')).toBe('cta:「照片」');
    expect(guess('你家 也 這樣 嗎？')).toBe('ask:你家也這樣嗎？');
  });
  it('沒把握的不亂判斷', () => {
    for (const t of ['是不是 這樣', '工程 不必 傷腦筋', '一顆 水分子', '要不要 沖水', '2026 年', '特別 注意', '因為 管線 老舊']) expect(guess(t)).toBeNull();
  });
  it('條列編號', () => {
    expect(['第一點', '第十步', '第十二招', '第二十點', '第3點'].map(stepNumber)).toEqual(['1', '10', '12', '20', '3']);
  });
  it('產業從內容猜，看不出來用最中性的', () => {
    expect(guessTone('這個馬桶漏水要找水電師傅看管線')).toBe('craft');
    expect(guessTone('大家好今天天氣不錯')).toBe('tech');
  });
});

describe('排版和節奏', () => {
  it('重點詞自己一行、字比較大；配角的字在上一行', () => {
    const p = plan([page('P1', 0, '先 別再 大量 沖水')]);
    expect(p.pages[0]!.rows.map((r) => r.map((k) => `${k.act}:${k.text}`).join())).toEqual(['calm:先別再', 'stamp:大量沖水']);
    expect(p.pages[0]!.rows[1]![0]!.size).toBeGreaterThan(1.5);
  });
  it('每一行都放得進安全區', () => {
    const p = plan([page('P1', 0, '這個 其實 很多 人 都 不知道 關鍵 在 存水彎', { 存水彎: { act: 'mark' } })]);
    for (const r of p.pages[0]!.rows) expect(r.reduce((n, k) => n + [...k.text].length * k.size, 0)).toBeLessThanOrEqual(10);
  });
  it('兩個重點太近時，規則只留一個；同一種不連續', () => {
    const near = plan([page('P1', 0, '先 別再 大量 沖水'), page('P2', 30, '馬桶 冒泡')]);
    expect(actsOf(near).filter(Boolean)).toHaveLength(1);
    const far = plan([page('P1', 0, '馬桶 冒泡'), page('P2', 300, '陽台 冒泡'), page('P3', 600, '好'), page('P4', 700, '嗯')]);
    expect(actsOf(far).filter(Boolean)).toHaveLength(1);
  });
  it('Claude 指定過整支片，就不再用規則補', () => {
    const p = plan([page('P1', 0, '馬桶 冒泡'), page('P2', 300, '關鍵 在 存水彎', { 存水彎: { act: 'mark' } })], { directed: true });
    expect(actsOf(p)).toEqual(['', 'mark:存水彎']);
  });
  it('指定平講的頁不會被規則加效果', () => {
    expect(actsOf(plan([page('P1', 0, '馬桶 冒泡', { 馬桶: { act: 'calm' } })]))).toEqual(['']);
  });
  it('太密、連續同一種：列成問題', () => {
    const m = { act: 'stamp' } as const;
    const p = plan([page('P1', 0, '沖水', { 沖水: m }), page('P2', 30, '倒油', { 倒油: m })], { directed: true });
    expect(p.issues.join()).toContain('只差 1.0 秒');
    expect(p.issues.join()).toContain('兩個大效果太近');
  });
  it('條列：徽章收到角落，留到下一點；同一頁剩下的字照常', () => {
    const p = plan([page('P1', 0, '第一點 看 管線', { 第一點: { act: 'step', title: '看管線' } }), page('P2', 200, '第二點', { 第二點: { act: 'step' } }), page('P3', 260, '測 水量')], { directed: true });
    expect(p.chips.map((c) => [c.n, c.title, c.end])).toEqual([['1', '看管線', 200], ['2', undefined, 278]]);
    expect(p.pages.map((g) => g.rows.flat().map((k) => k.text).join(''))).toEqual(['看管線', '測水量']);
  });
  it('對比：甲留到下一頁；清單：連續的疊在一起', () => {
    const v = plan([page('P1', 0, '只有 浴室', { 浴室: { act: 'versus' } }), page('P2', 40, '還是 全家')], { directed: true });
    expect(v.pages[1]!.carry?.flat().map((k) => k.text)).toContain('浴室');
    const l = plan([page('P1', 0, '鹽', { 鹽: { act: 'list' } }), page('P2', 20, '細菌', { 細菌: { act: 'list' } })], { directed: true });
    expect(l.pages).toHaveLength(1);
    expect(l.pages[0]!.rows).toHaveLength(2);
  });
  it('字幕位置很窄的版型只排一行，高度不超過上限', () => {
    const p = plan([page('P1', 0, '先 別再 大量 沖水')], { limits: { rows: 1 } });
    expect(p.pages[0]!.rows).toHaveLength(1);
    expect(pageBox(p.pages[0]!, { size: 88, tone: 'tech', maxHeight: 120 }, 840).h).toBe(120);
  });
  it('音效掛在字上；人後大字只配一次', () => {
    const p = plan([page('P1', 0, '省下 30萬', { '30萬': { act: 'behind' } }), page('P2', 200, '不是 你', { 你: { act: 'strike' } })], { directed: true });
    const cues = fxCues(p, 30);
    expect(cues.map((c) => [c.role, c.word, c.frame])).toEqual([['impact', 'P1-1', 12], ['swipe', 'P2-1', 218]]);
  });
});

describe('同一個鏡頭的字幕同一個高度', () => {
  const o = { want: 0.78, H: 1920, W: 1080, top: 0.15, bottom: 0.833, size: 88, tone: 'craft' as const, maxWidth: 864 };
  const k = (id: string, text: string, act: 'calm' | 'term', size: number) => ({ id, text, act, start: 0, end: 10, beats: [0], size });
  const one = (id: string, y?: number) => ({ id, start: 0, end: 60, rows: [[k(`${id}a`, '多半是', 'calm', 0.95)]], ...(y !== undefined && { y }) });
  const two = (id: string) => ({ id, start: 0, end: 60, rows: [[k(`${id}a`, '多半是', 'calm', 0.95)], [k(`${id}b`, '存水彎', 'term', 1.6)]] });
  const face = (y: number, h: number) => [[0.33, y, 0.33, h]];
  const item = (page: ReturnType<typeof one>, shot: string, faces: number[][] = [], labels: number[][] = []) => ({ page, shot, faces, labels });
  const edges = (g: ReturnType<typeof settleShots>[number]) => {
    const h = pageBox(g, o, o.maxWidth).h / 1920 / 2;
    return [g.y! - h, g.y! + h] as const;
  };
  it('沒壓到就放在原本的高度', () => expect(settleShots([item(one('A'), 's', face(0.2, 0.2))], o)[0]!.y).toBeCloseTo(0.78, 5));
  it('一頁壓到臉，整個鏡頭一起換，換頁不跳', () => {
    const r = settleShots([item(one('A'), 's', face(0.3, 0.2)), item(two('B'), 's', face(0.58, 0.14)), item(one('C'), 's')], o);
    expect(new Set(r.map((g) => g.y)).size).toBe(1);
    for (const g of r) {
      expect(edges(g)[0]).toBeGreaterThanOrEqual(0.72);
      expect(edges(g)[1]).toBeLessThanOrEqual(0.8335);
    }
  });
  it('臉在最下面就放到臉上面', () => expect(edges(settleShots([item(one('A'), 's', face(0.7, 0.14))], o)[0]!)[1]).toBeLessThanOrEqual(0.71));
  it('別的鏡頭放得下，就沿用同一個高度', () => {
    const long = { ...one('A'), end: 300 };
    const r = settleShots([item(one('B'), '照片'), item(long, '講話', face(0.66, 0.1))], o);
    expect(r[0]!.y).toBe(r[1]!.y);
  });
  it('三行放不下就把兩行平常的字併成一行，不要全部縮到很小', () => {
    const three = { id: 'A', start: 0, end: 60, rows: [[k('a', '我們一起讓這個', 'calm', 0.95)], [k('b', '裝修的產業', 'calm', 0.95)], [k('c', '更好', 'term', 1.8)]] };
    const g = settleShots([item(three, 's', face(0.38, 0.34)), item(one('B'), 's', face(0.38, 0.34))], o)[0]!;
    expect(g.rows.map((r) => r.map((x) => x.text).join(''))).toEqual(['我們一起讓這個裝修的產業', '更好']);
  });
  it('手動指定的高度不動，同一個鏡頭的其他頁跟著它', () => {
    const r = settleShots([item(one('A', 0.5), 's'), item(one('B'), 's')], o);
    expect(r.map((g) => g.y)).toEqual([0.5, 0.5]);
  });
});

describe('一行裡每個詞什麼時候出現', () => {
  const at = (r: [Parameters<typeof rowTimes>[0][number]['act'], number][]) => rowTimes(r.map(([act, start]) => ({ act, start }))).map((x) => (x.stands ? `站${x.at}` : x.at));
  it('重點詞後面還有字：先站著，唸到才演，中間不空一格', () => {
    expect(at([['calm', 0], ['mark', 30], ['calm', 45]])).toEqual([0, '站0', 0]);
    expect(at([['calm', 0], ['big', 20], ['calm', 30], ['mark', 40], ['calm', 50]])).toEqual([0, '站0', 0, '站0', 0]);
  });
  it('重點詞在一行的最前面、最後面照舊：唸到才出現', () => {
    expect(at([['calm', 0], ['mark', 30]])).toEqual([0, 30]);
    expect(at([['mark', 12], ['calm', 30]])).toEqual([12, 12]);
  });
  it('要唸到才能出現的（數字、人名…）：後面的字等它一起出來', () => {
    expect(at([['calm', 0], ['count', 30], ['calm', 45]])).toEqual([0, 30, 30]);
    // 後面的重點詞也跟著等，不會先飄在空的地方
    expect(at([['calm', 0], ['name', 30], ['calm', 45], ['mark', 60], ['calm', 70]])).toEqual([0, 30, 30, '站30', 30]);
  });
  it('不管怎麼排，前面的字沒出來，後面的字也不會先出來', () => {
    for (const a of ACT_IDS) for (const b of ACT_IDS) {
      const t = rowTimes([{ act: 'calm', start: 0 }, { act: a, start: 10 }, { act: 'calm', start: 20 }, { act: b, start: 30 }, { act: 'calm', start: 40 }]).map((x) => x.at);
      expect(t).toEqual([...t].sort((x, y) => x - y));
    }
  });
});

describe('數字滾動', () => {
  it('從小到大、不超過講的那個數，0.4 秒內停住', () => {
    for (const text of ['12', '3000元', '7', '98.5', '1,200']) {
      expect(countSettle(text)).toBeLessThanOrEqual(0.4);
      expect(countGhosts(text, countSettle(text))).toBeNull();
    }
    const tens = Array.from({ length: 9 }, (_, i) => countGhosts('12', i / 30)?.get(0) ?? []).flat().map((g) => Number(g.digit));
    expect(Math.max(...tens)).toBeLessThanOrEqual(1);
  });
  it('還在轉的每一格都是好幾個位置疊在一起，不會停在一個清楚的錯數字', () => {
    for (const text of ['12', '34', '7', '3000'])
      for (let t = 0; t < countSettle(text) - 1 / 30; t += 1 / 30) {
        const last = [...countGhosts(text, t)!.entries()].sort((a, b) => b[0] - a[0])[0]![1];
        expect(new Set(last.map((g) => g.dy.toFixed(3))).size).toBeGreaterThan(5);
      }
  });
});

describe('字要用深色還是淺色', () => {
  it('字幕底下大多很亮才用深色字', () => {
    expect(isBright([0.9, 0.92, 0.85, 0.88])).toBe(true);
    expect(isBright([0.1, 0.12, 0.1])).toBe(false);
    expect(isBright([])).toBe(false);
  });
  it('亮暗交錯的片維持白字（白字有描邊、陰影，兩邊都看得到）', () => {
    expect(isBright([0.9, 0.9, 0.2, 0.9, 0.25, 0.9])).toBe(false);
    expect(isBright([0.5, 0.55, 0.6, 0.5])).toBe(false);
  });
});

describe('人後大字', () => {
  const [W, H] = [1080, 1920];
  // 頭在中間（x 0.33–0.67）、從 y 0.2 開始，肩膀整個寬
  const person = Array.from({ length: 32 }, (_, i) => [i / 32, (i + 1) / 32, i < 6 ? 1 : i < 15 ? 0.33 : 0.05, i < 6 ? 0 : i < 15 ? 0.67 : 0.95]).filter((b) => b[3]! > b[2]!);
  it('放在看得懂的高度：每一塊至少露出六成', () => {
    const y = placeBehind('100度', person, W, H, 0.15, 0.83);
    expect(y).not.toBeNull();
    expect(y!).toBeGreaterThan(0.15);
    expect(y!).toBeLessThan(0.45);
  });
  it('不壓到右下的按讚欄', () => {
    const low = person.map(([a, b, l, r]) => [a! + 0.25, b! + 0.25, l!, r!]);
    const y = placeBehind('100度', low, W, H, 0.15, 0.83, { from: 0.44, width: 0.111 });
    if (y !== null) expect(y + Math.max(...behindLayout('100度', W).map((q) => q.size)) / H / 2).toBeLessThanOrEqual(0.44 + 1e-9);
  });
  it('不壓到角落 logo：換高度，換不了就不放', () => {
    const free = placeBehind('100度', person, W, H, 0.15, 0.83)!;
    const half = Math.max(...behindLayout('100度', W).map((q) => q.size)) / H / 2;
    const logo = [0.08, 0.16, 0.14, 0.063] as const;
    expect(free - half).toBeLessThan(logo[1] + logo[3]);
    const y = placeBehind('100度', person, W, H, 0.15, 0.83, undefined, logo);
    if (y !== null) expect(y - half).toBeGreaterThanOrEqual(logo[1] + logo[3]);
    expect(placeBehind('100度', person, W, H, 0.15, 0.83, undefined, [0, 0, 1, 1])).toBeNull();
  });
  it('人佔滿畫面就不放；沒有人也不放', () => {
    expect(placeBehind('三十萬', [[0, 1, 0, 1]], W, H, 0.15, 0.83)).toBeNull();
    expect(placeBehind('三十萬', [], W, H, 0.15, 0.83)).toBeNull();
  });
  it('每一塊都在畫面裡、彼此不重疊', () => {
    for (const t of ['3倍', '100度', '三十萬', '全台第一']) {
      const b = behindLayout(t, W);
      b.forEach((q, i) => {
        expect(q.x - q.w / 2).toBeGreaterThanOrEqual(60 - 1e-6);
        expect(q.x + q.w / 2).toBeLessThanOrEqual(W - 60 + 1e-6);
        if (i) expect(q.x - q.w / 2).toBeGreaterThanOrEqual(b[i - 1]!.x + b[i - 1]!.w / 2 - 1);
      });
    }
  });
});

describe('斷句和 captions 操作', () => {
  const words = (s: string) => s.split(' ').map((w, i, a) => ({ text: w, start: a.slice(0, i).join('').length * 0.2, end: a.slice(0, i + 1).join('').length * 0.2 }));
  function setup(text: string) {
    const p0 = createProject('t', 't');
    p0.media.m1 = { id: 'm1', path: '/x.mp4', name: 'x', durationFrames: 900, srcFps: 30, width: 1080, height: 1920, hasAudio: true, status: 'ready', transcript: 'ready' };
    const ws = words(text);
    const t = buildTranscript('m1', { language: 'zh', segments: [{ start: 0, end: ws.at(-1)!.end, text: text.replace(/ /g, ''), words: ws }] } as never, { word: 0, sentence: 0 } as never);
    return { p: appendMedia(p0, 'm1', 'you').project as never, t };
  }
  const run = (s: ReturnType<typeof setup>, args: Record<string, unknown>, by: 'you' | 'claude' = 'claude') => {
    const r = applyOp(s.p, [s.t], 'captions', args, by);
    return { ...s, p: r.project as never, summary: r.summary };
  };
  const edits = (s: ReturnType<typeof setup>) => (s.p as { captions: { edits: Record<string, { act?: string; actBy?: string }>; style: string; directed?: boolean } }).captions;

  it('不斷在「的、被」後面', () => {
    const s = setup('這是 一個 很 容易 被 忽略 的 小 地方 喔');
    const pages = buildCaptionPages(s.p, [s.t], { maxChars: 8, pauseBreakMs: 400, holdMs: 200, phrasing: true });
    for (const g of pages.slice(0, -1)) expect(g.words.at(-1)!.text).not.toMatch(/^(的|被|很|一個)$/);
  });
  it('direct 換掉 Claude 之前指定的，使用者指定的不動', () => {
    let s = setup('先 別再 大量 沖水 馬桶 會 冒泡');
    const id = (n: number) => s.t.words[n]!.id;
    s = run(s, { style: 'smart' });
    s = run(s, { edits: [{ word: id(6), act: 'bubble' }] }, 'you');
    s = run(s, { direct: [{ word: `${id(2)}-${id(3)}`, act: 'stamp' }, { word: id(6), act: 'mark' }] });
    expect(edits(s).edits[id(6)]).toMatchObject({ act: 'bubble', actBy: 'you' });
    expect(edits(s).edits[id(3)]).toMatchObject({ act: 'stamp', actBy: 'claude' });
    s = run(s, { direct: [{ word: id(0), act: 'mark' }] });
    expect(edits(s).edits[id(3)]).toBeUndefined();
    s = run(s, { auto: true });
    expect(edits(s).directed).toBeUndefined();
    expect(Object.keys(edits(s).edits)).toEqual([id(6)]);
  });
  it('不認得的演法、調性會說清楚可以用哪些', () => {
    const s = setup('馬桶 冒泡');
    expect(() => run(s, { direct: [{ word: s.t.words[0]!.id, act: 'boom' }] })).toThrow('沒有演法');
    expect(() => run(s, { tone: 'x' })).toThrow('craft');
  });
});

describe('避開插入畫面裡的字', () => {
  const o = { want: 0.69, H: 1920, W: 1080, top: 0.15, bottom: 0.8333, size: 88, tone: 'craft' as const, maxWidth: 840 };
  const of = (text: string, acts: Record<string, Partial<CaptionWord>> = {}) => plan([page('P', 0, text, acts)]).pages[0]!;
  /** 字幕和標籤隔多遠（畫面比例，負的是疊到） */
  const gap = (g: ReturnType<typeof of>, l: number[]) => {
    const { h } = pageBox(g, o, o.maxWidth);
    const y = g.y ?? o.want;
    return Math.max(l[1]! - (y + h / 1920 / 2), y - h / 1920 / 2 - (l[1]! + l[3]!));
  };
  const settle = (page: ReturnType<typeof of>, faces: number[][], labels: number[][]) => settleShots([{ page, shot: 's', faces, labels }], o)[0]!;
  it('沒壓到就不動', () => expect(settle(of('很容易 被'), [], [[0.5, 0.3, 0.3, 0.05]]).y).toBe(o.want));
  it('壓到標籤就換高度，而且不蓋到臉', () => {
    const label = [0.5, 0.66, 0.33, 0.05];
    const g = settle(of('很容易 被'), [[0.2, 0.45, 0.25, 0.15]], [label]);
    expect(g.y).toBeGreaterThan(0.71);
    expect(gap(g, label)).toBeGreaterThan(0.015);
  });
  it('標籤在旁邊、和字幕左右錯開，不用動', () => expect(settle(of('被'), [], [[0.75, 0.66, 0.2, 0.05]]).y).toBe(o.want));
  it('臉下面被標籤佔滿：寧可靠近臉，也不壓到字', () => {
    const label = [0.2, 0.62, 0.6, 0.2];
    expect(gap(settle(of('很容易 被'), [[0.2, 0.2, 0.5, 0.4]], [label]), label)).toBeGreaterThan(0.015);
  });
});

describe('打光避開臉', () => {
  const page = (act: string) => ({ id: 'P1', start: 0, end: 30, rows: [[{ id: 'W1', text: '更好', act }]] }) as never;
  it('只有打光的頁記臉的位置；同一張臉併成一塊，兩個人分開', () => {
    expect(shadeFaces(page('key'), [[0.4, 0.3, 0.2, 0.1]])).not.toHaveProperty('faces');
    expect(shadeFaces(page('relief'), [])).not.toHaveProperty('faces');
    expect(shadeFaces(page('relief'), [[0.1, 0.3, 0.2, 0.1], [0.12, 0.31, 0.2, 0.1], [0.6, 0.3, 0.2, 0.1]]).faces).toEqual([[0.1, 0.3, 0.22, 0.11], [0.6, 0.3, 0.2, 0.1]]);
  });
});

describe('字的特效', () => {
  const fx = ACT_IDS.filter(isWordFx);
  const boom = { act: 'shatter' } as const;
  it('明確的說法才自動套；否定、避免的不算', () => {
    const guess = (text: string) => guessRun(page('P', 0, text).words)?.act;
    expect(['今年 業績 崩盤', '一直 在 燒錢', '成本 直接 砍半', '努力 全部 白費', '薪水 凍漲', '電腦 又 當機'].map(guess)).toEqual(['shatter', 'burn', 'slice', 'dust', 'freeze', 'glitch']);
    for (const t of ['這樣 就 不會 結冰', '避免 當機', '水管 沒有 燒掉', '不會 白費']) expect(guess(t)).toBeUndefined();
  });
  it('先看得到字才開始變：時間不夠就演快一點，頁結束前一定開始', () => {
    for (const act of fx) {
      const { ends, core } = ACTS[act].fx;
      for (const [dur, left] of [[0.2, 1], [0.6, 1.1], [0.8, 1.4], [0.5, 4]] as const) {
        const { at, rush } = turnAt(act, dur, left);
        if (ends === 'now') expect(at).toBe(0);
        else expect(at).toBeGreaterThanOrEqual(ends === 'gone' ? 0.4 : 0.3);
        expect(rush).toBeGreaterThanOrEqual(1);
        if (fitsFx(act, left)) expect(left - at).toBeGreaterThanOrEqual(core - 1e-9);
      }
    }
    expect(turnAt('shatter', 0.8, 4)).toEqual({ at: 1, rush: 1 });
    expect(turnAt('burn', 0.6, 1.1).rush).toBeGreaterThan(1.5);
  });
  it('換頁後還在飛的碎屑，只重算有變的片段時也算得到', () => expect(TRAIL).toBeLessThan(MARGIN));
  it('停太短演不完：規則換成輕的；指定的列成問題', () => {
    expect(actsOf(plan([page('P1', 0, '今年 業績 崩盤')]))).toEqual(['big:崩盤']);
    expect(actsOf(plan([{ ...page('P1', 0, '今年 業績 崩盤'), end: 70 }]))).toEqual(['shatter:崩盤']);
    const short = plan([page('P1', 0, '今年 業績 崩盤', { 崩盤: boom })], { directed: true });
    expect(short.issues.join()).toContain('「崩盤」只停 0.4 秒，碎裂來不及演');
    expect(plan([{ ...page('P1', 0, '今年 業績 崩盤', { 崩盤: boom }), end: 70 }], { directed: true }).issues).toEqual([]);
  });
  it('一支片最多三次；規則自動加的最多兩次', () => {
    const at = (i: number, text: string, acts = {}) => ({ ...page(`P${i}`, i * 400, text, acts), end: i * 400 + 90 });
    const calm = (n: number) => Array.from({ length: 12 }, (_, i) => page(`C${i}`, (n + i) * 400, '好'));
    const texts = ['業績 崩盤', '一直 燒錢', '成本 砍半', '電腦 當機'];
    expect(actsOf(plan([...texts.map((t, i) => at(i, t)), ...calm(4)])).filter(Boolean).map((a) => a.split(':')[0])).toEqual(['shatter', 'burn', 'big']);
    const many = plan(['shatter', 'burn', 'dust', 'metal'].map((act, i) => at(i, '這樣 不行', { 不行: { act } })), { directed: true });
    expect(many.issues.join()).toContain('字的特效用了 4 次');
  });
  it('音效對準開始變的那一刻', () => {
    const p = plan([{ ...page('P1', 0, '今年 業績 崩盤', { 崩盤: boom }), end: 120 }], { directed: true });
    const k = p.pages[0]!.rows.flat().find((x) => x.act === 'shatter')!;
    expect(fxCues(p, 30)[0]).toMatchObject({ role: 'impact', frame: k.start + Math.round(turnAt('shatter', 0.4, (120 - k.start) / 30).at * 30) });
  });
  it('有碎屑的頁也記下臉在哪裡', () => {
    const g = { id: 'P1', start: 0, end: 30, rows: [[{ id: 'W1', text: '崩盤', act: 'shatter' }]] } as never;
    expect(shadeFaces(g, [[0.4, 0.3, 0.2, 0.1]])).toHaveProperty('faces');
  });
  it('位置不夠排成一行小字時，換成重點詞並說明', () => {
    const p = plan([{ ...page('P1', 0, '也不要 自己 倒 強酸通管劑', { 強酸通管劑: { act: 'burn' } }), end: 90 }], { directed: true }).pages[0]!;
    const flat = oneRow(p, 88, 'craft', 10, Infinity)!;
    expect(flat.rows.flat().map((k) => k.act)).toEqual(['calm', 'mark']);
    expect(lostFx([p], [flat]).join()).toContain('「強酸通管劑」旁邊有動畫或標籤');
    expect(lostFx([p], [p])).toEqual([]);
    expect(plan([page('P1', 0, '一直 燒錢', { 燒錢: { act: 'burn' } })], { directed: true, plain: [[0, 90]] }).issues.join()).toContain('「燒錢」旁邊有動畫或標籤');
  });
});

describe('字型', () => {
  /** 假的畫布：只記下用過哪些字型 */
  const canvas = (fonts: Set<string>) => {
    const state: Record<string, unknown> = {};
    const any: unknown = new Proxy(() => any, { get: (_, k) => (k === Symbol.toPrimitive ? () => 1 : any), apply: () => any });
    return new Proxy(state, {
      get: (o, k) => (k === 'measureText' ? (t: string) => ({ width: t.length * 50, actualBoundingBoxAscent: 40, actualBoundingBoxDescent: 10 }) : k === 'canvas' ? { width: 1080, height: 1920 } : k in o ? o[k as string] : any),
      set: (o, k, v) => {
        if (k === 'font') fonts.add(String(v));
        o[k as string] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
  };
  afterEach(() => vi.unstubAllGlobals());
  it('每種調性都接得到自己載入的字型：雲端電腦沒有蘋方、宋體，不能掉到系統隨便挑的字', () => {
    vi.stubGlobal('Path2D', class { moveTo() {} lineTo() {} closePath() {} arc() {} rect() {} roundRect() {} quadraticCurveTo() {} bezierCurveTo() {} addPath() {} ellipse() {} });
    for (const tone of TONE_IDS) {
      const bundled = ['Caption', ...[...(TONE_FONTS[tone] ?? []), HAND_FONT].map((f) => f.family)];
      const fonts = new Set<string>();
      const p = plan([page('P1', 0, '我們 一起 看 重點', { 重點: { highlight: true, act: 'mark' } }), page('P2', 60, '今天 就 說到 這裡')], { tone, directed: true });
      const scene = { width: 1080, height: 1920, tone, colors: { ink: '#192D5F', paper: '#FFFFFF', accent: '#6BC5CE', alert: '#FF4D5E' }, size: 88, y: 1267, maxWidth: 900, safe: { top: 285, bottom: 1600, left: 60 }, chipTop: 300, family: 'Caption' };
      for (const f of [20, 40, 70, 90]) drawCaptions(canvas(fonts), scene, { pages: p.pages, chips: [], behind: [] }, f, 30);
      expect(fonts.size, tone).toBeGreaterThan(0);
      for (const font of fonts) expect(bundled.some((b) => font.includes(`"${b}"`)), `${tone}：${font}`).toBe(true);
    }
  });
  it('插圖裡的字也是', () => {
    const fonts = new Set<string>();
    const tones = new Proxy({}, { get: () => '#000000' }) as Tones;
    for (const id of STAGE_ART_IDS) drawArt(canvas(fonts), id, tones, 'Caption');
    expect(fonts.size).toBeGreaterThan(0);
    for (const font of fonts) expect(font).toContain('"Caption"');
  });
});
