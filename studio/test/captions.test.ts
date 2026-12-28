import { describe, expect, it } from 'vitest';
import { breakableAfter, buildCaptionPages, captionLines, displayText, splitPhrase, textWidth } from '../src/model/captions.ts';
import { applyOp } from '../src/model/dispatch.ts';
import { moveClip, splitClip } from '../src/model/ops.ts';
import { fixture } from './fixture.ts';

// fixture（fps 100）：大家 好。｜今天 來 聊｜嗯 那 個 AI tools
const rules = { maxChars: 10, pauseBreakMs: 450, holdMs: 350 };
const texts = (pages: ReturnType<typeof buildCaptionPages>) => pages.map((pg) => pg.words.map((w) => w.text).join(' '));

describe('displayText / textWidth', () => {
  it('去掉句尾標點，保留問號驚嘆號', () => {
    expect(displayText('好。')).toBe('好');
    expect(displayText('大家好，')).toBe('大家好');
    expect(displayText('真的嗎？')).toBe('真的嗎？');
    expect(displayText('。')).toBe('');
  });
  it('中文字寬 1，英數字 0.55', () => {
    expect(textWidth('大家')).toBe(2);
    expect(textWidth('AI')).toBeCloseTo(1.1);
  });
});

describe('splitPhrase', () => {
  const words = (texts: string[]) =>
    texts.map((text, i) => ({ id: `W${i}`, text, start: i * 10, end: i * 10 + 9, highlight: false }));
  const pages = (texts: string[], max: number) => splitPhrase(words(texts), max).map((pg) => pg.map((w) => w.text).join(''));

  it('不在詞中間斷，也不留一個字的孤兒頁', () => {
    // 舊的貪婪切法會切成「這個技巧就是用」「Claude自動剪掉停」「頓」
    expect(pages(['這個', '技', '巧', '就是', '用', 'Claude', '自', '動', '剪', '掉', '停', '頓'], 10)).toEqual([
      '這個技巧就是用',
      'Claude自動剪掉停頓',
    ]);
  });

  it('長度平均分配', () => {
    expect(pages(['今天', '要', '跟', '大家', '分享', '一個', '剪', '輯', '的', '小', '技', '巧'], 10)).toEqual([
      '今天要跟大家分享',
      '一個剪輯的小技巧',
    ]);
  });

  it('中文斷詞判斷可斷點', () => {
    // 「停頓」「一下」都是詞，中間不能斷
    expect(breakableAfter(['停', '頓', '一', '下'])).toEqual([false, true, false, true]);
    expect(breakableAfter(['用', 'AI', 'tools'])).toEqual([true, true, true]);
  });

  it('字典裡沒有的行業詞、數量不拆開；虛字、動詞後面照樣能斷', () => {
    const cuts = (texts: string[]) => breakableAfter(texts).map((ok, i) => texts[i] + (ok ? '／' : '')).join('');
    expect(cuts(['統', '包', '先生'])).toBe('統包／先生／');
    expect(cuts(['住', '家', '商', '辦', '都', '可以', '找', '他們'])).toBe('住家／商辦／都可以／找／他們／');
    expect(cuts(['已經', '第', '十', '二', '家', '了'])).toBe('已經／第十二家／了／');
    expect(pages(['他們', '做', '的是', '全', '臺灣', '的', '統', '包', '相', '關', '裝', '修'], 10).join('／')).not.toMatch(/全／|統／/);
  });
});

describe('buildCaptionPages', () => {
  it('依標點與停頓分頁，時間到下一頁開始或最後一字 + 停留', () => {
    const { p, t } = fixture();
    const pages = buildCaptionPages(p, [t], rules);
    expect(texts(pages)).toEqual(['大家 好', '今天 來 聊', '嗯 那 個 AI tools']);
    expect(pages.map((pg) => [pg.id, pg.start, pg.end])).toEqual([
      ['P01', 50, 155], // 「好。」1.2s 結束 + 0.35s
      ['P02', 200, 335],
      ['P03', 350, 535],
    ]);
  });

  it('剪掉的字不出現，時間換算成剪接後的時間軸', () => {
    const { p, t } = fixture();
    const q = applyOp(p, [t], 'cut', { remove: ['W00006'] }, 'claude').project;
    const pages = buildCaptionPages(q, [t], rules);
    expect(texts(pages).at(-1)).toBe('那 個 AI tools');
    // 「嗯」剪掉 [342, 372)，「那」原本在 380 → 時間軸 350
    expect(pages.at(-1)!.words[0]!.start).toBe(350);
  });

  it('改錯字把兩個字併成一個：後面的字不會被硬換一頁', () => {
    const { p, t } = fixture();
    const q = applyOp(p, [t], 'captions', { edits: [{ word: 'W00003-W00004', text: '今日' }] }, 'claude').project;
    expect(texts(buildCaptionPages(q, [t], rules))).toEqual(['大家 好', '今日 聊', '嗯 那 個 AI tools']);
  });

  it('太長的片語平均切頁，不會切成一大一小', () => {
    const { p, t } = fixture();
    const pages = buildCaptionPages(p, [t], { ...rules, maxChars: 4 });
    expect(texts(pages).slice(2)).toEqual(['嗯 那 個', 'AI tools']);
  });

  it('逐字修改：改字（範圍）、強調、隱藏、手動換頁', () => {
    const { p, t } = fixture();
    const q = applyOp(
      p,
      [t],
      'captions',
      {
        edits: [
          { word: 'W00006', hidden: true },
          { word: 'W00007-W00008', text: '那個' },
          { word: 'W00009', highlight: true, break: 'before' },
        ],
      },
      'claude',
    ).project;
    const pages = buildCaptionPages(q, [t], rules);
    expect(texts(pages).slice(2)).toEqual(['那個', 'AI tools']);
    expect(pages[3]!.words[0]).toMatchObject({ id: 'W00009', highlight: true });
    expect(captionLines(pages, 100).at(-1)).toBe('P04 [0:04.1–0:05.3] 【AI】tools  (W00009–W00010)');
  });

  it('join 可以取消自動換頁', () => {
    const { p, t } = fixture();
    const q = applyOp(p, [t], 'captions', { edits: [{ word: 'W00003', break: 'join' }] }, 'you').project;
    expect(texts(buildCaptionPages(q, [t], rules)).slice(0, 2)).toEqual(['大家 好 今天 來 聊', '嗯 那 個 AI tools']);
  });

  it('hook 移到最前面時，字幕跟著時間軸順序', () => {
    const { p, t } = fixture();
    let q = splitClip(p, 'c1', 190, 'claude').project;
    q = moveClip(q, 'c2', 0, 'claude').project;
    const pages = buildCaptionPages(q, [t], rules);
    expect(texts(pages)[0]).toBe('今天 來 聊');
    // c2（素材 190 起）移到最前面：「今天」素材 200 → 時間軸 10
    expect(pages[0]!.start).toBe(10);
    expect(texts(pages).at(-1)).toBe('大家 好');
  });
});

describe('captions 操作', () => {
  it('開關、樣式、清除改字；不合法的值會被擋', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'captions', { enabled: false, style: 'karaoke' }, 'you').project;
    expect(q.captions).toMatchObject({ enabled: false, style: 'karaoke' });
    q = applyOp(q, [t], 'captions', { edits: [{ word: 'W00007-W00008', text: '那個' }] }, 'you').project;
    expect(q.captions!.edits).toEqual({ W00007: { text: '那個' }, W00008: { hidden: true } });
    q = applyOp(q, [t], 'captions', { edits: [{ word: 'W00007-W00008', text: null }] }, 'you').project;
    expect(q.captions!.edits).toEqual({});
    expect(() => applyOp(p, [t], 'captions', { style: 'rainbow' }, 'you')).toThrow(/word_pop/);
    expect(() => applyOp(p, [t], 'captions', { edits: [{ word: 'W99999', highlight: true }] }, 'you')).toThrow(/找不到/);
    expect(applyOp(p, [t], 'captions', { style: 'word_pop' }, 'you').changed).toBe(false);
  });
});

describe('剪掉停頓後的字幕分頁', () => {
  it('停頓被剪掉、句尾沒有標點時，仍然在句子交界換頁（不會把下一句的字接上來）', () => {
    const { p, t } = fixture();
    const q = applyOp(p, [t], 'remove_silence', {}, 'claude').project;
    const pages = buildCaptionPages(q, [t]).map((pg) => pg.words.map((w) => w.text).join(''));
    expect(pages).toContain('今天來聊');
    expect(pages.some((x) => x.includes('聊嗯'))).toBe(false);
  });
});
