// 疊字總檢查用的頁：每種演法一頁，上下各有一行平講的字、左右也有字。capfx-gallery.ts、ownfont-gallery.ts 共用。
import { ACT_IDS, ACTS, type CaptionAct, type FxPage, type FxToken } from '../src/model/capfx.ts';

export const LEN = 60;
/** 左右留白最少、筆畫最多的字，最容易黏在一起 */
const WORD: Partial<Record<CaptionAct, string>> = { count: '3000元', ask: '倒灌嗎？', step: '第一點', name: '歌桶工程' };
export const acts = ACT_IDS.filter((a) => !['calm', 'step', 'behind'].includes(a));

const token = (id: string, text: string, act: CaptionAct, start: number, end: number, size: number): FxToken => ({ id, text, act, start, end, size, beats: [...text].map((_, i) => i * 4) });
export const pages: FxPage[] = acts.map((act, i) => {
  const s = i * LEN;
  const e = s + LEN;
  const mid = [token(`k${i}`, WORD[act] ?? '還倒灌', act, s + 6, s + 24, ACTS[act].size)];
  if (!('own' in ACTS[act])) mid.unshift(token(`l${i}`, '歌桶', 'calm', s, s + 6, 0.95));
  return { id: act, start: s, end: e, rows: [[token(`a${i}`, '礎橘歌桶', 'calm', s, s + 6, 0.95)], mid, [token(`b${i}`, '還倒灌嗎', 'calm', s + 24, s + 36, 0.95)]] } as FxPage;
});

// 重點詞夾在同一行中間、過一陣子才唸到：前後的字、站著等的樣子、唸到那一下，都不能碰到
const between: readonly CaptionAct[] = ['mark', 'big', 'alert', 'versus', 'strike', 'mood', 'name'];
between.forEach((act, i) => {
  const s = (acts.length + i) * LEN;
  const row = [token(`m${i}`, '歌桶', 'calm', s, s + 24, 1), token(`n${i}`, WORD[act] ?? '還倒灌', act, s + 24, s + 36, Math.min(1.4, ACTS[act].size)), token(`o${i}`, '礎橘', 'calm', s + 36, s + 48, 1)];
  pages.push({ id: `${act}-between`, start: s, end: s + LEN, rows: [[token(`p${i}`, '礎橘歌桶', 'calm', s, s + 6, 0.95)], row, [token(`q${i}`, '還倒灌嗎', 'calm', s, s + 6, 0.95)]] });
});
