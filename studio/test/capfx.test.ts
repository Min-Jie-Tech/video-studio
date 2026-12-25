import { describe, expect, it } from 'vitest';
import { avoidFaces, behindLayout, fxCues, guessRun, guessTone, isBright, pageBox, placeBehind, placeByFace, planFx, settlePage, stepNumber } from '../src/model/capfx.ts';
import { buildCaptionPages, type CaptionPage, type CaptionWord } from '../src/model/captions.ts';
import { applyOp } from '../src/model/dispatch.ts';
import { appendMedia } from '../src/model/ops.ts';
import { createProject } from '../src/model/project.ts';
import { buildTranscript } from '../src/model/transcript.ts';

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

describe('字幕避開人臉', () => {
  const face = (y: number, h: number) => [[0.33, y, 0.33, h]];
  it('沒壓到就不動', () => expect(placeByFace(face(0.2, 0.2), 0.78, 0.1, 0.15, 0.83)).toBeNull());
  it('壓到就移到臉下面', () => {
    const r = placeByFace(face(0.55, 0.14), 0.7, 0.1, 0.15, 0.83)!;
    expect(r.shrink).toBeUndefined();
    expect(r.y - 0.05).toBeGreaterThanOrEqual(0.69);
    expect(r.y + 0.05).toBeLessThanOrEqual(0.83);
  });
  it('臉下面空間不夠就縮小，不蓋臉', () => {
    const r = placeByFace(face(0.58, 0.14), 0.78, 0.15, 0.15, 0.83)!;
    expect(r.shrink).toBeGreaterThan(0.6);
    expect(r.shrink).toBeLessThan(1);
    expect(r.y - (0.15 * r.shrink!) / 2).toBeGreaterThanOrEqual(0.72);
  });
  it('兩行放不下就改排一行，大詞縮小、還是在臉下面', () => {
    const k = (id: string, text: string, act: 'calm' | 'term', size: number) => ({ id, text, act, start: 0, end: 10, beats: [0], size });
    const page = { id: 'P1', start: 0, end: 60, rows: [[k('a', '多半是', 'calm', 0.95)], [k('b', '存水彎', 'term', 1.6)]] };
    const o = { want: 0.78, H: 1920, top: 0.15, bottom: 0.833, size: 88, tone: 'craft' as const, maxWidth: 864 };
    const r = avoidFaces(page, face(0.58, 0.14), o);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]![1]!.size).toBeLessThanOrEqual(1.6);
    expect((r.y ?? o.want) * 1920 - Math.min(r.maxHeight ?? Infinity, pageBox(r, o, 864).h) / 2).toBeGreaterThanOrEqual(0.72 * 1920);
    expect(avoidFaces(page, face(0.2, 0.2), o)).toBe(page);
  });
  it('臉在最下面就放到臉上面', () => expect(placeByFace(face(0.7, 0.14), 0.78, 0.1, 0.15, 0.83)!.y).toBeLessThan(0.6));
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
  it('沒壓到就不動', () => {
    const g = of('很容易 被');
    expect(settlePage(g, [], [[0.5, 0.3, 0.3, 0.05]], o)).toBe(g);
    expect(settlePage(g, [], [], o)).toBe(g);
  });
  it('壓到標籤就換高度，而且不蓋到臉', () => {
    const label = [0.5, 0.66, 0.33, 0.05];
    const face = [0.2, 0.45, 0.25, 0.15];
    const g = settlePage(of('很容易 被'), [face], [label], o);
    expect(g.y).toBeGreaterThan(0.71);
    expect(gap(g, label)).toBeGreaterThan(0.015);
  });
  it('標籤在旁邊、和字幕左右錯開，不用動', () => {
    const g = of('被');
    expect(settlePage(g, [], [[0.75, 0.66, 0.2, 0.05]], o)).toBe(g);
  });
  it('臉下面被標籤佔滿：寧可靠近臉，也不壓到字', () => {
    const labels = [[0.2, 0.62, 0.6, 0.2]];
    const g = settlePage(of('很容易 被'), [[0.2, 0.2, 0.5, 0.4]], labels, o);
    expect(gap(g, labels[0]!)).toBeGreaterThan(0.015);
  });
});
